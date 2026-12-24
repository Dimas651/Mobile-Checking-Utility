import * as XLSX from 'xlsx';
import type {
  EsbAuditItemDiff,
  EsbAuditSlotResult,
  EsbAuditTipe,
  EsbMasterOption,
} from '../types/mcu';
import {
  MIME_GOOGLE_FOLDER,
  MIME_GOOGLE_SHEETS,
  MIME_GOOGLE_SHORTCUT,
  MONTHS,
  WorkspaceAuthError,
  fetchWorkspaceJson,
} from './config';

interface DriveItem {
  id: string;
  name: string;
  mimeType: string;
  shortcutDetails?: {
    targetId?: string;
    targetMimeType?: string;
  };
}

interface EsbFileMeta {
  id: string;
  name: string;
  baseName: string;
  mimeType: string;
}

const MONTH_ALIASES: string[][] = [
  ['januari', 'january', 'jan'],
  ['februari', 'february', 'feb', 'pebruari'],
  ['maret', 'march', 'mar'],
  ['april', 'apr'],
  ['mei', 'may'],
  ['juni', 'june', 'jun'],
  ['juli', 'july', 'jul'],
  ['agustus', 'august', 'agu', 'ags', 'aug', 'agust'],
  ['september', 'sept', 'sep'],
  ['oktober', 'october', 'okt', 'oct'],
  ['november', 'nov', 'nopember', 'nop'],
  ['desember', 'december', 'des', 'dec'],
];

const ALL_MONTH_ALIAS_SET = new Set<string>(MONTH_ALIASES.flat());

const DOC_NOISE_WORDS = new Set([
  'data',
  'analysis',
  'analyst',
  'recap',
  'rekap',
  'report',
  'laporan',
  'sold',
  'item',
  'da',
  'copy',
  'of',
  'salinan',
  'dari',
  'backup',
  'bak',
  'final',
  'jusantara',
]);

const REPORT_SHEET_NAME = 'REPORT';
const UPDATE_SHEET_NAME = 'UPDATE';
const ONLINE_COL_COUNT = 46; // Columns A - AT (AU - AX must never be touched)

export function columnToLetter(column1Based: number): string {
  let col = column1Based;
  let letter = '';
  while (col > 0) {
    const temp = (col - 1) % 26;
    letter = String.fromCharCode(temp + 65) + letter;
    col = (col - temp - 1) / 26;
  }
  return letter;
}

function escapeSheetName(name: string): string {
  return `'${String(name || '').replace(/'/g, "''")}'`;
}

function cleanName(str: string): string {
  return String(str || '')
    .replace(/^\d+\s*[.\-_)]\s*/, '')
    .replace(/\b20\d{2}\s*[-–—]\s*/, '')
    .toLowerCase()
    .trim();
}

/** Strict exact-token core name matching identical to Code.gs */
export function extractStoreCore(str: string): string {
  const text = String(str || '')
    .replace(/\.(xlsx|xls|csv|gsheet)$/i, '')
    .replace(/\b20\d{2}\b/g, ' ')
    .replace(/^[\s\-–—_.]*(?:\d+\s*[.\-_)]\s*)*/g, '')
    .replace(/[_\-–—()[\]{}.,/\\|]+/g, ' ')
    .toLowerCase()
    .trim();

  const tokens = text.split(/\s+/).filter(Boolean);
  const filtered = tokens.filter(
    (tok) => !DOC_NOISE_WORDS.has(tok) && !ALL_MONTH_ALIAS_SET.has(tok)
  );
  return (filtered.length > 0 ? filtered : tokens).join(' ');
}

