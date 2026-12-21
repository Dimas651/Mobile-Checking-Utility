import type { DailySoArea, MasterFindingDropdowns } from '../types/mcu';
import { fetchWorkspaceJson } from './config';

export const QUICK_ADJUST_DEFAULTS: MasterFindingDropdowns = {
  klasifikasiList: [
    '-',
    'Tidak Ada Evidence Pendukung',
    'Kurang Input',
    'Qty Tidak Sesuai',
    'Kesalahan Penginputan',
    'System Minus',
    'Data Variance ±',
    'Tidak Input Data',
    'Penginputan Data Tidak Komprehensif',
    'Kesalahan Penginputan UOM',
    'Tidak Input Hasil',
    'Evidence Tidak Sesuai',
  ],
  findingSheetList: [
    '-',
    'Daily SO',
    'IN',
    'Penyusutan',
    'Process - Management',
    'Waste- Management',
    'Kitchen Supplies - SO',
    'Analysis - Usage',
    'TITO',
    'Cost Drivers',
  ],
  itemList: [],
  statusList: ['Clear', 'On Progress', 'Not Clear'],
  followUpList: [
    '-',
    'On Time',
    'No Follow Up',
    'Over Due',
    'Adjusment',
    'Need Confirm',
    'Follow Up',
  ],
};

export interface DropdownLookupInfo {
  strict: boolean;
  exactMap: Record<string, string>;
  list: string[];
}

