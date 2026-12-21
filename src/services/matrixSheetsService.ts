import type {
  MatrixAnomaly,
  MatrixDayCell,
  MatrixItem,
  MatrixTabData,
} from '../types/mcu';
import { fetchWorkspaceJson } from './config';
import { cleanItemNameCAR } from './dailySoService';
import {
  isRedHighlightHex,
  type SheetDataModel,
  type WorkbookModel,
} from './sheetReader';

/* ============================================================================
   1. CONFIG & HELPERS DARI CAR (Config.gs & Helpers.gs)
   ============================================================================ */

interface ItemMetaEntry {
  pack: number;
  portion: number[];
  tol: number;
  processed: boolean;
}

const ITEM_META: Record<string, ItemMetaEntry> = {
  'pisang frozen': { pack: 40, portion: [10], tol: 2, processed: false },
  'roti sari roti': { pack: 17, portion: [2], tol: 1, processed: false },
  'otak otak': { pack: 10, portion: [8, 4], tol: 1, processed: false },
  singkong: { pack: 700, portion: [175, 87.5], tol: 15, processed: false },
  cireng: { pack: 20, portion: [8, 4], tol: 2, processed: false },
  'kentang goreng': { pack: 2000, portion: [200], tol: 25, processed: false },
  'combro pedas': { pack: 10, portion: [5, 1], tol: 1, processed: false },
  'sosis solo': { pack: 6, portion: [3, 1], tol: 1, processed: false },
  'risol mayo': { pack: 10, portion: [3, 1], tol: 1, processed: false },
  'kulit kebab 22cm': { pack: 20, portion: [1], tol: 1, processed: false },
  pempek: { pack: 10, portion: [5, 4, 3, 1], tol: 1, processed: false },
  kurma: { pack: 500, portion: [1], tol: 10, processed: true },
  'air kelapa': { pack: 1000, portion: [60], tol: 50, processed: false },
  'daging kelapa': { pack: 0.5, portion: [0.05], tol: 0.05, processed: false },
  bakmie: { pack: 10, portion: [1], tol: 1, processed: false },
  bakso: { pack: 50, portion: [5, 2], tol: 2, processed: false },
  'tahu walik': { pack: 18, portion: [9, 6, 3], tol: 1, processed: false },
};

interface PriceInfo {
  origName: string;
  price: number;
  uom: string;
  rawUom: string;
}