function matchesMonth(text: string, monthIndex0: number): boolean {
  const lower = String(text || '').toLowerCase();
  const aliases = MONTH_ALIASES[monthIndex0] || [];
  return aliases.some((alias) => {
    const regex = new RegExp(`(^|[^a-z])${alias}([^a-z]|$)`, 'i');
    return regex.test(lower);
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function toNumOrNull(raw: unknown): number | null {
  if (raw === '' || raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const s = String(raw).trim().replace(/\s+/g, '');
  if (!s) return null;
  const cleaned = s.replace(/[^\d,.-]/g, '');
  if (!cleaned) return null;
  const lastComma = cleaned.lastIndexOf(',');
  const lastDot = cleaned.lastIndexOf('.');
  let normalized = cleaned;
  if (lastComma > -1 && lastDot > -1) {
    normalized =
      lastComma > lastDot
        ? cleaned.replace(/\./g, '').replace(',', '.')
        : cleaned.replace(/,/g, '');
  } else if (lastComma > -1) {
    normalized = cleaned.replace(',', '.');
  }
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

function rawCellString(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  return String(raw).trim();
}

async function listFolderChildren(
  folderId: string,
  token: string
): Promise<DriveItem[]> {
  const all: DriveItem[] = [];
  let pageToken = '';
  do {
    const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
    const fields = encodeURIComponent(
      'nextPageToken, files(id, name, mimeType, shortcutDetails(targetId, targetMimeType))'
    );
    const pageParam = pageToken
      ? `&pageToken=${encodeURIComponent(pageToken)}`
      : '';
    const url = `https://www.googleapis.com/drive/v3/files?q=${q}&fields=${fields}&pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true${pageParam}`;
    const res = await fetchWorkspaceJson<{
      files?: DriveItem[];
      nextPageToken?: string;
    }>(url, token);
    if (Array.isArray(res.files)) {
      all.push(...res.files);
    }
    pageToken = res.nextPageToken || '';
  } while (pageToken);
  return all;
}

function resolveShortcut(item: DriveItem): DriveItem | null {
  if (item.mimeType !== MIME_GOOGLE_SHORTCUT) return item;
  if (item.shortcutDetails?.targetId && item.shortcutDetails?.targetMimeType) {
    return {
      id: item.shortcutDetails.targetId,
      name: item.name,
      mimeType: item.shortcutDetails.targetMimeType,
    };
  }
  return null;
}

export async function listMasterRumusOptions(
  rumusRootId: string,
  token: string
): Promise<{ offline: EsbMasterOption[]; online: EsbMasterOption[] }> {
  const children = await listFolderChildren(rumusRootId, token);
  const findSub = (name: string) =>
    children.find((c) => {
      const r = resolveShortcut(c);
      return (
        r &&
        r.mimeType === MIME_GOOGLE_FOLDER &&
        r.name.trim().toLowerCase() === name
      );
    });

  const readSheets = async (folder?: DriveItem): Promise<EsbMasterOption[]> => {
    const resolved = folder ? resolveShortcut(folder) : null;
    if (!resolved) return [];
    const items = await listFolderChildren(resolved.id, token);
    return items
      .map(resolveShortcut)
      .filter(
        (f): f is DriveItem => f !== null && f.mimeType === MIME_GOOGLE_SHEETS
      )
      .map((f) => ({ id: f.id, name: f.name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  };

  const [offline, online] = await Promise.all([
    readSheets(findSub('offline')),
    readSheets(findSub('online')),
  ]);

  return { offline, online };
}

async function findEsbStoreFolder(
  esbRootId: string,
  storeName: string,
  token: string
): Promise<DriveItem | null> {
  const children = await listFolderChildren(esbRootId, token);
  const targetClean = cleanName(storeName);
  const targetCore = extractStoreCore(storeName);

  const folders = children
    .map(resolveShortcut)
    .filter((f): f is DriveItem => f !== null && f.mimeType === MIME_GOOGLE_FOLDER);

  // Strict exact match first (clean or core)
  for (const f of folders) {
    if (cleanName(f.name) === targetClean) return f;
  }
  if (targetCore) {
    for (const f of folders) {
      if (extractStoreCore(f.name) === targetCore) return f;
    }
    // Space-insensitive exact match (e.g. "JATIASIH" <-> "JATI ASIH")
    const targetCompact = targetCore.replace(/\s+/g, '');
    if (targetCompact) {
      for (const f of folders) {
        const fCompact = extractStoreCore(f.name).replace(/\s+/g, '');
        if (fCompact === targetCompact) return f;
      }
    }
  }
  return null;
}

async function buildEsbFileIndexForMonth(
  storeFolderId: string,
  yearStr: string,
  monthIndex0: number,
  tipe: EsbAuditTipe,
  token: string,
  monthFolderCache: Map<string, DriveItem[]>
): Promise<EsbFileMeta[]> {
  const cacheKey = `${yearStr}_${monthIndex0}`;
  let monthFolders = monthFolderCache.get(cacheKey);

  if (!monthFolders) {
    const yearChildren = await listFolderChildren(storeFolderId, token);
    const resolvedYears = yearChildren
      .map(resolveShortcut)
      .filter((f): f is DriveItem => f !== null && f.mimeType === MIME_GOOGLE_FOLDER);
    const yearFolder =
      resolvedYears.find(
        (f) => f.name.trim().toLowerCase() === yearStr.toLowerCase()
      ) || resolvedYears.find((f) => f.name.includes(yearStr));

    const found: DriveItem[] = [];
    if (yearFolder) {
      const mChildren = await listFolderChildren(yearFolder.id, token);
      const idMonthName = (MONTHS[monthIndex0]?.name || '').toLowerCase();
      for (const mc of mChildren) {
        const r = resolveShortcut(mc);
        if (!r || r.mimeType !== MIME_GOOGLE_FOLDER) continue;
        if (matchesMonth(r.name, monthIndex0)) {
          if (idMonthName && r.name.toLowerCase().includes(idMonthName)) {
            found.unshift(r);
          } else {
            found.push(r);
          }
        }
      }
    }
    monthFolders = found;
    monthFolderCache.set(cacheKey, monthFolders);
  }

  const index: EsbFileMeta[] = [];
  for (const mf of monthFolders) {
    let targetFolderId = mf.id;
    if (tipe === 'ONLINE') {
      const subItems = await listFolderChildren(mf.id, token);
      const onlineFolder = subItems
        .map(resolveShortcut)
        .find(
          (f): f is DriveItem =>
            f !== null &&
            f.mimeType === MIME_GOOGLE_FOLDER &&
            f.name.toLowerCase().includes('online')
        );
      if (!onlineFolder) continue;
      targetFolderId = onlineFolder.id;
    }

    const files = await listFolderChildren(targetFolderId, token);
    for (const rawFile of files) {
      const f = resolveShortcut(rawFile);
      if (!f || f.mimeType === MIME_GOOGLE_FOLDER) continue;
      index.push({
        id: f.id,
        name: f.name,
        baseName: f.name.replace(/\.(xlsx|xls|csv)$/i, '').trim(),
        mimeType: f.mimeType,
      });
    }
  }
  return index;
}

function findFileByDay(fileIndex: EsbFileMeta[], day: number): EsbFileMeta | null {
  const dayRegex = new RegExp(`[-_\\s]0?${day}(\\D|$)`);
  for (const item of fileIndex) {
    if (
      dayRegex.test(item.baseName) ||
      item.baseName.endsWith(` ${day}`) ||
      item.baseName.endsWith(`-${day}`)
    ) {
      return item;
    }
  }
  return null;
}

async function readEsbRawFileValues(
  file: EsbFileMeta,
  token: string
): Promise<Array<Array<string | number>>> {
  if (file.mimeType === MIME_GOOGLE_SHEETS) {
    const meta = await fetchWorkspaceJson<{
      sheets?: Array<{ properties?: { title?: string } }>;
    }>(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(file.id)}?fields=sheets.properties.title`,
      token
    );
    const firstTitle = meta.sheets?.[0]?.properties?.title;
    if (!firstTitle) return [];
    const range = encodeURIComponent(escapeSheetName(firstTitle));
    const res = await fetchWorkspaceJson<{
      values?: Array<Array<string | number>>;
    }>(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(file.id)}/values/${range}?valueRenderOption=UNFORMATTED_VALUE`,
      token
    );
    return res.values || [];
  }

  // Download binary Excel/CSV and parse in-browser (no temp files in Drive)
  const dlRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}?alt=media&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (dlRes.status === 401) throw new WorkspaceAuthError();
  if (!dlRes.ok) {
    throw new Error(`Gagal mengunduh file ESB "${file.name}" (HTTP ${dlRes.status})`);
  }

  const buffer = await dlRes.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array', cellDates: false });
  const firstSheetName = wb.SheetNames[0];
  if (!firstSheetName) return [];
  const ws = wb.Sheets[firstSheetName];
  const rows = XLSX.utils.sheet_to_json<Array<string | number | boolean | null>>(
    ws,
    { header: 1, defval: '', raw: true }
  );

  return rows.map((row) =>
    (Array.isArray(row) ? row : []).map((cell) => {
      if (cell === null || cell === undefined) return '';
      if (typeof cell === 'number' || typeof cell === 'string') return cell;
      return String(cell);
    })
  );
}

interface SheetGridSize {
  rows: number;
  cols: number;
}

interface MasterGridSizes {
  reportGrid: SheetGridSize;
  updateGrid: SheetGridSize;
}

async function getMasterGridSizes(
  spreadsheetId: string,
  tipe: EsbAuditTipe,
  token: string,
  cache: Map<string, MasterGridSizes>
): Promise<MasterGridSizes> {
  const cached = cache.get(spreadsheetId);
  if (cached) return cached;

  const res = await fetchWorkspaceJson<{
    sheets?: Array<{
      properties?: {
        title?: string;
        gridProperties?: { rowCount?: number; columnCount?: number };
      };
    }>;
  }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties(title,gridProperties(rowCount,columnCount))`,
    token
  );
  const findGrid = (sheetTitle: string): SheetGridSize | null => {
    const found = (res.sheets || []).find(
      (s) =>
        String(s.properties?.title || '').trim().toLowerCase() ===
        sheetTitle.trim().toLowerCase()
    );
    if (!found?.properties) return null;
    return {
      rows: found.properties.gridProperties?.rowCount ?? 1000,
      cols: found.properties.gridProperties?.columnCount ?? 50,
    };
  };

  const reportGrid = findGrid(REPORT_SHEET_NAME);
  const updateGrid = findGrid(UPDATE_SHEET_NAME);
  if (!reportGrid || !updateGrid) {
    throw new Error(
      `Tab '${REPORT_SHEET_NAME}' / '${UPDATE_SHEET_NAME}' tidak lengkap di Master Rumus ${tipe}.`
    );
  }

  const grids = { reportGrid, updateGrid };
  cache.set(spreadsheetId, grids);
  return grids;
}

async function runMasterRumusCalculation(params: {
  masterId: string;
  tipe: EsbAuditTipe;
  dataToPaste: Array<Array<string | number>>;
  token: string;
  gridCache: Map<string, MasterGridSizes>;
}): Promise<{
  soldValues: Array<Array<string | number>>;
  updateNames: string[];
}> {
  const { masterId, tipe, dataToPaste, token, gridCache } = params;

  const { reportGrid, updateGrid } = await getMasterGridSizes(
    masterId,
    tipe,
    token,
    gridCache
  );

  const pasteRows = dataToPaste.length;
  const pasteCols = dataToPaste.reduce(
    (max, r) => Math.max(max, r.length),
    0
  );
  const normalizedRows = dataToPaste.map((row) => {
    const targetLen = tipe === 'ONLINE' ? ONLINE_COL_COUNT : pasteCols;
    const out = row.slice(0, targetLen);
    while (out.length < targetLen) out.push('');
    return out;
  });

  // 1. Write new data into REPORT starting at A1
  const endColLetter = columnToLetter(
    tipe === 'ONLINE' ? ONLINE_COL_COUNT : Math.max(1, pasteCols)
  );
  const writeRange = `${escapeSheetName(REPORT_SHEET_NAME)}!A1:${endColLetter}${pasteRows}`;
  await fetchWorkspaceJson(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(masterId)}/values/${encodeURIComponent(writeRange)}?valueInputOption=RAW`,
    token,
    {
      method: 'PUT',
      body: JSON.stringify({
        range: writeRange,
        majorDimension: 'ROWS',
        values: normalizedRows,
      }),
    }
  );

  // 2. Differential tail clear (matching Code.gs rules strictly)
  const clearRanges: string[] = [];
  if (tipe === 'ONLINE') {
    // ONLINE: ONLY clear extra rows inside A - AT (46 cols); NEVER touch AU - AX!
    if (reportGrid.rows > pasteRows) {
      clearRanges.push(
        `${escapeSheetName(REPORT_SHEET_NAME)}!A${pasteRows + 1}:AT${reportGrid.rows}`
      );
    }
  } else {
    // OFFLINE: clear excess columns (min up to col 46) and excess rows
    const clearMaxCol = Math.max(reportGrid.cols, ONLINE_COL_COUNT);
    if (clearMaxCol > pasteCols) {
      clearRanges.push(
        `${escapeSheetName(REPORT_SHEET_NAME)}!${columnToLetter(pasteCols + 1)}1:${columnToLetter(clearMaxCol)}${pasteRows}`
      );
    }
    if (reportGrid.rows > pasteRows) {
      clearRanges.push(
        `${escapeSheetName(REPORT_SHEET_NAME)}!A${pasteRows + 1}:${columnToLetter(clearMaxCol)}${reportGrid.rows}`
      );
    }
  }

  if (clearRanges.length > 0) {
    await fetchWorkspaceJson(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(masterId)}/values:batchClear`,
      token,
      {
        method: 'POST',
        body: JSON.stringify({ ranges: clearRanges }),
      }
    );
  }

  // 3. Wait briefly for Google Sheets formulas to recalculate, then read UPDATE!B2:C
  const readUpdate = async (): Promise<{
    soldValues: Array<Array<string | number>>;
    updateNames: string[];
  }> => {
    const uRange = encodeURIComponent(
      `${escapeSheetName(UPDATE_SHEET_NAME)}!B2:C${Math.max(2, updateGrid.rows)}`
    );
    const res = await fetchWorkspaceJson<{
      values?: Array<Array<string | number>>;
    }>(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(masterId)}/values/${uRange}?valueRenderOption=UNFORMATTED_VALUE`,
      token
    );
    const rawRows = res.values || [];

    // Trim only trailing empty rows in column C (keep 0!)
    let endIdx = -1;
    for (let i = rawRows.length - 1; i >= 0; i--) {
      const cVal = rawRows[i]?.[1];
      if (cVal !== '' && cVal !== null && cVal !== undefined) {
        endIdx = i;
        break;
      }
    }

    if (endIdx === -1) {
      return { soldValues: [], updateNames: [] };
    }

    const soldValues: Array<Array<string | number>> = [];
    const updateNames: string[] = [];
    for (let i = 0; i <= endIdx; i++) {
      const nameRaw = rawRows[i]?.[0];
      const soldRaw = rawRows[i]?.[1];
      updateNames.push(rawCellString(nameRaw));
      soldValues.push([
        soldRaw !== undefined && soldRaw !== null ? soldRaw : '',
      ]);
    }
    return { soldValues, updateNames };
  };

  await sleep(300);
  let out = await readUpdate();
  if (out.soldValues.length === 0) {
    await sleep(600);
    out = await readUpdate();
  }
  return out;
}

export async function runSoldItemEsbAudit(params: {
  token: string;
  daSpreadsheetId: string;
  daSheetName: string;
  storeName: string;
  year: string;
  month: number;
  days: number[];
  tipes: EsbAuditTipe[];
  esbRootId: string;
  offMasterId: string;
  onMasterId: string;
  onProgress?: (text: string, done: number, total: number) => void;
}): Promise<{
  success: boolean;
  slots: EsbAuditSlotResult[];
  error?: string;
}> {
  const {
    token,
    daSpreadsheetId,
    daSheetName,
    storeName,
    year,
    month,
    days,
    tipes,
    esbRootId,
    offMasterId,
    onMasterId,
    onProgress,
  } = params;

  const totalSteps = days.length * tipes.length;
  if (totalSteps === 0) {
    return { success: true, slots: [] };
  }

  // 1. Find ESB store folder with strict exact-token matching
  onProgress?.(`Mencari folder ESB untuk ${storeName}...`, 0, totalSteps);
  const storeFolder = await findEsbStoreFolder(esbRootId, storeName, token);
  if (!storeFolder) {
    return {
      success: false,
      slots: [],
      error: `Folder ESB untuk store "${storeName}" tidak ditemukan di Root ESB.`,
    };
  }

  // 2. Read DA item names (B5:B) and target columns in one batchGet
  const slotDefs: Array<{
    day: number;
    dateStr: string;
    tipe: EsbAuditTipe;
    targetCol: number;
    colLetter: string;
  }> = [];
  for (const day of days) {
    const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    for (const tipe of tipes) {
      const targetCol =
        tipe === 'OFFLINE' ? 5 + (day - 1) * 3 : 6 + (day - 1) * 3;
      slotDefs.push({
        day,
        dateStr,
        tipe,
        targetCol,
        colLetter: columnToLetter(targetCol),
      });
    }
  }

  const daSheetEsc = escapeSheetName(daSheetName);
  const batchRanges = [
    `${daSheetEsc}!B5:B1500`,
    ...slotDefs.map((s) => `${daSheetEsc}!${s.colLetter}5:${s.colLetter}1500`),
  ];
  const daBatchUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(daSpreadsheetId)}/values:batchGet?valueRenderOption=UNFORMATTED_VALUE&${batchRanges
    .map((r) => `ranges=${encodeURIComponent(r)}`)
    .join('&')}`;
  const daBatch = await fetchWorkspaceJson<{
    valueRanges?: Array<{ values?: Array<Array<string | number>> }>;
  }>(daBatchUrl, token);

  const daMetaRows = daBatch.valueRanges?.[0]?.values || [];
  // Nama item di Sold - Item selalu di kolom B; cadangan kolom B dari tab UPDATE
  const getDaItemName = (rowOffset0: number, fallback: string): string => {
    const r = daMetaRows[rowOffset0] || [];
    const colB = rawCellString(r[0]);
    return colB || fallback || `Baris ${rowOffset0 + 5}`;
  };

  // 3. Process slots sequentially (strictly safe for shared Master Rumus)
  const monthFolderCache = new Map<string, DriveItem[]>();
  const fileIndexCache = new Map<string, EsbFileMeta[]>();
  const masterGridCache = new Map<string, MasterGridSizes>();
  const slots: EsbAuditSlotResult[] = [];
  const monthIndex0 = month - 1;

  for (let i = 0; i < slotDefs.length; i++) {
    const def = slotDefs[i];
    const key = `${def.dateStr}|${def.tipe}`;
    onProgress?.(
      `Mengecek Tgl ${def.day} ${def.tipe}...`,
      i,
      totalSteps
    );

    const daColVals = (daBatch.valueRanges?.[i + 1]?.values || []).map(
      (r) => r?.[0]
    );
    const masterId = def.tipe === 'OFFLINE' ? offMasterId : onMasterId;
    if (!masterId) {
      slots.push({
        key,
        day: def.day,
        dateStr: def.dateStr,
        tipe: def.tipe,
        targetCol: def.targetCol,
        colLetter: def.colLetter,
        status: 'ERROR',
        totalItems: 0,
        matchCount: 0,
        diffCount: 0,
        missingDaCount: 0,
        message: `Master Rumus ${def.tipe} belum dipilih.`,
        esbValues: [],
        diffs: [],
      });
      continue;
    }

    try {
      const idxKey = `${year}_${monthIndex0}_${def.tipe}`;
      let fileIndex = fileIndexCache.get(idxKey);
      if (!fileIndex) {
        fileIndex = await buildEsbFileIndexForMonth(
          storeFolder.id,
          year,
          monthIndex0,
          def.tipe,
          token,
          monthFolderCache
        );
        fileIndexCache.set(idxKey, fileIndex);
      }

      const rawFile = findFileByDay(fileIndex, def.day);
      if (!rawFile) {
        slots.push({
          key,
          day: def.day,
          dateStr: def.dateStr,
          tipe: def.tipe,
          targetCol: def.targetCol,
          colLetter: def.colLetter,
          status: 'MISSING_ESB',
          totalItems: 0,
          matchCount: 0,
          diffCount: 0,
          missingDaCount: 0,
          message: `File mentah ESB Tgl ${def.day} (${def.tipe}) tidak ditemukan di folder store.`,
          esbValues: [],
          diffs: [],
        });
        continue;
      }

      const rawValues = await readEsbRawFileValues(rawFile, token);
      if (!rawValues.length) {
        slots.push({
          key,
          day: def.day,
          dateStr: def.dateStr,
          tipe: def.tipe,
          targetCol: def.targetCol,
          colLetter: def.colLetter,
          status: 'ERROR',
          esbFileName: rawFile.name,
          totalItems: 0,
          matchCount: 0,
          diffCount: 0,
          missingDaCount: 0,
          message: `File ESB "${rawFile.name}" kosong.`,
          esbValues: [],
          diffs: [],
        });
        continue;
      }

      let dataToPaste: Array<Array<string | number>>;
      if (def.tipe === 'OFFLINE') {
        if (rawValues.length <= 12) {
          slots.push({
            key,
            day: def.day,
            dateStr: def.dateStr,
            tipe: def.tipe,
            targetCol: def.targetCol,
            colLetter: def.colLetter,
            status: 'ERROR',
            esbFileName: rawFile.name,
            totalItems: 0,
            matchCount: 0,
            diffCount: 0,
            missingDaCount: 0,
            message: `File ESB OFFLINE "${rawFile.name}" memiliki baris < 13.`,
            esbValues: [],
            diffs: [],
          });
          continue;
        }
        dataToPaste = rawValues.slice(12);
      } else {
        dataToPaste = rawValues.map((row) => {
          const sliced =
            row.length >= ONLINE_COL_COUNT
              ? row.slice(0, ONLINE_COL_COUNT)
              : row.slice();
          while (sliced.length < ONLINE_COL_COUNT) sliced.push('');
          return sliced;
        });
      }

      const { soldValues, updateNames } = await runMasterRumusCalculation({
        masterId,
        tipe: def.tipe,
        dataToPaste,
        token,
        gridCache: masterGridCache,
      });

      if (soldValues.length === 0) {
        slots.push({
          key,
          day: def.day,
          dateStr: def.dateStr,
          tipe: def.tipe,
          targetCol: def.targetCol,
          colLetter: def.colLetter,
          status: 'ERROR',
          esbFileName: rawFile.name,
          totalItems: 0,
          matchCount: 0,
          diffCount: 0,
          missingDaCount: 0,
          message: `Kolom SOLD (UPDATE!C2:C) kosong semua setelah menghitung "${rawFile.name}".`,
          esbValues: [],
          diffs: [],
        });
        continue;
      }

      // Compare row-by-row with DA Sold - Item (starting row 5)
      let daLastIdx = -1;
      for (let k = daColVals.length - 1; k >= 0; k--) {
        if (daColVals[k] !== '' && daColVals[k] !== null && daColVals[k] !== undefined) {
          daLastIdx = k;
          break;
        }
      }
      const maxLen = Math.max(soldValues.length, daLastIdx + 1);
      const diffs: EsbAuditItemDiff[] = [];
      let matchCount = 0;
      let diffCount = 0;
      let missingDaCount = 0;
      let hasPositiveEsb = false;

      for (let r = 0; r < maxLen; r++) {
        const esbRawVal = r < soldValues.length ? soldValues[r][0] : '';
        const daRawVal = r < daColVals.length ? daColVals[r] : '';
        const esbStr = rawCellString(esbRawVal);
        const daStr = rawCellString(daRawVal);
        const esbNum = toNumOrNull(esbRawVal);
        const daNum = toNumOrNull(daRawVal);

        // Skip completely empty pairs in the middle
        if (!esbStr && !daStr) continue;

        const esbEff = esbNum ?? 0;
        const daEff = daNum ?? 0;
        if (esbEff > 0) hasPositiveEsb = true;

        // Focus strictly on values > 0: treat blank vs 0 / <=0 as matched
        const esbIsZeroOrEmpty = esbStr === '' || (esbNum !== null && esbNum <= 0);
        const daIsZeroOrEmpty = daStr === '' || (daNum !== null && daNum <= 0);

        let itemStatus: EsbAuditItemDiff['status'];
        let diff: number | null = null;

        if (esbIsZeroOrEmpty && daIsZeroOrEmpty) {
          itemStatus = 'MATCH';
          matchCount++;
        } else if (r >= soldValues.length) {
          if (daNum !== null && daNum > 0) {
            itemStatus = 'ONLY_DA';
            diff = daEff;
            diffCount++;
          } else {
            itemStatus = 'MATCH';
            matchCount++;
          }
        } else if (daStr === '' && esbStr !== '') {
          if (esbNum !== null && esbNum > 0) {
            itemStatus = 'MISSING_DA';
            diff = -esbEff;
            missingDaCount++;
          } else {
            itemStatus = 'MATCH';
            matchCount++;
          }
        } else if (esbNum !== null && daNum !== null) {
          if (esbEff <= 0 && daEff <= 0) {
            itemStatus = 'MATCH';
            matchCount++;
          } else {
            diff = daNum - esbNum;
            if (Math.abs(diff) <= 0.0001) {
              itemStatus = 'MATCH';
              matchCount++;
            } else {
              itemStatus = 'DIFF';
              diffCount++;
            }
          }
        } else if (daStr === esbStr) {
          itemStatus = 'MATCH';
          matchCount++;
        } else {
          itemStatus = 'DIFF';
          diffCount++;
        }

        diffs.push({
          row: r + 5,
          itemName: getDaItemName(r, updateNames[r] || ''),
          daValue: daNum,
          esbValue: esbNum,
          daRaw: daStr,
          esbRaw: esbStr,
          diff,
          status: itemStatus,
        });
      }

      const daAllEmpty = daLastIdx === -1;
      const slotStatus =
        diffCount === 0 && missingDaCount === 0
          ? 'MATCH'
          : daAllEmpty && hasPositiveEsb
            ? 'MISSING_DA'
            : 'DIFF';

      const message =
        slotStatus === 'MATCH'
          ? `Semua item > 0 sesuai dengan ESB (${rawFile.name}).`
          : slotStatus === 'MISSING_DA'
            ? `Kolom ${def.colLetter} di Sold - Item masih kosong (${missingDaCount} item > 0 siap diisi dari ESB).`
            : `${diffCount} selisih, ${missingDaCount} kosong di DA (khusus nilai > 0 · ${rawFile.name}).`;

      slots.push({
        key,
        day: def.day,
        dateStr: def.dateStr,
        tipe: def.tipe,
        targetCol: def.targetCol,
        colLetter: def.colLetter,
        status: slotStatus,
        esbFileName: rawFile.name,
        totalItems: soldValues.length,
        matchCount,
        diffCount,
        missingDaCount,
        message,
        esbValues: soldValues,
        diffs,
      });
    } catch (err) {
      if (err instanceof WorkspaceAuthError) throw err;
      slots.push({
        key,
        day: def.day,
        dateStr: def.dateStr,
        tipe: def.tipe,
        targetCol: def.targetCol,
        colLetter: def.colLetter,
        status: 'ERROR',
        totalItems: 0,
        matchCount: 0,
        diffCount: 0,
        missingDaCount: 0,
        message: err instanceof Error ? err.message : 'Gagal memproses slot.',
        esbValues: [],
        diffs: [],
      });
    }
  }

  onProgress?.('Selesai memeriksa semua tanggal.', totalSteps, totalSteps);
  return { success: true, slots };
}

export async function applyEsbSlotReplace(params: {
  spreadsheetId: string;
  sheetName: string;
  slot: EsbAuditSlotResult;
  token: string;
}): Promise<void> {
  const { spreadsheetId, sheetName, slot, token } = params;
  if (!slot.esbValues.length) {
    throw new Error('Tidak ada data ESB untuk ditulis.');
  }
  const endRow = 4 + slot.esbValues.length;
  const range = `${escapeSheetName(sheetName)}!${slot.colLetter}5:${slot.colLetter}${endRow}`;

  await fetchWorkspaceJson(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=RAW`,
    token,
    {
      method: 'PUT',
      body: JSON.stringify({
        range,
        majorDimension: 'ROWS',
        values: slot.esbValues,
      }),
    }
  );
}