export function normalizeArfiKey(s: string): string {
  return String(s || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

function buildDropdownLookup(
  list: string[],
  strict = false
): DropdownLookupInfo {
  const exactMap: Record<string, string> = {};
  const cleanList: string[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    const clean = String(raw || '').trim();
    if (!clean) continue;
    if (!seen.has(clean)) {
      seen.add(clean);
      cleanList.push(clean);
    }
    exactMap[normalizeArfiKey(clean)] = clean;
  }
  return { strict, exactMap, list: cleanList };
}

export function resolveArfiColumnValue(
  value: string,
  lookup: DropdownLookupInfo | null | undefined
): string {
  if (!lookup || lookup.list.length === 0) return value;
  const exact = lookup.exactMap[normalizeArfiKey(value)];
  if (exact) return exact;
  return value;
}

/**
 * Mencocokkan nama item dari Daily SO dengan daftar dropdown kolom G di Master Finding
 * mengikuti logika resolveDropdownItem_ di ARFI Code.gs.
 */
export function resolveArfiDailySoItem(
  rawItem: string,
  area: DailySoArea | '',
  uomUtuh: string,
  uomPotong: string,
  itemList: string[]
): string {
  const cleanRaw = String(rawItem || '').trim();
  if (!cleanRaw) return '';

  const cap = (u: string) => {
    const s = String(u || '').trim();
    return s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : '';
  };

  const candidates: string[] = [];
  if (area === 'Utuh') {
    candidates.push(`${cleanRaw} (Utuh)`);
    if (uomUtuh) candidates.push(`${cleanRaw} (${cap(uomUtuh)})`);
    candidates.push(cleanRaw);
    candidates.push(`${cleanRaw} (Potong)`);
  } else if (area === 'Potong') {
    candidates.push(`${cleanRaw} (Potong)`);
    if (uomPotong) candidates.push(`${cleanRaw} (${cap(uomPotong)})`);
    candidates.push(cleanRaw);
    candidates.push(`${cleanRaw} (Utuh)`);
  } else {
    candidates.push(`${cleanRaw} (Utuh)`);
    candidates.push(`${cleanRaw} (Potong)`);
    if (uomUtuh) candidates.push(`${cleanRaw} (${cap(uomUtuh)})`);
    if (uomPotong) candidates.push(`${cleanRaw} (${cap(uomPotong)})`);
    candidates.push(cleanRaw);
  }

  if (!itemList || itemList.length === 0) {
    return candidates[0];
  }

  const lookup = buildDropdownLookup(itemList);
  for (const c of candidates) {
    const found = lookup.exactMap[normalizeArfiKey(c)];
    if (found) return found;
  }

  // Pencocokan parsial berdasarkan nama item dasar + preferensi area
  const baseKey = normalizeArfiKey(cleanRaw.replace(/\(.*?\)/g, ''));
  if (baseKey) {
    const partialMatches = itemList.filter((opt) => {
      const optKey = normalizeArfiKey(opt);
      return optKey === baseKey || optKey.startsWith(`${baseKey} `);
    });
    if (partialMatches.length > 0) {
      const pref =
        area === 'Potong' ? 'POTONG' : area === 'Utuh' ? 'UTUH' : '';
      if (pref) {
        const prefHit = partialMatches.find((opt) =>
          normalizeArfiKey(opt).includes(pref)
        );
        if (prefHit) return prefHit;
      }
      return partialMatches[0];
    }
  }

  return cleanRaw;
}

/**
 * Mencocokkan nama item dari Penyusutan, Variance Usage, atau Sold Item
 * dengan daftar dropdown kolom G di Master Finding mengikuti resolveDropdownItem_ di ARFI Code.gs.
 */
export function resolveArfiMatrixItem(
  rawItem: string,
  findingSheet: string,
  category: string,
  itemList: string[],
  uom = ''
): string {
  const cleanRaw = String(rawItem || '').trim();
  if (!cleanRaw) return '';

  const cleanUom = String(uom || '').trim();
  const itemUpper = normalizeArfiKey(cleanRaw);
  const sheetNorm = normalizeArfiKey(findingSheet);
  const catNorm = normalizeArfiKey(category);
  const isGramCemilan =
    catNorm === 'CEMILAN' &&
    (itemUpper === 'SINGKONG' || itemUpper === 'KENTANG GORENG');

  const candidates: string[] = [];

  if (sheetNorm === 'KITCHEN SUPPLIES SO') {
    candidates.push(cleanRaw);
    if (cleanUom) candidates.push(`${cleanRaw} (${cleanUom})`);
  } else if (sheetNorm === 'PENYUSUTAN') {
    candidates.push(`${cleanRaw} (Utuh)`);
    candidates.push(cleanRaw);
    candidates.push(`${cleanRaw} (Potong)`);
  } else if (sheetNorm === 'ANALYSIS USAGE' || sheetNorm.includes('VARIANCE')) {
    if (itemUpper === 'PISANG') {
      candidates.push(`${cleanRaw} (Utuh)`);
      candidates.push(`${cleanRaw} (Potong)`);
      candidates.push(cleanRaw);
    } else if (catNorm === 'BUAH POTONG' || catNorm === 'BUAH FROZEN') {
      candidates.push(`${cleanRaw} (Potong)`);
      candidates.push(cleanRaw);
    } else if (catNorm === 'BUAH PERAS') {
      candidates.push(`${cleanRaw} (Air)`);
      candidates.push(`${cleanRaw} Potong`);
      candidates.push(`${cleanRaw} (Utuh)`);
      candidates.push(cleanRaw);
    } else if (catNorm === 'CEMILAN') {
      if (isGramCemilan) {
        candidates.push(`${cleanRaw} (Gram)`);
        candidates.push(cleanRaw);
      } else {
        candidates.push(`${cleanRaw} (Pcs)`);
        candidates.push(cleanRaw);
      }
    } else if (catNorm === 'NEW PRODUCT DEVELOPMENT' || catNorm === 'NPD') {
      if (
        itemUpper === 'BAKMIE' ||
        itemUpper === 'BAKSO' ||
        itemUpper === 'TAHU WALIK'
      ) {
        candidates.push(`${cleanRaw} (Pcs)`);
        candidates.push(cleanRaw);
      } else if (itemUpper === 'DAGING KELAPA') {
        candidates.push(`${cleanRaw} (Kg)`);
        candidates.push(cleanRaw);
      } else if (itemUpper === 'KURMA') {
        candidates.push(`${cleanRaw} (Gram)`);
        candidates.push(cleanRaw);
      } else {
        candidates.push(cleanRaw);
        candidates.push(`${cleanRaw} (Pack)`);
        candidates.push(`${cleanRaw} (Pcs)`);
        candidates.push(`${cleanRaw} (Gram)`);
        candidates.push(`${cleanRaw} (Ml)`);
        candidates.push(`${cleanRaw} (Kg)`);
        candidates.push(`${cleanRaw} (Potong)`);
      }
    } else {
      candidates.push(cleanRaw);
      candidates.push(`${cleanRaw} (Pcs)`);
      candidates.push(`${cleanRaw} (Gram)`);
      candidates.push(`${cleanRaw} (Kg)`);
      candidates.push(`${cleanRaw} (Ml)`);
      candidates.push(`${cleanRaw} (Potong)`);
      candidates.push(`${cleanRaw} (Utuh)`);
    }
  } else {
    candidates.push(cleanRaw);
    if (cleanUom) candidates.push(`${cleanRaw} (${cleanUom})`);
  }

  if (!itemList || itemList.length === 0) {
    return candidates[0];
  }

  const lookup = buildDropdownLookup(itemList);
  for (const c of candidates) {
    const found = lookup.exactMap[normalizeArfiKey(c)];
    if (found) return found;
  }

  const baseKey = normalizeArfiKey(cleanRaw.replace(/\(.*?\)/g, ''));
  let preferredSuffix =
    sheetNorm === 'PENYUSUTAN' || itemUpper === 'PISANG'
      ? 'UTUH'
      : sheetNorm === 'ANALYSIS USAGE'
        ? 'POTONG'
        : '';

  if (catNorm === 'CEMILAN') {
    preferredSuffix = isGramCemilan ? 'GRAM' : 'PCS';
  } else if (catNorm === 'NEW PRODUCT DEVELOPMENT' || catNorm === 'NPD') {
    if (
      itemUpper === 'BAKMIE' ||
      itemUpper === 'BAKSO' ||
      itemUpper === 'TAHU WALIK'
    ) {
      preferredSuffix = 'PCS';
    } else if (itemUpper === 'DAGING KELAPA') {
      preferredSuffix = 'KG';
    } else if (itemUpper === 'KURMA') {
      preferredSuffix = 'GRAM';
    }
  }

  if (baseKey) {
    const partialMatches = itemList.filter((opt) => {
      const optKey = normalizeArfiKey(opt);
      return optKey === baseKey || optKey.startsWith(`${baseKey} `);
    });
    if (partialMatches.length > 0) {
      if (preferredSuffix) {
        const prefHit = partialMatches.find((opt) =>
          normalizeArfiKey(opt).includes(preferredSuffix)
        );
        if (prefHit) return prefHit;
      }
      return partialMatches[0];
    }
  }

  return cleanRaw;
}

interface DataValidationRule {
  condition?: {
    type?: string;
    values?: Array<{ userEnteredValue?: string }>;
  };
  strict?: boolean;
}

interface SheetPropsMeta {
  sheetId: number;
  title: string;
  rowCount: number;
}

interface FindingGridMetaResponse {
  properties?: { title?: string };
  sheets?: Array<{
    properties?: {
      sheetId?: number;
      title?: string;
      gridProperties?: { rowCount?: number };
    };
    data?: Array<{
      rowData?: Array<{
        values?: Array<{
          dataValidation?: DataValidationRule;
        }>;
      }>;
    }>;
  }>;
}

function findLastFilledDataRowFromValues(
  rows: Array<Array<string | number>>
): number {
  for (let r = rows.length - 1; r >= 1; r--) {
    const hasItem = String(rows[r]?.[6] ?? '').trim() !== '';
    if (hasItem) return r + 1; // 1-based
  }
  return 1;
}

async function extractRuleValues(
  spreadsheetId: string,
  refSheetTitle: string,
  rule: DataValidationRule | undefined,
  token: string
): Promise<{ list: string[]; strict: boolean } | null> {
  if (!rule?.condition?.type) return null;
  const type = rule.condition.type;
  const vals = rule.condition.values || [];
  const strict = Boolean(rule.strict);

  if (type === 'ONE_OF_LIST') {
    const list = vals
      .map((v) => String(v.userEnteredValue || '').trim())
      .filter(Boolean);
    return list.length > 0 ? { list, strict } : null;
  }

  if (type === 'ONE_OF_RANGE') {
    const rawFormula = String(vals[0]?.userEnteredValue || '').trim();
    if (!rawFormula) return null;
    let rangeStr = rawFormula.startsWith('=') ? rawFormula.slice(1) : rawFormula;
    if (!rangeStr.includes('!')) {
      rangeStr = `'${refSheetTitle}'!${rangeStr}`;
    }
    try {
      const res = await fetchWorkspaceJson<{ values?: string[][] }>(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(rangeStr)}`,
        token
      );
      const flat = (res.values || [])
        .flat()
        .map((v) => String(v || '').trim())
        .filter(Boolean);
      return flat.length > 0 ? { list: flat, strict } : null;
    } catch {
      return null;
    }
  }

  return null;
}

async function readSheetValidations(
  findingFileId: string,
  sheetTitle: string,
  lastDataRow: number,
  rowCount: number,
  token: string
): Promise<{
  E: DropdownLookupInfo;
  F: DropdownLookupInfo;
  G: DropdownLookupInfo;
  H: DropdownLookupInfo;
  I: DropdownLookupInfo;
}> {
  const probeRows = Array.from(
    new Set(
      [
        Math.min(lastDataRow + 1, rowCount),
        Math.max(2, lastDataRow),
        10,
        2,
      ].filter((r) => r >= 2 && r <= rowCount)
    )
  );

  const rangeParams = probeRows
    .map((r) => `ranges=${encodeURIComponent(`'${sheetTitle}'!E${r}:I${r}`)}`)
    .join('&');

  const metaUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(findingFileId)}?${rangeParams}&fields=sheets(properties(sheetId,title),data.rowData.values.dataValidation)`;
  const meta = await fetchWorkspaceJson<FindingGridMetaResponse>(metaUrl, token);
  const targetSheet = meta.sheets?.[0];
  const dataBlocks = targetSheet?.data || [];

  const resolveCol = async (
    colOffset: number,
    fallbackList: string[]
  ): Promise<DropdownLookupInfo> => {
    for (const block of dataBlocks) {
      const rule = block.rowData?.[0]?.values?.[colOffset]?.dataValidation;
      const extracted = await extractRuleValues(
        findingFileId,
        sheetTitle,
        rule,
        token
      );
      if (extracted && extracted.list.length > 0) {
        return buildDropdownLookup(extracted.list, extracted.strict);
      }
    }
    return buildDropdownLookup(fallbackList, false);
  };

  const [E, F, G, H, I] = await Promise.all([
    resolveCol(0, QUICK_ADJUST_DEFAULTS.klasifikasiList),
    resolveCol(1, QUICK_ADJUST_DEFAULTS.findingSheetList),
    resolveCol(2, QUICK_ADJUST_DEFAULTS.itemList),
    resolveCol(3, QUICK_ADJUST_DEFAULTS.statusList),
    resolveCol(4, QUICK_ADJUST_DEFAULTS.followUpList),
  ]);

  return { E, F, G, H, I };
}

/**
 * Membaca daftar Data Validation (Klasifikasi, Finding Sheet, Item, Status, Follow Up)
 * dan Region store dari file Master Daily Finding bulan aktif.
 */
export async function getMasterFindingDropdowns(
  findingFileId: string,
  storeName: string,
  token: string,
  knownRegion = ''
): Promise<MasterFindingDropdowns> {
  if (!findingFileId) {
    return {
      ...QUICK_ADJUST_DEFAULTS,
      detectedRegion:
        knownRegion === 'REGION 1' || knownRegion === 'REGION 2'
          ? knownRegion
          : '',
      error: 'File Master Daily Finding bulan ini belum ditemukan di folder Finding.',
    };
  }

  try {
    const meta = await fetchWorkspaceJson<FindingGridMetaResponse>(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(findingFileId)}?fields=properties.title,sheets.properties(sheetId,title,gridProperties.rowCount)`,
      token
    );

    const sheets = (meta.sheets || []).map((s) => ({
      sheetId: s.properties?.sheetId ?? 0,
      title: s.properties?.title || '',
      rowCount: s.properties?.gridProperties?.rowCount ?? 1000,
    }));

    let detectedRegion: 'REGION 1' | 'REGION 2' | '' =
      knownRegion === 'REGION 1' || knownRegion === 'REGION 2'
        ? knownRegion
        : '';

    if (!detectedRegion && storeName) {
      try {
        const handleRes = await fetchWorkspaceJson<{ values?: string[][] }>(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(findingFileId)}/values/${encodeURIComponent("'STORE HANDLE'!A1:Z200")}`,
          token
        );
        const rows = handleRes.values || [];
        let colR1 = 1;
        let colR2 = 2;
        for (let r = 0; r < Math.min(3, rows.length); r++) {
          for (let c = 0; c < (rows[r]?.length || 0); c++) {
            const h = String(rows[r][c] || '').trim().toUpperCase();
            if (h === 'REGION 1') colR1 = c;
            if (h === 'REGION 2') colR2 = c;
          }
        }
        const targetStoreUp = storeName.trim().toUpperCase();
        for (let r = 1; r < rows.length; r++) {
          const r1 = String(rows[r]?.[colR1] || '').trim().toUpperCase();
          const r2 = String(rows[r]?.[colR2] || '').trim().toUpperCase();
          if (r1 === targetStoreUp) {
            detectedRegion = 'REGION 1';
            break;
          }
          if (r2 === targetStoreUp) {
            detectedRegion = 'REGION 2';
            break;
          }
        }
      } catch {
        // Store Handle optional
      }
    }

    const refSheet =
      sheets.find((s) => s.title.trim().toUpperCase() === detectedRegion) ||
      sheets.find((s) => s.title.trim().toUpperCase() === 'REGION 2') ||
      sheets.find((s) => s.title.trim().toUpperCase() === 'REGION 1');

    if (!refSheet) {
      return {
        ...QUICK_ADJUST_DEFAULTS,
        findingFileName: meta.properties?.title,
        detectedRegion,
      };
    }

    const colGRes = await fetchWorkspaceJson<{ values?: Array<Array<string | number>> }>(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(findingFileId)}/values/${encodeURIComponent(`'${refSheet.title}'!A1:G`)}`,
      token
    );
    const lastDataRow = findLastFilledDataRowFromValues(colGRes.values || []);

    const lookups = await readSheetValidations(
      findingFileId,
      refSheet.title,
      lastDataRow,
      refSheet.rowCount,
      token
    );

    return {
      klasifikasiList: lookups.E.list,
      findingSheetList: lookups.F.list,
      itemList: lookups.G.list,
      statusList: lookups.H.list,
      followUpList: lookups.I.list,
      findingFileName: meta.properties?.title,
      detectedRegion,
    };
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'WorkspaceAuthError') {
      throw err;
    }
    const message = err instanceof Error ? err.message : 'Unknown error';
    return {
      ...QUICK_ADJUST_DEFAULTS,
      detectedRegion:
        knownRegion === 'REGION 1' || knownRegion === 'REGION 2'
          ? knownRegion
          : '',
      error: `Gagal membaca dropdown Master Finding: ${message}`,
    };
  }
}

/**
 * Menulis 1 baris temuan Adjust ke Master Daily Finding (REGION 1 / REGION 2)
 * sesuai logika ARFI QuickAdjust.gs (resolve dropdown, due date, cleanup orphan rows,
 * append row, & copy format + data validation dari baris di atasnya).
 */
export async function appendArfiFindingRow(
  payload: {
    findingFileId: string;
    targetRegion: 'REGION 1' | 'REGION 2';
    year: number;
    month: number;
    dataDate: number;
    dateConfirm: number;
    storeName: string;
    klasifikasi: string;
    findingSheet: string;
    item: string;
    status: string;
    followUp: string;
    evidenceUrl?: string;
  },
  token: string
): Promise<{
  success: boolean;
  row?: number;
  region?: string;
  finalItem?: string;
  error?: string;
}> {
  try {
    const daysInMonth = new Date(payload.year, payload.month, 0).getDate();
    if (
      isNaN(payload.dataDate) ||
      payload.dataDate < 1 ||
      payload.dataDate > daysInMonth
    ) {
      return {
        success: false,
        error: `Data Date harus antara 1 s.d. ${daysInMonth}.`,
      };
    }

    const meta = await fetchWorkspaceJson<FindingGridMetaResponse>(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(payload.findingFileId)}?fields=sheets.properties(sheetId,title,gridProperties.rowCount)`,
      token
    );

    const targetMeta: SheetPropsMeta | undefined = (meta.sheets || [])
      .map((s) => ({
        sheetId: s.properties?.sheetId ?? 0,
        title: s.properties?.title || '',
        rowCount: s.properties?.gridProperties?.rowCount ?? 1000,
      }))
      .find(
        (s) => s.title.trim().toUpperCase() === payload.targetRegion.toUpperCase()
      );

    if (!targetMeta) {
      return {
        success: false,
        error: `Sheet '${payload.targetRegion}' tidak ditemukan di Master Finding.`,
      };
    }

    // Baca seluruh nilai A:J untuk mencari baris terakhir & membersihkan baris orphan
    const valRes = await fetchWorkspaceJson<{
      values?: Array<Array<string | number>>;
    }>(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(payload.findingFileId)}/values/${encodeURIComponent(`'${targetMeta.title}'!A1:J`)}?valueRenderOption=UNFORMATTED_VALUE`,
      token
    );
    const allRows = valRes.values || [];

    const orphanClearRows: number[] = [];
    let lastDataRow = 1;
    for (let r = allRows.length - 1; r >= 1; r--) {
      const hasMeta =
        String(allRows[r]?.[0] ?? '').trim() !== '' ||
        String(allRows[r]?.[3] ?? '').trim() !== '';
      const hasItem = String(allRows[r]?.[6] ?? '').trim() !== '';
      if (!hasMeta && !hasItem) continue;
      if (hasMeta && !hasItem) {
        orphanClearRows.push(r + 1);
      } else {
        lastDataRow = r + 1;
        break;
      }
    }

    const insertRow = lastDataRow + 1;
    const lookups = await readSheetValidations(
      payload.findingFileId,
      targetMeta.title,
      lastDataRow,
      targetMeta.rowCount,
      token
    );

    const finalKlasifikasi = resolveArfiColumnValue(
      payload.klasifikasi,
      lookups.E
    );
    const finalFindingSheet = resolveArfiColumnValue(
      payload.findingSheet,
      lookups.F
    );
    const finalItem = resolveArfiColumnValue(payload.item, lookups.G);
    const finalStatus = resolveArfiColumnValue(payload.status, lookups.H);
    const finalFollowUp = resolveArfiColumnValue(payload.followUp, lookups.I);

    const isDirectAdjust =
      finalFollowUp.toLowerCase().includes('adjus') ||
      finalStatus.toUpperCase() === 'CLEAR';
    const dueDate: number | '' = isDirectAdjust
      ? ''
      : Math.min(payload.dateConfirm + 2, daysInMonth);

    const requests: Array<Record<string, unknown>> = [];

    // 1. Bersihkan baris orphan di bawah baris data terakhir (cleanupOrphanBlankItemRows_)
    for (const orphanRow of orphanClearRows) {
      requests.push({
        updateCells: {
          range: {
            sheetId: targetMeta.sheetId,
            startRowIndex: orphanRow - 1,
            endRowIndex: orphanRow,
            startColumnIndex: 0,
            endColumnIndex: 10,
          },
          rows: [
            {
              values: Array.from({ length: 10 }, () => ({
                userEnteredValue: { stringValue: '' },
              })),
            },
          ],
          fields: 'userEnteredValue',
        },
      });
    }

    // 2. Tambah baris jika melebihi maxRows
    if (insertRow > targetMeta.rowCount) {
      requests.push({
        appendDimension: {
          sheetId: targetMeta.sheetId,
          dimension: 'ROWS',
          length: insertRow - targetMeta.rowCount,
        },
      });
    }

    // 3. Salin format & data validation dari lastDataRow
    if (lastDataRow >= 2) {
      const srcRange = {
        sheetId: targetMeta.sheetId,
        startRowIndex: lastDataRow - 1,
        endRowIndex: lastDataRow,
        startColumnIndex: 0,
        endColumnIndex: 10,
      };
      const dstRange = {
        sheetId: targetMeta.sheetId,
        startRowIndex: insertRow - 1,
        endRowIndex: insertRow,
        startColumnIndex: 0,
        endColumnIndex: 10,
      };
      requests.push({
        copyPaste: {
          source: srcRange,
          destination: dstRange,
          pasteType: 'PASTE_FORMAT',
          pasteOrientation: 'NORMAL',
        },
      });
      requests.push({
        copyPaste: {
          source: srcRange,
          destination: dstRange,
          pasteType: 'PASTE_DATA_VALIDATION',
          pasteOrientation: 'NORMAL',
        },
      });
    }

    // 4. Tulis 10 kolom nilai baris finding
    const toCellVal = (v: string | number) =>
      typeof v === 'number' && Number.isFinite(v)
        ? { userEnteredValue: { numberValue: v } }
        : { userEnteredValue: { stringValue: String(v ?? '') } };

    const rowCells = [
      toCellVal(payload.dataDate), // A: DATA DATE
      toCellVal(payload.dateConfirm), // B: DATE CONFIRM
      toCellVal(dueDate), // C: DUE DATE
      toCellVal(payload.storeName.trim().toUpperCase()), // D: STORE
      toCellVal(finalKlasifikasi), // E: KLASIFIKASI
      toCellVal(finalFindingSheet), // F: FINDING SHEET
      toCellVal(finalItem), // G: ITEM
      toCellVal(finalStatus), // H: STATUS
      toCellVal(finalFollowUp), // I: FOLLOW UP
      toCellVal(String(payload.evidenceUrl || '').trim()), // J: EVIDENCE
    ];

    requests.push({
      updateCells: {
        range: {
          sheetId: targetMeta.sheetId,
          startRowIndex: insertRow - 1,
          endRowIndex: insertRow,
          startColumnIndex: 0,
          endColumnIndex: 10,
        },
        rows: [{ values: rowCells }],
        fields: 'userEnteredValue',
      },
    });

    await fetchWorkspaceJson(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(payload.findingFileId)}:batchUpdate`,
      token,
      {
        method: 'POST',
        body: JSON.stringify({ requests }),
      }
    );

    return {
      success: true,
      row: insertRow,
      region: targetMeta.title,
      finalItem,
    };
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'WorkspaceAuthError') {
      throw err;
    }
    const message = err instanceof Error ? err.message : 'Unknown error';
    return {
      success: false,
      error: `Gagal menulis ke Master Finding: ${message}`,
    };
  }
}
