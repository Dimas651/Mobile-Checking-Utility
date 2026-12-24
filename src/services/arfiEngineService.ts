import * as XLSX from 'xlsx';
import type {
  ArfiAppOptions,
  ArfiHighlightResult,
  ArfiLockAction,
  ArfiLockResult,
  ArfiMonthOption,
  ArfiQuickAdjustResult,
  ArfiRecapResult,
  ArfiStoreOption,
  ArfiTargetMode,
  ArfiTargetSheet,
  ArfiUpdateStatusResult,
} from '../types/arfi';
import type { MasterFindingDropdowns, RootFolderConfig } from '../types/mcu';
import {
  QUICK_ADJUST_DEFAULTS,
  appendArfiFindingRow,
  getMasterFindingDropdowns,
  normalizeArfiKey,
  resolveArfiColumnValue,
  resolveArfiMatrixItem,
  type DropdownLookupInfo,
} from './arfiService';
import {
  MIME_GOOGLE_FOLDER,
  MIME_GOOGLE_SHEETS,
  MIME_GOOGLE_SHORTCUT,
  MIME_XLS,
  MIME_XLSX,
  MONTHS,
  WorkspaceAuthError,
  fetchWorkspaceJson,
} from './config';

export const DEFAULT_ARFI_DATA_SHEETS = [
  'Daily - SO',
  'In, TITO',
  'Waste - Management',
  'Penyusutan',
  'Variance - Usage',
  'Kitchen Supplies - SO',
];

const DUE_DATE_OFFSET_DAYS = 2;
const HIGHLIGHT_RGB = { red: 234 / 255, green: 67 / 255, blue: 53 / 255 };
const ADJUST_ORANGE_RGB = { red: 1, green: 153 / 255, blue: 0 };
const LOCK_PREFIX = 'ARFI_LOCK';
const EVIDENCE_FOLDER_NAME = 'Evidence Finding CC';

interface DriveItem {
  id: string;
  name: string;
  mimeType: string;
  shortcutDetails?: { targetId?: string; targetMimeType?: string };
}

interface GridRange {
  sheetId?: number;
  startRowIndex?: number;
  endRowIndex?: number;
  startColumnIndex?: number;
  endColumnIndex?: number;
}

interface DataValidationRule {
  condition?: {
    type?: string;
    values?: Array<{ userEnteredValue?: string }>;
  };
  strict?: boolean;
  showCustomUi?: boolean;
}

interface ConditionalFormatRule {
  ranges?: GridRange[];
  booleanRule?: {
    condition?: unknown;
    format?: {
      backgroundColor?: { red?: number; green?: number; blue?: number };
    };
  };
  gradientRule?: unknown;
}

interface ProtectedRangeMeta {
  protectedRangeId?: number;
  range?: GridRange;
  description?: string;
  editors?: {
    users?: string[];
    groups?: string[];
    domainUsersCanEdit?: boolean;
  };
}

interface SheetMeta {
  properties: {
    sheetId: number;
    title: string;
    hidden?: boolean;
    gridProperties?: { rowCount?: number; columnCount?: number };
  };
  merges?: GridRange[];
  protectedRanges?: ProtectedRangeMeta[];
  conditionalFormats?: ConditionalFormatRule[];
}

interface FindingRaw {
  dataDate: number;
  klasifikasi: string;
  findingSheet: string;
  rawItem: string;
  uom?: string;
  category: string;
  status: string;
}

function monthLabel(month: number): string {
  return MONTHS[Number(month) - 1]?.name || '';
}

function normalizeFolderName(name: string): string {
  return normalizeArfiKey(name).replace(/\s+/g, '');
}

function compactKey(name: string): string {
  return normalizeArfiKey(name).replace(/\s+/g, '');
}

function storeMatchKey(name: string): string {
  return normalizeArfiKey(name).split(' ').filter(Boolean).sort().join(' ');
}

function escapeSheetName(name: string): string {
  return `'${String(name || '').replace(/'/g, "''")}'`;
}

function columnToLetter(col1Based: number): string {
  let col = col1Based;
  let letter = '';
  while (col > 0) {
    const temp = (col - 1) % 26;
    letter = String.fromCharCode(temp + 65) + letter;
    col = (col - temp - 1) / 26;
  }
  return letter;
}

function monthTextMatches(text: string, month: number): boolean {
  const m = MONTHS[month - 1];
  if (!m) return false;
  const tokens = normalizeArfiKey(text).split(' ').filter(Boolean);
  const aliases = m.aliases.map(normalizeArfiKey);
  const two = ('0' + month).slice(-2);
  return tokens.some((t) => {
    if (t === String(month) || t === two) return true;
    return aliases.some(
      (a) => t === a || (a.length >= 4 && t.indexOf(a) === 0)
    );
  });
}

function isSpreadsheetMime(mime: string): boolean {
  return (
    mime === MIME_GOOGLE_SHEETS ||
    mime === MIME_XLSX ||
    mime === MIME_XLS ||
    mime.includes('spreadsheet') ||
    mime.includes('excel')
  );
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

function toNumberOrNull(val: unknown): number | null {
  if (val === '' || val === null || val === undefined) return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const cleaned = String(val).replace(/[\u00A0\s]/g, '').replace(',', '.');
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function toPercentPointsOrNull(display: unknown, raw: unknown): number | null {
  const s = String(display ?? '').trim();
  if (s) {
    const n = toNumberOrNull(s.replace(/%/g, ''));
    if (n !== null) return n;
  }
  return toNumberOrNull(raw);
}

function rowHasAdjustByCC(row: unknown[]): boolean {
  return row.join(' ').toUpperCase().includes('ADJUST BY CC');
}

function isVarianceAnomaly(
  category: string,
  itemUpper: string,
  qty: number,
  lamp: string
): boolean {
  const absQty = Math.abs(qty);
  const isLampRed = lamp.includes('🔴');

  switch (category) {
    case 'BUAH POTONG':
    case 'BUAH FROZEN':
      if (absQty > 2) return true;
      if (absQty >= 1 && isLampRed) return true;
      return false;
    case 'BUAH PERAS':
      if (absQty > 0.5) return true;
      if (absQty >= 0.5 && isLampRed) return true;
      return false;
    case 'CEMILAN':
      if (itemUpper === 'SINGKONG') return absQty >= 87.5;
      if (itemUpper === 'KENTANG GORENG') return absQty >= 200;
      return qty !== 0 && isLampRed;
    case 'NEW PRODUCT DEVELOPMENT':
      if (itemUpper === 'KURMA') return absQty >= 50 || isLampRed;
      if (itemUpper === 'AIR KELAPA') return absQty >= 200 || isLampRed;
      if (itemUpper === 'DAGING KELAPA') return absQty >= 0.1 || isLampRed;
      if (
        itemUpper === 'BAKMIE' ||
        itemUpper === 'BAKSO' ||
        itemUpper === 'TAHU WALIK'
      ) {
        return qty !== 0 && isLampRed;
      }
      return false;
    default:
      return false;
  }
}

function findSheetMetaFlexible(
  sheets: SheetMeta[],
  targetName: string
): SheetMeta | null {
  const targetNorm = normalizeArfiKey(targetName);
  for (const s of sheets) {
    if (normalizeArfiKey(s.properties.title) === targetNorm) return s;
  }
  for (const s of sheets) {
    if (normalizeArfiKey(s.properties.title).includes(targetNorm)) return s;
  }
  return null;
}

function findSheetMetaExact(
  sheets: SheetMeta[],
  targetName: string
): SheetMeta | null {
  const lower = targetName.trim().toLowerCase();
  return (
    sheets.find((s) => s.properties.title.trim().toLowerCase() === lower) || null
  );
}

/** Convert Google Sheets serial date (days since 1899-12-30) to local Date */
function serialToDate(serial: number): Date {
  const utcMs = Math.round((serial - 25569) * 86400 * 1000);
  const d = new Date(utcMs);
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

function parseCellToDay(val: unknown): number | null {
  if (val === '' || val === null || val === undefined) return null;
  if (typeof val === 'number' && Number.isFinite(val)) {
    if (val > 20000) return serialToDate(val).getDate();
    if (Math.floor(val) === val && val >= 1 && val <= 31) return val;
    return null;
  }
  const s = String(val).trim();
  const n = parseInt(s, 10);
  if (!isNaN(n) && n >= 1 && n <= 31) return n;
  return null;
}

function parseCellToDueDate(
  val: unknown,
  year: number,
  month: number
): Date | null {
  if (val === '' || val === null || val === undefined) return null;
  if (typeof val === 'number' && Number.isFinite(val)) {
    if (val > 20000) return serialToDate(val);
    const dn = Math.floor(val);
    if (dn >= 1 && dn <= 31) return new Date(year, month - 1, dn);
    return null;
  }
  const s = String(val).trim();
  const parsedDate = Date.parse(s);
  if (!/^\d{1,2}$/.test(s) && !isNaN(parsedDate)) {
    const d = new Date(parsedDate);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }
  const dn = parseInt(s, 10);
  if (!isNaN(dn) && dn >= 1 && dn <= 31) return new Date(year, month - 1, dn);
  return null;
}

/* ============================================================================
 * DRIVE HELPERS
 * ============================================================================ */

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
    if (Array.isArray(res.files)) all.push(...res.files);
    pageToken = res.nextPageToken || '';
  } while (pageToken);
  return all;
}

async function findChildFolderByName(
  parentId: string,
  name: string,
  token: string
): Promise<DriveItem | null> {
  const children = await listFolderChildren(parentId, token);
  const target = normalizeFolderName(name);
  for (const raw of children) {
    const c = resolveShortcut(raw);
    if (
      c &&
      c.mimeType === MIME_GOOGLE_FOLDER &&
      normalizeFolderName(c.name) === target
    ) {
      return c;
    }
  }
  return null;
}

async function findMonthFolders(
  rootId: string,
  year: string,
  month: number,
  token: string
): Promise<DriveItem[]> {
  const yearFolder = await findChildFolderByName(rootId, year, token);
  if (!yearFolder) return [];
  const children = await listFolderChildren(yearFolder.id, token);
  return children
    .map(resolveShortcut)
    .filter(
      (c): c is DriveItem =>
        c !== null &&
        c.mimeType === MIME_GOOGLE_FOLDER &&
        monthTextMatches(c.name, month)
    );
}

async function collectFilesDeep(
  folderId: string,
  depth: number,
  files: DriveItem[],
  seen: Set<string>,
  skipped: string[],
  folderNames: string[],
  parentLabel: string,
  token: string
): Promise<void> {
  const children = await listFolderChildren(folderId, token);
  const subFolders: DriveItem[] = [];

  for (const raw of children) {
    const f = resolveShortcut(raw);
    if (!f) continue;
    if (f.mimeType === MIME_GOOGLE_FOLDER) {
      subFolders.push(f);
      continue;
    }
    if (seen.has(f.id)) continue;
    seen.add(f.id);
    if (isSpreadsheetMime(f.mimeType)) {
      files.push(f);
    } else {
      skipped.push(
        `${f.name} [${f.mimeType.replace('application/vnd.google-apps.', 'gdrive:')}]`
      );
    }
  }

  if (depth <= 0) return;
  for (const sf of subFolders) {
    const label = `${parentLabel}/${sf.name}`;
    folderNames.push(label);
    await collectFilesDeep(
      sf.id,
      depth - 1,
      files,
      seen,
      skipped,
      folderNames,
      label,
      token
    );
  }
}

async function readMonthFolders(
  monthFolders: DriveItem[],
  token: string
): Promise<{ files: DriveItem[]; skipped: string[]; folderNames: string[] }> {
  const files: DriveItem[] = [];
  const seen = new Set<string>();
  const skipped: string[] = [];
  const folderNames: string[] = [];
  for (const mf of monthFolders) {
    folderNames.push(mf.name);
    await collectFilesDeep(
      mf.id,
      2,
      files,
      seen,
      skipped,
      folderNames,
      mf.name,
      token
    );
  }
  return { files, skipped, folderNames };
}

function extractStoreName(
  fileName: string,
  protectedTokens: Record<string, boolean>
): string | null {
  const base = String(fileName || '')
    .replace(/\.(xlsx?|xlsm|gsheet)$/i, '')
    .trim()
    .replace(/^\d{1,3}\s*[.)]\s*/, '');
  const tokens = base.split(/[\s\-\u2013\u2014:_]+/).filter(Boolean);
  const monthTokens: Record<string, boolean> = {};
  for (const m of MONTHS) {
    for (const a of m.aliases) monthTokens[normalizeArfiKey(a)] = true;
  }
  const wrapperWords = new Set([
    'DATA',
    'ANALYSIS',
    'ANALISIS',
    'ANALISA',
    'COPY',
    'OF',
    'SALINAN',
    'DARI',
  ]);
  const isNoise = (t: string): boolean => {
    const k = normalizeArfiKey(t);
    if (!k) return true;
    if (protectedTokens[k]) return false;
    if (/^20\d{2}$/.test(k) || monthTokens[k] || wrapperWords.has(k)) {
      return true;
    }
    const glued = k.match(/^([A-Z]+)(20\d{2})$/);
    return !!(glued && monthTokens[glued[1]]);
  };
  while (tokens.length && isNoise(tokens[0])) tokens.shift();
  while (tokens.length && isNoise(tokens[tokens.length - 1])) tokens.pop();
  return tokens.join(' ').trim() || null;
}