export function formatRupiah(num: number): string {
  if (!Number.isFinite(num)) return 'Rp 0';
  const rounded = Math.round(num);
  const sign = rounded < 0 ? '-' : '';
  const absStr = Math.abs(rounded)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}Rp ${absStr}`;
}

function simplifyUomVariance(u: string): string {
  if (!u) return '';
  const s = String(u).toLowerCase().trim();
  if (s === 'ball') return 'bal';
  if (s === 'botol') return 'btl';
  if (s === 'kaleng' || s === 'klg') return 'klg';
  if (s === 'gr' || s === 'gram') return 'gram';
  if (s === 'ltr' || s === 'liter') return 'liter';
  return s;
}

function toNumOrNull(val: string | number | undefined): number | null {
  if (val === '' || val === null || val === undefined) return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const cleaned = String(val)
    .replace(/[\u00A0\s]/g, '')
    .replace(/,/g, '.');
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function toPercentPointsOrNull(
  disp: string | undefined,
  raw: string | number | undefined
): number | null {
  const s = String(disp ?? '').trim();
  if (s && s.includes('%')) {
    const n = toNumOrNull(s.replace(/%/g, ''));
    if (n !== null) return n;
  }
  const rawNum = toNumOrNull(raw);
  if (rawNum !== null) {
    return rawNum * 100;
  }
  if (s) {
    const n = toNumOrNull(s.replace(/%/g, ''));
    if (n !== null) return n;
  }
  return null;
}

function getDayNumberLocal(val: string | number | undefined): string {
  if (val === null || val === undefined || val === '') return '';
  if (typeof val === 'number') return String(Math.round(val));
  const str = String(val).trim();
  const slashIdx = str.indexOf('/');
  if (slashIdx > -1) {
    return str.slice(0, slashIdx).replace(/^0+/, '').trim();
  }
  const match = str.match(/\b\d{1,2}\b/);
  if (match) return String(parseInt(match[0], 10));
  return str;
}

function findSheetFlexibleLocal(
  wb: WorkbookModel,
  exactCandidatesUpper: string[],
  containsUpper?: string
): SheetDataModel | null {
  for (const target of exactCandidatesUpper) {
    const found = wb.sheets.find(
      (s) => s.name.trim().toUpperCase() === target
    );
    if (found) return found;
  }
  if (containsUpper) {
    const partial = wb.sheets.find((s) =>
      s.name.trim().toUpperCase().includes(containsUpper)
    );
    if (partial) return partial;
  }
  return null;
}

function inspectDayHighlightAndNotes(
  sheet: SheetDataModel,
  row0: number,
  colIndices: number[],
  isRowAdjustedByCc: boolean
): {
  redCols: number[];
  isRedHighlight: boolean;
  bgHex?: string;
  adjustedByCc: boolean;
  note?: string;
} {
  const redCols: number[] = [];
  let firstRedHex: string | undefined;
  let adjustedByCc = isRowAdjustedByCc;
  const noteParts: string[] = [];

  for (const c of colIndices) {
    const hex = sheet.cellBgColors?.[`${row0}:${c}`];
    if (hex && isRedHighlightHex(hex)) {
      redCols.push(c);
      if (!firstRedHex) firstRedHex = hex;
    }

    const noteTxt =
      sheet.notes[row0]?.[c] || sheet.cellComments?.[`${row0}:${c}`]?.text || '';
    if (noteTxt) {
      noteParts.push(noteTxt);
      if (noteTxt.toUpperCase().includes('ADJUST BY CC')) {
        adjustedByCc = true;
      }
    }
  }

  return {
    redCols,
    isRedHighlight: redCols.length > 0,
    bgHex: firstRedHex,
    adjustedByCc,
    note: noteParts.length > 0 ? noteParts[0] : undefined,
  };
}

/* ============================================================================
   2. CROSS-SHEET CONTEXT (In, TITO | Waste | Process)
   ============================================================================ */

interface CrossSheetContext {
  priceMap: Record<string, PriceInfo>;
  inDetailByDayItem: Record<
    string,
    Array<{ kat: string; store: string; qty: number; status: string }>
  >;
  inDupCounter: Record<string, number>;
  wmRecords: Record<string, number>;
  pmRecords: Record<string, number>;
}

function buildCrossSheetContext(wb: WorkbookModel): CrossSheetContext {
  const priceMap: Record<string, PriceInfo> = {};
  const inDetailByDayItem: CrossSheetContext['inDetailByDayItem'] = {};
  const inDupCounter: Record<string, number> = {};
  const wmRecords: Record<string, number> = {};
  const pmRecords: Record<string, number> = {};

  const inSheet = findSheetFlexibleLocal(wb, [
    'IN, TITO',
    'IN,TITO',
    'IN TITO',
  ]);
  if (inSheet && inSheet.lastRow >= 2) {
    const vals = inSheet.values;
    const disps = inSheet.displayValues;
    for (let r = 1; r < vals.length; r++) {
      const row = vals[r] || [];
      const disp = disps[r] || [];

      // Kolom J (9), K (10), L (11): COGS Price Map
      const rawName = row[9];
      const rawPrice = row[10];
      const rawUom = row[11];
      if (rawName) {
        const priceVal = toNumOrNull(rawPrice);
        if (priceVal !== null && priceVal > 0) {
          const cleanKey = cleanItemNameCAR(String(rawName));
          if (cleanKey) {
            priceMap[cleanKey] = {
              origName: String(rawName).trim(),
              price: priceVal,
              uom: simplifyUomVariance(String(rawUom ?? '')),
              rawUom: String(rawUom ?? '').trim(),
            };
          }
        }
      }

      // Pass 1 In, TITO
      const d1 = getDayNumberLocal(disp[0] ?? row[0]);
      const k1 = String(row[1] ?? '').trim();
      const st1 = String(row[2] ?? '').trim().toUpperCase();
      const it1 = String(row[3] ?? '').trim();
      const qty1 = toNumOrNull(row[5]) ?? 0;
      const col1 = String(row[7] ?? '').trim().toUpperCase();
      if (d1 && it1) {
        const cIt1 = cleanItemNameCAR(it1);
        const dayItemKey = `${d1}-${cIt1}`;
        if (!inDetailByDayItem[dayItemKey]) inDetailByDayItem[dayItemKey] = [];
        inDetailByDayItem[dayItemKey].push({
          kat: k1,
          store: st1,
          qty: qty1,
          status: col1,
        });
        const dupKey = `${d1}-${k1.toUpperCase()}-${st1}-${cIt1}-${qty1}`;
        inDupCounter[dupKey] = (inDupCounter[dupKey] || 0) + 1;
      }
    }
  }

  const wmSheet = findSheetFlexibleLocal(wb, [
    'WASTE - MANAGEMENT',
    'WASTE MANAGEMENT',
    'WASTE',
  ]);
  if (wmSheet && wmSheet.lastRow >= 2) {
    for (let w = 1; w < wmSheet.values.length; w++) {
      const row = wmSheet.values[w] || [];
      const disp = wmSheet.displayValues[w] || [];
      const wDate = getDayNumberLocal(disp[0] ?? row[0]);
      const wItem = String(row[2] ?? '').trim();
      const wQty = toNumOrNull(row[4]) ?? 0;
      if (wDate && wItem && wQty > 0) {
        let cw = cleanItemNameCAR(wItem);
        if (cw.includes('pisang goreng')) cw = 'pisang frozen';
        else if (cw.includes('roti bakar')) cw = 'roti sari roti';
        else if (cw.includes('kebab')) cw = 'kulit kebab 22cm';
        else if (cw.includes('singkong')) cw = 'singkong';
        else if (cw.includes('cireng')) cw = 'cireng';
        else if (cw.includes('otak otak')) cw = 'otak otak';
        else if (cw.includes('kentang')) cw = 'kentang goreng';
        else if (cw.includes('combro')) cw = 'combro pedas';
        else if (cw.includes('sosis solo')) cw = 'sosis solo';
        else if (cw.includes('risol')) cw = 'risol mayo';
        else if (cw.includes('pempek')) cw = 'pempek';
        else if (cw.includes('tahu walik')) cw = 'tahu walik';
        else if (cw.includes('bakso')) cw = 'bakso';
        else if (cw.includes('mie ayam') || cw.includes('bakmie'))
          cw = 'bakmie';

        const wKey = `${wDate}-${cw}`;
        wmRecords[wKey] = (wmRecords[wKey] || 0) + wQty;
      }
    }
  }

  const pmSheet = findSheetFlexibleLocal(wb, [
    'PROCESS - MANAGEMENT',
    'PROCESS MANAGEMENT',
    'PROCESS',
  ]);
  if (pmSheet && pmSheet.lastRow >= 2) {
    for (let p = 1; p < pmSheet.values.length; p++) {
      const row = pmSheet.values[p] || [];
      const disp = pmSheet.displayValues[p] || [];
      const pmD = getDayNumberLocal(disp[0] ?? row[0]);
      const pmIt = String(row[2] ?? '').trim();
      const pmQP = toNumOrNull(row[4]) ?? 0;
      const pmQH = toNumOrNull(row[6]) ?? 0;
      if (pmD && pmIt) {
        const cpm = cleanItemNameCAR(pmIt);
        const pmKey = `${pmD}-${cpm}`;
        pmRecords[pmKey] = (pmRecords[pmKey] || 0) + (pmQH > 0 ? pmQH : pmQP);
      }
    }
  }

  return {
    priceMap,
    inDetailByDayItem,
    inDupCounter,
    wmRecords,
    pmRecords,
  };
}

function lookupItemPrice(
  itemName: string,
  category: string,
  priceMap: Record<string, PriceInfo>
): PriceInfo | null {
  const cleanBase = cleanItemNameCAR(itemName);
  if (!cleanBase) return null;
  const catUpper = String(category || '').toUpperCase().trim();

  if (catUpper === 'BUAH POTONG') {
    const potongKey = `${cleanBase} potong`;
    if (priceMap[potongKey]) return priceMap[potongKey];
  }

  if (priceMap[cleanBase]) return priceMap[cleanBase];

  const words = cleanBase.split(' ').filter(Boolean);
  for (const k of Object.keys(priceMap)) {
    if (k.startsWith(cleanBase) || cleanBase.startsWith(k)) {
      return priceMap[k];
    }
    if (words.length > 0 && words.every((w: string) => k.includes(w))) {
      return priceMap[k];
    }
  }
  return null;
}

function convertQtyToPriceUom(
  qty: number,
  fromUom: string,
  toUom: string,
  meta?: ItemMetaEntry
): { qty: number; converted: boolean } {
  const f = simplifyUomVariance(fromUom);
  const t = simplifyUomVariance(toUom);
  if (!t || f === t) return { qty, converted: false };

  if (f === 'gram' && t === 'kg') return { qty: qty / 1000, converted: true };
  if (f === 'kg' && t === 'gram') return { qty: qty * 1000, converted: true };
  if (f === 'ml' && t === 'liter') return { qty: qty / 1000, converted: true };
  if (f === 'liter' && t === 'ml') return { qty: qty * 1000, converted: true };

  const containerUoms = [
    'pack',
    'pouch',
    'btl',
    'klg',
    'dus',
    'bal',
    'galon',
    'roll',
    'drijen',
  ];
  if (meta && meta.pack > 0) {
    if (containerUoms.includes(t) && !containerUoms.includes(f)) {
      return { qty: qty / meta.pack, converted: true };
    }
    if (containerUoms.includes(f) && !containerUoms.includes(t)) {
      return { qty: qty * meta.pack, converted: true };
    }
  }
  return { qty, converted: false };
}

/* ============================================================================
   3. PARSER: PENYUSUTAN (CAR CheckVariance.gs + Highlight Merah Data Analyst)
   ============================================================================ */

export function parsePenyusutanTab(wb: WorkbookModel): MatrixTabData {
  const sheet = findSheetFlexibleLocal(wb, ['PENYUSUTAN'], 'PENYUSUT');
  if (!sheet) {
    return {
      kind: 'PENYUSUTAN',
      found: false,
      sheetName: 'Penyusutan',
      items: [],
      anomalies: [],
      categories: [],
      availableDays: [],
      redHighlightCount: 0,
      newArrivals: [],
    };
  }

  const items: MatrixItem[] = [];
  const allAnomalies: MatrixAnomaly[] = [];
  const categorySet = new Set<string>();
  const dayFoundSet = new Set<number>();
  const newArrMap: Record<string, number[]> = {};
  const newArrOrder: string[] = [];
  const EPS = 1e-9;

  let currentCategory = 'BUAH POTONG';
  let totalRedCount = 0;

  for (let i = 2; i < sheet.values.length; i++) {
    const row = sheet.values[i] || [];
    const dispRow = sheet.displayValues[i] || [];
    const rowNum = i + 1;

    const rowText = row.map((c) => String(c ?? '')).join(' ').toLowerCase();
    const isRowAdjustedByCc = rowText.includes('adjust by cc');

    const colA = String(row[0] ?? '').trim().toUpperCase();
    const rawItem = String(row[1] ?? '').trim();
    const itemUpper = rawItem.toUpperCase();
    const uom = String(dispRow[2] ?? row[2] ?? '').trim() || 'Kg';

    if (!rawItem) continue;
    if (
      colA === 'SKU' ||
      itemUpper === 'BUAH POTONG' ||
      itemUpper === 'BUAH PERAS' ||
      itemUpper === 'TOTAL' ||
      itemUpper === 'GRAND TOTAL'
    ) {
      if (itemUpper === 'BUAH POTONG' || itemUpper === 'BUAH PERAS') {
        currentCategory = itemUpper;
      }
      continue;
    }
    if (!colA) continue;

    categorySet.add(currentCategory);

    const days: Record<number, MatrixDayCell> = {};
    const itemAnomalies: MatrixAnomaly[] = [];
    let itemRedCount = 0;

    for (let day = 1; day <= 31; day++) {
      const baseCol = 4 + (day - 1) * 5;
      if (baseCol + 4 < Math.max(row.length, sheet.lastCol)) {
        dayFoundSet.add(day);
      }
      if (baseCol >= Math.max(row.length, sheet.lastCol)) continue;

      const colIndices = [
        baseCol,
        baseCol + 1,
        baseCol + 2,
        baseCol + 3,
        baseCol + 4,
      ];
      const highlight = inspectDayHighlightAndNotes(
        sheet,
        i,
        colIndices,
        isRowAdjustedByCc
      );

      const sysNum = toNumOrNull(row[baseCol]) ?? 0;
      const actNum = toNumOrNull(row[baseCol + 1]) ?? 0;
      const rawVarQty = toNumOrNull(row[baseCol + 2]);
      const varQty = rawVarQty !== null ? rawVarQty : actNum - sysNum;
      const pctNum = toPercentPointsOrNull(
        dispRow[baseCol + 3],
        row[baseCol + 3]
      );
      const lamp = String(dispRow[baseCol + 4] ?? row[baseCol + 4] ?? '').trim();

      const valRaw =
        String(dispRow[baseCol + 2] ?? '').trim() ||
        (Number.isInteger(varQty) ? String(varQty) : varQty.toFixed(2));
      const subRaw =
        pctNum !== null
          ? `${pctNum.toFixed(1)}%`
          : String(dispRow[baseCol + 3] ?? '').trim();

      if (highlight.isRedHighlight) {
        itemRedCount++;
        totalRedCount++;
      }

      days[day] = {
        day,
        colIndices,
        sys: sysNum,
        act: actNum,
        qty: varQty,
        pct: pctNum,
        lamp,
        valRaw,
        subRaw,
        sysRaw: String(dispRow[baseCol] ?? sysNum),
        actRaw: String(dispRow[baseCol + 1] ?? actNum),
        bgHex: highlight.bgHex,
        redCols: highlight.redCols,
        isRedHighlight: highlight.isRedHighlight,
        adjustedByCc: highlight.adjustedByCc,
        note: highlight.note,
      };

      if (highlight.adjustedByCc || baseCol + 4 >= row.length) continue;

      const isRedLamp = lamp.includes('🔴');
      const pctEmpty = pctNum === null;
      const pctText = !pctEmpty ? `${pctNum.toFixed(2)}%` : '-';
      const qtyPlus = varQty > EPS;
      const qtyZero = Math.abs(varQty) <= EPS;

      if (isRedLamp) {
        const pctZero = !pctEmpty && Math.abs(pctNum) <= EPS;
        if (qtyZero && (pctEmpty || pctZero)) {
          if (sysNum !== 0 || actNum !== 0) {
            if (!newArrMap[rawItem]) {
              newArrMap[rawItem] = [];
              newArrOrder.push(rawItem);
            }
            newArrMap[rawItem].push(day);
          }
          continue;
        }
        if (pctZero) continue;
        if (!pctEmpty && Math.abs(Math.abs(pctNum) - 100) <= 1e-6) continue;
      }

      const pctOver = isRedLamp && !pctEmpty && Math.abs(pctNum) > 6;
      if (!qtyPlus && !pctOver) continue;

      const issueText = qtyPlus
        ? `Surplus penyusutan +${varQty.toFixed(2)} ${uom} (${pctText}) — cek timbangan hasil potong vs utuh.`
        : `Susut melebihi batas: ${varQty.toFixed(2)} ${uom} (${pctText}).`;

      const anom: MatrixAnomaly = {
        id: `PEN:${rowNum}:${day}`,
        row: rowNum,
        sku: colA,
        category: currentCategory,
        item: rawItem,
        uom,
        date: day,
        issue: issueText,
        summary: `Sys: ${sysNum.toFixed(2)} | Act: ${actNum.toFixed(2)} (${pctText})`,
        causes: [issueText],
        sys: sysNum,
        act: actNum,
        qty: varQty,
        pct: pctNum,
        isRedHighlight: highlight.isRedHighlight,
        isCarAnomaly: true,
        recommendedKlasifikasi: 'ANOMALI DATA',
        recommendedFindingSheet: 'Penyusutan',
      };
      itemAnomalies.push(anom);
      allAnomalies.push(anom);
    }

    items.push({
      row: rowNum,
      sku: colA,
      category: currentCategory,
      item: rawItem,
      uom,
      isRowAdjustedByCc,
      days,
      anomalies: itemAnomalies,
      hasAnomaly: itemAnomalies.length > 0,
      redHighlightCount: itemRedCount,
      hasRedHighlight: itemRedCount > 0,
    });
  }

  allAnomalies.sort((a, b) => a.date - b.date || a.row - b.row);
  const availableDays = Array.from(dayFoundSet).sort((a, b) => a - b);

  return {
    kind: 'PENYUSUTAN',
    found: true,
    sheetName: sheet.name,
    sheetId: sheet.sheetId,
    items,
    anomalies: allAnomalies,
    categories: Array.from(categorySet),
    availableDays:
      availableDays.length > 0
        ? availableDays
        : Array.from({ length: 31 }, (_, idx) => idx + 1),
    redHighlightCount: totalRedCount,
    newArrivals: newArrOrder.map((item) => ({
      item,
      dates: newArrMap[item],
    })),
  };
}

/* ============================================================================
   4. PARSER: VARIANCE - USAGE (CAR CheckVariance.gs + Rupiah + Merah)
   ============================================================================ */

function varianceQualifies(
  category: string,
  cleanName: string,
  q: number,
  isRed: boolean
): boolean {
  const cat = String(category || '').toUpperCase();
  const n = cleanName || '';

  const isFruitCut =
    cat.includes('POTONG') || cat.includes('FROZEN') || cat.includes('BEKU');
  const isPeras = cat.includes('PERAS');
  const isCemilan = cat.includes('CEMILAN');
  const isNpd = cat.includes('NPD') || cat.includes('NEW PRODUCT');

  if (isFruitCut) return q > 2 || (q >= 1 && isRed);
  if (isPeras) return q > 0.5 || (q >= 0.5 && isRed);

  const byName =
    /singkong|kentang goreng|kurma|air kelapa|daging kelapa|bakmie|bakso|tahu walik/.test(
      n
    );
  if (isCemilan || isNpd || byName) {
    if (n.includes('singkong')) return q >= 87.5;
    if (n.includes('kentang goreng')) return q >= 200;
    if (n.includes('kurma')) return q >= 50 || isRed;
    if (n.includes('daging kelapa')) return q >= 0.1 || isRed;
    if (n.includes('air kelapa')) return q >= 200 || isRed;
    if (
      n.includes('bakmie') ||
      n.includes('bakso') ||
      n.includes('tahu walik')
    ) {
      return q > 0 && isRed;
    }
    if (isCemilan) return q > 0 && isRed;
  }
  return isRed;
}

export function parseVarianceTab(wb: WorkbookModel): MatrixTabData {
  const sheet = findSheetFlexibleLocal(
    wb,
    ['VARIANCE - USAGE', 'VARIANCE USAGE', 'ANALYSIS - USAGE'],
    'VARIANCE'
  );
  if (!sheet) {
    return {
      kind: 'VARIANCE',
      found: false,
      sheetName: 'Variance - Usage',
      items: [],
      anomalies: [],
      categories: [],
      availableDays: [],
      redHighlightCount: 0,
      rupiahSummary: { overuseRp: 0, underuseRp: 0 },
    };
  }

  const ctx = buildCrossSheetContext(wb);
  const items: MatrixItem[] = [];
  const allAnomalies: MatrixAnomaly[] = [];
  const categorySet = new Set<string>();
  const dayFoundSet = new Set<number>();

  let currentCategory = '';
  let totalOveruseRp = 0;
  let totalUnderuseRp = 0;
  let totalRedCount = 0;

  const knownCategories = [
    'BUAH POTONG',
    'BUAH FROZEN',
    'BUAH PERAS',
    'CEMILAN',
    'NEW PRODUCT DEVELOPMENT',
  ];

  for (let v = 2; v < sheet.values.length; v++) {
    const row = sheet.values[v] || [];
    const dispRow = sheet.displayValues[v] || [];
    const rowNum = v + 1;

    const rowTextV = row.map((c) => String(c ?? '')).join(' ').toLowerCase();
    const isRowAdjustedByCc = rowTextV.includes('adjust by cc');

    const vSku = String(row[0] ?? '').trim().toUpperCase();
    const vItem = String(row[1] ?? '').trim();
    const vItemUp = vItem.toUpperCase();
    const vUom = String(dispRow[2] ?? row[2] ?? '').trim();

    if (
      vSku === 'SKU' ||
      knownCategories.includes(vItemUp) ||
      vItemUp === 'TOTAL' ||
      vItemUp === 'GRAND TOTAL'
    ) {
      if (vSku === 'SKU' && vItemUp && vItemUp !== 'ITEM') {
        currentCategory = vItemUp;
      } else if (knownCategories.includes(vItemUp)) {
        currentCategory = vItemUp;
      }
      continue;
    }

    if (!vSku || !vItem) continue;

    const katLabel = currentCategory || 'LAINNYA';
    categorySet.add(katLabel);

    const cleanVItem = cleanItemNameCAR(vItem);
    const meta = ITEM_META[cleanVItem] || {
      pack: 1,
      portion: [],
      tol: 0.1,
      processed: true,
    };
    const priceInfo = lookupItemPrice(vItem, katLabel, ctx.priceMap);

    // Pre-kalkulasi selisih harian untuk carryover H-1
    const dailySel: Record<number, number> = {};
    for (let dayIdx = 1; dayIdx <= 31; dayIdx++) {
      const colCheck = 4 + (dayIdx - 1) * 5;
      if (colCheck + 1 < row.length) {
        const sVal = toNumOrNull(row[colCheck]) ?? 0;
        const aVal = toNumOrNull(row[colCheck + 1]) ?? 0;
        dailySel[dayIdx] = sVal - aVal;
      }
    }

    const days: Record<number, MatrixDayCell> = {};
    const itemAnomalies: MatrixAnomaly[] = [];
    let itemRedCount = 0;

    for (let day = 1; day <= 31; day++) {
      const baseVCol = 4 + (day - 1) * 5;
      if (baseVCol + 4 < Math.max(row.length, sheet.lastCol)) {
        dayFoundSet.add(day);
      }
      if (baseVCol >= Math.max(row.length, sheet.lastCol)) continue;

      const colIndices = [
        baseVCol,
        baseVCol + 1,
        baseVCol + 2,
        baseVCol + 3,
        baseVCol + 4,
      ];
      const highlight = inspectDayHighlightAndNotes(
        sheet,
        v,
        colIndices,
        isRowAdjustedByCc
      );

      const sys = toNumOrNull(row[baseVCol]) ?? 0;
      const act = toNumOrNull(row[baseVCol + 1]) ?? 0;
      const sheetQty = toNumOrNull(row[baseVCol + 2]);
      const pctNum = toPercentPointsOrNull(
        dispRow[baseVCol + 3],
        row[baseVCol + 3]
      );
      const lamp = String(dispRow[baseVCol + 4] ?? row[baseVCol + 4] ?? '').trim();

      const sel = sys - act;
      const absSel = Math.abs(sel);
      const displayQty = sheetQty !== null ? sheetQty : sel;
      const valRaw =
        String(dispRow[baseVCol + 2] ?? '').trim() ||
        (Number.isInteger(displayQty)
          ? String(displayQty)
          : displayQty.toFixed(2));
      const subRaw =
        pctNum !== null
          ? `${pctNum.toFixed(1)}%`
          : String(dispRow[baseVCol + 3] ?? '').trim();

      if (highlight.isRedHighlight) {
        itemRedCount++;
        totalRedCount++;
      }

      days[day] = {
        day,
        colIndices,
        sys,
        act,
        qty: displayQty,
        pct: pctNum,
        lamp,
        valRaw,
        subRaw,
        sysRaw: String(dispRow[baseVCol] ?? sys),
        actRaw: String(dispRow[baseVCol + 1] ?? act),
        bgHex: highlight.bgHex,
        redCols: highlight.redCols,
        isRedHighlight: highlight.isRedHighlight,
        adjustedByCc: highlight.adjustedByCc,
        note: highlight.note,
      };

      if (highlight.adjustedByCc || baseVCol + 4 >= row.length) continue;

      const isRedLamp = lamp.includes('🔴');
      if (
        !varianceQualifies(
          katLabel,
          cleanVItem,
          Math.round(absSel * 1e6) / 1e6,
          isRedLamp
        )
      ) {
        continue;
      }

      const arahLabel = sel < 0 ? 'LEBIH PAKAI' : 'KURANG PAKAI';
      let equivNote = '';
      const packSz = meta.pack;
      const tol = meta.tol;
      const nPacks = packSz > 1 ? Math.round(absSel / packSz) : 0;
      const isPackMultiple =
        packSz > 1 &&
        nPacks >= 1 &&
        Math.abs(absSel - nPacks * packSz) <= tol;

      if (isPackMultiple) {
        equivNote = ` (≈ ${nPacks} Pack)`;
      } else if (meta.portion.length > 0) {
        for (const pSz of meta.portion) {
          if (pSz > 1 && absSel >= pSz && Math.abs(absSel % pSz) <= tol / 2) {
            const nPorsi = Math.round(absSel / pSz);
            equivNote = ` (≈ ${nPorsi} Porsi)`;
            break;
          }
        }
      }

      let itemLossRp = 0;
      let priceNote = 'Harga COGS tidak ditemukan di In, TITO';
      if (priceInfo) {
        const conv = convertQtyToPriceUom(absSel, vUom, priceInfo.uom, meta);
        itemLossRp = Math.round(conv.qty * priceInfo.price);
        if (sel < 0) totalOveruseRp += itemLossRp;
        else totalUnderuseRp += itemLossRp;

        priceNote = conv.converted
          ? `${conv.qty.toFixed(2)} ${priceInfo.rawUom} × ${formatRupiah(priceInfo.price)}`
          : `@ ${formatRupiah(priceInfo.price)}/${priceInfo.rawUom}`;
      }

      const causes: string[] = [];
      const dItemKey = `${day}-${cleanVItem}`;
      const prevItemKey = `${day - 1}-${cleanVItem}`;
      const inTodayList = ctx.inDetailByDayItem[dItemKey] || [];
      const inPrevList = ctx.inDetailByDayItem[prevItemKey] || [];
      const wmQty = ctx.wmRecords[dItemKey] || 0;
      const pmQty = ctx.pmRecords[dItemKey] || 0;

      let isDupIn = false;
      for (const rec of inTodayList) {
        const dupKeyPrefix = `${day}-${rec.kat.toUpperCase()}-`;
        for (const k of Object.keys(ctx.inDupCounter)) {
          if (
            k.startsWith(dupKeyPrefix) &&
            k.includes(`-${cleanVItem}-`) &&
            ctx.inDupCounter[k] > 1
          ) {
            isDupIn = true;
            break;
          }
        }
        if (isDupIn) break;
      }
      if (isDupIn) {
        causes.push('[In, TITO] Terdeteksi DOUBLE INPUT pada tanggal ini');
      }

      if (
        day > 1 &&
        dailySel[day - 1] !== undefined &&
        dailySel[day - 1] * sel < 0 &&
        Math.abs(dailySel[day - 1]) > 0.01
      ) {
        const prevArah = dailySel[day - 1] < 0 ? 'Lebih Pakai' : 'Kurang Pakai';
        causes.push(
          `[Daily SO] Efek Carryover: Tgl ${day - 1} tercatat ${prevArah} ${Math.abs(dailySel[day - 1]).toFixed(2)} ${vUom} (indikasi salah input stok akhir H-1)`
        );
      }

      if (isPackMultiple) {
        if (sel > 0) {
          if (inTodayList.length > 0 || inPrevList.length > 0) {
            causes.push(
              `[In, TITO / SO] Cek double input IN (${nPacks} Pack) atau stok Utuh Daily SO kelebihan ${nPacks} Pack`
            );
          } else {
            causes.push(
              `[Daily SO] Stok Utuh kemungkinan kelebihan ${nPacks} Pack (atau stok kemarin kurang ${nPacks} Pack)`
            );
          }
        } else {
          causes.push(
            `[In, TITO / SO] Kemungkinan belum input IN/TI (${nPacks} Pack), Transfer OUT (${nPacks} Pack) belum dicatat, atau stok Utuh Daily SO kurang ${nPacks} Pack`
          );
        }
      } else if (sel < 0) {
        if (meta.processed && pmQty === 0) {
          causes.push(
            '[Process Mgmt] Belum ada input hasil proses pada tgl ini (cek hasil proses atau stok Potong di Daily SO)'
          );
        } else if (wmQty === 0) {
          causes.push(
            '[Waste Mgmt] Waste belum terinput (produk gagal/gosong/tester) atau salah hitung stok Potong/Open di Daily SO'
          );
        } else {
          causes.push(
            `[Waste / SO] Waste tercatat (${wmQty} ${vUom}), namun masih selisih — cek stok Potong/Open di Daily SO`
          );
        }
      } else if (meta.processed && pmQty > 0) {
        causes.push(
          '[Process Mgmt] Cek kelebihan input hasil timbangan proses atau stok Potong Daily SO kelebihan'
        );
      } else {
        causes.push(
          '[Daily SO] Cek stok Potong/Open di Daily SO (terinput lebih besar dari fisik aktual)'
        );
      }

      const pctStr = pctNum !== null ? `${pctNum.toFixed(1)}%` : '-';
      const anom: MatrixAnomaly = {
        id: `VAR:${rowNum}:${day}`,
        row: rowNum,
        sku: vSku,
        category: katLabel,
        item: vItem,
        uom: vUom,
        date: day,
        issue: `${arahLabel} ${absSel.toFixed(2)} ${vUom}${equivNote} — Sys: ${sys.toFixed(2)} | Act: ${act.toFixed(2)} (${pctStr})`,
        summary: `${arahLabel} ${absSel.toFixed(2)} ${vUom}${equivNote}`,
        causes,
        sys,
        act,
        qty: displayQty,
        pct: pctNum,
        lossRp: itemLossRp,
        isOveruse: sel < 0,
        equivNote,
        priceNote,
        isRedHighlight: highlight.isRedHighlight,
        isCarAnomaly: true,
        recommendedKlasifikasi: 'DATA VARIANCE ±',
        recommendedFindingSheet: 'Analysis - Usage',
      };
      itemAnomalies.push(anom);
      allAnomalies.push(anom);
    }

    items.push({
      row: rowNum,
      sku: vSku,
      category: katLabel,
      item: vItem,
      uom: vUom,
      isRowAdjustedByCc,
      days,
      anomalies: itemAnomalies,
      hasAnomaly: itemAnomalies.length > 0,
      redHighlightCount: itemRedCount,
      hasRedHighlight: itemRedCount > 0,
    });
  }

  allAnomalies.sort((a, b) => a.date - b.date || a.row - b.row);
  const availableDays = Array.from(dayFoundSet).sort((a, b) => a - b);

  return {
    kind: 'VARIANCE',
    found: true,
    sheetName: sheet.name,
    sheetId: sheet.sheetId,
    items,
    anomalies: allAnomalies,
    categories: Array.from(categorySet),
    availableDays:
      availableDays.length > 0
        ? availableDays
        : Array.from({ length: 31 }, (_, idx) => idx + 1),
    redHighlightCount: totalRedCount,
    rupiahSummary: {
      overuseRp: totalOveruseRp,
      underuseRp: totalUnderuseRp,
    },
  };
}

/* ============================================================================
   5. PARSER: SOLD ITEM (DINAMIS MERGE/HEADER + HIGHLIGHT MERAH)
   ============================================================================ */

function extractHeaderDayNum(raw: string): number | null {
  const s = String(raw ?? '').trim().toUpperCase();
  if (!s) return null;
  if (/TOTAL|SUM|AVG|RATA|GRAND|SKU|ITEM|MENU|UOM|SATUAN|HARGA|PRICE|KAT/.test(s)) {
    return null;
  }
  const pure = s.match(/^0?([1-9]|[12]\d|3[01])$/);
  if (pure) return parseInt(pure[1], 10);

  const tgl = s.match(/^(?:TGL|TANGGAL|HARI|DAY)\s*[:.]?\s*0?([1-9]|[12]\d|3[01])$/);
  if (tgl) return parseInt(tgl[1], 10);

  const dmy = s.match(/^0?([1-9]|[12]\d|3[01])[/\-\s](?:\d{1,2}|JAN|FEB|MAR|APR|MEI|MAY|JUN|JUL|AGU|AUG|SEP|OKT|OCT|NOV|DES|DEC)/);
  if (dmy) return parseInt(dmy[1], 10);

  return null;
}

export function parseSoldItemTab(wb: WorkbookModel): MatrixTabData {
  const sheet = findSheetFlexibleLocal(
    wb,
    [
      'SOLD ITEM',
      'SOLD ITEMS',
      'SOLD - ITEM',
      'SOLD - ITEMS',
      'DAILY SOLD ITEM',
      'DAILY - SOLD ITEM',
      'SALES ITEM',
    ],
    'SOLD'
  );
  if (!sheet || sheet.lastRow < 2) {
    return {
      kind: 'SOLD_ITEM',
      found: false,
      sheetName: 'Sold Item',
      items: [],
      anomalies: [],
      categories: [],
      availableDays: [],
      redHighlightCount: 0,
    };
  }

  const maxHeaderScan = Math.min(6, sheet.values.length);
  let headerStartRow = 0;
  let skuCol = -1;
  let katCol = -1;
  let itemCol = -1;
  let uomCol = -1;

  for (let r = 0; r < maxHeaderScan; r++) {
    const rowUp = (sheet.displayValues[r] || sheet.values[r] || []).map((c) =>
      String(c ?? '').trim().toUpperCase()
    );
    const foundItemIdx = rowUp.findIndex(
      (h) =>
        h === 'ITEM' ||
        h === 'MENU' ||
        h === 'NAMA ITEM' ||
        h === 'NAMA MENU' ||
        h === 'PRODUCT' ||
        h === 'PRODUK' ||
        h.includes('ITEM NAME') ||
        h.includes('MENU NAME')
    );
    if (foundItemIdx > -1) {
      headerStartRow = r;
      itemCol = foundItemIdx;
      rowUp.forEach((h, idx) => {
        if (skuCol === -1 && (h === 'SKU' || h === 'KODE' || h.includes('PLU'))) {
          skuCol = idx;
        } else if (katCol === -1 && (h.includes('KATEGORI') || h.includes('CATEGORY'))) {
          katCol = idx;
        } else if (uomCol === -1 && (h === 'UOM' || h === 'SATUAN')) {
          uomCol = idx;
        }
      });
      break;
    }
  }

  // Clone header rows (up to 3 rows from headerStartRow) and propagate horizontal merges
  const headerDepth = Math.min(3, sheet.values.length - headerStartRow);
  const headerGrid: string[][] = [];
  for (let r = 0; r < headerDepth; r++) {
    const src =
      sheet.displayValues[headerStartRow + r] ||
      sheet.values[headerStartRow + r] ||
      [];
    headerGrid.push(src.map((c) => String(c ?? '').trim()));
  }
  for (const mr of sheet.merges) {
    const r0 = mr.startRow - 1;
    const r1 = mr.endRow - 1;
    if (r1 < headerStartRow || r0 >= headerStartRow + headerDepth) continue;
    const topR = Math.max(r0, headerStartRow) - headerStartRow;
    const topC = mr.startCol - 1;
    const topVal = headerGrid[topR]?.[topC] ?? '';
    for (let r = Math.max(r0, headerStartRow); r <= Math.min(r1, headerStartRow + headerDepth - 1); r++) {
      const hr = r - headerStartRow;
      for (let c = mr.startCol - 1; c <= mr.endCol - 1; c++) {
        if (headerGrid[hr] && c >= 0) {
          headerGrid[hr][c] = topVal;
        }
      }
    }
  }

  if (skuCol === -1 && itemCol === -1) {
    // Fallback struktur standar (A: SKU, B: ITEM, C: UOM)
    skuCol = 0;
    itemCol = 1;
    uomCol = 2;
  } else if (itemCol === -1) {
    itemCol = skuCol === 0 ? 1 : 0;
  }

  const firstPossibleDayCol =
    Math.max(itemCol, uomCol, katCol, skuCol) + 1;
  const dayColGroups: Record<number, number[]> = {};
  let maxHeaderRowUsed = headerStartRow;

  for (let c = firstPossibleDayCol; c < sheet.lastCol; c++) {
    let matchedDay: number | null = null;
    for (let hr = 0; hr < headerDepth; hr++) {
      const cand = extractHeaderDayNum(headerGrid[hr]?.[c] || '');
      if (cand !== null) {
        matchedDay = cand;
        if (headerStartRow + hr > maxHeaderRowUsed) {
          maxHeaderRowUsed = headerStartRow + hr;
        }
        break;
      }
    }
    if (matchedDay !== null) {
      if (!dayColGroups[matchedDay]) dayColGroups[matchedDay] = [];
      dayColGroups[matchedDay].push(c);
    }
  }

  // Fallback jika tanggal tidak ada di teks header: coba baca row 0..3 dari kolom ke-4/5 ke kanan
  if (Object.keys(dayColGroups).length === 0) {
    const startCol = Math.max(firstPossibleDayCol, 3);
    for (let d = 1; d <= 31; d++) {
      const c = startCol + (d - 1);
      if (c < sheet.lastCol) {
        dayColGroups[d] = [c];
      }
    }
  } else if (headerDepth > 1) {
    // Periksa apakah ada sub-header di baris setelah maxHeaderRowUsed
    const nextRowUp = (
      sheet.displayValues[maxHeaderRowUsed + 1] ||
      sheet.values[maxHeaderRowUsed + 1] ||
      []
    ).map((x) => String(x ?? '').trim().toUpperCase());
    if (
      nextRowUp.some((h) =>
        ['QTY', 'SOLD', 'TERJUAL', 'POS', 'PCS', 'TOTAL'].includes(h)
      )
    ) {
      maxHeaderRowUsed = maxHeaderRowUsed + 1;
    }
  }

  const dataStartRowIdx = Math.max(maxHeaderRowUsed + 1, 1);
  const items: MatrixItem[] = [];
  const categorySet = new Set<string>();
  const dayFoundSet = new Set<number>(
    Object.keys(dayColGroups).map((d) => Number(d))
  );

  let currentCategory = '';
  let totalRedCount = 0;

  for (let i = dataStartRowIdx; i < sheet.values.length; i++) {
    const row = sheet.values[i] || [];
    const dispRow = sheet.displayValues[i] || [];
    const rowNum = i + 1;

    const rowText = row.map((c) => String(c ?? '')).join(' ').toLowerCase();
    const isRowAdjustedByCc = rowText.includes('adjust by cc');

    const sku = skuCol >= 0 ? String(row[skuCol] ?? '').trim() : '';
    const skuUp = sku.toUpperCase();
    const rawItem = String(row[itemCol] ?? '').trim();
    const itemUp = rawItem.toUpperCase();
    const katCell = katCol >= 0 ? String(row[katCol] ?? '').trim() : '';
    const uom =
      uomCol >= 0 ? String(dispRow[uomCol] ?? row[uomCol] ?? '').trim() : '';

    if (!rawItem && !sku) continue;
    if (
      skuUp === 'SKU' ||
      itemUp === 'ITEM' ||
      itemUp === 'MENU' ||
      itemUp === 'NAMA ITEM' ||
      itemUp === 'NAMA MENU'
    ) {
      if (skuUp === 'SKU' && rawItem && itemUp !== 'ITEM' && itemUp !== 'MENU') {
        currentCategory = itemUp;
      }
      continue;
    }

    if (itemUp === 'TOTAL' || itemUp === 'GRAND TOTAL' || itemUp.startsWith('TOTAL ')) {
      continue;
    }

    // Jika baris tanpa SKU dan seluruh sel tanggal kosong -> header section kategori
    const hasAnyDayValue = Object.values(dayColGroups).some((cols) =>
      cols.some((c) => String(dispRow[c] ?? row[c] ?? '').trim() !== '')
    );
    if (!sku && skuCol >= 0 && !hasAnyDayValue) {
      currentCategory = itemUp;
      continue;
    }

    const kategoriLabel = katCell
      ? katCell.toUpperCase()
      : currentCategory || 'SOLD ITEM';
    categorySet.add(kategoriLabel);

    const days: Record<number, MatrixDayCell> = {};
    let itemRedCount = 0;

    for (const dayStr of Object.keys(dayColGroups)) {
      const day = Number(dayStr);
      const cols = dayColGroups[day];
      if (!cols || cols.length === 0) continue;

      const highlight = inspectDayHighlightAndNotes(
        sheet,
        i,
        cols,
        isRowAdjustedByCc
      );

      const primaryCol = cols[0];
      const secondaryCol = cols.length > 1 ? cols[1] : -1;

      const primaryNum = toNumOrNull(row[primaryCol]);
      const primaryDisp = String(dispRow[primaryCol] ?? '').trim();
      const valRaw =
        primaryDisp !== ''
          ? primaryDisp
          : primaryNum !== null
            ? String(primaryNum)
            : '';

      const subRaw =
        secondaryCol > -1
          ? String(dispRow[secondaryCol] ?? row[secondaryCol] ?? '').trim()
          : '';

      if (highlight.isRedHighlight) {
        itemRedCount++;
        totalRedCount++;
      }

      days[day] = {
        day,
        colIndices: cols,
        qty: primaryNum ?? undefined,
        valRaw,
        subRaw: subRaw || undefined,
        bgHex: highlight.bgHex,
        redCols: highlight.redCols,
        isRedHighlight: highlight.isRedHighlight,
        adjustedByCc: highlight.adjustedByCc,
        note: highlight.note,
      };
    }

    items.push({
      row: rowNum,
      sku: sku || String(rowNum),
      category: kategoriLabel,
      item: rawItem,
      uom,
      isRowAdjustedByCc,
      days,
      anomalies: [],
      hasAnomaly: false,
      redHighlightCount: itemRedCount,
      hasRedHighlight: itemRedCount > 0,
    });
  }

  const availableDays = Array.from(dayFoundSet).sort((a, b) => a - b);

  return {
    kind: 'SOLD_ITEM',
    found: true,
    sheetName: sheet.name,
    sheetId: sheet.sheetId,
    items,
    anomalies: [],
    categories: Array.from(categorySet),
    availableDays:
      availableDays.length > 0
        ? availableDays
        : Array.from({ length: 31 }, (_, idx) => idx + 1),
    redHighlightCount: totalRedCount,
  };
}

/* ============================================================================
   6. WRITER: TANDAI ADJUST BY CC (#ff9900) PADA SHEET PENYUSUTAN / VARIANCE / SOLD
   ============================================================================ */

export async function markMatrixDayAdjusted(
  payload: {
    spreadsheetId: string;
    sheetName: string;
    sheetId?: number;
    row: number;
    colIndices: number[];
    markAdjusted?: boolean;
    comment?: string;
    primaryVal?: string;
    primaryCol?: number;
  },
  token: string
): Promise<{ success: boolean; error?: string }> {
  try {
    let sheetId = payload.sheetId;
    if (sheetId === undefined) {
      const metaUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(payload.spreadsheetId)}?fields=sheets.properties(sheetId,title)`;
      const meta = await fetchWorkspaceJson<{
        sheets?: Array<{ properties?: { sheetId?: number; title?: string } }>;
      }>(metaUrl, token);
      const targetUpper = payload.sheetName.trim().toUpperCase();
      const found = (meta.sheets || []).find(
        (s) => (s.properties?.title || '').trim().toUpperCase() === targetUpper
      );
      if (!found || found.properties?.sheetId === undefined) {
        return {
          success: false,
          error: `Sheet '${payload.sheetName}' tidak ditemukan.`,
        };
      }
      sheetId = found.properties.sheetId;
    }

    const row0 = Number(payload.row) - 1;
    const cols = payload.colIndices.filter((c) => c >= 0);
    if (cols.length === 0) {
      return { success: true };
    }

    const ADJUST_ORANGE = { red: 1, green: 0.6, blue: 0 };
    const noteBody = String(payload.comment || '').trim();
    const noteText = noteBody
      ? `Cost Control [ADJUST BY CC]: ${noteBody}`
      : 'Cost Control [ADJUST BY CC]: Disesuaikan melalui MCU.';

    const requests: Array<Record<string, unknown>> = [];

    if (
      payload.primaryVal !== undefined &&
      payload.primaryCol !== undefined &&
      payload.primaryCol >= 0
    ) {
      const str = String(payload.primaryVal).replace(',', '.').trim();
      const num = str === '' ? NaN : parseFloat(str);
      const userEnteredValue = !isNaN(num)
        ? { numberValue: num }
        : { stringValue: str };
      requests.push({
        updateCells: {
          range: {
            sheetId,
            startRowIndex: row0,
            endRowIndex: row0 + 1,
            startColumnIndex: payload.primaryCol,
            endColumnIndex: payload.primaryCol + 1,
          },
          rows: [{ values: [{ userEnteredValue }] }],
          fields: 'userEnteredValue',
        },
      });
    }

    if (payload.markAdjusted !== false) {
      const noteTargetCol =
        payload.primaryCol !== undefined && payload.primaryCol >= 0
          ? payload.primaryCol
          : cols[0];
      for (const c of cols) {
        const cellData: Record<string, unknown> = {
          userEnteredFormat: { backgroundColor: ADJUST_ORANGE },
        };
        const fields = ['userEnteredFormat.backgroundColor'];
        if (c === noteTargetCol) {
          cellData.note = noteText;
          fields.push('note');
        }
        requests.push({
          updateCells: {
            range: {
              sheetId,
              startRowIndex: row0,
              endRowIndex: row0 + 1,
              startColumnIndex: c,
              endColumnIndex: c + 1,
            },
            rows: [{ values: [cellData] }],
            fields: fields.join(','),
          },
        });
      }
    }

    if (requests.length === 0) return { success: true };

    await fetchWorkspaceJson(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(payload.spreadsheetId)}:batchUpdate`,
      token,
      {
        method: 'POST',
        body: JSON.stringify({ requests }),
      }
    );

    return { success: true };
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'WorkspaceAuthError') {
      throw err;
    }
    const message = err instanceof Error ? err.message : 'Unknown error';
    return {
      success: false,
      error: `Gagal memperbarui ${payload.sheetName}: ${message}`,
    };
  }
}
