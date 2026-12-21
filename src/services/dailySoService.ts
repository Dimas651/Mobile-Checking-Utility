import type {
  DailySoAnomaly,
  DailySoArea,
  DailySoDayCell,
  DailySoItem,
  DailySoTabData,
} from '../types/mcu';
import { fetchWorkspaceJson } from './config';
import type { SheetDataModel, WorkbookModel } from './sheetReader';

export function cleanItemNameCAR(name: string): string {
  if (!name) return '';
  return String(name)
    .toLowerCase()
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\(.*?\)/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getDayNumberCAR(val: string | number | undefined): string {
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

function toNum(val: string | number | undefined): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const parsed = parseFloat(String(val ?? '').replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : 0;
}

function findSheetByNamesLocal(
  wb: WorkbookModel,
  candidatesUpper: string[]
): SheetDataModel | null {
  for (const target of candidatesUpper) {
    const found = wb.sheets.find(
      (s) => s.name.trim().toUpperCase() === target
    );
    if (found) return found;
  }
  return null;
}

function hasInTitoRecord(
  dayNum: number,
  cleanName: string,
  inRecords: Record<string, number>
): boolean {
  const searchKey = `${dayNum}-${cleanName}`;
  if ((inRecords[searchKey] ?? 0) > 0) return true;

  const prefixKey = `${dayNum}-`;
  const words = cleanName.split(' ').filter(Boolean);
  if (words.length === 0) return false;

  for (const k of Object.keys(inRecords)) {
    if (k.startsWith(prefixKey) && inRecords[k] > 0) {
      const recName = k.slice(prefixKey.length);
      if (words.every((w) => recName.includes(w))) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Membangun kamus inRecords (qty masuk per hari-item) dari sheet 'In, TITO'
 * sesuai logika CAR CheckInTito.gs (Pass 1).
 */
export function buildInRecordsFromWorkbook(
  wb: WorkbookModel
): Record<string, number> {
  const inRecords: Record<string, number> = {};
  const sheet = findSheetByNamesLocal(wb, ['IN, TITO', 'IN,TITO', 'IN TITO']);
  if (!sheet || sheet.lastRow < 2) return inRecords;

  const lastCol = Math.min(Math.max(sheet.lastCol, 8), 10);
  const values = sheet.values.map((r) => r.slice(0, lastCol));
  const dispValues = sheet.displayValues.map((r) => r.slice(0, lastCol));

  let headerRowIdx = 0;
  const colMap = { date: 0, kat: 1, item: 3, qty: 5 };

  for (let r = 0; r < Math.min(10, values.length); r++) {
    const rowStr = values[r].map((c) => String(c ?? '').trim().toUpperCase());
    if (
      rowStr.includes('ITEM') &&
      (rowStr.includes('KATEGORI') || rowStr.includes('UOM'))
    ) {
      headerRowIdx = r;
      let dIdx = -1;
      let kIdx = -1;
      let iIdx = -1;
      let qIdx = -1;
      rowStr.forEach((h, idx) => {
        if (dIdx === -1 && (h.includes('TANGGAL') || h === 'DATE')) dIdx = idx;
        else if (kIdx === -1 && h.includes('KATEGORI')) kIdx = idx;
        else if (iIdx === -1 && (h === 'ITEM' || h.includes('NAMA ITEM')))
          iIdx = idx;
        else if (qIdx === -1 && (h === 'QTY' || h.includes('JUMLAH')))
          qIdx = idx;
      });
      if (dIdx > -1) colMap.date = dIdx;
      if (kIdx > -1) colMap.kat = kIdx;
      if (iIdx > -1) colMap.item = iIdx;
      if (qIdx > -1) colMap.qty = qIdx;
      break;
    }
  }

  const startRow = headerRowIdx + 2;
  for (const mr of sheet.merges) {
    if (mr.endRow < startRow || mr.startRow > sheet.lastRow) continue;
    const rStart = Math.max(mr.startRow, startRow);
    const rEnd = Math.min(mr.endRow, sheet.lastRow);
    const cStart = mr.startCol;
    const cEnd = Math.min(mr.endCol, lastCol);
    const topVal = values[rStart - 1]?.[cStart - 1];
    const topDisp = dispValues[rStart - 1]?.[cStart - 1];
    for (let r = rStart; r <= rEnd; r++) {
      for (let c = cStart; c <= cEnd; c++) {
        if (values[r - 1]) values[r - 1][c - 1] = topVal;
        if (dispValues[r - 1]) dispValues[r - 1][c - 1] = topDisp;
      }
    }
  }

  for (let r = startRow; r <= sheet.lastRow; r++) {
    const rowArr = values[r - 1];
    const dispArr = dispValues[r - 1];
    if (!rowArr) continue;
    const d1 = getDayNumberCAR(dispArr?.[colMap.date] ?? rowArr[colMap.date]);
    const k1 = String(rowArr[colMap.kat] ?? '').trim();
    const it1 = String(rowArr[colMap.item] ?? '').trim();
    const qty1 = toNum(rowArr[colMap.qty]);

    if (d1 && it1) {
      const kUp1 = k1.toUpperCase();
      if (kUp1 === 'IN' || (kUp1.includes('IN') && !kUp1.includes('OUT'))) {
        const cIt1 = cleanItemNameCAR(it1);
        const keyIn1 = `${d1}-${cIt1}`;
        inRecords[keyIn1] = (inRecords[keyIn1] || 0) + qty1;
      }
    }
  }

  return inRecords;
}

/**
 * Mem-parse sheet 'Daily - SO' untuk menampilkan seluruh item per minggu / rentang tanggal
 * sekaligus mendeteksi anomali CAR sesuai CheckDailySO.gs.
 */
export function parseDailySoTab(wb: WorkbookModel): DailySoTabData {
  const sheet = findSheetByNamesLocal(wb, ['DAILY - SO', 'DAILY SO']);
  if (!sheet) {
    return {
      found: false,
      sheetName: 'Daily - SO',
      items: [],
      anomalies: [],
      categories: [],
      availableDays: [],
    };
  }

  const inRecords = buildInRecordsFromWorkbook(wb);
  const items: DailySoItem[] = [];
  const allAnomalies: DailySoAnomaly[] = [];
  const categorySet = new Set<string>();
  const dayFoundSet = new Set<number>();

  let currentKategori = '';

  for (let i = 2; i < sheet.values.length; i++) {
    const row = sheet.values[i] || [];
    const dispRow = sheet.displayValues[i] || [];
    const rowNum = i + 1;

    const rowText = row.map((c) => String(c ?? '')).join(' ').toLowerCase();
    const isRowAdjustedByCc = rowText.includes('adjust by cc');

    const itemCode = String(row[1] ?? '').trim();
    const itemName = String(row[2] ?? '').trim();

    if (itemCode && itemCode.toUpperCase() === 'SKU') {
      if (itemName) {
        currentKategori = itemName.toUpperCase();
      }
      continue;
    }

    if (!itemCode) continue;

    const kategoriLabel = currentKategori || 'LAINNYA';
    categorySet.add(kategoriLabel);

    const uomUtuhRaw = String(dispRow[4] ?? row[4] ?? '').trim();
    const uomPotongRaw = String(dispRow[5] ?? row[5] ?? '').trim();
    const uomUtuh = uomUtuhRaw.toLowerCase();
    const uomPotong = uomPotongRaw.toLowerCase();

    const isTargetCategory =
      kategoriLabel.includes('PEMANIS') ||
      kategoriLabel.includes('BAHAN BAKU') ||
      kategoriLabel.includes('PROSES') ||
      kategoriLabel.includes('PENUNJANG');

    const cleanItemSO = cleanItemNameCAR(itemName);
    const days: Record<number, DailySoDayCell> = {};
    const dailyStock: Array<{ utuh: number; potong: number; total: number }> =
      [];
    const itemAnomalies: DailySoAnomaly[] = [];

    const pushAnomaly = (
      day: number,
      area: DailySoArea,
      issue: string,
      recommendedKlasifikasi: string
    ) => {
      const cell = days[day];
      if (cell?.adjustedByCc) return;
      const dCell = cell || { utuh: 0, potong: 0 };
      const anom: DailySoAnomaly = {
        id: `${rowNum}:${day}:${area}:${issue.slice(0, 24)}`,
        row: rowNum,
        sku: itemCode,
        category: kategoriLabel,
        item: itemName,
        uomUtuh: uomUtuhRaw,
        uomPotong: uomPotongRaw,
        date: day,
        area,
        issue,
        utuh: dCell.utuh,
        potong: dCell.potong,
        recommendedKlasifikasi,
      };
      itemAnomalies.push(anom);
      allAnomalies.push(anom);
    };

    for (let day = 1; day <= 31; day++) {
      const baseCol = 10 + (day - 1) * 3;
      const hasCols = baseCol + 1 < Math.max(row.length, sheet.lastCol);
      if (hasCols) {
        dayFoundSet.add(day);
      }

      const utuh = baseCol + 1 < row.length ? toNum(row[baseCol]) : 0;
      const potong = baseCol + 1 < row.length ? toNum(row[baseCol + 1]) : 0;
      const total = utuh + potong;

      const utuhRaw =
        baseCol < dispRow.length ? String(dispRow[baseCol] ?? '').trim() : '';
      const potongRaw =
        baseCol + 1 < dispRow.length
          ? String(dispRow[baseCol + 1] ?? '').trim()
          : '';

      const utuhNote =
        sheet.notes[i]?.[baseCol] ||
        sheet.cellComments?.[`${i}:${baseCol}`]?.text ||
        '';
      const potongNote =
        sheet.notes[i]?.[baseCol + 1] ||
        sheet.cellComments?.[`${i}:${baseCol + 1}`]?.text ||
        '';

      const adjustedByCc =
        isRowAdjustedByCc ||
        utuhNote.toUpperCase().includes('ADJUST BY CC') ||
        potongNote.toUpperCase().includes('ADJUST BY CC');

      days[day] = {
        day,
        utuh,
        potong,
        total,
        utuhRaw,
        potongRaw,
        adjustedByCc,
        utuhNote: utuhNote || undefined,
        potongNote: potongNote || undefined,
      };

      dailyStock.push({ utuh, potong, total });

      if (
        isTargetCategory &&
        !isRowAdjustedByCc &&
        baseCol + 1 < row.length
      ) {
        if (uomUtuh === 'gram' && utuh > 0 && utuh < 5) {
          pushAnomaly(
            day,
            'Utuh',
            `UOM Gram tapi QTY sangat kecil (${utuh}).`,
            'Kesalahan Penginputan UOM'
          );
        }
        if (uomPotong === 'gram' && potong > 0 && potong < 5) {
          pushAnomaly(
            day,
            'Potong',
            `UOM Gram tapi QTY sangat kecil (${potong}).`,
            'Kesalahan Penginputan UOM'
          );
        }

        if (!cleanItemSO.includes('gula')) {
          if ((uomUtuh === 'kg' || uomUtuh === 'liter') && utuh > 100) {
            pushAnomaly(
              day,
              'Utuh',
              `UOM ${uomUtuh.toUpperCase()} tapi QTY sangat besar (${utuh}).`,
              'Kesalahan Penginputan UOM'
            );
          }
          if ((uomPotong === 'kg' || uomPotong === 'liter') && potong > 100) {
            pushAnomaly(
              day,
              'Potong',
              `UOM ${uomPotong.toUpperCase()} tapi QTY sangat besar (${potong}).`,
              'Kesalahan Penginputan UOM'
            );
          }
        }

        if (uomPotong === 'pcs' && potong > 0 && potong % 1 !== 0) {
          pushAnomaly(
            day,
            'Potong',
            `Stok Potong desimal (${potong}).`,
            'Kesalahan Penginputan'
          );
        }
        if (
          kategoriLabel.includes('PEMANIS') &&
          uomPotong === 'ml' &&
          potong > 0 &&
          potong < 10
        ) {
          pushAnomaly(
            day,
            'Potong',
            `Terinput ${potong} ml (Diduga salah kiranya Liter).`,
            'Kesalahan Penginputan UOM'
          );
        }
        if (
          kategoriLabel.includes('PENUNJANG') &&
          cleanItemSO.includes('kertas roti') &&
          utuh > 10
        ) {
          pushAnomaly(
            day,
            'Utuh',
            `Stok Utuh (${utuh} Pack) melebihi batas kewajaran.`,
            'Qty Tidak Sesuai'
          );
        }
      }
    }

    if (isTargetCategory && !isRowAdjustedByCc) {
      for (let d = 1; d < dailyStock.length; d++) {
        const kmrn = dailyStock[d - 1];
        const hrIni = dailyStock[d];
        const tanggalHariIni = d + 1;

        if (
          d > 1 &&
          dailyStock[d - 2].total > 0 &&
          kmrn.total === 0 &&
          hrIni.total > 0
        ) {
          const adaBarangMasuk = hasInTitoRecord(
            tanggalHariIni,
            cleanItemSO,
            inRecords
          );
          if (!adaBarangMasuk) {
            const letakLupa: DailySoArea =
              hrIni.utuh > 0 && hrIni.potong > 0
                ? 'Utuh & Potong'
                : hrIni.utuh > 0
                  ? 'Utuh'
                  : 'Potong';
            pushAnomaly(
              tanggalHariIni - 1,
              letakLupa,
              'Stok drop ke 0, namun naik lagi tanpa IN.',
              'Tidak Input Data'
            );
          }
        }

        if (hrIni.utuh > kmrn.utuh + 0.1) {
          let isFoundInTito = hasInTitoRecord(
            tanggalHariIni,
            cleanItemSO,
            inRecords
          );
          if (!isFoundInTito && cleanItemSO.includes('bumbu rujak')) {
            isFoundInTito = hasInTitoRecord(
              tanggalHariIni,
              'cireng',
              inRecords
            );
          }
          if (!isFoundInTito && !cleanItemSO.includes('kertas roti')) {
            const selisihNaik = hrIni.utuh - kmrn.utuh;
            pushAnomaly(
              tanggalHariIni,
              'Utuh',
              `Stok Utuh naik +${selisihNaik.toFixed(2)} tanpa In, TITO.`,
              'Qty Tidak Sesuai'
            );
          }
        }
      }
    }

    items.push({
      row: rowNum,
      sku: itemCode,
      category: kategoriLabel,
      item: itemName || itemCode,
      uomUtuh: uomUtuhRaw,
      uomPotong: uomPotongRaw,
      isTargetCategory,
      isRowAdjustedByCc,
      days,
      anomalies: itemAnomalies,
      hasAnomaly: itemAnomalies.length > 0,
    });
  }

  allAnomalies.sort((a, b) => a.date - b.date || a.row - b.row);

  const availableDays = Array.from(dayFoundSet).sort((a, b) => a - b);

  return {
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
  };
}

/**
 * Memperbarui nilai Utuh & Potong pada sheet 'Daily - SO' untuk tanggal tertentu,
 * memberi warna oranye (#ff9900) dan catatan 'Cost Control [ADJUST BY CC]'.
 */
export async function updateDailySoCells(
  payload: {
    spreadsheetId: string;
    sheetName: string;
    sheetId?: number;
    row: number;
    day: number;
    utuhVal?: string | number;
    potongVal?: string | number;
    markAdjusted?: boolean;
    markUtuhAdjusted?: boolean;
    markPotongAdjusted?: boolean;
    comment?: string;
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
    const baseCol0 = 10 + (Number(payload.day) - 1) * 3;
    const ADJUST_ORANGE = { red: 1, green: 0.6, blue: 0 };
    const noteBody = String(payload.comment || '').trim();
    const noteText = noteBody
      ? `Cost Control [ADJUST BY CC]: ${noteBody}`
      : 'Cost Control [ADJUST BY CC]: Disesuaikan melalui MCU.';

    const buildCell = (
      val: string | number | undefined,
      shouldMark: boolean
    ) => {
      const str = String(val ?? '').replace(',', '.').trim();
      const num = str === '' ? NaN : parseFloat(str);
      const userEnteredValue = !isNaN(num)
        ? { numberValue: num }
        : { stringValue: str };

      const fields = ['userEnteredValue'];
      const cellData: Record<string, unknown> = { userEnteredValue };

      if (shouldMark) {
        cellData.userEnteredFormat = { backgroundColor: ADJUST_ORANGE };
        cellData.note = noteText;
        fields.push('userEnteredFormat.backgroundColor', 'note');
      }

      return { cellData, fields: fields.join(',') };
    };

    const requests: Array<Record<string, unknown>> = [];

    if (payload.utuhVal !== undefined) {
      const markUtuh =
        payload.markUtuhAdjusted !== undefined
          ? payload.markUtuhAdjusted
          : payload.markAdjusted !== false;
      const { cellData, fields } = buildCell(payload.utuhVal, markUtuh);
      requests.push({
        updateCells: {
          range: {
            sheetId,
            startRowIndex: row0,
            endRowIndex: row0 + 1,
            startColumnIndex: baseCol0,
            endColumnIndex: baseCol0 + 1,
          },
          rows: [{ values: [cellData] }],
          fields,
        },
      });
    }

    if (payload.potongVal !== undefined) {
      const markPotong =
        payload.markPotongAdjusted !== undefined
          ? payload.markPotongAdjusted
          : payload.markAdjusted !== false;
      const { cellData, fields } = buildCell(payload.potongVal, markPotong);
      requests.push({
        updateCells: {
          range: {
            sheetId,
            startRowIndex: row0,
            endRowIndex: row0 + 1,
            startColumnIndex: baseCol0 + 1,
            endColumnIndex: baseCol0 + 2,
          },
          rows: [{ values: [cellData] }],
          fields,
        },
      });
    }

    if (requests.length === 0) {
      return { success: true };
    }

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
    return { success: false, error: `Gagal memperbarui Daily SO: ${message}` };
  }
}