function buildStoreEntries(
  files: DriveItem[],
  regionMap: Record<string, 'REGION 1' | 'REGION 2'>
): { entries: ArfiStoreOption[]; unmatchedHandle: string[] } {
  const handleByCompact: Record<
    string,
    { name: string; region: 'REGION 1' | 'REGION 2' }
  > = {};
  const handleByTokens: Record<
    string,
    { name: string; region: 'REGION 1' | 'REGION 2' }
  > = {};
  const protectedTokens: Record<string, boolean> = {};

  for (const n of Object.keys(regionMap)) {
    const h = { name: n, region: regionMap[n] };
    handleByCompact[compactKey(n)] = h;
    handleByTokens[storeMatchKey(n)] = h;
    for (const t of normalizeArfiKey(n).split(' ')) {
      if (t) protectedTokens[t] = true;
    }
  }

  const byKey: Record<
    string,
    {
      h: { name: string; region: 'REGION 1' | 'REGION 2' } | null;
      label: string;
      info: DriveItem;
      isGs: boolean;
    }
  > = {};

  for (const f of files) {
    const raw = extractStoreName(f.name, protectedTokens);
    if (!raw) continue;
    const compact = compactKey(raw);
    if (!compact) continue;
    const h =
      handleByCompact[compact] || handleByTokens[storeMatchKey(raw)] || null;
    const key = h ? `H:${h.name}` : `F:${compact}`;
    const isGs = f.mimeType === MIME_GOOGLE_SHEETS;
    if (byKey[key] && (byKey[key].isGs || !isGs)) continue;
    byKey[key] = { h, label: raw.toUpperCase(), info: f, isGs };
  }

  const claimed = new Set<string>();
  const entries: ArfiStoreOption[] = Object.keys(byKey)
    .map((k) => {
      const e = byKey[k];
      if (e.h) claimed.add(e.h.name);
      return {
        id: e.info.id,
        name: e.h ? e.h.name : e.label,
        region: e.h ? e.h.region : ('' as const),
        fileName: e.info.name,
        mimeType: e.info.mimeType,
        matched: !!e.h,
        isGoogleSheet: e.isGs,
      };
    })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  const unmatchedHandle = Object.keys(regionMap)
    .filter((n) => !claimed.has(n))
    .sort();
  return { entries, unmatchedHandle };
}

async function findMonthlyFindingFile(
  findingRootId: string,
  year: string,
  month: number,
  token: string
): Promise<{ id: string; name: string } | null> {
  if (!findingRootId) return null;
  const yearFolder = await findChildFolderByName(findingRootId, year, token);
  if (!yearFolder) return null;

  const children = await listFolderChildren(yearFolder.id, token);
  let candidates: DriveItem[] = [];

  for (const raw of children) {
    const c = resolveShortcut(raw);
    if (!c) continue;
    if (
      c.mimeType === MIME_GOOGLE_SHEETS &&
      monthTextMatches(c.name.replace(/\.xlsx?$/i, ''), month)
    ) {
      candidates.push(c);
    }
  }

  const monthFolders = children
    .map(resolveShortcut)
    .filter(
      (c): c is DriveItem =>
        c !== null &&
        c.mimeType === MIME_GOOGLE_FOLDER &&
        monthTextMatches(c.name, month)
    );
  for (const mf of monthFolders) {
    const mfChildren = await listFolderChildren(mf.id, token);
    for (const raw of mfChildren) {
      const c = resolveShortcut(raw);
      if (c && c.mimeType === MIME_GOOGLE_SHEETS) candidates.push(c);
    }
  }

  if (!candidates.length) return null;
  if (candidates.length > 1) {
    const named = candidates.filter((f) =>
      normalizeArfiKey(f.name).includes('FINDING')
    );
    if (named.length) candidates = named;
  }
  if (candidates.length > 1) {
    throw new Error(
      `Nama file Finding bulan ${monthLabel(month)} ${year} ambigu. Pastikan hanya ada satu file yang namanya mencantumkan bulan tersebut.`
    );
  }
  return { id: candidates[0].id, name: candidates[0].name };
}

async function buildStoreRegionMap(
  findingFileId: string,
  token: string
): Promise<Record<string, 'REGION 1' | 'REGION 2'>> {
  const range = encodeURIComponent("'STORE HANDLE'!A1:Z200");
  const res = await fetchWorkspaceJson<{ values?: string[][] }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(findingFileId)}/values/${range}`,
    token
  );
  const data = res.values || [];
  if (!data.length) return {};

  let colR1 = 1;
  let colR2 = 2;
  for (let r = 0; r < Math.min(3, data.length); r++) {
    for (let c = 0; c < (data[r]?.length || 0); c++) {
      const h = String(data[r][c] || '').trim().toUpperCase();
      if (h === 'REGION 1') colR1 = c;
      if (h === 'REGION 2') colR2 = c;
    }
  }

  const map: Record<string, 'REGION 1' | 'REGION 2'> = {};
  for (let r = 1; r < data.length; r++) {
    const reg1 = String(data[r]?.[colR1] || '').trim().toUpperCase();
    const reg2 = String(data[r]?.[colR2] || '').trim().toUpperCase();
    if (reg1 && reg1 !== 'REGION 1') map[reg1] = 'REGION 1';
    if (reg2 && reg2 !== 'REGION 2') map[reg2] = 'REGION 2';
  }
  return map;
}

/* ============================================================================
 * SPREADSHEET DATA LOADING (GOOGLE SHEETS + IN-BROWSER XLSX)
 * ============================================================================ */

interface StoreWorkbookData {
  isGoogleSheet: boolean;
  sheetNames: string[];
  sheetMetas: SheetMeta[];
  readSheet: (
    targetName: string
  ) => Promise<{
    title: string;
    sheetId?: number;
    values: Array<Array<string | number>>;
    displayValues: string[][];
    meta?: SheetMeta;
  } | null>;
}

async function openStoreWorkbook(
  store: ArfiStoreOption,
  token: string
): Promise<StoreWorkbookData> {
  if (store.isGoogleSheet) {
    const metaRes = await fetchWorkspaceJson<{ sheets?: SheetMeta[] }>(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(store.id)}?fields=sheets(properties(sheetId,title,hidden,gridProperties(rowCount,columnCount)))`,
      token
    );
    const sheetMetas = metaRes.sheets || [];
    const sheetNames = sheetMetas.map((s) => s.properties.title);
    const cache = new Map<
      string,
      {
        title: string;
        sheetId: number;
        values: Array<Array<string | number>>;
        displayValues: string[][];
        meta: SheetMeta;
      }
    >();

    return {
      isGoogleSheet: true,
      sheetNames,
      sheetMetas,
      async readSheet(targetName: string) {
        const found = findSheetMetaFlexible(sheetMetas, targetName);
        if (!found) return null;
        const title = found.properties.title;
        if (cache.has(title)) return cache.get(title)!;
        const esc = encodeURIComponent(escapeSheetName(title));
        const [valRes, dispRes] = await Promise.all([
          fetchWorkspaceJson<{ values?: Array<Array<string | number>> }>(
            `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(store.id)}/values/${esc}?valueRenderOption=UNFORMATTED_VALUE`,
            token
          ),
          fetchWorkspaceJson<{ values?: string[][] }>(
            `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(store.id)}/values/${esc}?valueRenderOption=FORMATTED_VALUE`,
            token
          ),
        ]);
        const out = {
          title,
          sheetId: found.properties.sheetId,
          values: valRes.values || [],
          displayValues: dispRes.values || [],
          meta: found,
        };
        cache.set(title, out);
        return out;
      },
    };
  }

  // Binary Excel (.xlsx / .xls) parsed in browser — no Drive temp files created!
  const dlRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(store.id)}?alt=media&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (dlRes.status === 401) throw new WorkspaceAuthError();
  if (!dlRes.ok) {
    throw new Error(`Gagal mengunduh file Excel "${store.fileName}" (HTTP ${dlRes.status})`);
  }
  const buffer = await dlRes.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array', cellDates: false });
  const sheetNames = wb.SheetNames.slice();

  return {
    isGoogleSheet: false,
    sheetNames,
    sheetMetas: [],
    async readSheet(targetName: string) {
      const targetNorm = normalizeArfiKey(targetName);
      let matched = sheetNames.find((n) => normalizeArfiKey(n) === targetNorm);
      if (!matched) {
        matched = sheetNames.find((n) =>
          normalizeArfiKey(n).includes(targetNorm)
        );
      }
      if (!matched) return null;
      const ws = wb.Sheets[matched];
      const rawRows = XLSX.utils.sheet_to_json<
        Array<string | number | boolean | null>
      >(ws, { header: 1, defval: '', raw: true });
      const fmtRows = XLSX.utils.sheet_to_json<string[]>(ws, {
        header: 1,
        defval: '',
        raw: false,
      });
      const values = rawRows.map((row) =>
        (Array.isArray(row) ? row : []).map((c) => {
          if (c === null || c === undefined) return '';
          if (typeof c === 'number' || typeof c === 'string') return c;
          return String(c);
        })
      );
      const displayValues = fmtRows.map((row) =>
        (Array.isArray(row) ? row : []).map((c) => String(c ?? ''))
      );
      return { title: matched, values, displayValues };
    },
  };
}

/* ============================================================================
 * 1. APP OPTIONS (YEARS, MONTHS, STORES, SHEETS)
 * ============================================================================ */

