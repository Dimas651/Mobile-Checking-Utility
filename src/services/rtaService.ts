import type {
  CheckItem,
  RtaMatchResult,
  RtaRow,
  RtaStatus,
  StoreEntry,
} from '../types/mcu';
import { isMatchingCurrentStore } from '../utils/storeMatch';
import { fetchWorkspaceJson } from './config';
import { cleanItemNameCAR } from './evidenceService';

export const RTA_CONFIG = {
  SHEET_ID: '1_xUcuuOPpNw6C8pwDQPsGrA8da_YTN5w-LglC6wrWvc',
  SHEET_NAME: 'RETUR BUAH',
  HEADER_ROW: 1,
  COL: {
    timestamp: 0, // A
    area: 1, // B
    kategori: 2, // C
    outlet: 3, // D
    picRetur: 4, // E
    jabatanRetur: 5, // F
    poRetur: 6, // G
    datangRetur: 7, // H
    buahRetur: 8, // I
    qtySebelumnya: 9, // J
    qty: 10, // K
    alasanDetail: 11, // L
    fotoRetur: 12, // M
    alasanRetur: 13, // N
    buktiRetur: 14, // O
    picIssue: 15, // P
    jabatanIssue: 16, // Q
    poIssue: 17, // R
    datangIssue: 18, // S
    buahIssue: 19, // T
    kategoriIssue: 20, // U
    deskripsi: 21, // V
    buktiIssue: 22, // W
    followUp: 23, // X
    approval: 24, // Y (checkbox)
    progress: 25, // Z
  },
} as const;

export const RTA_SHEET_URL = `https://docs.google.com/spreadsheets/d/${RTA_CONFIG.SHEET_ID}/edit`;

const CACHE_TTL_MS = 60_000;

let cachedRtaData: {
  rows: RtaRow[];
  updatedAt: number;
  tokenKey: string;
} | null = null;

function txt(v: unknown): string {
  if (v === null || v === undefined) return '';
  return String(v).trim();
}

function isTrueCheckbox(v: unknown): boolean {
  if (v === true) return true;
  const s = String(v ?? '').trim().toUpperCase();
  return s === 'TRUE';
}

function extractDriveIds(v: unknown): string[] {
  const s = txt(v);
  if (!s) return [];
  const out: string[] = [];
  const re = /(?:id=|\/d\/)([-\w]{20,})/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s)) !== null) {
    if (m[1]) out.push(m[1]);
  }
  return out;
}

function uniq(arr: string[]): string[] {
  return arr.filter((x, i) => arr.indexOf(x) === i);
}

/**
 * Parse numeric quantity robustly from strings like "16,3", "16.3 Kg",
 * "16.30", or "1.250,5".
 */
