import type {
  AiAnalystResult,
  AnalystReconciliationSnapshot,
  AnalystTransactionRow,
  DailySoTabData,
  FormulaAuditFinding,
  FormulaCellSnapshot,
  MatrixItem,
  MatrixTabData,
  ParsedSheetTab,
} from '../types/mcu';
import { fetchWorkspaceJson } from './config';
import { cleanItemNameCAR, simplifyUOMCAR } from './evidenceService';

export function colIndexToLetter(col0: number): string {
  let n = col0 + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function letterToColIndex(colStr: string): number {
  const s = colStr.toUpperCase().replace(/[^A-Z]/g, '');
  let idx = 0;
  for (let i = 0; i < s.length; i++) {
    idx = idx * 26 + (s.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function parseQtyNum(raw: string | number | undefined): number {
  if (raw === null || raw === undefined || raw === '') return 0;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  const cleaned = String(raw)
    .trim()
    .replace(/\s+/g, '')
    .replace(/[^\d,.-]/g, '');
  if (!cleaned) return 0;

  let normalized = cleaned;
  const lastComma = cleaned.lastIndexOf(',');
  const lastDot = cleaned.lastIndexOf('.');
  if (lastComma > -1 && lastDot > -1) {
    normalized =
      lastComma > lastDot
        ? cleaned.replace(/\./g, '').replace(',', '.')
        : cleaned.replace(/,/g, '');
  } else if (lastComma > -1) {
    normalized = cleaned.replace(',', '.');
  }
  const n = parseFloat(normalized);
  return Number.isFinite(n) ? n : 0;
}

function escapeSheetName(name: string): string {
  return `'${String(name || '').replace(/'/g, "''")}'`;
}

function detectFormulaError(val: string): string | undefined {
  const upper = String(val || '').trim().toUpperCase();
  if (
    upper === '#REF!' ||
    upper === '#VALUE!' ||
    upper === '#DIV/0!' ||
    upper === '#N/A' ||
    upper === '#NAME?' ||
    upper === '#ERROR!' ||
    upper === '#NUM!'
  ) {
    return upper;
  }
  return undefined;
}

function normalizeStructure(formula: string, day: number): string {
  return String(formula || '')
    .replace(new RegExp(`"${day}"`, 'g'), '"DAY"')
    .replace(/'Daily - SO'!\$?[A-Z]+\$?\d+/gi, "'Daily - SO'!REF")
    .replace(/\s+/g, '')
    .toUpperCase();
}

function parseSumifsCriteriaFromFormula(formula: string): {
  hasParsedSumifs: boolean;
  exactItemNames: string[];
  exactUoms: string[];
  allowedWasteCategories: string[];
  allowedInCategories: string[];
  quotedDates: string[];
  dailySoRefs: string[];
} {
  const exactItemNames = new Set<string>();
  const exactUoms = new Set<string>();
  const allowedWasteCategories = new Set<string>();
  const allowedInCategories = new Set<string>();
  const quotedDates = new Set<string>();
  const dailySoRefs = new Set<string>();

  if (!formula || !formula.trim().startsWith('=')) {
    return {
      hasParsedSumifs: false,
      exactItemNames: [],
      exactUoms: [],
      allowedWasteCategories: [],
      allowedInCategories: [],
      quotedDates: [],
      dailySoRefs: [],
    };
  }

  // Extract Daily - SO references (e.g. 'Daily - SO'!AU4)
  const dailySoRe = /'Daily\s*-\s*SO'!\$?([A-Z]+)\$?(\d+)/gi;
  let dm: RegExpExecArray | null;
  while ((dm = dailySoRe.exec(formula)) !== null) {
    dailySoRefs.add(`${dm[1].toUpperCase()}${dm[2]}`);
  }

  // Extract SUMIFS blocks
  const sumifsRe = /SUMIFS\s*\(([^()]+(?:\([^()]*\)[^()]*)*)\)/gi;
  let sm: RegExpExecArray | null;
  let hasParsedSumifs = false;

  while ((sm = sumifsRe.exec(formula)) !== null) {
    hasParsedSumifs = true;
    const argsRaw = sm[1];
    // Split top-level commas carefully
    const parts: string[] = [];
    let cur = '';
    let inQuote = false;
    for (let i = 0; i < argsRaw.length; i++) {
      const ch = argsRaw[i];
      if (ch === '"') inQuote = !inQuote;
      if (ch === ',' && !inQuote) {
        parts.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    if (cur.trim()) parts.push(cur.trim());

    const sumRange = parts[0] || '';
    const isInTito = /IN[,\s]*TITO/i.test(sumRange);
    const isWaste = /WASTE/i.test(sumRange);
    const isProcess = /PROCESS/i.test(sumRange);

    for (let idx = 1; idx + 1 < parts.length; idx += 2) {
      const critRange = parts[idx];
      const critRaw = parts[idx + 1];
      const critMatch = critRaw.match(/^"(.*)"$/);
      const critVal = critMatch ? critMatch[1] : critRaw;

      const colMatch = critRange.match(/!\$?([A-Z]+):\$?[A-Z]+/i);
      const colLetter = colMatch ? colMatch[1].toUpperCase() : '';

      if (colLetter === 'A' && /^\s*\d{1,2}\s*$/.test(critVal)) {
        quotedDates.add(critVal);
      } else if (isInTito) {
        if (colLetter === 'B') allowedInCategories.add(critVal);
        if (colLetter === 'D') exactItemNames.add(critVal);
        if (colLetter === 'E') exactUoms.add(critVal);
      } else if (isWaste) {
        if (colLetter === 'B') allowedWasteCategories.add(critVal);
        if (colLetter === 'C') exactItemNames.add(critVal);
        if (colLetter === 'D') exactUoms.add(critVal);
      } else if (isProcess) {
        if (colLetter === 'C') exactItemNames.add(critVal);
        if (colLetter === 'D') exactUoms.add(critVal);
      }
    }
  }

  return {
    hasParsedSumifs,
    exactItemNames: Array.from(exactItemNames),
    exactUoms: Array.from(exactUoms),
    allowedWasteCategories: Array.from(allowedWasteCategories),
    allowedInCategories: Array.from(allowedInCategories),
    quotedDates: Array.from(quotedDates),
    dailySoRefs: Array.from(dailySoRefs),
  };
}

function findMatchingMatrixItem(
  tab: MatrixTabData,
  targetItemName: string
): MatrixItem | undefined {
  if (!tab.found || !targetItemName) return undefined;
  const exact = tab.items.find(
    (i) => i.item.trim().toLowerCase() === targetItemName.trim().toLowerCase()
  );
  if (exact) return exact;

  const cleanTarget = cleanItemNameCAR(targetItemName);
  if (!cleanTarget) return undefined;
  return (
    tab.items.find((i) => cleanItemNameCAR(i.item) === cleanTarget) ||
    tab.items.find((i) => {
      const ci = cleanItemNameCAR(i.item);
      return ci && (ci.includes(cleanTarget) || cleanTarget.includes(ci));
    })
  );
}

function dayMatches(rawDate: string | number | undefined, targetDay: number): boolean {
  const s = String(rawDate ?? '').trim();
  if (!s) return false;
  const clean = s.split('/')[0].replace(/^0+/, '').trim();
  return clean === String(targetDay);
}

function itemMatchesRough(candidate: string, targetClean: string): boolean {
  const c = cleanItemNameCAR(candidate);
  if (!c || !targetClean) return false;
  if (c === targetClean) return true;
  if (c.includes(targetClean) || targetClean.includes(c)) return true;
  return false;
}

export function collectAnalystItemOptions(
  variance: MatrixTabData,
  penyusutan: MatrixTabData,
  dailySo: DailySoTabData
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (name: string) => {
    const clean = String(name || '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  };
  (variance.items || []).forEach((i) => add(i.item));
  (penyusutan.items || []).forEach((i) => add(i.item));
  (dailySo.items || []).forEach((i) => add(i.item));
  return out.sort((a, b) => a.localeCompare(b, 'id'));
}

async function fetchFormulasBatch(
  spreadsheetId: string,
  token: string,
  requests: Array<{
    key: string;
    sheetName: string;
    row: number;
    colIndices: number[];
    labels: string[];
    displayValues: string[];
  }>
): Promise<Record<string, FormulaCellSnapshot[]>> {
  const out: Record<string, FormulaCellSnapshot[]> = {};
  if (requests.length === 0) return out;

  const ranges: string[] = [];
  const meta: Array<{
    key: string;
    row: number;
    colIndices: number[];
    labels: string[];
    displayValues: string[];
  }> = [];

  for (const req of requests) {
    if (!req.sheetName || req.row <= 0 || req.colIndices.length === 0) continue;
    const minCol = Math.min(...req.colIndices);
    const maxCol = Math.max(...req.colIndices);
    const rangeA1 = `${escapeSheetName(req.sheetName)}!${colIndexToLetter(minCol)}${req.row}:${colIndexToLetter(maxCol)}${req.row}`;
    ranges.push(`ranges=${encodeURIComponent(rangeA1)}`);
    meta.push(req);
  }

  if (ranges.length === 0) return out;

  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchGet?valueRenderOption=FORMULA&${ranges.join('&')}`;
  const json = await fetchWorkspaceJson<{
    valueRanges?: Array<{ values?: Array<Array<string | number | boolean>> }>;
  }>(url, token);

  const vrs = json.valueRanges || [];
  meta.forEach((m, idx) => {
    const rowVals = vrs[idx]?.values?.[0] || [];
    const minCol = Math.min(...m.colIndices);
    const snaps: FormulaCellSnapshot[] = m.colIndices.map((cIdx, i) => {
      const colLetter = colIndexToLetter(cIdx);
      const raw = rowVals[cIdx - minCol];
      const formulaStr = raw !== undefined && raw !== null ? String(raw) : '';
      const isFormula = formulaStr.trim().startsWith('=');
      const disp = m.displayValues[i] ?? '';
      return {
        label: m.labels[i] || colLetter,
        colLetter,
        a1: `${colLetter}${m.row}`,
        formula: formulaStr,
        displayValue: disp,
        isFormula,
        errorType: detectFormulaError(disp) || detectFormulaError(formulaStr),
      };
    });
    out[m.key] = snaps;
  });

  return out;
}

export async function buildAnalystReconciliation(params: {
  spreadsheetId: string;
  isGoogleSheet: boolean;
  token: string;
  storeName: string;
  itemName: string;
  day: number;
  intito: ParsedSheetTab;
  waste: ParsedSheetTab;
  processTab: ParsedSheetTab;
  dailySo: DailySoTabData;
  penyusutan: MatrixTabData;
  variance: MatrixTabData;
}): Promise<AnalystReconciliationSnapshot> {
  const {
    spreadsheetId,
    isGoogleSheet,
    token,
    storeName,
    itemName,
    day,
    intito,
    waste,
    processTab,
    dailySo,
    penyusutan,
    variance,
  } = params;

  const prevDay = day > 1 ? day - 1 : 0;
  const cleanTarget = cleanItemNameCAR(itemName);

  // Locate matching rows in Variance, Penyusutan, Daily SO
  const varItem = findMatchingMatrixItem(variance, itemName);
  const penItem = findMatchingMatrixItem(penyusutan, itemName);

  const dailySoItem =
    dailySo.items.find(
      (i) => i.item.trim().toLowerCase() === itemName.trim().toLowerCase()
    ) ||
    dailySo.items.find((i) => cleanItemNameCAR(i.item) === cleanTarget) ||
    dailySo.items.find((i) => itemMatchesRough(i.item, cleanTarget));

  const varCell = varItem?.days[day];
  const penCell = penItem?.days[day];

  // Fetch live formulas from Google Sheets for Variance & Penyusutan (+ neighbor day)
  let formulaLoaded = false;
  let formulaError: string | undefined;
  let varianceFormulas: FormulaCellSnapshot[] = [];
  let neighborVarianceFormulas: FormulaCellSnapshot[] = [];
  let neighborDayVariance: number | undefined;
  let penyusutanFormulas: FormulaCellSnapshot[] = [];
  let neighborPenyusutanFormulas: FormulaCellSnapshot[] = [];
  let neighborDayPenyusutan: number | undefined;

  if (isGoogleSheet && spreadsheetId && token) {
    const reqs: Array<{
      key: string;
      sheetName: string;
      row: number;
      colIndices: number[];
      labels: string[];
      displayValues: string[];
    }> = [];

    if (varItem && varCell?.colIndices?.length) {
      reqs.push({
        key: 'var',
        sheetName: variance.sheetName || 'Variance - Usage',
        row: varItem.row,
        colIndices: varCell.colIndices,
        labels: ['System', 'Actual', 'Selisih Qty', '%', 'Status'],
        displayValues: [
          varCell.sysRaw ?? '',
          varCell.actRaw ?? '',
          varCell.valRaw ?? '',
          varCell.subRaw ?? '',
          varCell.lamp ?? '',
        ],
      });

      const nDay =
        day > 1 && varItem.days[day - 1]?.colIndices?.length
          ? day - 1
          : varItem.days[day + 1]?.colIndices?.length
            ? day + 1
            : undefined;
      if (nDay !== undefined) {
        neighborDayVariance = nDay;
        const nc = varItem.days[nDay];
        reqs.push({
          key: 'varNeighbor',
          sheetName: variance.sheetName || 'Variance - Usage',
          row: varItem.row,
          colIndices: nc.colIndices,
          labels: ['System', 'Actual', 'Selisih Qty', '%', 'Status'],
          displayValues: [
            nc.sysRaw ?? '',
            nc.actRaw ?? '',
            nc.valRaw ?? '',
            nc.subRaw ?? '',
            nc.lamp ?? '',
          ],
        });
      }
    }

    if (penItem && penCell?.colIndices?.length) {
      reqs.push({
        key: 'pen',
        sheetName: penyusutan.sheetName || 'Penyusutan',
        row: penItem.row,
        colIndices: penCell.colIndices,
        labels: ['System', 'Actual', 'Selisih Qty', '%', 'Status'],
        displayValues: [
          penCell.sysRaw ?? '',
          penCell.actRaw ?? '',
          penCell.valRaw ?? '',
          penCell.subRaw ?? '',
          penCell.lamp ?? '',
        ],
      });

      const npDay =
        day > 1 && penItem.days[day - 1]?.colIndices?.length
          ? day - 1
          : penItem.days[day + 1]?.colIndices?.length
            ? day + 1
            : undefined;
      if (npDay !== undefined) {
        neighborDayPenyusutan = npDay;
        const npc = penItem.days[npDay];
        reqs.push({
          key: 'penNeighbor',
          sheetName: penyusutan.sheetName || 'Penyusutan',
          row: penItem.row,
          colIndices: npc.colIndices,
          labels: ['System', 'Actual', 'Selisih Qty', '%', 'Status'],
          displayValues: [
            npc.sysRaw ?? '',
            npc.actRaw ?? '',
            npc.valRaw ?? '',
            npc.subRaw ?? '',
            npc.lamp ?? '',
          ],
        });
      }
    }

    if (reqs.length > 0) {
      try {
        const res = await fetchFormulasBatch(spreadsheetId, token, reqs);
        varianceFormulas = res.var || [];
        neighborVarianceFormulas = res.varNeighbor || [];
        penyusutanFormulas = res.pen || [];
        neighborPenyusutanFormulas = res.penNeighbor || [];
        formulaLoaded = true;
      } catch (err) {
        if (err instanceof Error && err.name === 'WorkspaceAuthError') {
          throw err;
        }
        formulaError =
          err instanceof Error
            ? err.message
            : 'Gagal membaca rumus langsung dari Google Sheets.';
      }
    }
  } else if (!isGoogleSheet) {
    formulaError = 'File Excel (.xlsx) — pembacaan rumus langsung hanya untuk Google Sheets.';
  }

  // Analyze formula criteria & audit anomalies
  const varSysSnap = varianceFormulas[0];
  const varNeighborSysSnap = neighborVarianceFormulas[0];
  const penSysSnap = penyusutanFormulas[0];
  const penNeighborSysSnap = neighborPenyusutanFormulas[0];

  const formulaCriteria = parseSumifsCriteriaFromFormula(
    varSysSnap?.formula || ''
  );
  const formulaFindings: FormulaAuditFinding[] = [];

  if (varItem && varSysSnap) {
    if (varSysSnap.errorType) {
      formulaFindings.push({
        severity: 'error',
        sheet: 'VARIANCE',
        title: `Error rumus di ${varSysSnap.a1}: ${varSysSnap.errorType}`,
        detail: `Sel System Variance menampilkan error ${varSysSnap.errorType}. Periksa referensi sel di dalam rumus.`,
      });
    } else if (!varSysSnap.isFormula) {
      formulaFindings.push({
        severity: 'error',
        sheet: 'VARIANCE',
        title: `Sel System (${varSysSnap.a1}) bukan rumus`,
        detail: `Sel berisi nilai manual "${varSysSnap.formula || '-'}" (seharusnya rumus SUMIFS). Ini membuat angka tidak ikut ter-update otomatis.`,
      });
    } else {
      // Check wrong quoted dates inside SUMIFS
      if (formulaCriteria.quotedDates.length > 0) {
        const wrongDates = formulaCriteria.quotedDates.filter(
          (d) => d.trim() !== String(day)
        );
        if (wrongDates.length > 0) {
          formulaFindings.push({
            severity: 'error',
            sheet: 'VARIANCE',
            title: `Tanggal di rumus tidak cocok (Tgl ${day})`,
            detail: `Rumus di ${varSysSnap.a1} mencari tanggal "${wrongDates.join('", "')}", bukan "${day}". Data tanggal ${day} tidak akan ketarik.`,
          });
        }
      }

      // Check Daily - SO reference row & column
      if (formulaCriteria.dailySoRefs.length > 0 && dailySoItem) {
        for (const ref of formulaCriteria.dailySoRefs) {
          const rm = ref.match(/^([A-Z]+)(\d+)$/);
          if (!rm) continue;
          const refRow = Number(rm[2]);
          const refCol = letterToColIndex(rm[1]);
          if (refRow !== dailySoItem.row) {
            formulaFindings.push({
              severity: 'warning',
              sheet: 'VARIANCE',
              title: `Referensi baris Daily - SO perlu dicek (${ref})`,
              detail: `Rumus merujuk ke baris ${refRow} di 'Daily - SO', sedangkan item '${dailySoItem.item}' ditemukan di baris ${dailySoItem.row}.`,
            });
          }
          if (prevDay > 0) {
            // Daily - SO columns start around K (index 10) with 3 cols per day (Utuh, Potong, Total)
            const expectedUtuhCol = 10 + (prevDay - 1) * 3;
            const refDayGuess = Math.floor((refCol - 10) / 3) + 1;
            if (refCol >= 10 && Math.abs(refCol - expectedUtuhCol) > 2) {
              formulaFindings.push({
                severity: 'warning',
                sheet: 'VARIANCE',
                title: `Kolom stok awal (${ref}) mungkin bukan Tgl ${prevDay}`,
                detail: `Referensi '${ref}' mengarah ke sekitar Tgl ${refDayGuess} di 'Daily - SO' (stok awal normalnya H-1 / Tgl ${prevDay}).`,
              });
            }
          }
        }
      }

      // Compare structure against neighbor day formula
      if (
        varNeighborSysSnap?.isFormula &&
        neighborDayVariance !== undefined
      ) {
        const sCurr = normalizeStructure(varSysSnap.formula, day);
        const sPrev = normalizeStructure(
          varNeighborSysSnap.formula,
          neighborDayVariance
        );
        if (sCurr !== sPrev) {
          formulaFindings.push({
            severity: 'warning',
            sheet: 'VARIANCE',
            title: `Struktur rumus berbeda dari Tgl ${neighborDayVariance}`,
            detail: `Pola rumus System di ${varSysSnap.a1} berbeda dengan ${varNeighborSysSnap.a1} (Tgl ${neighborDayVariance}). Periksa apakah ada komponen SUMIFS yang hilang/tertulis beda.`,
          });
        }
      }
    }

    // Check Actual, Selisih, % cells for errors or hardcoded overrides
    varianceFormulas.slice(1, 4).forEach((snap) => {
      if (snap.errorType) {
        formulaFindings.push({
          severity: 'error',
          sheet: 'VARIANCE',
          title: `Error rumus ${snap.label} (${snap.a1}): ${snap.errorType}`,
          detail: `Sel ${snap.label} di Variance - Usage menampilkan ${snap.errorType}.`,
        });
      } else if (!snap.isFormula && snap.formula.trim() !== '') {
        formulaFindings.push({
          severity: 'warning',
          sheet: 'VARIANCE',
          title: `Sel ${snap.label} (${snap.a1}) berisi nilai manual`,
          detail: `Isi sel: "${snap.formula}". Biasanya kolom ${snap.label} berupa rumus.`,
        });
      }
    });
  }

  if (penItem && penSysSnap) {
    if (penSysSnap.errorType) {
      formulaFindings.push({
        severity: 'error',
        sheet: 'PENYUSUTAN',
        title: `Error rumus Penyusutan (${penSysSnap.a1}): ${penSysSnap.errorType}`,
        detail: `Sel System Penyusutan menampilkan error ${penSysSnap.errorType}.`,
      });
    } else if (!penSysSnap.isFormula && penSysSnap.formula.trim() !== '') {
      formulaFindings.push({
        severity: 'warning',
        sheet: 'PENYUSUTAN',
        title: `Sel System Penyusutan (${penSysSnap.a1}) bukan rumus`,
        detail: `Sel berisi nilai manual "${penSysSnap.formula}".`,
      });
    } else if (
      penNeighborSysSnap?.isFormula &&
      neighborDayPenyusutan !== undefined
    ) {
      const sCurr = normalizeStructure(penSysSnap.formula, day);
      const sPrev = normalizeStructure(
        penNeighborSysSnap.formula,
        neighborDayPenyusutan
      );
      if (sCurr !== sPrev) {
        formulaFindings.push({
          severity: 'warning',
          sheet: 'PENYUSUTAN',
          title: `Rumus Penyusutan berbeda dari Tgl ${neighborDayPenyusutan}`,
          detail: `Struktur rumus di ${penSysSnap.a1} tidak sama dengan ${penNeighborSysSnap.a1} (Tgl ${neighborDayPenyusutan}).`,
        });
      }
    }

    penyusutanFormulas.slice(1, 4).forEach((snap) => {
      if (snap.errorType) {
        formulaFindings.push({
          severity: 'error',
          sheet: 'PENYUSUTAN',
          title: `Error rumus ${snap.label} Penyusutan (${snap.a1})`,
          detail: `Sel menampilkan ${snap.errorType}.`,
        });
      }
    });
  }

  // Exact match criteria (fallback to Variance item name / UOM & standard categories if formula wasn't parsed)
  const expectedNames =
    formulaCriteria.exactItemNames.length > 0
      ? formulaCriteria.exactItemNames
      : [varItem?.item || itemName];
  const expectedUoms =
    formulaCriteria.exactUoms.length > 0
      ? formulaCriteria.exactUoms
      : [varItem?.uom || dailySoItem?.uomUtuh || ''];
  const allowedWasteCats =
    formulaCriteria.allowedWasteCategories.length > 0
      ? formulaCriteria.allowedWasteCategories
      : ['Waste Buah - Sortir', 'Retur'];
  const allowedInCats =
    formulaCriteria.allowedInCategories.length > 0
      ? formulaCriteria.allowedInCategories
      : ['IN', 'Transfer IN', 'Transfer OUT'];

  const transactions: AnalystTransactionRow[] = [];
  let inQty = 0;
  let transferInQty = 0;
  let transferOutQty = 0;
  let processQty = 0;
  let wasteSortirQty = 0;
  let wasteReturQty = 0;
  let wasteOtherQty = 0;
  let unmatchedCount = 0;

  const checkMatch = (
    sheetLabel: AnalystTransactionRow['sheet'],
    dateVal: string,
    katVal: string,
    itemVal: string,
    uomVal: string
  ): { ok: boolean; reason?: string } => {
    const reasons: string[] = [];

    if (String(dateVal).trim() !== String(day)) {
      reasons.push(`Format/spasi tanggal '${dateVal}' ≠ '${day}'`);
    }

    const nameOkExact = expectedNames.some((n) => n === itemVal);
    if (!nameOkExact) {
      const nameOkCi = expectedNames.some(
        (n) => n.trim().toLowerCase() === itemVal.trim().toLowerCase()
      );
      reasons.push(
        nameOkCi
          ? `Spasi/kapital item '${itemVal}' ≠ '${expectedNames[0]}'`
          : `Nama item '${itemVal}' ≠ '${expectedNames.join(' / ')}'`
      );
    }

    const uomOkExact =
      !expectedUoms.filter(Boolean).length ||
      expectedUoms.some(
        (u) => u.trim().toLowerCase() === uomVal.trim().toLowerCase()
      );
    if (!uomOkExact) {
      reasons.push(
        `UOM '${uomVal || '-'}' ≠ '${expectedUoms.filter(Boolean).join(' / ')}'`
      );
    }

    if (sheetLabel === 'In, TITO') {
      const katOk = allowedInCats.some((k) => k === katVal);
      if (!katOk) {
        const katCi = allowedInCats.some(
          (k) => k.trim().toLowerCase() === katVal.trim().toLowerCase()
        );
        reasons.push(
          katCi
            ? `Spasi/kapital kategori '${katVal}'`
            : `Kategori '${katVal}' tidak ada di SUMIFS`
        );
      }
    } else if (sheetLabel === 'Waste - Management') {
      const katOk = allowedWasteCats.some(
        (k) => k.trim().toLowerCase() === katVal.trim().toLowerCase()
      );
      if (!katOk) {
        reasons.push(
          `Kategori '${katVal}' tidak ikut dipotong rumus (${allowedWasteCats.join(' / ')})`
        );
      }
    }

    return {
      ok: reasons.length === 0,
      reason: reasons.length > 0 ? reasons.join('; ') : undefined,
    };
  };

  // Scan In, TITO on target day
  for (const g of intito.groups || []) {
    for (const it of g.items) {
      if (!dayMatches(it.date || g.date, day)) continue;
      if (!itemMatchesRough(it.item, cleanTarget)) continue;

      const q = parseQtyNum(it.qty);
      const kat = String(it.kategori || g.kategori || '').trim();
      const uom = String(it.uom || '').trim();
      const match = checkMatch('In, TITO', it.date || g.date, kat, it.item, uom);

      if (match.ok) {
        if (/^IN$/i.test(kat)) inQty += q;
        else if (/TRANSFER\s*IN/i.test(kat)) transferInQty += q;
        else if (/TRANSFER\s*OUT/i.test(kat)) transferOutQty += q;
      } else {
        unmatchedCount++;
      }

      transactions.push({
        sheet: 'In, TITO',
        row: it.row,
        date: String(it.date || g.date),
        kategori: kat,
        store: String(it.store || g.store || ''),
        item: it.item,
        uom,
        qty: q,
        qtyRaw: String(it.qty ?? ''),
        status: it.status,
        remark: it.comment || g.remark || '',
        matchedByFormula: match.ok,
        mismatchReason: match.reason,
      });
    }
  }

  // Scan Process - Management on target day
  for (const g of processTab.groups || []) {
    for (const it of g.items) {
      if (!dayMatches(it.date || g.date, day)) continue;
      if (!itemMatchesRough(it.item, cleanTarget)) continue;

      const qIn = parseQtyNum(it.qtyIn);
      const uIn = String(it.uomIn || '').trim();
      const kat = String(it.kategori || g.kategori || '').trim();
      const match = checkMatch(
        'Process - Management',
        it.date || g.date,
        kat,
        it.item,
        uIn
      );

      if (match.ok) processQty += qIn;
      else unmatchedCount++;

      transactions.push({
        sheet: 'Process - Management',
        row: it.row,
        date: String(it.date || g.date),
        kategori: kat,
        store: '',
        item: it.item,
        uom: uIn,
        qty: qIn,
        qtyRaw: String(it.qtyIn ?? ''),
        uomOut: String(it.uomOut || ''),
        qtyOut: String(it.qtyOut ?? ''),
        status: it.status,
        remark: it.comment || '',
        matchedByFormula: match.ok,
        mismatchReason: match.reason,
      });
    }
  }

  // Scan Waste - Management on target day
  for (const g of waste.groups || []) {
    for (const it of g.items) {
      if (!dayMatches(it.date || g.date, day)) continue;
      if (!itemMatchesRough(it.item, cleanTarget)) continue;

      const q = parseQtyNum(it.qty);
      const kat = String(it.kategori || g.kategori || '').trim();
      const uom = String(it.uom || '').trim();
      const match = checkMatch(
        'Waste - Management',
        it.date || g.date,
        kat,
        it.item,
        uom
      );

      if (match.ok) {
        if (/RETUR/i.test(kat)) wasteReturQty += q;
        else wasteSortirQty += q;
      } else {
        wasteOtherQty += q;
        unmatchedCount++;
      }

      transactions.push({
        sheet: 'Waste - Management',
        row: it.row,
        date: String(it.date || g.date),
        kategori: kat,
        store: '',
        item: it.item,
        uom,
        qty: q,
        qtyRaw: String(it.qty ?? ''),
        status: it.status,
        remark: [g.remark, g.info, it.comment].filter(Boolean).join(' · '),
        matchedByFormula: match.ok,
        mismatchReason: match.reason,
      });
    }
  }

  const prevCell = prevDay > 0 ? dailySoItem?.days[prevDay] : undefined;
  const currCell = dailySoItem?.days[day];

  const isPotongItem = /\(potong\)|daging|peras/i.test(varItem?.item || itemName);
  const prevStock = prevCell
    ? isPotongItem
      ? prevCell.potong
      : prevCell.utuh
    : null;

  const computedSys =
    prevStock !== null
      ? prevStock +
        inQty +
        transferInQty -
        (transferOutQty + processQty + wasteSortirQty + wasteReturQty)
      : null;

  const sheetSysDiff =
    computedSys !== null && varCell?.sys !== undefined
      ? varCell.sys - computedSys
      : null;

  // Also add info finding if computedSys differs materially from sheet sys
  if (sheetSysDiff !== null && Math.abs(sheetSysDiff) > 0.05) {
    formulaFindings.push({
      severity: 'error',
      sheet: 'VARIANCE',
      title: `Selisih System sheet vs hitung ulang: ${sheetSysDiff > 0 ? '+' : ''}${sheetSysDiff.toFixed(2)}`,
      detail: `Hitung ulang SUMIFS = ${computedSys?.toFixed(2)}, tetapi nilai System di sheet = ${varCell?.sys?.toFixed(2)}. Kemungkinan ada spasi/typo/format angka/baris nyangkut atau rumus tidak lengkap.`,
    });
  }

  if (unmatchedCount > 0) {
    formulaFindings.push({
      severity: 'warning',
      sheet: 'VARIANCE',
      title: `${unmatchedCount} baris transaksi tidak tertangkap kriteria SUMIFS`,
      detail: `Ada baris di In/Process/Waste yang namanya mirip '${itemName}' pada Tgl ${day}, namun kategori, UOM, spasi nama, atau format tanggalnya tidak cocok dengan syarat rumus.`,
    });
  }

  // Helpful note if UOM differs between Daily SO and transactions
  const uomNormSet = new Set(
    transactions
      .map((t) => simplifyUOMCAR(t.uom))
      .filter(Boolean)
  );
  if (uomNormSet.size > 1) {
    formulaFindings.push({
      severity: 'warning',
      sheet: 'VARIANCE',
      title: 'Ditemukan UOM berbeda antar transaksi',
      detail: `Transaksi item ini pada Tgl ${day} memakai lebih dari 1 UOM (${Array.from(uomNormSet).join(', ')}). SUMIFS hanya menjumlahkan 1 UOM sesuai rumus.`,
    });
  }

  return {
    storeName,
    itemName: varItem?.item || penItem?.item || dailySoItem?.item || itemName,
    cleanItemName: cleanTarget,
    uom: varItem?.uom || penItem?.uom || dailySoItem?.uomUtuh || '',
    day,
    prevDay,
    formulaLoaded,
    formulaError,
    formulaCriteria,
    dailySoPrev: {
      found: Boolean(prevCell),
      row: dailySoItem?.row,
      utuh: prevCell?.utuh ?? 0,
      potong: prevCell?.potong ?? 0,
      uomUtuh: dailySoItem?.uomUtuh || '',
      uomPotong: dailySoItem?.uomPotong || '',
      utuhNote: prevCell?.utuhNote,
      potongNote: prevCell?.potongNote,
    },
    dailySoCurr: {
      found: Boolean(currCell),
      row: dailySoItem?.row,
      utuh: currCell?.utuh ?? 0,
      potong: currCell?.potong ?? 0,
      uomUtuh: dailySoItem?.uomUtuh || '',
      uomPotong: dailySoItem?.uomPotong || '',
      utuhNote: currCell?.utuhNote,
      potongNote: currCell?.potongNote,
    },
    varianceSummary: {
      found: Boolean(varItem && varCell),
      row: varItem?.row,
      category: varItem?.category,
      uom: varItem?.uom,
      sys: varCell?.sys ?? 0,
      act: varCell?.act ?? 0,
      qty: varCell?.qty ?? 0,
      pct: varCell?.pct ?? null,
      lamp: varCell?.lamp,
      note: varCell?.note,
      adjustedByCc: varCell?.adjustedByCc,
    },
    penyusutanSummary: {
      found: Boolean(penItem && penCell),
      row: penItem?.row,
      category: penItem?.category,
      uom: penItem?.uom,
      sys: penCell?.sys ?? 0,
      act: penCell?.act ?? 0,
      qty: penCell?.qty ?? 0,
      pct: penCell?.pct ?? null,
      lamp: penCell?.lamp,
      note: penCell?.note,
      adjustedByCc: penCell?.adjustedByCc,
    },
    totals: {
      inQty,
      transferInQty,
      transferOutQty,
      processQty,
      wasteSortirQty,
      wasteReturQty,
      wasteOtherQty,
      computedSys,
      sheetSysDiff,
      unmatchedCount,
    },
    transactions,
    varianceFormulas,
    neighborVarianceFormulas,
    neighborDayVariance,
    penyusutanFormulas,
    neighborPenyusutanFormulas,
    neighborDayPenyusutan,
    formulaFindings,
  };
}

export async function runAutoStoreAnalysis(payload: {
  storeName: string;
  itemName: string;
  day: number;
  year: string;
  month: number;
  question: string;
  screenshotBase64?: string;
  screenshotMimeType?: string;
  reconciliation: AnalystReconciliationSnapshot;
}): Promise<{ success: boolean; result?: AiAnalystResult; error?: string }> {
  const res = await fetch('/api/analyst/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as {
    success: boolean;
    result?: AiAnalystResult;
    error?: string;
  };
  if (!res.ok && !data.error) {
    return { success: false, error: `HTTP ${res.status}` };
  }
  return data;
}

export async function extractScreenshotHints(payload: {
  screenshotBase64: string;
  screenshotMimeType: string;
  availableItems: string[];
}): Promise<{
  success: boolean;
  hints?: {
    storeMentioned?: string;
    matchedItem?: string;
    itemMentioned?: string;
    day?: number | null;
    complaintSummary?: string;
    calculatorText?: string;
  };
  error?: string;
}> {
  const res = await fetch('/api/analyst/extract-screenshot', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as {
    success: boolean;
    hints?: {
      storeMentioned?: string;
      matchedItem?: string;
      itemMentioned?: string;
      day?: number | null;
      complaintSummary?: string;
      calculatorText?: string;
    };
    error?: string;
  };
  if (!res.ok && !data.error) {
    return { success: false, error: `HTTP ${res.status}` };
  }
  return data;
}