export async function getArfiAppOptions(
  token: string,
  config: RootFolderConfig,
  year = '',
  month = 0
): Promise<ArfiAppOptions> {
  const yearSet = new Set<string>();
  const scanYears = async (rootId: string) => {
    if (!rootId) return;
    try {
      const kids = await listFolderChildren(rootId, token);
      for (const raw of kids) {
        const c = resolveShortcut(raw);
        if (
          c &&
          c.mimeType === MIME_GOOGLE_FOLDER &&
          /^20\d{2}$/.test(c.name.trim())
        ) {
          yearSet.add(c.name.trim());
        }
      }
    } catch {
      // ignore individual root failures
    }
  };
  await Promise.all([
    scanYears(config.dataAnalysisRootId),
    scanYears(config.findingRootId),
  ]);
  const years = Array.from(yearSet).sort();

  const now = new Date();
  let selectedYear = String(year || '').trim();
  if (!selectedYear) {
    selectedYear = years.includes(String(now.getFullYear()))
      ? String(now.getFullYear())
      : years.length
        ? years[years.length - 1]
        : String(now.getFullYear());
  }

  const avail: Record<number, { data: boolean; finding: boolean }> = {};
  for (const m of MONTHS) avail[m.value] = { data: false, finding: false };

  const [dataYear, findingYear] = await Promise.all([
    findChildFolderByName(config.dataAnalysisRootId, selectedYear, token).catch(
      () => null
    ),
    findChildFolderByName(config.findingRootId, selectedYear, token).catch(
      () => null
    ),
  ]);

  if (dataYear) {
    const kids = await listFolderChildren(dataYear.id, token);
    const folderNames = kids
      .map(resolveShortcut)
      .filter((c): c is DriveItem => c !== null && c.mimeType === MIME_GOOGLE_FOLDER)
      .map((c) => c.name);
    for (const m of MONTHS) {
      avail[m.value].data = folderNames.some((n) =>
        monthTextMatches(n, m.value)
      );
    }
  }

  if (findingYear) {
    const kids = await listFolderChildren(findingYear.id, token);
    const resolved = kids
      .map(resolveShortcut)
      .filter((c): c is DriveItem => c !== null);
    const sheetNames = resolved
      .filter((c) => c.mimeType === MIME_GOOGLE_SHEETS)
      .map((c) => c.name.replace(/\.xlsx?$/i, ''));
    const folderNames = resolved
      .filter((c) => c.mimeType === MIME_GOOGLE_FOLDER)
      .map((c) => c.name);
    for (const m of MONTHS) {
      avail[m.value].finding =
        sheetNames.some((n) => monthTextMatches(n, m.value)) ||
        folderNames.some((n) => monthTextMatches(n, m.value));
    }
  }

  let selectedMonth = Number(month || 0);
  if (!selectedMonth) {
    selectedMonth =
      Number(selectedYear) === now.getFullYear() ? now.getMonth() + 1 : 12;
    const a = avail[selectedMonth];
    if (!(a && (a.data || a.finding))) {
      for (let m = 12; m >= 1; m--) {
        if (avail[m].data && avail[m].finding) {
          selectedMonth = m;
          break;
        }
      }
      if (!avail[selectedMonth].data) {
        for (let m = 12; m >= 1; m--) {
          if (avail[m].data) {
            selectedMonth = m;
            break;
          }
        }
      }
    }
  }

  const monthsOut: ArfiMonthOption[] = MONTHS.map((m) => ({
    value: m.value,
    name: m.name,
    hasData: avail[m.value].data,
    hasFinding: avail[m.value].finding,
  }));

  const base: ArfiAppOptions = {
    years,
    months: monthsOut,
    selectedYear,
    selectedMonth,
    stores: [],
    unmatchedHandle: [],
    availableSheets: DEFAULT_ARFI_DATA_SHEETS.slice(),
    findingFileName: '',
    findingFileId: '',
    warning: '',
    findingWarning: '',
    dataWarning: '',
  };

  let findingInfo: { id: string; name: string } | null = null;
  let regionMap: Record<string, 'REGION 1' | 'REGION 2'> = {};
  try {
    findingInfo = await findMonthlyFindingFile(
      config.findingRootId,
      selectedYear,
      selectedMonth,
      token
    );
  } catch (err) {
    if (err instanceof WorkspaceAuthError) throw err;
    base.findingWarning = err instanceof Error ? err.message : String(err);
  }

  if (findingInfo) {
    base.findingFileId = findingInfo.id;
    base.findingFileName = findingInfo.name;
    try {
      regionMap = await buildStoreRegionMap(findingInfo.id, token);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) throw err;
      base.findingWarning = err instanceof Error ? err.message : String(err);
    }
  } else if (!base.findingWarning) {
    base.findingWarning = `File Finding ${monthLabel(selectedMonth)} ${selectedYear} belum ditemukan di folder Finding/${selectedYear} (harus berformat Google Sheets dan memuat nama bulan).`;
  }

  const sourceMonthFolders = await findMonthFolders(
    config.dataAnalysisRootId,
    selectedYear,
    selectedMonth,
    token
  );
  if (!sourceMonthFolders.length) {
    base.dataWarning = `Folder Data Analysis untuk ${monthLabel(selectedMonth)} ${selectedYear} belum ditemukan (struktur: Tahun > Bulan).`;
    base.warning = base.findingWarning || base.dataWarning;
    return base;
  }

  const folderContents = await readMonthFolders(sourceMonthFolders, token);
  const built = buildStoreEntries(folderContents.files, regionMap);
  base.stores = built.entries;
  base.unmatchedHandle = findingInfo ? built.unmatchedHandle : [];

  const sampleGs = built.entries.find((e) => e.isGoogleSheet);
  if (sampleGs) {
    try {
      const meta = await fetchWorkspaceJson<{ sheets?: SheetMeta[] }>(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sampleGs.id)}?fields=sheets.properties(title,hidden)`,
        token
      );
      const visible = (meta.sheets || [])
        .filter((s) => !s.properties.hidden)
        .map((s) => s.properties.title);
      if (visible.length > 0) base.availableSheets = visible;
    } catch {
      // keep default sheet list
    }
  }

  if (!base.stores.length) {
    base.dataWarning = `Tidak ada file spreadsheet di folder ${monthLabel(selectedMonth)} ${selectedYear}.`;
  }
  const extraWarnings: string[] = [];
  if (base.dataWarning) extraWarnings.push(base.dataWarning);
  if (folderContents.folderNames.length > 1) {
    extraWarnings.push(
      `${folderContents.folderNames.length} folder cocok bulan ini dan semuanya dibaca: ${folderContents.folderNames.join('; ')}.`
    );
  }
  if (folderContents.skipped.length > 0) {
    const s = folderContents.skipped;
    extraWarnings.push(
      `${s.length} item di folder bulan ini tidak terbaca sebagai file store: ${s.slice(0, 8).join('; ')}${s.length > 8 ? '; ...' : ''}.`
    );
  }
  base.dataWarning = extraWarnings.join(' ');
  base.warning = [base.findingWarning, base.dataWarning]
    .filter(Boolean)
    .join(' ');
  return base;
}

/* ============================================================================
 * 2. RULE ENGINE (EXACT PORT OF Code.gs collectStoreFindings_)
 * ============================================================================ */

async function collectStoreFindings(
  wb: StoreWorkbookData,
  storeName: string,
  startDay: number,
  endDay: number,
  targetMode: ArfiTargetMode
): Promise<{
  findings: FindingRaw[];
  newArrivals: string[];
  sheetOk: Record<string, boolean>;
  highlightTargets: {
    penCells: Array<{ row: number; col: number }>;
    varCells: Array<{ row: number; col: number }>;
    kitCells: Array<{ row: number; col: number }>;
    penSheet?: { title: string; sheetId?: number };
    varSheet?: { title: string; sheetId?: number };
    kitSheet?: { title: string; sheetId?: number };
  };
}> {
  const findings: FindingRaw[] = [];
  const newArrivals: string[] = [];
  const sheetOk: Record<string, boolean> = {};
  const highlightTargets: {
    penCells: Array<{ row: number; col: number }>;
    varCells: Array<{ row: number; col: number }>;
    kitCells: Array<{ row: number; col: number }>;
    penSheet?: { title: string; sheetId?: number };
    varSheet?: { title: string; sheetId?: number };
    kitSheet?: { title: string; sheetId?: number };
  } = { penCells: [], varCells: [], kitCells: [] };

  const checkPen =
    targetMode === 'ALL' ||
    targetMode === 'BOTH' ||
    targetMode === 'PENYUSUTAN';
  const checkVar =
    targetMode === 'ALL' || targetMode === 'BOTH' || targetMode === 'VARIANCE';
  const checkKit = targetMode === 'ALL' || targetMode === 'KITCHEN';

  if (checkPen) {
    const shPen = await wb.readSheet('Penyusutan');
    sheetOk['PENYUSUTAN'] = Boolean(shPen);
    if (shPen && shPen.values.length >= 4) {
      highlightTargets.penSheet = {
        title: shPen.title,
        sheetId: shPen.sheetId,
      };
      const penData = shPen.values;
      const penDisplay = shPen.displayValues;
      let penCategory = 'BUAH POTONG';

      for (let r = 0; r < penData.length; r++) {
        const row = penData[r] || [];
        if (rowHasAdjustByCC(row)) continue;

        const colA = normalizeArfiKey(String(row[0] ?? ''));
        const rawItem = String(row[1] ?? '').trim();
        const itemUpper = normalizeArfiKey(rawItem);
        if (!rawItem) continue;
        if (
          colA === 'SKU' ||
          itemUpper === 'BUAH POTONG' ||
          itemUpper === 'BUAH PERAS' ||
          itemUpper === 'TOTAL'
        ) {
          if (itemUpper === 'BUAH POTONG' || itemUpper === 'BUAH PERAS') {
            penCategory = itemUpper;
          }
          continue;
        }

        for (let d = startDay; d <= endDay; d++) {
          const sysCol = 4 + (d - 1) * 5;
          const actCol = 5 + (d - 1) * 5;
          const qtyCol = 6 + (d - 1) * 5;
          const pctCol = 7 + (d - 1) * 5;
          const lampCol = 8 + (d - 1) * 5;
          if (lampCol >= row.length) break;

          const sys = toNumberOrNull(row[sysCol]);
          const act = toNumberOrNull(row[actCol]);
          const qty = toNumberOrNull(row[qtyCol]);
          const pct = toPercentPointsOrNull(penDisplay[r]?.[pctCol], row[pctCol]);
          const lamp = String(row[lampCol] ?? '').trim();

          if (lamp.includes('\u26AA')) continue;
          if (qty === null) continue;

          const isLampRed = lamp.includes('🔴');
          if (isLampRed && qty === 0 && (pct === 0 || pct === null)) {
            if ((sys !== null && sys !== 0) || (act !== null && act !== 0)) {
              newArrivals.push(`${storeName} | Tgl ${d} : ${rawItem} (Utuh)`);
            }
            continue;
          }
          if (isLampRed && pct !== null && Math.round(Math.abs(pct) * 100) / 100 === 100) {
            continue;
          }
          if (isLampRed && pct === 0) continue;

          const isPlusAnomaly = qty > 0;
          const isRedPctAnomaly = isLampRed && pct !== null && Math.abs(pct) > 6;
          if (isPlusAnomaly || isRedPctAnomaly) {
            findings.push({
              dataDate: d,
              klasifikasi: 'ANOMALI DATA',
              findingSheet: 'PENYUSUTAN',
              rawItem,
              category: penCategory,
              status: 'On Progress',
            });
            highlightTargets.penCells.push({ row: r + 1, col: qtyCol + 1 });
            highlightTargets.penCells.push({ row: r + 1, col: pctCol + 1 });
          }
        }
      }
    }
  }

  if (checkVar) {
    const shVar = await wb.readSheet('Variance - Usage');
    sheetOk['ANALYSIS USAGE'] = Boolean(shVar);
    if (shVar && shVar.values.length >= 4) {
      highlightTargets.varSheet = {
        title: shVar.title,
        sheetId: shVar.sheetId,
      };
      const varData = shVar.values;
      let currentCategory = '';
      const knownCategories = [
        'BUAH POTONG',
        'BUAH FROZEN',
        'BUAH PERAS',
        'CEMILAN',
        'NEW PRODUCT DEVELOPMENT',
      ];

      for (let r = 0; r < varData.length; r++) {
        const row = varData[r] || [];
        const sku = normalizeArfiKey(String(row[0] ?? ''));
        const rawItem = String(row[1] ?? '').trim();
        const itemUpper = normalizeArfiKey(rawItem);
        if (!rawItem) continue;
        if (
          sku === 'SKU' ||
          knownCategories.includes(itemUpper) ||
          itemUpper === 'TOTAL'
        ) {
          if (knownCategories.includes(itemUpper)) currentCategory = itemUpper;
          continue;
        }
        if (!currentCategory || rowHasAdjustByCC(row)) continue;

        for (let d = startDay; d <= endDay; d++) {
          const sysCol = 4 + (d - 1) * 5;
          const qtyCol = 6 + (d - 1) * 5;
          const lampCol = 8 + (d - 1) * 5;
          if (lampCol >= row.length) break;

          const sys = toNumberOrNull(row[sysCol]);
          const qty = toNumberOrNull(row[qtyCol]);
          const lamp = String(row[lampCol] ?? '').trim();

          if (lamp.includes('\u26AA')) continue;
          if (qty === null) continue;
          if (sys === 0) continue;

          if (isVarianceAnomaly(currentCategory, itemUpper, qty, lamp)) {
            findings.push({
              dataDate: d,
              klasifikasi: 'DATA VARIANCE ±',
              findingSheet: 'ANALYSIS - USAGE',
              rawItem,
              category: currentCategory,
              status: 'On Progress',
            });
            highlightTargets.varCells.push({ row: r + 1, col: qtyCol + 1 });
          }
        }
      }
    }
  }

  if (checkKit) {
    const shKit = await wb.readSheet('Kitchen Supplies - SO');
    sheetOk['KITCHEN SUPPLIES SO'] = Boolean(shKit);
    if (shKit && shKit.values.length >= 5) {
      highlightTargets.kitSheet = {
        title: shKit.title,
        sheetId: shKit.sheetId,
      };
      const kitData = shKit.values;
      for (let r = 0; r < kitData.length; r++) {
        const row = kitData[r] || [];
        if (rowHasAdjustByCC(row)) continue;

        const colA = normalizeArfiKey(String(row[0] ?? ''));
        const rawItem = String(row[1] ?? '').trim();
        const uom = String(row[2] ?? '').trim();
        const itemUpper = normalizeArfiKey(rawItem);
        if (!rawItem) continue;
        if (
          colA === 'SKU' ||
          itemUpper === 'KITCHEN SUPPLIES' ||
          itemUpper === 'TOTAL'
        ) {
          continue;
        }

        for (let d = startDay; d <= endDay; d++) {
          const usageCol = 8 + (d - 1) * 3;
          if (usageCol >= row.length) break;
          const usage = toNumberOrNull(row[usageCol]);
          if (usage === null) continue;
          if (usage < 0) {
            findings.push({
              dataDate: d,
              klasifikasi: 'Kesalahan Penginputan',
              findingSheet: 'Kitchen Supplies - SO',
              rawItem,
              uom,
              category: 'KITCHEN SUPPLIES',
              status: 'On Progress',
            });
            highlightTargets.kitCells.push({ row: r + 1, col: usageCol + 1 });
          }
        }
      }
    }
  }

  return { findings, newArrivals, sheetOk, highlightTargets };
}

/* ============================================================================
 * 3. VALIDATION & FINDING SHEET HELPERS
 * ============================================================================ */

function buildLookupFromList(
  list: string[],
  strict: boolean,
  rule?: DataValidationRule
): DropdownLookupInfo & { rule?: DataValidationRule } {
  const exactMap: Record<string, string> = {};
  const clean: string[] = [];
  for (const raw of list) {
    const v = String(raw || '').trim();
    if (!v) continue;
    clean.push(v);
    exactMap[normalizeArfiKey(v)] = v;
  }
  return { strict, exactMap, list: clean, rule };
}

async function resolveValidationRule(
  spreadsheetId: string,
  sheetTitle: string,
  rule: DataValidationRule | undefined,
  token: string
): Promise<{ list: string[]; strict: boolean; rule: DataValidationRule } | null> {
  if (!rule?.condition?.type) return null;
  const type = rule.condition.type;
  const vals = rule.condition.values || [];
  const strict = Boolean(rule.strict);

  if (type === 'ONE_OF_LIST') {
    const list = vals
      .map((v) => String(v.userEnteredValue || '').trim())
      .filter(Boolean);
    return list.length > 0 ? { list, strict, rule } : null;
  }
  if (type === 'ONE_OF_RANGE') {
    const rawFormula = String(vals[0]?.userEnteredValue || '').trim();
    if (!rawFormula) return null;
    let rangeStr = rawFormula.startsWith('=') ? rawFormula.slice(1) : rawFormula;
    if (!rangeStr.includes('!')) rangeStr = `${escapeSheetName(sheetTitle)}!${rangeStr}`;
    try {
      const res = await fetchWorkspaceJson<{ values?: string[][] }>(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(rangeStr)}`,
        token
      );
      const flat = (res.values || [])
        .flat()
        .map((v) => String(v || '').trim())
        .filter(Boolean);
      return flat.length > 0 ? { list: flat, strict, rule } : null;
    } catch {
      return null;
    }
  }
  return null;
}

