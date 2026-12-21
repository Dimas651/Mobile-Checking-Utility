import type {
  MonthOption,
  PeriodAndStoresResult,
  RootFolderConfig,
  StoreEntry,
} from '../types/mcu';
import {
  DEFAULT_ROOT_CONFIG,
  MIME_GOOGLE_FOLDER,
  MIME_GOOGLE_SHEETS,
  MIME_GOOGLE_SHORTCUT,
  MIME_XLS,
  MIME_XLSX,
  MONTHS,
  fetchWorkspaceJson,
} from './config';

interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  shortcutDetails?: {
    targetId?: string;
    targetMimeType?: string;
  };
}

interface DriveFilesResponse {
  files?: DriveFileItem[];
  nextPageToken?: string;
}

function monthLabel(month: number): string {
  return MONTHS[Number(month) - 1]?.name || '';
}

function normalizeKey(s: string): string {
  return String(s || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

function normalizeFolderName(name: string): string {
  return normalizeKey(name).replace(/\s+/g, '');
}

function monthTextMatches(text: string, month: number): boolean {
  const m = MONTHS[month - 1];
  if (!m) return false;
  const tokens = normalizeKey(text).split(' ').filter(Boolean);
  const aliases = m.aliases.map(normalizeKey);
  const two = ('0' + month).slice(-2);
  return tokens.some((t) => {
    if (t === String(month) || t === two) return true;
    return aliases.some(
      (a) => t === a || (a.length >= 4 && t.indexOf(a) === 0)
    );
  });
}

function folderMatchesMonth(folderName: string, month: number): boolean {
  return monthTextMatches(folderName, month);
}

async function listFolderChildren(
  folderId: string,
  token: string
): Promise<DriveFileItem[]> {
  const all: DriveFileItem[] = [];
  let pageToken = '';

  do {
    const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
    const fields = encodeURIComponent(
      'nextPageToken, files(id, name, mimeType, shortcutDetails(targetId, targetMimeType))'
    );
    const pageParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
    const url = `https://www.googleapis.com/drive/v3/files?q=${q}&fields=${fields}&pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true${pageParam}`;

    const data = await fetchWorkspaceJson<DriveFilesResponse>(url, token);
    if (Array.isArray(data.files)) {
      all.push(...data.files);
    }
    pageToken = data.nextPageToken || '';
  } while (pageToken);

  return all;
}

async function getAvailableYears(
  rootId: string,
  token: string
): Promise<string[]> {
  const children = await listFolderChildren(rootId, token);
  const set = new Set<string>();
  for (const c of children) {
    if (c.mimeType === MIME_GOOGLE_FOLDER) {
      const name = c.name.trim();
      if (/^20\d{2}$/.test(name)) {
        set.add(name);
      }
    }
  }
  return Array.from(set).sort();
}

async function findChildFolderByName(
  parentId: string,
  name: string,
  token: string
): Promise<DriveFileItem | null> {
  const children = await listFolderChildren(parentId, token);
  const target = normalizeFolderName(name);
  for (const c of children) {
    if (
      c.mimeType === MIME_GOOGLE_FOLDER &&
      normalizeFolderName(c.name) === target
    ) {
      return c;
    }
  }
  return null;
}

async function getMonthAvailability(
  rootId: string,
  year: string,
  token: string
): Promise<Record<number, { data: boolean }>> {
  const out: Record<number, { data: boolean }> = {};
  for (const m of MONTHS) {
    out[m.value] = { data: false };
  }

  const dataYear = await findChildFolderByName(rootId, year, token);
  if (dataYear) {
    const children = await listFolderChildren(dataYear.id, token);
    const folderNames = children
      .filter((c) => c.mimeType === MIME_GOOGLE_FOLDER)
      .map((c) => c.name);
    for (const m of MONTHS) {
      out[m.value].data = folderNames.some((n) =>
        folderMatchesMonth(n, m.value)
      );
    }
  }
  return out;
}

async function findMonthFolders(
  rootId: string,
  year: string,
  month: number,
  token: string
): Promise<DriveFileItem[]> {
  const yearFolder = await findChildFolderByName(rootId, year, token);
  if (!yearFolder) return [];
  const children = await listFolderChildren(yearFolder.id, token);
  return children.filter(
    (c) => c.mimeType === MIME_GOOGLE_FOLDER && folderMatchesMonth(c.name, month)
  );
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

async function collectFilesDeep(
  folderId: string,
  depth: number,
  files: DriveFileItem[],
  seen: Set<string>,
  token: string
): Promise<void> {
  const children = await listFolderChildren(folderId, token);
  const subFolders: DriveFileItem[] = [];

  for (const f of children) {
    if (f.mimeType === MIME_GOOGLE_FOLDER) {
      subFolders.push(f);
      continue;
    }

    let id = f.id;
    let mt = f.mimeType;
    const name = f.name;

    if (mt === MIME_GOOGLE_SHORTCUT) {
      if (f.shortcutDetails?.targetId && f.shortcutDetails?.targetMimeType) {
        id = f.shortcutDetails.targetId;
        mt = f.shortcutDetails.targetMimeType;
      } else {
        continue;
      }
    }

    if (seen.has(id)) continue;
    seen.add(id);

    if (isSpreadsheetMime(mt)) {
      files.push({ id, name, mimeType: mt });
    }
  }

  if (depth <= 0) return;
  await Promise.all(
    subFolders.map((sf) => collectFilesDeep(sf.id, depth - 1, files, seen, token))
  );
}

async function readMonthFolders(
  monthFolders: DriveFileItem[],
  token: string
): Promise<DriveFileItem[]> {
  const files: DriveFileItem[] = [];
  const seen = new Set<string>();
  for (const mf of monthFolders) {
    await collectFilesDeep(mf.id, 2, files, seen, token);
  }
  return files;
}

function extractStoreName(
  fileName: string,
  protectedTokens: Record<string, boolean> = {}
): string | null {
  const base = String(fileName || '')
    .replace(/\.(xlsx?|xlsm|gsheet)$/i, '')
    .trim()
    .replace(/^\d{1,3}\s*[.)]\s*/, '');
  const tokens = base.split(/[\s\-\u2013\u2014:_]+/).filter(Boolean);

  const monthTokens: Record<string, boolean> = {};
  for (const m of MONTHS) {
    for (const a of m.aliases) {
      monthTokens[normalizeKey(a)] = true;
    }
  }
  const wrapperWords: Record<string, boolean> = {
    DATA: true,
    ANALYSIS: true,
    ANALISIS: true,
    ANALISA: true,
    COPY: true,
    OF: true,
    SALINAN: true,
    DARI: true,
  };

  const isNoise = (t: string): boolean => {
    const k = normalizeKey(t);
    if (!k) return true;
    if (protectedTokens[k]) return false;
    if (/^20\d{2}$/.test(k) || monthTokens[k] || wrapperWords[k]) return true;
    const glued = k.match(/^([A-Z]+)(20\d{2})$/);
    return !!(glued && monthTokens[glued[1]]);
  };

  while (tokens.length && isNoise(tokens[0])) tokens.shift();
  while (tokens.length && isNoise(tokens[tokens.length - 1])) tokens.pop();
  const name = tokens.join(' ').trim();
  return name || null;
}

function compactKey(name: string): string {
  return normalizeKey(name).replace(/ /g, '');
}

function storeMatchKey(name: string): string {
  return normalizeKey(name).split(' ').filter(Boolean).sort().join(' ');
}

function buildStoreEntries(
  files: DriveFileItem[],
  regionMap: Record<string, string>
): StoreEntry[] {
  const handleByCompact: Record<string, { name: string; region: string }> = {};
  const handleByTokens: Record<string, { name: string; region: string }> = {};
  const protectedTokens: Record<string, boolean> = {};

  for (const n of Object.keys(regionMap)) {
    const h = { name: n, region: regionMap[n] };
    handleByCompact[compactKey(n)] = h;
    handleByTokens[storeMatchKey(n)] = h;
    for (const t of normalizeKey(n).split(' ')) {
      if (t) protectedTokens[t] = true;
    }
  }

  const byKey: Record<
    string,
    {
      h: { name: string; region: string } | null;
      label: string;
      score: number;
      info: { id: string; name: string; mimeType: string; isGoogleSheet: boolean };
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
    const isDataAnalysis = /\bDATA\s*ANAL[IY]S[IA]S?\b/i.test(f.name);
    const isCopyOrBackup = /\b(COPY|SALINAN|BACKUP|OLD|ARSIP|TEMPLATE)\b/i.test(
      f.name
    );
    const score =
      (isGs ? 100 : 0) + (isDataAnalysis ? 50 : 0) + (isCopyOrBackup ? -20 : 0);

    if (byKey[key] && byKey[key].score >= score) continue;
    byKey[key] = {
      h,
      label: raw.toUpperCase(),
      score,
      info: { id: f.id, name: f.name, mimeType: f.mimeType, isGoogleSheet: isGs },
    };
  }

  return Object.keys(byKey)
    .map((k) => {
      const e = byKey[k];
      return {
        id: e.info.id,
        name: e.h ? e.h.name : e.label,
        region: e.h ? e.h.region : '',
        fileName: e.info.name,
        isGoogleSheet: e.info.isGoogleSheet,
        mimeType: e.info.mimeType,
      };
    })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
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
  let candidates: DriveFileItem[] = [];

  for (const c of children) {
    if (
      c.mimeType === MIME_GOOGLE_SHEETS &&
      monthTextMatches(c.name.replace(/\.xlsx?$/i, ''), month)
    ) {
      candidates.push(c);
    }
  }

  const monthFolders = children.filter(
    (c) => c.mimeType === MIME_GOOGLE_FOLDER && folderMatchesMonth(c.name, month)
  );
  for (const mf of monthFolders) {
    const mfChildren = await listFolderChildren(mf.id, token);
    for (const c of mfChildren) {
      if (c.mimeType === MIME_GOOGLE_SHEETS) {
        candidates.push(c);
      }
    }
  }

  if (!candidates.length) return null;
  if (candidates.length > 1) {
    const named = candidates.filter(
      (f) => normalizeKey(f.name).indexOf('FINDING') > -1
    );
    if (named.length) candidates = named;
  }

  return { id: candidates[0].id, name: candidates[0].name };
}

async function buildStoreRegionMap(
  spreadsheetId: string,
  token: string
): Promise<Record<string, string>> {
  const range = encodeURIComponent("'STORE HANDLE'!A1:Z200");
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${range}`;
  const res = await fetchWorkspaceJson<{ values?: string[][] }>(url, token);
  const data = res.values || [];
  if (!data.length) return {};

  let colR1 = 1;
  let colR2 = 2;

  for (let c = 0; c < Math.min(3, data.length); c++) {
    for (let col = 0; col < (data[c]?.length || 0); col++) {
      const h = String(data[c][col] || '').trim().toUpperCase();
      if (h === 'REGION 1') colR1 = col;
      if (h === 'REGION 2') colR2 = col;
    }
  }

  const map: Record<string, string> = {};
  for (let r = 1; r < data.length; r++) {
    const reg1 = String(data[r]?.[colR1] || '').trim().toUpperCase();
    const reg2 = String(data[r]?.[colR2] || '').trim().toUpperCase();
    if (reg1 && reg1 !== 'REGION 1') map[reg1] = 'REGION 1';
    if (reg2 && reg2 !== 'REGION 2') map[reg2] = 'REGION 2';
  }
  return map;
}

export async function getPeriodAndStores(
  token: string,
  year = '',
  month = 0,
  config: RootFolderConfig = DEFAULT_ROOT_CONFIG
): Promise<PeriodAndStoresResult> {
  try {
    const years = await getAvailableYears(config.dataAnalysisRootId, token);
    const now = new Date();
    let selectedYear = String(year || '').trim();

    if (!selectedYear) {
      selectedYear =
        years.indexOf(String(now.getFullYear())) > -1
          ? String(now.getFullYear())
          : years.length
            ? years[years.length - 1]
            : String(now.getFullYear());
    }

    const availability = await getMonthAvailability(
      config.dataAnalysisRootId,
      selectedYear,
      token
    );
    let selectedMonth = Number(month || 0);

    if (!selectedMonth) {
      selectedMonth =
        Number(selectedYear) === now.getFullYear() ? now.getMonth() + 1 : 12;
      if (!availability[selectedMonth]?.data) {
        for (let m = 12; m >= 1; m--) {
          if (availability[m]?.data) {
            selectedMonth = m;
            break;
          }
        }
      }
    }

    const monthsOut: MonthOption[] = MONTHS.map((m) => ({
      value: m.value,
      name: m.name,
      hasData: !!(availability[m.value]?.data),
    }));

    let regionMap: Record<string, string> = {};
    let findingFile: { id: string; name: string } | null = null;
    try {
      const findingInfo = await findMonthlyFindingFile(
        config.findingRootId,
        selectedYear,
        selectedMonth,
        token
      );
      if (findingInfo) {
        findingFile = { id: findingInfo.id, name: findingInfo.name };
        regionMap = await buildStoreRegionMap(findingInfo.id, token);
      }
    } catch {
      // Region mapping is optional enhancement
    }

    const sourceMonthFolders = await findMonthFolders(
      config.dataAnalysisRootId,
      selectedYear,
      selectedMonth,
      token
    );

    if (!sourceMonthFolders.length) {
      return {
        success: true,
        years,
        months: monthsOut,
        selectedYear,
        selectedMonth,
        stores: [],
        findingFile,
        warning: `Folder Data Analysis untuk ${monthLabel(selectedMonth)} ${selectedYear} belum tersedia.`,
      };
    }

    const files = await readMonthFolders(sourceMonthFolders, token);
    const stores = buildStoreEntries(files, regionMap);

    return {
      success: true,
      years,
      months: monthsOut,
      selectedYear,
      selectedMonth,
      stores,
      findingFile,
      warning: stores.length
        ? ''
        : `Tidak ada file store di folder ${monthLabel(selectedMonth)} ${selectedYear}.`,
    };
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'WorkspaceAuthError') {
      throw err;
    }
    const message = err instanceof Error ? err.message : 'Unknown error';
    return {
      success: false,
      years: [],
      months: [],
      selectedYear: '',
      selectedMonth: 0,
      stores: [],
      error: `Gagal memuat periode & daftar store: ${message}`,
    };
  }
}