export function parseRtaQty(raw: string | number | undefined | null): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const cleaned = String(raw)
    .trim()
    .replace(/\s+/g, '')
    .replace(/[^\d,.-]/g, '');
  if (!cleaned) return null;

  let normalized = cleaned;
  const lastComma = cleaned.lastIndexOf(',');
  const lastDot = cleaned.lastIndexOf('.');

  if (lastComma > -1 && lastDot > -1) {
    if (lastComma > lastDot) {
      // e.g. 1.250,5 -> 1250.5
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      // e.g. 1,250.5 -> 1250.5
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (lastComma > -1) {
    // e.g. 16,3 -> 16.3
    normalized = cleaned.replace(',', '.');
  }

  const num = parseFloat(normalized);
  return Number.isFinite(num) ? num : null;
}

export function isReturCategory(kategori: string | undefined | null): boolean {
  return /RETUR/i.test(String(kategori || ''));
}

export async function getRtaData(
  token: string,
  forceRefresh = false
): Promise<{ rows: RtaRow[]; updatedAt: number }> {
  const tokenKey = token.slice(-16);
  const now = Date.now();
  if (
    !forceRefresh &&
    cachedRtaData &&
    cachedRtaData.tokenKey === tokenKey &&
    now - cachedRtaData.updatedAt < CACHE_TTL_MS
  ) {
    return { rows: cachedRtaData.rows, updatedAt: cachedRtaData.updatedAt };
  }

  const range = encodeURIComponent(
    `'${RTA_CONFIG.SHEET_NAME}'!A${RTA_CONFIG.HEADER_ROW + 1}:Z`
  );
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${RTA_CONFIG.SHEET_ID}/values/${range}?valueRenderOption=FORMATTED_VALUE`;

  const res = await fetchWorkspaceJson<{ values?: string[][] }>(url, token);
  const values = res.values || [];
  const C = RTA_CONFIG.COL;
  const startRow = RTA_CONFIG.HEADER_ROW + 1;
  const rows: RtaRow[] = [];

  values.forEach((r, i) => {
    const g = (k: keyof typeof C) => r[C[k]];

    const outlet = txt(g('outlet'));
    const buahR = txt(g('buahRetur'));
    const buahI = txt(g('buahIssue'));
    const ts = txt(g('timestamp'));
    if (!ts && !outlet && !buahR && !buahI) return;

    const hasIssue = Boolean(
      txt(g('kategoriIssue')) || txt(g('deskripsi')) || txt(g('buktiIssue'))
    );
    const hasRetur = Boolean(
      buahR ||
        txt(g('qty')) ||
        txt(g('alasanRetur')) ||
        txt(g('buktiRetur')) ||
        txt(g('fotoRetur'))
    );

    let jenis: RtaRow['jenis'] = 'Retur';
    if (hasIssue && hasRetur) jenis = 'Retur + Issue';
    else if (hasIssue) jenis = 'Issue Kualitas';

    const approved = isTrueCheckbox(g('approval'));
    const followUp = txt(g('followUp'));
    let status: RtaStatus = 'Belum Follow Up';
    if (approved) status = 'Approved';
    else if (followUp) status = 'Menunggu Approval';

    const fotoIds = extractDriveIds(g('fotoRetur'));
    const buktiReturIds = extractDriveIds(g('buktiRetur'));
    const buktiIssueIds = extractDriveIds(g('buktiIssue'));
    const qtyRaw = txt(g('qty'));

    rows.push({
      row: startRow + i,
      timestamp: ts,
      area: txt(g('area')),
      kategori: txt(g('kategori')),
      outlet,
      jenis,
      pic: txt(g('picRetur')) || txt(g('picIssue')),
      jabatan: txt(g('jabatanRetur')) || txt(g('jabatanIssue')),
      tglPO: txt(g('poRetur')) || txt(g('poIssue')),
      tglDatang: txt(g('datangRetur')) || txt(g('datangIssue')),
      item: buahR || buahI,
      qtySebelumnya: txt(g('qtySebelumnya')),
      qty: qtyRaw,
      qtyNumeric: parseRtaQty(qtyRaw),
      alasanDetail: txt(g('alasanDetail')),
      alasanRetur: txt(g('alasanRetur')),
      kategoriIssue: txt(g('kategoriIssue')),
      deskripsi: txt(g('deskripsi')),
      followUp,
      approved,
      status,
      progress: txt(g('progress')),
      images: uniq(fotoIds.concat(buktiReturIds, buktiIssueIds)),
      fotoIds,
      buktiReturIds,
      buktiIssueIds,
    });
  });

  cachedRtaData = { rows, updatedAt: now, tokenKey };
  return { rows, updatedAt: now };
}

function scoreItemMatch(wasteItem: string, rtaItem: string): number {
  const a = cleanItemNameCAR(wasteItem);
  const b = cleanItemNameCAR(rtaItem);
  if (!a || !b) return 0;
  if (a === b) return 100;
  if (a.includes(b) || b.includes(a)) return 80;

  const aTokens = a.split(' ').filter((w) => w.length >= 2);
  const bTokens = b.split(' ').filter((w) => w.length >= 2);
  if (aTokens.length === 0 || bTokens.length === 0) return 0;

  let shared = 0;
  for (const t of aTokens) {
    if (bTokens.includes(t)) shared++;
  }
  if (shared === 0) return 0;

  const ratio = shared / Math.max(aTokens.length, bTokens.length);
  if (ratio >= 0.6) return Math.round(ratio * 70);
  return 0;
}

function parseDateMs(raw: string): number | null {
  const s = String(raw || '').trim();
  if (!s) return null;

  // yyyy-MM-dd or yyyy/MM/dd
  const iso = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) {
    return Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  }

  // dd/MM/yyyy or dd-MM-yyyy
  const dmy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (dmy) {
    return Date.UTC(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]));
  }

  const parsed = Date.parse(s);
  return Number.isNaN(parsed) ? null : parsed;
}

function getDateDistanceDays(
  rtaRow: RtaRow,
  wasteDayRaw: string,
  selectedYear: string,
  selectedMonth: number
): number {
  const dayMatch = String(wasteDayRaw || '').match(/\d+/);
  const yearNum = Number(selectedYear);
  if (!dayMatch || !yearNum || !selectedMonth) return 9999;

  const targetMs = Date.UTC(yearNum, selectedMonth - 1, Number(dayMatch[0]));
  const rtaMs =
    parseDateMs(rtaRow.tglDatang) ??
    parseDateMs(rtaRow.timestamp) ??
    parseDateMs(rtaRow.tglPO);

  if (rtaMs === null) return 9999;
  return Math.abs(rtaMs - targetMs) / 86_400_000;
}

export function matchWasteReturToRta(
  item: CheckItem,
  currentStoreName: string,
  stores: StoreEntry[],
  currentSsId: string,
  rtaRows: RtaRow[],
  selectedYear: string,
  selectedMonth: number
): RtaMatchResult {
  const wasteQtyRaw = String(item.qty ?? '').trim();
  const wasteQty = parseRtaQty(item.qty);

  const scoredCandidates: Array<{
    row: RtaRow;
    itemScore: number;
    qtyMatched: boolean;
    qtyDiff: number | null;
    dateDist: number;
  }> = [];

  for (const r of rtaRows) {
    if (!r.outlet.trim()) continue;
    const storeOk = isMatchingCurrentStore(
      r.outlet,
      currentStoreName,
      stores,
      currentSsId
    );
    if (!storeOk) continue;

    const itemScore = scoreItemMatch(item.item, r.item);
    if (itemScore < 50) continue;

    const qtyDiff =
      wasteQty !== null && r.qtyNumeric !== null
        ? Math.abs(wasteQty - r.qtyNumeric)
        : null;
    const qtyMatched = qtyDiff !== null && qtyDiff <= 0.05;
    const dateDist = getDateDistanceDays(
      r,
      item.date,
      selectedYear,
      selectedMonth
    );

    scoredCandidates.push({
      row: r,
      itemScore,
      qtyMatched,
      qtyDiff,
      dateDist,
    });
  }

  if (scoredCandidates.length === 0) {
    return {
      matchType: 'NOT_FOUND',
      wasteQty,
      wasteQtyRaw,
      matchedRow: null,
      candidates: [],
      qtyDiff: null,
    };
  }

  const exactQtyMatches = scoredCandidates.filter((c) => c.qtyMatched);

  const sortBest = (list: typeof scoredCandidates) =>
    [...list].sort((a, b) => {
      if (a.row.approved !== b.row.approved) return a.row.approved ? -1 : 1;
      if (a.itemScore !== b.itemScore) return b.itemScore - a.itemScore;
      const aDiff = a.qtyDiff ?? 99999;
      const bDiff = b.qtyDiff ?? 99999;
      if (Math.abs(aDiff - bDiff) > 0.001) return aDiff - bDiff;
      if (Math.abs(a.dateDist - b.dateDist) > 0.01) {
        return a.dateDist - b.dateDist;
      }
      return b.row.row - a.row.row;
    });

  const sortedAll = sortBest(scoredCandidates);

  if (exactQtyMatches.length > 0) {
    const best = sortBest(exactQtyMatches)[0];
    const matchType =
      best.row.status === 'Approved'
        ? 'APPROVED'
        : best.row.status === 'Menunggu Approval'
          ? 'MENUNGGU_APPROVAL'
          : 'BELUM_FOLLOW_UP';
    return {
      matchType,
      wasteQty,
      wasteQtyRaw,
      matchedRow: best.row,
      candidates: sortedAll.map((c) => c.row),
      qtyDiff: best.qtyDiff,
    };
  }

  const bestCandidate = sortedAll[0];
  return {
    matchType: 'QTY_MISMATCH',
    wasteQty,
    wasteQtyRaw,
    matchedRow: bestCandidate.row,
    candidates: sortedAll.map((c) => c.row),
    qtyDiff: bestCandidate.qtyDiff,
  };
}