async function readRegionSheetState(
  findingFileId: string,
  sheetMeta: SheetMeta,
  token: string
): Promise<{
  lastDataRow: number;
  orphanRows: number[];
  allRows: Array<Array<string | number>>;
  existingKeys: Set<string>;
  lookups: Record<
    'E' | 'F' | 'G' | 'H' | 'I',
    DropdownLookupInfo & { rule?: DataValidationRule }
  >;
}> {
  const title = sheetMeta.properties.title;
  const rowCount = sheetMeta.properties.gridProperties?.rowCount ?? 1000;
  const valRes = await fetchWorkspaceJson<{
    values?: Array<Array<string | number>>;
  }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(findingFileId)}/values/${encodeURIComponent(`${escapeSheetName(title)}!A1:J`)}?valueRenderOption=UNFORMATTED_VALUE`,
    token
  );
  const allRows = valRes.values || [];

  const orphanRows: number[] = [];
  let lastDataRow = 1;
  for (let r = allRows.length - 1; r >= 1; r--) {
    const hasMeta =
      String(allRows[r]?.[0] ?? '').trim() !== '' ||
      String(allRows[r]?.[3] ?? '').trim() !== '';
    const hasItem = String(allRows[r]?.[6] ?? '').trim() !== '';
    if (!hasMeta && !hasItem) continue;
    if (hasMeta && !hasItem) orphanRows.push(r + 1);
    else {
      lastDataRow = r + 1;
      break;
    }
  }

  const existingKeys = new Set<string>();
  for (let r = 1; r < lastDataRow; r++) {
    const row = allRows[r] || [];
    const item = String(row[6] ?? '').trim();
    if (!item) continue;
    const dNum = parseCellToDay(row[0]);
    const dStr = dNum !== null ? String(dNum) : String(row[0] ?? '').trim();
    const key = [
      dStr,
      String(row[3] ?? '').trim().toUpperCase(),
      normalizeArfiKey(String(row[5] ?? '')),
      normalizeArfiKey(String(row[4] ?? '')),
      normalizeArfiKey(item),
    ].join('|');
    existingKeys.add(key);
  }

  const targetRow = Math.min(lastDataRow + 1, rowCount);
  const probeRows = Array.from(
    new Set([targetRow, Math.max(2, lastDataRow), 10, 2].filter((r) => r >= 2 && r <= rowCount))
  );
  const rangeParams = probeRows
    .map((r) => `ranges=${encodeURIComponent(`${escapeSheetName(title)}!E${r}:I${r}`)}`)
    .join('&');
  const meta = await fetchWorkspaceJson<{
    sheets?: Array<{
      data?: Array<{
        rowData?: Array<{
          values?: Array<{ dataValidation?: DataValidationRule }>;
        }>;
      }>;
    }>;
  }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(findingFileId)}?${rangeParams}&fields=sheets.data.rowData.values.dataValidation`,
    token
  );
  const blocks = meta.sheets?.[0]?.data || [];

  const getColLookup = async (offset: number) => {
    for (const b of blocks) {
      const rule = b.rowData?.[0]?.values?.[offset]?.dataValidation;
      const resolved = await resolveValidationRule(findingFileId, title, rule, token);
      if (resolved) return buildLookupFromList(resolved.list, resolved.strict, resolved.rule);
    }
    return buildLookupFromList([], false);
  };

  const [E, F, G, H, I] = await Promise.all([
    getColLookup(0),
    getColLookup(1),
    getColLookup(2),
    getColLookup(3),
    getColLookup(4),
  ]);

  return {
    lastDataRow,
    orphanRows,
    allRows,
    existingKeys,
    lookups: { E, F, G, H, I },
  };
}

function resolveColStrict(
  value: string,
  lookup: DropdownLookupInfo
): string | null {
  if (!lookup.list.length) return value;
  const exact = lookup.exactMap[normalizeArfiKey(value)];
  if (exact) return exact;
  return lookup.strict ? null : value;
}

/* ============================================================================
 * 4. AUTO RECAP (TAB 1)
 * ============================================================================ */

export async function runArfiAutoRecap(params: {
  token: string;
  findingFileId: string;
  findingFileName: string;
  year: string;
  month: number;
  startDay: number;
  endDay: number;
  selectedStores: ArfiStoreOption[];
  targetMode: ArfiTargetMode;
  targetSheet: ArfiTargetSheet;
  onProgress?: (text: string, done: number, total: number) => void;
}): Promise<ArfiRecapResult> {
  const {
    token,
    findingFileId,
    findingFileName,
    year,
    month,
    startDay,
    endDay,
    selectedStores,
    targetMode,
    targetSheet,
    onProgress,
  } = params;

  onProgress?.('Membaca struktur file Finding...', 0, selectedStores.length);
  const masterMeta = await fetchWorkspaceJson<{ sheets?: SheetMeta[] }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(findingFileId)}?fields=sheets.properties(sheetId,title,gridProperties(rowCount,columnCount))`,
    token
  );
  const sheets = masterMeta.sheets || [];
  const metaR1 = findSheetMetaExact(sheets, 'REGION 1');
  const metaR2 = findSheetMetaExact(sheets, 'REGION 2');
  if (!metaR1 || !metaR2) {
    throw new Error("File Finding harus memiliki sheet 'REGION 1' dan 'REGION 2'.");
  }

  const [stateR1, stateR2] = await Promise.all([
    readRegionSheetState(findingFileId, metaR1, token),
    readRegionSheetState(findingFileId, metaR2, token),
  ]);

  const states = { 'REGION 1': stateR1, 'REGION 2': stateR2 };
  const metas = { 'REGION 1': metaR1, 'REGION 2': metaR2 };
  const newRows: Record<'REGION 1' | 'REGION 2', Array<Array<string | number>>> = {
    'REGION 1': [],
    'REGION 2': [],
  };
  const warnings: string[] = [];
  const newArrivalNotes: string[] = [];

  const today = new Date();
  const confirmDay = today.getDate();
  const daysInMonth = new Date(Number(year), Number(month), 0).getDate();
  const dueDay = Math.min(confirmDay + DUE_DATE_OFFSET_DAYS, daysInMonth);
  let processedCount = 0;

  for (let i = 0; i < selectedStores.length; i++) {
    const store = selectedStores[i];
    onProgress?.(
      `Memindai ${store.name} (${i + 1}/${selectedStores.length})...`,
      i,
      selectedStores.length
    );

    const targetRegion: 'REGION 1' | 'REGION 2' | '' =
      targetSheet === 'AUTO' ? store.region : targetSheet;
    if (!targetRegion) {
      warnings.push(
        `${store.name} (tidak terdaftar di STORE HANDLE; pilih sheet tujuan manual)`
      );
      continue;
    }

    try {
      const wb = await openStoreWorkbook(store, token);
      processedCount++;
      const scanOut = await collectStoreFindings(
        wb,
        store.name,
        startDay,
        endDay,
        targetMode
      );
      newArrivalNotes.push(...scanOut.newArrivals);
      const st = states[targetRegion];

      for (const f of scanOut.findings) {
        let resolvedItem = resolveArfiMatrixItem(
          f.rawItem,
          f.findingSheet,
          f.category,
          st.lookups.G.list,
          f.uom
        );
        // Check if strict dropdown actually contains resolvedItem
        if (
          st.lookups.G.list.length > 0 &&
          !st.lookups.G.exactMap[normalizeArfiKey(resolvedItem)]
        ) {
          resolvedItem = f.uom ? `${f.rawItem} (${f.uom})` : resolvedItem;
        }
        const uniqueKey = [
          f.dataDate,
          store.name,
          normalizeArfiKey(f.findingSheet),
          normalizeArfiKey(f.klasifikasi),
          normalizeArfiKey(resolvedItem),
        ].join('|');
        if (st.existingKeys.has(uniqueKey)) continue;

        const klasOut = resolveColStrict(f.klasifikasi, st.lookups.E);
        const sheetOut = resolveColStrict(f.findingSheet, st.lookups.F);
        const statusOut = resolveColStrict(f.status || 'Not Clear', st.lookups.H);
        if (klasOut === null || sheetOut === null || statusOut === null) {
          const badVal =
            klasOut === null
              ? f.klasifikasi
              : sheetOut === null
                ? f.findingSheet
                : f.status;
          const badCol = klasOut === null ? 'E' : sheetOut === null ? 'F' : 'H';
          warnings.push(
            `${store.name} Tgl ${f.dataDate}: nilai "${badVal}" tidak ada di dropdown ${targetRegion} (kolom ${badCol})`
          );
          continue;
        }
        st.existingKeys.add(uniqueKey);
        newRows[targetRegion].push([
          f.dataDate,
          confirmDay,
          dueDay,
          store.name,
          klasOut,
          sheetOut,
          resolvedItem,
          statusOut,
          '',
          '',
        ]);
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) throw err;
      warnings.push(
        `${store.name} (error: ${err instanceof Error ? err.message : String(err)})`
      );
    }
  }

  onProgress?.('Menulis temuan ke Master Finding...', selectedStores.length, selectedStores.length);
  const storeOrder = selectedStores.map((s) => s.name);
  const rankMap = new Map<string, number>(storeOrder.map((s, idx) => [s, idx]));
  const groupRank = (sheetName: unknown) => {
    const s = normalizeArfiKey(String(sheetName ?? ''));
    if (s === 'ANALYSIS USAGE') return 0;
    if (s === 'PENYUSUTAN') return 1;
    return 2;
  };

  for (const rg of ['REGION 1', 'REGION 2'] as const) {
    const rows = newRows[rg];
    const st = states[rg];
    const meta = metas[rg];
    const requests: Array<Record<string, unknown>> = [];

    // Cleanup orphan blank item rows
    for (const orphanRow of st.orphanRows) {
      requests.push({
        updateCells: {
          range: {
            sheetId: meta.properties.sheetId,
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

    if (rows.length > 0) {
      const sorted = rows
        .map((r, idx) => ({ r, idx }))
        .sort((a, b) => {
          const ra = rankMap.get(String(a.r[3])) ?? storeOrder.length;
          const rb = rankMap.get(String(b.r[3])) ?? storeOrder.length;
          if (ra !== rb) return ra - rb;
          const sa = String(a.r[3]);
          const sb = String(b.r[3]);
          if (sa !== sb) return sa < sb ? -1 : 1;
          const ga = groupRank(a.r[5]);
          const gb = groupRank(b.r[5]);
          if (ga !== gb) return ga - gb;
          const da = Number(a.r[0]);
          const db = Number(b.r[0]);
          if (da !== db) return da - db;
          return a.idx - b.idx;
        })
        .map((x) => x.r);

      const startRow = st.lastDataRow + 1;
      const endRow = startRow + sorted.length - 1;
      const maxRows = meta.properties.gridProperties?.rowCount ?? 1000;
      if (endRow > maxRows) {
        requests.push({
          appendDimension: {
            sheetId: meta.properties.sheetId,
            dimension: 'ROWS',
            length: endRow - maxRows,
          },
        });
      }

      const unlistedMap = new Map<string, number[]>();
      const colKeys = ['E', 'F', 'G', 'H'] as const;
      const cellRows = sorted.map((row, rOffset) => {
        const values = row.map((v, cIdx) => {
          if (cIdx >= 4 && cIdx <= 7) {
            const colKey = colKeys[cIdx - 4];
            const lookup = st.lookups[colKey];
            const strVal = String(v ?? '');
            if (lookup.list.length > 0 && strVal !== '') {
              const matched = lookup.exactMap[normalizeArfiKey(strVal)];
              if (matched) {
                return { userEnteredValue: { stringValue: matched } };
              }
              const label = `"${strVal}" (kolom ${columnToLetter(cIdx + 1)})`;
              const arr = unlistedMap.get(label) || [];
              arr.push(startRow + rOffset);
              unlistedMap.set(label, arr);

              if (lookup.rule && lookup.strict) {
                requests.push({
                  setDataValidation: {
                    range: {
                      sheetId: meta.properties.sheetId,
                      startRowIndex: startRow + rOffset - 1,
                      endRowIndex: startRow + rOffset,
                      startColumnIndex: cIdx,
                      endColumnIndex: cIdx + 1,
                    },
                    rule: {
                      ...lookup.rule,
                      strict: false,
                    },
                  },
                });
              }
            }
          }
          if (typeof v === 'number' && Number.isFinite(v)) {
            return { userEnteredValue: { numberValue: v } };
          }
          return { userEnteredValue: { stringValue: String(v ?? '') } };
        });
        return { values };
      });

      requests.push({
        updateCells: {
          range: {
            sheetId: meta.properties.sheetId,
            startRowIndex: startRow - 1,
            endRowIndex: endRow,
            startColumnIndex: 0,
            endColumnIndex: 10,
          },
          rows: cellRows,
          fields: 'userEnteredValue',
        },
      });

      unlistedMap.forEach((rowNums, label) => {
        warnings.push(
          `${rg}: ${label} belum ada di dropdown, tetap direkam di baris ${rowNums.join(', ')}`
        );
      });
    }

    if (requests.length > 0) {
      try {
        await fetchWorkspaceJson(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(findingFileId)}:batchUpdate`,
          token,
          { method: 'POST', body: JSON.stringify({ requests }) }
        );
      } catch (err) {
        if (err instanceof WorkspaceAuthError) throw err;
        warnings.push(
          `Gagal menulis ke ${rg}: ${err instanceof Error ? err.message : String(err)}`
        );
        newRows[rg] = [];
      }
    }
  }

  return {
    mode: 'RECAP',
    year,
    month: monthLabel(month),
    findingFileId,
    findingFileName,
    targetSheet,
    processedCount,
    selectedCount: selectedStores.length,
    startDay,
    endDay,
    region1Added: newRows['REGION 1'].length,
    region2Added: newRows['REGION 2'].length,
    missingFiles: warnings,
    newArrivalNotes,
  };
}

/* ============================================================================
 * 5. AUTO HIGHLIGHT (TAB 2) — Paint #ea4335 in Store Data Analysis Sheets
 * ============================================================================ */

function buildHighlightRequests(
  sheetId: number,
  coords: Array<{ row: number; col: number }>
): Array<Record<string, unknown>> {
  const seen = new Set<string>();
  const reqs: Array<Record<string, unknown>> = [];
  for (const c of coords) {
    const k = `${c.row}:${c.col}`;
    if (seen.has(k)) continue;
    seen.add(k);
    reqs.push({
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: c.row - 1,
          endRowIndex: c.row,
          startColumnIndex: c.col - 1,
          endColumnIndex: c.col,
        },
        cell: {
          userEnteredFormat: { backgroundColor: HIGHLIGHT_RGB },
        },
        fields: 'userEnteredFormat.backgroundColor',
      },
    });
  }
  return reqs;
}

export async function runArfiAutoHighlight(params: {
  token: string;
  year: string;
  month: number;
  startDay: number;
  endDay: number;
  selectedStores: ArfiStoreOption[];
  targetMode: ArfiTargetMode;
  onProgress?: (text: string, done: number, total: number) => void;
}): Promise<ArfiHighlightResult> {
  const {
    token,
    year,
    month,
    startDay,
    endDay,
    selectedStores,
    targetMode,
    onProgress,
  } = params;

  const warnings: string[] = [];
  const newArrivalNotes: string[] = [];
  const storeDetails: string[] = [];
  let processedCount = 0;
  let varianceCells = 0;
  let penyusutanCells = 0;
  let kitchenCells = 0;
  let varianceFindings = 0;
  let penyusutanFindings = 0;
  let kitchenFindings = 0;

  for (let i = 0; i < selectedStores.length; i++) {
    const store = selectedStores[i];
    onProgress?.(
      `Menyorot ${store.name} (${i + 1}/${selectedStores.length})...`,
      i,
      selectedStores.length
    );

    if (!store.isGoogleSheet) {
      warnings.push(
        `${store.name} (file Excel .xlsx tidak dapat di-highlight langsung; konversi ke Google Sheets terlebih dahulu)`
      );
      continue;
    }

    try {
      const wb = await openStoreWorkbook(store, token);
      processedCount++;
      const out = await collectStoreFindings(
        wb,
        store.name,
        startDay,
        endDay,
        targetMode
      );
      newArrivalNotes.push(...out.newArrivals);
      const { highlightTargets: ht } = out;

      const reqs: Array<Record<string, unknown>> = [];
      let stPenCells = 0;
      let stVarCells = 0;
      let stKitCells = 0;
      if (ht.penSheet?.sheetId !== undefined && ht.penCells.length > 0) {
        const r = buildHighlightRequests(ht.penSheet.sheetId, ht.penCells);
        reqs.push(...r);
        stPenCells = r.length;
      }
      if (ht.varSheet?.sheetId !== undefined && ht.varCells.length > 0) {
        const r = buildHighlightRequests(ht.varSheet.sheetId, ht.varCells);
        reqs.push(...r);
        stVarCells = r.length;
      }
      if (ht.kitSheet?.sheetId !== undefined && ht.kitCells.length > 0) {
        const r = buildHighlightRequests(ht.kitSheet.sheetId, ht.kitCells);
        reqs.push(...r);
        stKitCells = r.length;
      }

      if (reqs.length > 0) {
        await fetchWorkspaceJson(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(store.id)}:batchUpdate`,
          token,
          { method: 'POST', body: JSON.stringify({ requests: reqs }) }
        );
      }

      const stPenF = Math.floor(ht.penCells.length / 2);
      const stVarF = ht.varCells.length;
      const stKitF = ht.kitCells.length;

      penyusutanCells += stPenCells;
      varianceCells += stVarCells;
      kitchenCells += stKitCells;
      penyusutanFindings += stPenF;
      varianceFindings += stVarF;
      kitchenFindings += stKitF;

      const totalStCells = stPenCells + stVarCells + stKitCells;
      if (totalStCells > 0) {
        const parts: string[] = [];
        if (stVarF > 0) parts.push(`${stVarF} variance`);
        if (stPenF > 0) parts.push(`${stPenF} penyusutan`);
        if (stKitF > 0) parts.push(`${stKitF} kitchen SO`);
        storeDetails.push(
          `${store.name}: ${totalStCells} sel (${parts.join(', ')})`
        );
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) throw err;
      warnings.push(
        `${store.name} (error: ${err instanceof Error ? err.message : String(err)})`
      );
    }
  }

  return {
    mode: 'FINDING',
    year,
    month: monthLabel(month),
    processedCount,
    selectedCount: selectedStores.length,
    startDay,
    endDay,
    varianceCells,
    penyusutanCells,
    kitchenCells,
    totalCells: varianceCells + penyusutanCells + kitchenCells,
    varianceFindings,
    penyusutanFindings,
    kitchenFindings,
    storeDetails,
    missingFiles: warnings,
    newArrivalNotes,
  };
}

/* ============================================================================
 * 6. AUTO UPDATE STATUS (TAB 3)
 * ============================================================================ */

function isWhiteBgColor(
  bg?: { red?: number; green?: number; blue?: number }
): boolean {
  if (!bg) return false;
  const r = bg.red ?? 0;
  const g = bg.green ?? 0;
  const b = bg.blue ?? 0;
  return r >= 0.98 && g >= 0.98 && b >= 0.98;
}

function buildRemoveWhiteCfRequests(
  sheetId: number,
  rules: ConditionalFormatRule[],
  targetCoords: Array<{ row: number; col: number }>
): Array<Record<string, unknown>> {
  if (!rules.length || !targetCoords.length) return [];
  const targetSet = new Set(targetCoords.map((c) => `${c.row}:${c.col}`));
  const reqs: Array<Record<string, unknown>> = [];

  // Iterate backwards so rule indices remain valid when updating/deleting
  for (let idx = rules.length - 1; idx >= 0; idx--) {
    const rule = rules[idx];
    const bg = rule.booleanRule?.format?.backgroundColor;
    if (!isWhiteBgColor(bg)) continue;

    const oldRanges = rule.ranges || [];
    let modified = false;
    const keptRanges: GridRange[] = [];

    for (const rng of oldRanges) {
      const r1 = (rng.startRowIndex ?? 0) + 1;
      const r2 = rng.endRowIndex ?? r1;
      const c1 = (rng.startColumnIndex ?? 0) + 1;
      const c2 = rng.endColumnIndex ?? c1;
      const hasHit = targetCoords.some(
        (tc) => tc.row >= r1 && tc.row <= r2 && tc.col >= c1 && tc.col <= c2
      );
      if (!hasHit) {
        keptRanges.push(rng);
        continue;
      }
      modified = true;
      for (let r = r1; r <= r2; r++) {
        let segStart: number | null = null;
        for (let c = c1; c <= c2 + 1; c++) {
          const isTarget = c <= c2 && targetSet.has(`${r}:${c}`);
          if (!isTarget && c <= c2) {
            if (segStart === null) segStart = c;
          } else if (segStart !== null) {
            keptRanges.push({
              sheetId,
              startRowIndex: r - 1,
              endRowIndex: r,
              startColumnIndex: segStart - 1,
              endColumnIndex: c - 1,
            });
            segStart = null;
          }
        }
      }
    }

    if (!modified) continue;
    if (keptRanges.length === 0) {
      reqs.push({ deleteConditionalFormatRule: { sheetId, index: idx } });
    } else {
      reqs.push({
        updateConditionalFormatRule: {
          sheetId,
          index: idx,
          rule: { ...rule, ranges: keptRanges },
        },
      });
    }
  }
  return reqs;
}

export async function runArfiAutoUpdateStatus(params: {
  token: string;
  findingFileId: string;
  findingFileName: string;
  year: string;
  month: number;
  startDay: number;
  endDay: number;
  selectedStores: ArfiStoreOption[];
  targetMode: ArfiTargetMode;
  onProgress?: (text: string, done: number, total: number) => void;
}): Promise<ArfiUpdateStatusResult> {
  const {
    token,
    findingFileId,
    findingFileName,
    year,
    month,
    startDay,
    endDay,
    selectedStores,
    targetMode,
    onProgress,
  } = params;

  onProgress?.('Membaca baris finding yang masih terbuka...', 0, selectedStores.length);
  const masterMeta = await fetchWorkspaceJson<{ sheets?: SheetMeta[] }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(findingFileId)}?fields=sheets.properties(sheetId,title,gridProperties(rowCount,columnCount))`,
    token
  );
  const sheets = masterMeta.sheets || [];
  const metaR1 = findSheetMetaExact(sheets, 'REGION 1');
  const metaR2 = findSheetMetaExact(sheets, 'REGION 2');
  if (!metaR1 || !metaR2) {
    throw new Error("File Finding harus memiliki sheet 'REGION 1' dan 'REGION 2'.");
  }

  const [stateR1, stateR2] = await Promise.all([
    readRegionSheetState(findingFileId, metaR1, token),
    readRegionSheetState(findingFileId, metaR2, token),
  ]);
  const states = { 'REGION 1': stateR1, 'REGION 2': stateR2 };
  const storeByName = new Map(selectedStores.map((s) => [s.name, s]));

  const allowedFindingSheets = new Set<string>();
  const dataSheetByFinding: Record<string, string> = {};
  if (
    targetMode === 'ALL' ||
    targetMode === 'BOTH' ||
    targetMode === 'PENYUSUTAN'
  ) {
    allowedFindingSheets.add('PENYUSUTAN');
    dataSheetByFinding['PENYUSUTAN'] = 'Penyusutan';
  }
  if (
    targetMode === 'ALL' ||
    targetMode === 'BOTH' ||
    targetMode === 'VARIANCE'
  ) {
    allowedFindingSheets.add('ANALYSIS USAGE');
    dataSheetByFinding['ANALYSIS USAGE'] = 'Variance - Usage';
  }
  if (targetMode === 'ALL' || targetMode === 'KITCHEN') {
    allowedFindingSheets.add('KITCHEN SUPPLIES SO');
    dataSheetByFinding['KITCHEN SUPPLIES SO'] = 'Kitchen Supplies - SO';
  }

  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const warnings: string[] = [];

  interface OpenRow {
    region: 'REGION 1' | 'REGION 2';
    sheetRow: number;
    day: number;
    store: string;
    item: string;
    key: string;
    fsKey: string;
    status: string;
    overdue: boolean;
  }

  const rowsByStore = new Map<string, OpenRow[]>();
  let checkedRows = 0;

  for (const rg of ['REGION 1', 'REGION 2'] as const) {
    const st = states[rg];
    for (let i = 1; i < st.lastDataRow; i++) {
      const r = st.allRows[i] || [];
      const item = String(r[6] ?? '').trim();
      if (!item) continue;
      const storeName = String(r[3] ?? '').trim().toUpperCase();
      if (!storeByName.has(storeName)) continue;
      const day = parseCellToDay(r[0]);
      if (day === null || day < startDay || day > endDay) continue;
      const fsKey = normalizeArfiKey(String(r[5] ?? ''));
      if (!allowedFindingSheets.has(fsKey)) continue;
      const statusNorm = normalizeArfiKey(String(r[7] ?? ''));
      if (statusNorm !== 'ON PROGRESS' && statusNorm !== 'NOT CLEAR') continue;

      const due = parseCellToDueDate(r[2], Number(year), Number(month));
      if (!due) {
        warnings.push(
          `${storeName} Tgl ${day}: "${item}" due date kosong/tidak terbaca, dilewati`
        );
        continue;
      }

      checkedRows++;
      const arr = rowsByStore.get(storeName) || [];
      arr.push({
        region: rg,
        sheetRow: i + 1,
        day,
        store: storeName,
        item,
        key: [
          day,
          storeName,
          fsKey,
          normalizeArfiKey(String(r[4] ?? '')),
          normalizeArfiKey(item),
        ].join('|'),
        fsKey,
        status: statusNorm,
        overdue: todayStart.getTime() > due.getTime(),
      });
      rowsByStore.set(storeName, arr);
    }
  }

  const updates: Array<{
    region: 'REGION 1' | 'REGION 2';
    row: number;
    status: string;
    flag: string | null;
  }> = [];
  let toNotClear = 0;
  let toOnTime = 0;
  let toOverdue = 0;
  let unchanged = 0;
  let processedCount = 0;
  const storeDetails: string[] = [];

  const storeNamesToCheck = Array.from(rowsByStore.keys());
  for (let i = 0; i < storeNamesToCheck.length; i++) {
    const storeName = storeNamesToCheck[i];
    const rows = rowsByStore.get(storeName) || [];
    const store = storeByName.get(storeName);
    if (!store) continue;

    onProgress?.(
      `Memeriksa ulang ${storeName} (${i + 1}/${storeNamesToCheck.length})...`,
      i,
      storeNamesToCheck.length
    );

    const counts = { nc: 0, ot: 0, od: 0 };
    try {
      const wb = await openStoreWorkbook(store, token);
      const out = await collectStoreFindings(
        wb,
        storeName,
        startDay,
        endDay,
        targetMode
      );
      processedCount++;

      for (const k of Object.keys(dataSheetByFinding)) {
        if (!out.sheetOk[k]) {
          warnings.push(
            `${storeName} (sheet "${dataSheetByFinding[k]}" tidak ditemukan, baris terkait dilewati)`
          );
        }
      }

      const thresholdByRegion: Record<'REGION 1' | 'REGION 2', Set<string>> = {
        'REGION 1': new Set(),
        'REGION 2': new Set(),
      };
      for (const rg of ['REGION 1', 'REGION 2'] as const) {
        for (const f of out.findings) {
          const resolved = resolveArfiMatrixItem(
            f.rawItem,
            f.findingSheet,
            f.category,
            states[rg].lookups.G.list,
            f.uom
          );
          if (!resolved) continue;
          thresholdByRegion[rg].add(
            [
              f.dataDate,
              storeName,
              normalizeArfiKey(f.findingSheet),
              normalizeArfiKey(f.klasifikasi),
              normalizeArfiKey(resolved),
            ].join('|')
          );
        }
      }

      // Preserve #ea4335 highlights on checked Google Sheet cells (and strip overriding white CF)
      if (wb.isGoogleSheet) {
        try {
          const cfMeta = await fetchWorkspaceJson<{ sheets?: SheetMeta[] }>(
            `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(store.id)}?fields=sheets(properties(sheetId,title),conditionalFormats)`,
            token
          );
          const cfSheets = cfMeta.sheets || [];
          const hlReqs: Array<Record<string, unknown>> = [];

          const preserveSheet = async (
            fsKey: string,
            dataSheetName: string,
            mode: 'PEN' | 'VAR' | 'KIT'
          ) => {
            const targetRows = rows.filter((x) => x.fsKey === fsKey && out.sheetOk[fsKey]);
            if (!targetRows.length) return;
            const sh = await wb.readSheet(dataSheetName);
            if (!sh || sh.sheetId === undefined) return;
            const coords: Array<{ row: number; col: number }> = [];
            const knownCats = [
              'BUAH POTONG',
              'BUAH FROZEN',
              'BUAH PERAS',
              'CEMILAN',
              'NEW PRODUCT DEVELOPMENT',
            ];
            let cat = mode === 'PEN' ? 'BUAH POTONG' : '';
            const rowMap = new Map<
              string,
              Array<{ rowNum: number; rawItem: string; category: string; uom: string; colLen: number }>
            >();
            for (let r = 0; r < sh.values.length; r++) {
              const row = sh.values[r] || [];
              if (rowHasAdjustByCC(row)) continue;
              const colA = normalizeArfiKey(String(row[0] ?? ''));
              const rawItem = String(row[1] ?? '').trim();
              const uom = mode === 'KIT' ? String(row[2] ?? '').trim() : '';
              const itemUp = normalizeArfiKey(rawItem);
              if (!rawItem) continue;
              if (
                colA === 'SKU' ||
                itemUp === 'TOTAL' ||
                (mode === 'PEN' && (itemUp === 'BUAH POTONG' || itemUp === 'BUAH PERAS')) ||
                (mode === 'VAR' && knownCats.includes(itemUp)) ||
                (mode === 'KIT' && itemUp === 'KITCHEN SUPPLIES')
              ) {
                if (mode === 'PEN' && (itemUp === 'BUAH POTONG' || itemUp === 'BUAH PERAS')) cat = itemUp;
                if (mode === 'VAR' && knownCats.includes(itemUp)) cat = itemUp;
                continue;
              }
              if (mode === 'VAR' && !cat) continue;
              const arr = rowMap.get(itemUp) || [];
              arr.push({ rowNum: r + 1, rawItem, category: cat, uom, colLen: row.length });
              rowMap.set(itemUp, arr);
            }

            for (const x of targetRows) {
              const itemNorm = normalizeArfiKey(x.item);
              const strippedNorm = normalizeArfiKey(
                x.item.replace(/\s*\([^)]*\)\s*$/, '')
              );
              const cands =
                rowMap.get(strippedNorm) || rowMap.get(itemNorm) || [];
              for (const ent of cands) {
                const resolved = resolveArfiMatrixItem(
                  ent.rawItem,
                  mode === 'PEN'
                    ? 'PENYUSUTAN'
                    : mode === 'VAR'
                      ? 'ANALYSIS - USAGE'
                      : 'Kitchen Supplies - SO',
                  mode === 'KIT' ? 'KITCHEN SUPPLIES' : ent.category,
                  states[x.region].lookups.G.list,
                  ent.uom
                );
                if (
                  normalizeArfiKey(resolved) !== itemNorm &&
                  strippedNorm !== normalizeArfiKey(ent.rawItem)
                ) {
                  continue;
                }
                if (mode === 'PEN') {
                  const qtyCol = 6 + (x.day - 1) * 5;
                  const pctCol = 7 + (x.day - 1) * 5;
                  if (pctCol >= ent.colLen) continue;
                  coords.push({ row: ent.rowNum, col: qtyCol + 1 });
                  coords.push({ row: ent.rowNum, col: pctCol + 1 });
                } else if (mode === 'VAR') {
                  const qtyCol = 6 + (x.day - 1) * 5;
                  if (qtyCol >= ent.colLen) continue;
                  coords.push({ row: ent.rowNum, col: qtyCol + 1 });
                } else {
                  const usageCol = 8 + (x.day - 1) * 3;
                  if (usageCol >= ent.colLen) continue;
                  coords.push({ row: ent.rowNum, col: usageCol + 1 });
                }
              }
            }

            if (coords.length > 0) {
              const cfMetaSh = cfSheets.find(
                (s) => s.properties.sheetId === sh.sheetId
              );
              if (cfMetaSh?.conditionalFormats?.length) {
                hlReqs.push(
                  ...buildRemoveWhiteCfRequests(
                    sh.sheetId,
                    cfMetaSh.conditionalFormats,
                    coords
                  )
                );
              }
              hlReqs.push(...buildHighlightRequests(sh.sheetId, coords));
            }
          };

          await preserveSheet('PENYUSUTAN', 'Penyusutan', 'PEN');
          await preserveSheet('ANALYSIS USAGE', 'Variance - Usage', 'VAR');
          await preserveSheet('KITCHEN SUPPLIES SO', 'Kitchen Supplies - SO', 'KIT');

          if (hlReqs.length > 0) {
            await fetchWorkspaceJson(
              `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(store.id)}:batchUpdate`,
              token,
              { method: 'POST', body: JSON.stringify({ requests: hlReqs }) }
            );
          }
        } catch {
          // highlight preservation is best-effort
        }
      }

      for (const x of rows) {
        if (!out.sheetOk[x.fsKey]) continue;
        let newStatus = '';
        let flag: string | null = null;
        if (thresholdByRegion[x.region].has(x.key)) {
          newStatus = 'Not Clear';
        } else {
          newStatus = 'Clear';
          flag = x.overdue ? 'Over Due' : 'On Time';
        }
        if (newStatus === 'Not Clear' && x.status === 'NOT CLEAR') {
          unchanged++;
          continue;
        }
        const st = states[x.region];
        const statusOut = resolveColStrict(newStatus, st.lookups.H);
        const flagOut = flag ? resolveColStrict(flag, st.lookups.I) : null;
        if (statusOut === null || (flag && flagOut === null)) {
          warnings.push(
            `${storeName} Tgl ${x.day}: nilai "${statusOut === null ? newStatus : flag}" tidak ada di dropdown ${x.region} (kolom ${statusOut === null ? 'H' : 'I'})`
          );
          continue;
        }
        updates.push({
          region: x.region,
          row: x.sheetRow,
          status: statusOut,
          flag: flagOut,
        });
        if (newStatus === 'Not Clear') {
          toNotClear++;
          counts.nc++;
        } else if (flag === 'On Time') {
          toOnTime++;
          counts.ot++;
        } else {
          toOverdue++;
          counts.od++;
        }
      }

      const changed = counts.nc + counts.ot + counts.od;
      if (changed > 0) {
        const parts: string[] = [];
        if (counts.nc) parts.push(`${counts.nc} Not Clear`);
        if (counts.ot) parts.push(`${counts.ot} Clear On Time`);
        if (counts.od) parts.push(`${counts.od} Clear Over Due`);
        storeDetails.push(`${storeName}: ${changed} baris (${parts.join(', ')})`);
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) throw err;
      warnings.push(
        `${storeName} (error: ${err instanceof Error ? err.message : String(err)})`
      );
    }
  }

  // Write contiguous H / H:I blocks to Master Finding
  if (updates.length > 0) {
    const valueData: Array<{ range: string; values: string[][] }> = [];
    for (const rg of ['REGION 1', 'REGION 2'] as const) {
      for (const withFlag of [false, true]) {
        const list = updates
          .filter((u) => u.region === rg && Boolean(u.flag) === withFlag)
          .sort((a, b) => a.row - b.row);
        let i = 0;
        while (i < list.length) {
          let j = i;
          while (j + 1 < list.length && list[j + 1].row === list[j].row + 1) {
            j++;
          }
          const block = list
            .slice(i, j + 1)
            .map((u) => (withFlag ? [u.status, u.flag || ''] : [u.status]));
          const endCol = withFlag ? 'I' : 'H';
          valueData.push({
            range: `${escapeSheetName(rg)}!H${list[i].row}:${endCol}${list[j].row}`,
            values: block,
          });
          i = j + 1;
        }
      }
    }
    await fetchWorkspaceJson(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(findingFileId)}/values:batchUpdate`,
      token,
      {
        method: 'POST',
        body: JSON.stringify({
          valueInputOption: 'USER_ENTERED',
          data: valueData,
        }),
      }
    );
  }

  return {
    mode: 'STATUS',
    year,
    month: monthLabel(month),
    findingFileId,
    findingFileName,
    processedCount,
    selectedCount: selectedStores.length,
    startDay,
    endDay,
    checkedRows,
    toNotClear,
    toClearOnTime: toOnTime,
    toClearOverdue: toOverdue,
    unchanged,
    totalChanged: toNotClear + toOnTime + toOverdue,
    storeDetails,
    missingFiles: warnings,
  };
}

/* ============================================================================
 * 7. AUTO LOCK / UNLOCK (TAB 4)
 * ============================================================================ */

function parseSheetDayValue(
  val: unknown,
  year: number,
  month: number
): number | null {
  if (val === '' || val === null || val === undefined) return null;
  if (typeof val === 'number' && Number.isFinite(val)) {
    if (val > 20000) {
      const d = serialToDate(val);
      if (d.getFullYear() !== year || d.getMonth() + 1 !== month) return null;
      return d.getDate();
    }
    if (Math.floor(val) === val && val >= 1 && val <= 31) return val;
    return null;
  }
  const s = String(val).trim().toUpperCase();
  const m = s.match(/^(?:TGL\.?\s*|TANGGAL\s*)?(\d{1,2})$/);
  if (m) {
    const n = parseInt(m[1], 10);
    if (n >= 1 && n <= 31) return n;
  }
  return null;
}

type DateLayout =
  | { type: 'HORIZONTAL'; dayMap: Record<number, { startCol: number; endCol: number }> }
  | { type: 'VERTICAL'; dayMap: Record<number, Array<{ startRow: number; numRows: number }>> };

async function detectSheetDateLayout(
  spreadsheetId: string,
  meta: SheetMeta,
  year: number,
  month: number,
  token: string
): Promise<DateLayout | null> {
  const title = meta.properties.title;
  const maxRows = meta.properties.gridProperties?.rowCount ?? 1000;
  const maxCols = meta.properties.gridProperties?.columnCount ?? 200;
  if (maxRows < 1 || maxCols < 1) return null;

  const merges = meta.merges || [];
  const headerRows = Math.min(6, maxRows);
  const esc = escapeSheetName(title);
  const endColL = columnToLetter(Math.min(maxCols, 200));

  const batchRes = await fetchWorkspaceJson<{
    valueRanges?: Array<{ values?: Array<Array<string | number>> }>;
  }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchGet?valueRenderOption=UNFORMATTED_VALUE&ranges=${encodeURIComponent(`${esc}!A1:${endColL}${headerRows}`)}&ranges=${encodeURIComponent(`${esc}!A1:C${Math.min(maxRows, 3000)}`)}`,
    token
  );

  const headerVals = batchRes.valueRanges?.[0]?.values || [];
  const mergeSpanAt = new Map<string, { startCol: number; endCol: number }>();
  for (const m of merges) {
    const sr = m.startRowIndex ?? 0;
    const sc = m.startColumnIndex ?? 0;
    const ec = m.endColumnIndex ?? sc + 1;
    if (sr < headerRows) {
      mergeSpanAt.set(`${sr}:${sc}`, { startCol: sc + 1, endCol: ec });
    }
  }

  let bestUniqueCount = 0;
  let bestRowDays: Record<number, { startCol: number; endCol: number | null }> = {};
  for (let r = 0; r < headerVals.length; r++) {
    const row = headerVals[r] || [];
    const rowDays: Record<number, { startCol: number; endCol: number | null }> = {};
    let uniqueCount = 0;
    for (let c = 0; c < row.length; c++) {
      const dayNum = parseSheetDayValue(row[c], year, month);
      if (dayNum !== null && !rowDays[dayNum]) {
        const span = mergeSpanAt.get(`${r}:${c}`);
        rowDays[dayNum] = {
          startCol: span ? span.startCol : c + 1,
          endCol: span ? span.endCol : null,
        };
        uniqueCount++;
      }
    }
    if (uniqueCount > bestUniqueCount) {
      bestUniqueCount = uniqueCount;
      bestRowDays = rowDays;
    }
  }

  if (bestUniqueCount >= 3) {
    const orderedDays = Object.keys(bestRowDays)
      .map(Number)
      .sort((a, b) => bestRowDays[a].startCol - bestRowDays[b].startCol);
    const dayMap: Record<number, { startCol: number; endCol: number }> = {};
    for (let i = 0; i < orderedDays.length; i++) {
      const d = orderedDays[i];
      const cur = bestRowDays[d];
      let endCol = cur.endCol;
      if (!endCol) {
        if (i + 1 < orderedDays.length) {
          endCol = bestRowDays[orderedDays[i + 1]].startCol - 1;
        } else if (i > 0) {
          const prevW =
            dayMap[orderedDays[i - 1]].endCol -
            dayMap[orderedDays[i - 1]].startCol +
            1;
          endCol = Math.min(maxCols, cur.startCol + prevW - 1);
        } else {
          endCol = cur.startCol;
        }
      }
      dayMap[d] = { startCol: cur.startCol, endCol: Math.max(cur.startCol, endCol) };
    }
    return { type: 'HORIZONTAL', dayMap };
  }

  // Fallback: vertical layout on columns A-C
  const colVals = (batchRes.valueRanges?.[1]?.values || []).map((r) => [
    r?.[0] ?? '',
    r?.[1] ?? '',
    r?.[2] ?? '',
  ]);
  for (const m of merges) {
    const sr = m.startRowIndex ?? 0;
    const er = Math.min(colVals.length, m.endRowIndex ?? sr + 1);
    const sc = m.startColumnIndex ?? 0;
    const ec = Math.min(3, m.endColumnIndex ?? sc + 1);
    if (sc >= 3 || sr >= colVals.length) continue;
    const topVal = colVals[sr][sc];
    for (let r = sr; r < er; r++) {
      for (let c = sc; c < ec; c++) {
        colVals[r][c] = topVal;
      }
    }
  }

  let bestCol = -1;
  let bestHits = 0;
  for (let c = 0; c < 3; c++) {
    let hits = 0;
    for (let r = 1; r < colVals.length; r++) {
      if (parseSheetDayValue(colVals[r][c], year, month) !== null) hits++;
    }
    if (hits > bestHits) {
      bestHits = hits;
      bestCol = c;
    }
  }

  if (bestCol >= 0 && bestHits >= 1) {
    const rawRowsByDay: Record<number, number[]> = {};
    for (let r = 1; r < colVals.length; r++) {
      const dayNum = parseSheetDayValue(colVals[r][bestCol], year, month);
      if (dayNum !== null) {
        (rawRowsByDay[dayNum] = rawRowsByDay[dayNum] || []).push(r + 1);
      }
    }
    const dayMap: Record<number, Array<{ startRow: number; numRows: number }>> = {};
    for (const k of Object.keys(rawRowsByDay)) {
      const rows = rawRowsByDay[Number(k)];
      const blocks: Array<{ startRow: number; numRows: number }> = [];
      let start = rows[0];
      let prev = rows[0];
      for (let i = 1; i < rows.length; i++) {
        if (rows[i] === prev + 1) prev = rows[i];
        else {
          blocks.push({ startRow: start, numRows: prev - start + 1 });
          start = rows[i];
          prev = rows[i];
        }
      }
      blocks.push({ startRow: start, numRows: prev - start + 1 });
      dayMap[Number(k)] = blocks;
    }
    return { type: 'VERTICAL', dayMap };
  }

  return null;
}

export async function runArfiAutoLock(params: {
  token: string;
  userEmail: string;
  year: string;
  month: number;
  startDay: number;
  endDay: number;
  selectedStores: ArfiStoreOption[];
  selectedSheets: string[];
  lockAction: ArfiLockAction;
  onProgress?: (text: string, done: number, total: number) => void;
}): Promise<ArfiLockResult> {
  const {
    token,
    userEmail,
    year,
    month,
    startDay,
    endDay,
    selectedStores,
    selectedSheets,
    lockAction,
    onProgress,
  } = params;

  const warnings: string[] = [];
  const storeDetails: string[] = [];
  let processedCount = 0;
  let sheetsAffected = 0;
  let rangesAffected = 0;

  for (let i = 0; i < selectedStores.length; i++) {
    const store = selectedStores[i];
    onProgress?.(
      `${lockAction === 'LOCK' ? 'Mengunci' : 'Membuka'} ${store.name} (${i + 1}/${selectedStores.length})...`,
      i,
      selectedStores.length
    );
    if (!store.isGoogleSheet) {
      warnings.push(
        `${store.name} (file Excel .xlsx tidak dapat dikunci; konversi ke Google Sheets terlebih dahulu)`
      );
      continue;
    }

    try {
      const metaRes = await fetchWorkspaceJson<{ sheets?: SheetMeta[] }>(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(store.id)}?fields=sheets(properties(sheetId,title,gridProperties(rowCount,columnCount)),merges,protectedRanges)`,
        token
      );
      const sheetMetas = metaRes.sheets || [];
      processedCount++;

      const reqs: Array<Record<string, unknown>> = [];
      let storeSheets = 0;
      let storeRanges = 0;
      const sheetNotes: string[] = [];

      for (const shName of selectedSheets) {
        const meta = findSheetMetaFlexible(sheetMetas, shName);
        if (!meta) {
          warnings.push(`${store.name}: sheet "${shName}" tidak ditemukan`);
          continue;
        }
        const layout = await detectSheetDateLayout(
          store.id,
          meta,
          Number(year),
          Number(month),
          token
        );
        const existingProt = (meta.protectedRanges || []).filter((p) =>
          String(p.description || '').startsWith(`${LOCK_PREFIX}|`)
        );
        const sheetId = meta.properties.sheetId;
        const maxRows = meta.properties.gridProperties?.rowCount ?? 1000;
        const maxCols = meta.properties.gridProperties?.columnCount ?? 50;

        let count = 0;
        if (lockAction === 'LOCK') {
          if (!layout) {
            warnings.push(
              `${store.name} (${meta.properties.title}): struktur tanggal (kolom/baris) tidak terdeteksi`
            );
            continue;
          }
          const byTag = new Map(
            existingProt.map((p) => [String(p.description || ''), p])
          );
          for (let d = startDay; d <= endDay; d++) {
            const targets: Array<{ tag: string; range: GridRange }> = [];
            if (layout.type === 'HORIZONTAL' && layout.dayMap[d]) {
              const span = layout.dayMap[d];
              targets.push({
                tag: `${LOCK_PREFIX}|d=${d}|c=${span.startCol}-${span.endCol}`,
                range: {
                  sheetId,
                  startRowIndex: 0,
                  endRowIndex: maxRows,
                  startColumnIndex: span.startCol - 1,
                  endColumnIndex: span.endCol,
                },
              });
            } else if (layout.type === 'VERTICAL' && layout.dayMap[d]) {
              for (const blk of layout.dayMap[d]) {
                targets.push({
                  tag: `${LOCK_PREFIX}|d=${d}|r=${blk.startRow}-${blk.startRow + blk.numRows - 1}`,
                  range: {
                    sheetId,
                    startRowIndex: blk.startRow - 1,
                    endRowIndex: blk.startRow - 1 + blk.numRows,
                    startColumnIndex: 0,
                    endColumnIndex: maxCols,
                  },
                });
              }
            }
            for (const t of targets) {
              const existing = byTag.get(t.tag);
              const editors = {
                users: userEmail ? [userEmail] : [],
                domainUsersCanEdit: false,
              };
              if (existing?.protectedRangeId !== undefined) {
                reqs.push({
                  updateProtectedRange: {
                    protectedRange: {
                      protectedRangeId: existing.protectedRangeId,
                      range: t.range,
                      description: t.tag,
                      editors,
                    },
                    fields: 'range,description,editors',
                  },
                });
              } else {
                reqs.push({
                  addProtectedRange: {
                    protectedRange: {
                      range: t.range,
                      description: t.tag,
                      editors,
                    },
                  },
                });
              }
              count++;
            }
          }
        } else {
          for (const p of existingProt) {
            if (p.protectedRangeId === undefined) continue;
            const desc = String(p.description || '');
            const m = desc.match(/\|d=(\d{1,2})(?:\||$)/);
            if (m) {
              const d = parseInt(m[1], 10);
              if (d >= startDay && d <= endDay) {
                reqs.push({
                  deleteProtectedRange: {
                    protectedRangeId: p.protectedRangeId,
                  },
                });
                count++;
              }
              continue;
            }
            if (layout && p.range) {
              const r = p.range;
              for (let d = startDay; d <= endDay; d++) {
                if (layout.type === 'HORIZONTAL' && layout.dayMap[d]) {
                  const span = layout.dayMap[d];
                  if (
                    (r.startColumnIndex ?? 0) + 1 <= span.endCol &&
                    (r.endColumnIndex ?? 0) >= span.startCol
                  ) {
                    reqs.push({
                      deleteProtectedRange: {
                        protectedRangeId: p.protectedRangeId,
                      },
                    });
                    count++;
                    break;
                  }
                } else if (layout.type === 'VERTICAL' && layout.dayMap[d]) {
                  const hit = layout.dayMap[d].some(
                    (blk) =>
                      (r.startRowIndex ?? 0) + 1 <=
                        blk.startRow + blk.numRows - 1 &&
                      (r.endRowIndex ?? 0) >= blk.startRow
                  );
                  if (hit) {
                    reqs.push({
                      deleteProtectedRange: {
                        protectedRangeId: p.protectedRangeId,
                      },
                    });
                    count++;
                    break;
                  }
                }
              }
            }
          }
        }

        if (count > 0) {
          storeSheets++;
          storeRanges += count;
          sheetNotes.push(`${meta.properties.title} (${count})`);
        }
      }

      if (reqs.length > 0) {
        await fetchWorkspaceJson(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(store.id)}:batchUpdate`,
          token,
          { method: 'POST', body: JSON.stringify({ requests: reqs }) }
        );
      }
      sheetsAffected += storeSheets;
      rangesAffected += storeRanges;
      if (storeRanges > 0) {
        const verb = lockAction === 'LOCK' ? 'dikunci' : 'dibuka';
        storeDetails.push(
          `${store.name}: ${storeRanges} rentang ${verb} [${sheetNotes.join(', ')}]`
        );
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) throw err;
      warnings.push(
        `${store.name} (error: ${err instanceof Error ? err.message : String(err)})`
      );
    }
  }

  return {
    mode: 'LOCK',
    year,
    month: monthLabel(month),
    lockAction,
    processedCount,
    selectedCount: selectedStores.length,
    startDay,
    endDay,
    sheetsAffected,
    rangesAffected,
    storeDetails,
    missingFiles: warnings,
  };
}

/* ============================================================================
 * 8. QUICK ADJUST (TAB 5)
 * ============================================================================ */

export async function getArfiQuickAdjustDropdowns(
  findingFileId: string,
  token: string
): Promise<MasterFindingDropdowns> {
  if (!findingFileId) return { ...QUICK_ADJUST_DEFAULTS };
  return getMasterFindingDropdowns(findingFileId, '', token, '');
}

async function ensureEvidenceFolder(token: string): Promise<string> {
  const q = encodeURIComponent(
    `name = '${EVIDENCE_FOLDER_NAME}' and mimeType = '${MIME_GOOGLE_FOLDER}' and trashed = false`
  );
  const search = await fetchWorkspaceJson<{ files?: Array<{ id: string }> }>(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)&pageSize=1&supportsAllDrives=true&includeItemsFromAllDrives=true`,
    token
  );
  if (search.files?.[0]?.id) return search.files[0].id;

  const created = await fetchWorkspaceJson<{ id: string }>(
    'https://www.googleapis.com/drive/v3/files?fields=id',
    token,
    {
      method: 'POST',
      body: JSON.stringify({
        name: EVIDENCE_FOLDER_NAME,
        mimeType: MIME_GOOGLE_FOLDER,
      }),
    }
  );
  return created.id;
}

async function uploadQuickAdjustEvidenceToDrive(
  base64DataUrl: string,
  fileName: string,
  token: string
): Promise<string> {
  const parts = base64DataUrl.split(',');
  const mimeMatch = parts[0]?.match(/:(.*?);/);
  const mimeType = mimeMatch ? mimeMatch[1] : 'image/png';
  const rawBase64 = parts.length > 1 ? parts[1] : parts[0];

  const folderId = await ensureEvidenceFolder(token);
  const byteChars = atob(rawBase64);
  const bytes = new Uint8Array(byteChars.length);
  for (let i = 0; i < byteChars.length; i++) bytes[i] = byteChars.charCodeAt(i);
  const imageBlob = new Blob([bytes], { type: mimeType });

  const boundary = `-------arfi_${Date.now()}`;
  const metadata = JSON.stringify({
    name: fileName,
    parents: [folderId],
  });
  const body = new Blob(
    [
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n`,
      `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
      imageBlob,
      `\r\n--${boundary}--`,
    ],
    { type: `multipart/related; boundary=${boundary}` }
  );

  const upRes = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink',
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body,
    }
  );
  if (upRes.status === 401) throw new WorkspaceAuthError();
  if (!upRes.ok) {
    if (upRes.status === 403) {
      throw new Error(
        'Izin upload Google Drive belum aktif. Silakan klik Keluar lalu login ulang agar izin upload screenshot aktif.'
      );
    }
    throw new Error(`Gagal mengunggah screenshot ke Google Drive (HTTP ${upRes.status}).`);
  }
  const upJson = (await upRes.json()) as { id: string; webViewLink?: string };

  try {
    await fetchWorkspaceJson(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(upJson.id)}/permissions`,
      token,
      {
        method: 'POST',
        body: JSON.stringify({ role: 'reader', type: 'anyone' }),
      }
    );
  } catch {
    // non-fatal if domain policy blocks anyone sharing
  }

  return upJson.webViewLink || `https://drive.google.com/file/d/${upJson.id}/view`;
}

async function tryMarkAdjustByCcInStore(
  store: ArfiStoreOption,
  findingSheet: string,
  dataDate: number,
  itemRaw: string,
  token: string
): Promise<string> {
  if (!store.isGoogleSheet) return '';
  try {
    const sheetNameMap: Record<string, string> = {
      'PROCESS - MANAGEMENT': 'Process - Management',
      'ANALYSIS - USAGE': 'Variance - Usage',
      PENYUSUTAN: 'Penyusutan',
      IN: 'In, TITO',
      TITO: 'In, TITO',
      'WASTE - MANAGEMENT': 'Waste - Management',
      'KITCHEN SUPPLIES - SO': 'Kitchen Supplies - SO',
      'DAILY - SO': 'Daily - SO',
    };
    const targetName =
      sheetNameMap[normalizeArfiKey(findingSheet)] || findingSheet;

    const wb = await openStoreWorkbook(store, token);
    const sh = await wb.readSheet(targetName);
    if (!sh || sh.sheetId === undefined || sh.values.length < 2) return '';

    const data = sh.values;
    const baseItemNorm = normalizeArfiKey(
      String(itemRaw).replace(/\s*\([^)]*\)\s*$/g, '')
    );
    let indCol = -1;
    let itemCol = -1;
    let dateCol = -1;
    for (let r = 0; r < Math.min(4, data.length); r++) {
      const row = data[r] || [];
      for (let c = 0; c < row.length; c++) {
        const h = normalizeArfiKey(String(row[c] ?? ''));
        if (h.includes('INDICATOR')) indCol = c;
        if (itemCol === -1 && h === 'ITEM') itemCol = c;
        if (dateCol === -1 && h === 'DATE') dateCol = c;
      }
    }
    if (indCol === -1 || itemCol === -1) return '';

    for (let r = 1; r < data.length; r++) {
      const row = data[r] || [];
      const rowItemNorm = normalizeArfiKey(
        String(row[itemCol] ?? '').replace(/\s*\([^)]*\)\s*$/g, '')
      );
      if (!rowItemNorm || rowItemNorm !== baseItemNorm) continue;
      if (dateCol > -1) {
        const rowDay = parseCellToDay(row[dateCol]);
        if (rowDay !== null && rowDay !== dataDate) continue;
      }

      await fetchWorkspaceJson(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(store.id)}:batchUpdate`,
        token,
        {
          method: 'POST',
          body: JSON.stringify({
            requests: [
              {
                repeatCell: {
                  range: {
                    sheetId: sh.sheetId,
                    startRowIndex: r,
                    endRowIndex: r + 1,
                    startColumnIndex: indCol,
                    endColumnIndex: indCol + 1,
                  },
                  cell: {
                    userEnteredValue: { stringValue: 'ADJUST BY CC' },
                    userEnteredFormat: {
                      backgroundColor: ADJUST_ORANGE_RGB,
                      textFormat: {
                        bold: true,
                        foregroundColor: { red: 0, green: 0, blue: 0 },
                      },
                    },
                  },
                  fields: 'userEnteredValue,userEnteredFormat(backgroundColor,textFormat)',
                },
              },
            ],
          }),
        }
      );
      return `Baris di ${sh.title} (baris ${r + 1}) ikut ditandai ADJUST BY CC.`;
    }
  } catch {
    // optional helper
  }
  return '';
}

export async function runArfiQuickAdjust(params: {
  token: string;
  findingFileId: string;
  findingFileName: string;
  year: string;
  month: number;
  storeName: string;
  stores: ArfiStoreOption[];
  dataDate: number;
  dateConfirm: number;
  findingSheet: string;
  klasifikasi: string;
  item: string;
  status: string;
  followUp: string;
  targetSheet: ArfiTargetSheet;
  imageBase64?: string;
  manualEvidenceUrl?: string;
  autoMarkStoreSheet: boolean;
}): Promise<ArfiQuickAdjustResult> {
  const {
    token,
    findingFileId,
    findingFileName,
    year,
    month,
    stores,
    dataDate,
    dateConfirm,
    findingSheet,
    klasifikasi,
    item,
    status,
    followUp,
    targetSheet,
    imageBase64,
    manualEvidenceUrl,
    autoMarkStoreSheet,
  } = params;

  const store = params.storeName.trim().toUpperCase();
  if (!findingFileId) {
    throw new Error(
      `File Finding ${monthLabel(month)} ${year} belum ditemukan di folder Finding.`
    );
  }
  const matchedStore = stores.find(
    (s) =>
      s.name.toUpperCase() === store ||
      compactKey(s.name) === compactKey(store)
  );
  const targetRegion: 'REGION 1' | 'REGION 2' | '' =
    targetSheet === 'REGION 1' || targetSheet === 'REGION 2'
      ? targetSheet
      : matchedStore?.region || '';

  if (!targetRegion) {
    throw new Error(
      `Store "${store}" belum terdaftar di STORE HANDLE. Pilih sheet tujuan Region 1 atau Region 2 secara manual.`
    );
  }

  let evidenceUrl = String(manualEvidenceUrl || '').trim();
  if (imageBase64) {
    const safeItem = item.replace(/[^a-zA-Z0-9]+/g, '_');
    const fileName = `Adjust_${store}_${safeItem}_Tgl${dataDate}.png`;
    evidenceUrl = await uploadQuickAdjustEvidenceToDrive(
      imageBase64,
      fileName,
      token
    );
  }

  const res = await appendArfiFindingRow(
    {
      findingFileId,
      targetRegion,
      year: Number(year),
      month: Number(month),
      dataDate,
      dateConfirm,
      storeName: store,
      klasifikasi,
      findingSheet,
      item,
      status,
      followUp,
      evidenceUrl,
    },
    token
  );
  if (!res.success) {
    throw new Error(res.error || 'Gagal menyimpan finding adjust.');
  }

  let storeMarkNote = '';
  if (autoMarkStoreSheet && matchedStore) {
    storeMarkNote = await tryMarkAdjustByCcInStore(
      matchedStore,
      findingSheet,
      dataDate,
      item,
      token
    );
  }

  return {
    mode: 'ADJUST',
    findingFileId,
    findingFileName,
    region: targetRegion,
    row: res.row || 0,
    store,
    item: res.finalItem || item,
    evidenceUrl,
    storeMarkNote,
  };
}
