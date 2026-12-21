import type {
  AdjustFieldOptions,
  CheckGroup,
  CheckItem,
  CompareRow,
  CompareSheetData,
  DailySoTabData,
  MatrixSheetKind,
  MatrixTabData,
  ParsedSheetTab,
  QuickFix,
  SheetColsMap,
  StoreCheckDataResult,
} from '../types/mcu';
import { fetchWorkspaceJson } from './config';
import { parseDailySoTab } from './dailySoService';
import {
  parsePenyusutanTab,
  parseSoldItemTab,
  parseVarianceTab,
} from './matrixSheetsService';
import {
  loadStoreWorkbook,
  type SheetDataModel,
  type WorkbookModel,
} from './sheetReader';

/* ============================================================================
   1. CAR NORMALIZATION HELPERS
   ============================================================================ */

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

export function simplifyUOMCAR(uom: string): string {
  if (!uom) return '';
  const u = String(uom).toLowerCase().trim();
  if (u === 'gr' || u === 'g' || u === 'gram' || u === 'grams') return 'gram';
  if (u === 'kg' || u === 'kilogram' || u === 'kgs') return 'kg';
  if (u === 'ml' || u === 'mili' || u === 'mililiter') return 'ml';
  if (u === 'l' || u === 'lt' || u === 'liter' || u === 'litre') return 'liter';
  if (
    u === 'pcs' ||
    u === 'pc' ||
    u === 'buah' ||
    u === 'biji' ||
    u === 'butir'
  ) {
    return 'pcs';
  }
  if (
    u === 'pck' ||
    u === 'pack' ||
    u === 'pak' ||
    u === 'bungkus' ||
    u === 'bks'
  ) {
    return 'pack';
  }
  if (u === 'btl' || u === 'botol') return 'botol';
  if (u === 'klg' || u === 'kaleng') return 'kaleng';
  if (u === 'box' || u === 'dus' || u === 'karton' || u === 'ctn') return 'box';
  if (u === 'bal' || u === 'ball') return 'bal';
  return u;
}

export function formatDateLabelCAR(rawDate: string | number): string {
  let s = String(rawDate ?? '')
    .trim()
    .replace(/^0+/, '');
  if (s.indexOf('/') > -1) {
    s = s.split('/')[0].replace(/^0+/, '');
  }
  return s;
}

function extractNoteComment(rawNote: string): string {
  if (!rawNote) return '';
  return String(rawNote)
    .replace(/^Cost Control\s*(\[ADJUST BY CC\])?\s*:\s*/i, '')
    .trim();
}

function normalizeSheetTitle(title: string): string {
  return String(title || '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

function findSheetByNames(
  wb: WorkbookModel,
  candidatesUpper: string[]
): SheetDataModel | null {
  for (const target of candidatesUpper) {
    const normTarget = normalizeSheetTitle(target);
    const found = wb.sheets.find(
      (s) => normalizeSheetTitle(s.name) === normTarget
    );
    if (found) return found;
  }
  return null;
}

function buildMasterUOMFromSO(wb: WorkbookModel): Record<string, string> {
  const masterUOM: Record<string, string> = {};
  const soSheet = findSheetByNames(wb, ['DAILY - SO', 'DAILY SO']);
  if (!soSheet || soSheet.lastRow < 3) return masterUOM;

  for (let i = 2; i < soSheet.values.length; i++) {
    const row = soSheet.values[i];
    const itemCode = row?.[1];
    const itemName = row?.[2];
    const uomUtuh = row?.[4]
      ? String(row[4]).toLowerCase().trim()
      : '';
    if (
      itemCode &&
      String(itemCode).toUpperCase() !== 'SKU' &&
      itemName &&
      uomUtuh
    ) {
      masterUOM[cleanItemNameCAR(String(itemName))] = uomUtuh;
    }
  }
  return masterUOM;
}

function expandMergedValues<T>(
  sheet: SheetDataModel,
  matrix: T[][],
  startRow: number,
  lastRow: number,
  lastCol: number,
  skipColIdx: number,
  linkCol1Based: number,
  groupPrefix: string
): Record<number, string> {
  const rowGroupKey: Record<number, string> = {};
  if (lastRow - startRow + 1 <= 0 || lastCol <= 0) return rowGroupKey;

  for (const mr of sheet.merges) {
    if (mr.endRow < startRow || mr.startRow > lastRow || mr.startCol > lastCol) {
      continue;
    }
    const rStart = Math.max(mr.startRow, startRow);
    const rEnd = Math.min(mr.endRow, lastRow);
    const cStart = mr.startCol;
    const cEnd = Math.min(mr.endCol, lastCol);

    if (!matrix[rStart - 1]) continue;
    const topVal = matrix[rStart - 1][cStart - 1];

    for (let r = rStart; r <= rEnd; r++) {
      if (!matrix[r - 1]) continue;
      for (let c = cStart; c <= cEnd; c++) {
        if (c - 1 !== skipColIdx) {
          matrix[r - 1][c - 1] = topVal;
        }
      }
      if (
        linkCol1Based > 0 &&
        cStart <= linkCol1Based &&
        linkCol1Based <= cEnd
      ) {
        rowGroupKey[r] = `${groupPrefix}${mr.startRow}`;
      }
    }
  }

  return rowGroupKey;
}

/* ============================================================================
   2. PARSER: IN, TITO
   ============================================================================ */

function parseInTitoSheet(
  wb: WorkbookModel,
  masterUOM: Record<string, string>
): ParsedSheetTab {
  const sheet = findSheetByNames(wb, ['IN, TITO', 'IN,TITO', 'IN TITO']);
  if (!sheet) {
    return {
      found: false,
      sheetName: 'In, TITO',
      cols: {},
      groups: [],
      dates: [],
    };
  }

  const realSheetName = sheet.name;
  const lastRow = sheet.lastRow;
  const lastCol = Math.min(Math.max(sheet.lastCol, 8), 10);
  const defaultCols: SheetColsMap = {
    date: 1,
    kat: 2,
    store: 3,
    item: 4,
    uom: 5,
    qty: 6,
    link: 7,
    ind: 8,
  };

  if (lastRow < 2) {
    return {
      found: true,
      sheetName: realSheetName,
      sheetId: sheet.sheetId,
      cols: defaultCols,
      groups: [],
      dates: [],
    };
  }

  const values = sheet.values.map((r) => r.slice(0, lastCol));
  const dispValues = sheet.displayValues.map((r) => r.slice(0, lastCol));

  let headerRowIdx = 0;
  const colMap = {
    date: -1,
    kat: -1,
    store: -1,
    item: -1,
    uom: -1,
    qty: -1,
    link: -1,
    ind: -1,
  };

  for (let r = 0; r < Math.min(10, values.length); r++) {
    const rowStr = values[r].map((c) => String(c ?? '').trim().toUpperCase());
    if (
      rowStr.indexOf('ITEM') > -1 &&
      (rowStr.indexOf('KATEGORI') > -1 || rowStr.indexOf('UOM') > -1)
    ) {
      headerRowIdx = r;
      rowStr.forEach((h, idx) => {
        if (
          colMap.date === -1 &&
          (h.indexOf('TANGGAL') > -1 || h === 'DATE')
        ) {
          colMap.date = idx;
        } else if (colMap.kat === -1 && h.indexOf('KATEGORI') > -1) {
          colMap.kat = idx;
        } else if (
          colMap.store === -1 &&
          (h.indexOf('STORE') > -1 || h.indexOf('OUTLET') > -1)
        ) {
          colMap.store = idx;
        } else if (
          colMap.item === -1 &&
          (h === 'ITEM' || h.indexOf('NAMA ITEM') > -1)
        ) {
          colMap.item = idx;
        } else if (
          colMap.uom === -1 &&
          (h === 'UOM' || h.indexOf('SATUAN') > -1)
        ) {
          colMap.uom = idx;
        } else if (
          colMap.qty === -1 &&
          (h === 'QTY' || h.indexOf('JUMLAH') > -1)
        ) {
          colMap.qty = idx;
        } else if (
          colMap.link === -1 &&
          (h.indexOf('SURAT JALAN') > -1 ||
            h.indexOf('EVIDENCE') > -1 ||
            h.indexOf('UPLOAD') > -1)
        ) {
          colMap.link = idx;
        } else if (
          colMap.ind === -1 &&
          (h.indexOf('INDICATOR') > -1 ||
            h.indexOf('COLOR') > -1 ||
            h.indexOf('STATUS') > -1)
        ) {
          colMap.ind = idx;
        }
      });
      break;
    }
  }

  if (colMap.date === -1) colMap.date = 0;
  if (colMap.kat === -1) colMap.kat = 1;
  if (colMap.store === -1) colMap.store = 2;
  if (colMap.item === -1) colMap.item = 3;
  if (colMap.uom === -1) colMap.uom = 4;
  if (colMap.qty === -1) colMap.qty = 5;
  if (colMap.link === -1) colMap.link = 6;
  if (colMap.ind === -1) colMap.ind = 7;

  const cols1Based: SheetColsMap = {
    date: colMap.date + 1,
    kat: colMap.kat + 1,
    store: colMap.store + 1,
    item: colMap.item + 1,
    uom: colMap.uom + 1,
    qty: colMap.qty + 1,
    link: colMap.link + 1,
    ind: colMap.ind + 1,
  };

  const startRow = headerRowIdx + 2;
  if (lastRow - startRow + 1 <= 0) {
    return {
      found: true,
      sheetName: realSheetName,
      sheetId: sheet.sheetId,
      cols: cols1Based,
      groups: [],
      dates: [],
    };
  }

  const rowGroupKey = expandMergedValues(
    sheet,
    values,
    startRow,
    lastRow,
    lastCol,
    colMap.ind,
    cols1Based.link || 7,
    'INTITO_M_'
  );
  expandMergedValues(
    sheet,
    dispValues,
    startRow,
    lastRow,
    lastCol,
    colMap.ind,
    cols1Based.link || 7,
    'INTITO_M_'
  );

  for (let r = startRow + 1; r <= lastRow; r++) {
    if (rowGroupKey[r] && rowGroupKey[r] === rowGroupKey[r - 1]) {
      const curRow = values[r - 1];
      const prevRow = values[r - 2];
      const curDisp = dispValues[r - 1];
      const prevDisp = dispValues[r - 2];
      if (!String(curRow[colMap.date] ?? '').trim()) {
        curRow[colMap.date] = prevRow[colMap.date];
        curDisp[colMap.date] = prevDisp[colMap.date];
      }
      if (!String(curRow[colMap.kat] ?? '').trim()) {
        curRow[colMap.kat] = prevRow[colMap.kat];
      }
      if (!String(curRow[colMap.store] ?? '').trim()) {
        curRow[colMap.store] = prevRow[colMap.store];
      }
    }
  }

  const dupCounter: Record<string, number> = {};
  const parsedRows: Array<{
    row: number;
    date: string;
    kategori: string;
    store: string;
    item: string;
    uom: string;
    qty: string | number;
    qtyRaw: string | number;
    qtyNum: number;
    imgUrl: string;
    status: string;
    comment: string;
    openCommentThreadIds?: string[];
    dupKey: string;
    cleanIt: string;
  }> = [];

  for (let r = startRow; r <= lastRow; r++) {
    const rowArr = values[r - 1];
    const dispArr = dispValues[r - 1];
    const item = String(rowArr[colMap.item] ?? '').trim();
    const kat = String(rowArr[colMap.kat] ?? '').trim();
    if (!item && !kat) continue;

    const indicator = String(rowArr[colMap.ind] ?? '')
      .trim()
      .toUpperCase();
    const rowJoinedUpper = rowArr
      .map((c) => String(c ?? '').trim().toUpperCase())
      .join(' ');
    if (
      indicator.indexOf('ADJUST BY CC') > -1 ||
      rowJoinedUpper.indexOf('ADJUST BY CC') > -1
    ) {
      continue;
    }

    const dateLabel = formatDateLabelCAR(dispArr[colMap.date] ?? rowArr[colMap.date]);
    const store = String(rowArr[colMap.store] ?? '').trim();
    const uom = String(rowArr[colMap.uom] ?? '').trim();
    const qtyRaw = rowArr[colMap.qty];
    const qtyNum =
      typeof qtyRaw === 'number'
        ? qtyRaw
        : parseFloat(String(qtyRaw ?? '').replace(',', '.'));
    const qtyDisp =
      typeof qtyRaw === 'number'
        ? Number(qtyRaw.toFixed(3))
        : String(qtyRaw ?? '').trim();
    const imgUrl = String(rowArr[colMap.link] ?? '').trim();
    const rawNote = sheet.notes[r - 1]?.[colMap.ind] || '';
    const cellCommentInfo = sheet.cellComments?.[`${r - 1}:${colMap.ind}`];
    const noteComment = cellCommentInfo?.text || extractNoteComment(rawNote);

    const cleanIt = cleanItemNameCAR(item);
    const katUp = kat.toUpperCase();
    const storeUp = store.toUpperCase();
    const qtyKey = isNaN(qtyNum) ? 0 : qtyNum;
    const dupKey = `${dateLabel}-${katUp}-${storeUp}-${cleanIt}-${qtyKey}`;
    if (dateLabel && item) {
      dupCounter[dupKey] = (dupCounter[dupKey] || 0) + 1;
    }

    parsedRows.push({
      row: r,
      date: dateLabel,
      kategori: kat,
      store,
      item,
      uom,
      qty: qtyDisp,
      qtyRaw,
      qtyNum,
      imgUrl,
      status: indicator,
      comment: noteComment,
      openCommentThreadIds: cellCommentInfo?.openThreadIds,
      dupKey,
      cleanIt,
    });
  }

  const groupsMap: Record<string, CheckGroup> = {};
  const groupOrder: string[] = [];
  const dateSet = new Set<string>();

  for (const pr of parsedRows) {
    if (pr.date) dateSet.add(pr.date);

    const carIssues: string[] = [];
    const quickFixes: QuickFix[] = [];
    const katUp = pr.kategori.toUpperCase();

    if (pr.date && pr.item && dupCounter[pr.dupKey] > 1) {
      carIssues.push(
        `Indikasi DOUBLE INPUT (${dupCounter[pr.dupKey]}x dengan Store & QTY sama: ${pr.qty})`
      );
    }

    if (
      pr.qtyRaw === '' ||
      pr.qtyRaw === null ||
      pr.qtyRaw === undefined ||
      isNaN(pr.qtyNum) ||
      pr.qtyNum <= 0
    ) {
      carIssues.push('QTY belum diisi / bernilai 0');
    }

    const expectedUom = masterUOM[pr.cleanIt] || '';
    if (expectedUom) {
      const u1 = simplifyUOMCAR(pr.uom);
      const u2 = simplifyUOMCAR(expectedUom);
      if (u1 !== u2 && u1 !== '' && u2 !== '') {
        const capUom =
          expectedUom.charAt(0).toUpperCase() + expectedUom.slice(1);
        carIssues.push(
          `Salah UOM: '${pr.uom}', seharusnya '${capUom}' (Master SO)`
        );
        quickFixes.push({
          field: 'uom',
          label: `Ubah UOM → ${capUom}`,
          value: capUom,
        });
      }
    }

    if (katUp === 'IN' && (!pr.imgUrl || pr.imgUrl.trim() === '')) {
      carIssues.push('Barang IN tapi Surat Jalan belum di-upload');
    }

    const gKey = rowGroupKey[pr.row] || `INTITO_S_${pr.row}`;
    if (!groupsMap[gKey]) {
      groupsMap[gKey] = {
        groupId: gKey,
        date: pr.date,
        kategori: pr.kategori,
        store: pr.store,
        remark: '',
        info: '',
        imgUrl: pr.imgUrl,
        items: [],
        isAllClear: false,
        hasCarAnomaly: false,
      };
      groupOrder.push(gKey);
    }

    groupsMap[gKey].items.push({
      row: pr.row,
      date: pr.date,
      kategori: pr.kategori,
      store: pr.store,
      item: pr.item,
      uom: pr.uom,
      qty: pr.qty,
      status: pr.status,
      comment: pr.comment,
      openCommentThreadIds: pr.openCommentThreadIds,
      carIssues,
      hasCarAnomaly: carIssues.length > 0,
      quickFixes,
    });
  }

  const groups = groupOrder.map((k) => {
    const g = groupsMap[k];
    g.isAllClear =
      g.items.length > 0 && g.items.every((it) => it.status === 'CLEAR');
    g.hasCarAnomaly = g.items.some((it) => it.hasCarAnomaly);
    return g;
  });

  const dates = Array.from(dateSet).sort((a, b) => Number(a) - Number(b));

  return {
    found: true,
    sheetName: realSheetName,
    sheetId: sheet.sheetId,
    cols: cols1Based,
    groups,
    dates,
  };
}

/* ============================================================================
   3. PARSER: WASTE - MANAGEMENT
   ============================================================================ */

function parseWasteSheet(
  wb: WorkbookModel,
  masterUOM: Record<string, string>
): ParsedSheetTab {
  const sheet = findSheetByNames(wb, [
    'WASTE - MANAGEMENT',
    'WASTE MANAGEMENT',
    'WASTE',
  ]);
  if (!sheet) {
    return {
      found: false,
      sheetName: 'Waste - Management',
      cols: {},
      groups: [],
      dates: [],
    };
  }

  const realSheetName = sheet.name;
  const lastRow = sheet.lastRow;
  const lastCol = Math.min(Math.max(sheet.lastCol, 9), 11);
  const defaultCols: SheetColsMap = {
    date: 1,
    kat: 2,
    item: 3,
    uom: 4,
    qty: 5,
    link: 6,
    ind: 7,
    remark: 8,
    info: 9,
  };

  if (lastRow < 2) {
    return {
      found: true,
      sheetName: realSheetName,
      sheetId: sheet.sheetId,
      cols: defaultCols,
      groups: [],
      dates: [],
    };
  }

  const values = sheet.values.map((r) => r.slice(0, lastCol));
  const dispValues = sheet.displayValues.map((r) => r.slice(0, lastCol));

  let headerRowIdx = 0;
  const colMap = {
    date: -1,
    kat: -1,
    item: -1,
    uom: -1,
    qty: -1,
    link: -1,
    ind: -1,
    remark: -1,
    info: -1,
  };

  for (let r = 0; r < Math.min(10, values.length); r++) {
    const rowStr = values[r].map((c) => String(c ?? '').trim().toUpperCase());
    if (
      rowStr.indexOf('ITEM') > -1 &&
      (rowStr.indexOf('KATEGORI') > -1 || rowStr.indexOf('UOM') > -1)
    ) {
      headerRowIdx = r;
      rowStr.forEach((h, idx) => {
        if (
          colMap.date === -1 &&
          (h.indexOf('TANGGAL') > -1 || h === 'DATE')
        ) {
          colMap.date = idx;
        } else if (colMap.kat === -1 && h.indexOf('KATEGORI') > -1) {
          colMap.kat = idx;
        } else if (
          colMap.item === -1 &&
          (h === 'ITEM' || h.indexOf('NAMA ITEM') > -1)
        ) {
          colMap.item = idx;
        } else if (
          colMap.uom === -1 &&
          (h === 'UOM' || h.indexOf('SATUAN') > -1)
        ) {
          colMap.uom = idx;
        } else if (
          colMap.qty === -1 &&
          (h === 'QTY' || h.indexOf('JUMLAH') > -1)
        ) {
          colMap.qty = idx;
        } else if (
          colMap.link === -1 &&
          (h.indexOf('SURAT JALAN') > -1 ||
            h.indexOf('EVIDENCE') > -1 ||
            h.indexOf('UPLOAD') > -1)
        ) {
          colMap.link = idx;
        } else if (
          colMap.ind === -1 &&
          (h.indexOf('INDICATOR') > -1 ||
            h.indexOf('COLOR') > -1 ||
            h.indexOf('STATUS') > -1)
        ) {
          colMap.ind = idx;
        } else if (colMap.remark === -1 && h.indexOf('REMARK') > -1) {
          colMap.remark = idx;
        } else if (
          colMap.info === -1 &&
          (h.indexOf('ADDITIONAL') > -1 ||
            h.indexOf('INFORMATION') > -1 ||
            h.indexOf('KETERANGAN') > -1)
        ) {
          colMap.info = idx;
        }
      });
      break;
    }
  }

  if (colMap.date === -1) colMap.date = 0;
  if (colMap.kat === -1) colMap.kat = 1;
  if (colMap.item === -1) colMap.item = 2;
  if (colMap.uom === -1) colMap.uom = 3;
  if (colMap.qty === -1) colMap.qty = 4;
  if (colMap.link === -1) colMap.link = 5;
  if (colMap.ind === -1) colMap.ind = 6;
  if (colMap.remark === -1) colMap.remark = 7;
  if (colMap.info === -1) colMap.info = 8;

  const cols1Based: SheetColsMap = {
    date: colMap.date + 1,
    kat: colMap.kat + 1,
    item: colMap.item + 1,
    uom: colMap.uom + 1,
    qty: colMap.qty + 1,
    link: colMap.link + 1,
    ind: colMap.ind + 1,
    remark: colMap.remark + 1,
    info: colMap.info + 1,
  };

  const startRow = headerRowIdx + 2;
  if (lastRow - startRow + 1 <= 0) {
    return {
      found: true,
      sheetName: realSheetName,
      sheetId: sheet.sheetId,
      cols: cols1Based,
      groups: [],
      dates: [],
    };
  }

  const rowGroupKey = expandMergedValues(
    sheet,
    values,
    startRow,
    lastRow,
    lastCol,
    colMap.ind,
    cols1Based.link || 6,
    'WASTE_M_'
  );
  expandMergedValues(
    sheet,
    dispValues,
    startRow,
    lastRow,
    lastCol,
    colMap.ind,
    cols1Based.link || 6,
    'WASTE_M_'
  );

  for (let r = startRow + 1; r <= lastRow; r++) {
    if (rowGroupKey[r] && rowGroupKey[r] === rowGroupKey[r - 1]) {
      const curRow = values[r - 1];
      const prevRow = values[r - 2];
      const curDisp = dispValues[r - 1];
      const prevDisp = dispValues[r - 2];
      if (!String(curRow[colMap.date] ?? '').trim()) {
        curRow[colMap.date] = prevRow[colMap.date];
        curDisp[colMap.date] = prevDisp[colMap.date];
      }
      if (!String(curRow[colMap.kat] ?? '').trim()) {
        curRow[colMap.kat] = prevRow[colMap.kat];
      }
    }
  }

  const groupsMap: Record<string, CheckGroup> = {};
  const groupOrder: string[] = [];
  const dateSet = new Set<string>();

  for (let r = startRow; r <= lastRow; r++) {
    const rowArr = values[r - 1];
    const dispArr = dispValues[r - 1];
    const item = String(rowArr[colMap.item] ?? '').trim();
    const kat = String(rowArr[colMap.kat] ?? '').trim();
    if (!item && !kat) continue;

    const indicator = String(rowArr[colMap.ind] ?? '')
      .trim()
      .toUpperCase();
    const rowJoinedUpper = rowArr
      .map((c) => String(c ?? '').trim().toUpperCase())
      .join(' ');
    if (
      indicator.indexOf('ADJUST BY CC') > -1 ||
      rowJoinedUpper.indexOf('ADJUST BY CC') > -1
    ) {
      continue;
    }

    const dateLabel = formatDateLabelCAR(dispArr[colMap.date] ?? rowArr[colMap.date]);
    if (dateLabel) dateSet.add(dateLabel);

    const uom = String(rowArr[colMap.uom] ?? '').trim();
    const qtyRaw = rowArr[colMap.qty];
    const qtyNum =
      typeof qtyRaw === 'number'
        ? qtyRaw
        : parseFloat(String(qtyRaw ?? '').replace(',', '.'));
    const qtyDisp =
      typeof qtyRaw === 'number'
        ? Number(qtyRaw.toFixed(3))
        : String(qtyRaw ?? '').trim();
    const remark =
      colMap.remark >= 0 ? String(rowArr[colMap.remark] ?? '').trim() : '';
    const info =
      colMap.info >= 0 ? String(rowArr[colMap.info] ?? '').trim() : '';
    const rawNote = sheet.notes[r - 1]?.[colMap.ind] || '';
    const cellCommentInfo = sheet.cellComments?.[`${r - 1}:${colMap.ind}`];
    const noteComment = cellCommentInfo?.text || extractNoteComment(rawNote);

    const gKey = rowGroupKey[r] || `WASTE_S_${r}`;
    const imgUrl = String(rowArr[colMap.link] ?? '').trim();

    const carIssues: string[] = [];
    const quickFixes: QuickFix[] = [];
    if (
      qtyRaw === '' ||
      qtyRaw === null ||
      qtyRaw === undefined ||
      isNaN(qtyNum) ||
      qtyNum <= 0
    ) {
      carIssues.push('QTY Waste belum diisi / bernilai 0');
    }

    const cleanIt = cleanItemNameCAR(item);
    const expectedUom = masterUOM[cleanIt] || '';
    if (expectedUom) {
      const u1 = simplifyUOMCAR(uom);
      const u2 = simplifyUOMCAR(expectedUom);
      if (u1 !== 'pcs' && u1 !== u2 && u1 !== '' && u2 !== '') {
        const capUom =
          expectedUom.charAt(0).toUpperCase() + expectedUom.slice(1);
        carIssues.push(
          `Salah UOM: '${uom}', seharusnya '${capUom}' (Master SO)`
        );
        quickFixes.push({
          field: 'uom',
          label: `Ubah UOM → ${capUom}`,
          value: capUom,
        });
      }
    }

    if (!imgUrl || imgUrl.trim() === '') {
      carIssues.push('Evidence foto Waste belum di-upload');
    }

    if (!groupsMap[gKey]) {
      groupsMap[gKey] = {
        groupId: gKey,
        date: dateLabel,
        kategori: kat,
        store: '',
        remark,
        info,
        imgUrl,
        items: [],
        isAllClear: false,
        hasCarAnomaly: false,
      };
      groupOrder.push(gKey);
    }

    groupsMap[gKey].items.push({
      row: r,
      date: dateLabel,
      kategori: kat,
      item,
      uom,
      qty: qtyDisp,
      remark,
      info,
      status: indicator,
      comment: noteComment,
      openCommentThreadIds: cellCommentInfo?.openThreadIds,
      carIssues,
      hasCarAnomaly: carIssues.length > 0,
      quickFixes,
    });
  }

  const groups = groupOrder.map((k) => {
    const g = groupsMap[k];
    g.isAllClear =
      g.items.length > 0 && g.items.every((it) => it.status === 'CLEAR');
    g.hasCarAnomaly = g.items.some((it) => it.hasCarAnomaly);
    return g;
  });

  const dates = Array.from(dateSet).sort((a, b) => Number(a) - Number(b));

  return {
    found: true,
    sheetName: realSheetName,
    sheetId: sheet.sheetId,
    cols: cols1Based,
    groups,
    dates,
  };
}

/* ============================================================================
   4. PARSER: PROCESS - MANAGEMENT
   ============================================================================ */

function parseProcessSheet(wb: WorkbookModel): ParsedSheetTab {
  const sheet = findSheetByNames(wb, [
    'PROCESS - MANAGEMENT',
    'PROCESS MANAGEMENT',
    'PROCESS',
  ]);
  if (!sheet) {
    return {
      found: false,
      sheetName: 'Process - Management',
      cols: {},
      groups: [],
      dates: [],
    };
  }

  const realSheetName = sheet.name;
  const lastRow = sheet.lastRow;
  const lastCol = Math.min(Math.max(sheet.lastCol, 8), 10);
  const defaultCols: SheetColsMap = {
    date: 1,
    kat: 2,
    item: 3,
    uomIn: 4,
    qtyIn: 5,
    uomOut: 6,
    qtyOut: 7,
    ind: 8,
  };

  if (lastRow < 2) {
    return {
      found: true,
      sheetName: realSheetName,
      sheetId: sheet.sheetId,
      cols: defaultCols,
      groups: [],
      dates: [],
    };
  }

  const values = sheet.values.map((r) => r.slice(0, lastCol));
  const dispValues = sheet.displayValues.map((r) => r.slice(0, lastCol));

  let headerRowIdx = 0;
  const colMap = {
    date: -1,
    kat: -1,
    item: -1,
    uomIn: -1,
    qtyIn: -1,
    uomOut: -1,
    qtyOut: -1,
    ind: -1,
  };

  for (let r = 0; r < Math.min(10, values.length); r++) {
    const rowStr = values[r].map((c) => String(c ?? '').trim().toUpperCase());
    if (
      rowStr.indexOf('ITEM') > -1 &&
      (rowStr.indexOf('KATEGORI') > -1 || rowStr.indexOf('UOM') > -1)
    ) {
      headerRowIdx = r;
      rowStr.forEach((h, idx) => {
        if (
          colMap.date === -1 &&
          (h.indexOf('TANGGAL') > -1 || h === 'DATE')
        ) {
          colMap.date = idx;
        } else if (colMap.kat === -1 && h.indexOf('KATEGORI') > -1) {
          colMap.kat = idx;
        } else if (
          colMap.item === -1 &&
          (h === 'ITEM' || h.indexOf('NAMA ITEM') > -1)
        ) {
          colMap.item = idx;
        } else if (h === 'UOM' || h.indexOf('SATUAN') > -1) {
          if (colMap.uomIn === -1) colMap.uomIn = idx;
          else if (colMap.uomOut === -1) colMap.uomOut = idx;
        } else if (h.indexOf('QTY') > -1 || h.indexOf('JUMLAH') > -1) {
          if (h.indexOf('HASIL') > -1 || h.indexOf('OUT') > -1) {
            colMap.qtyOut = idx;
          } else if (colMap.qtyIn === -1) {
            colMap.qtyIn = idx;
          } else if (colMap.qtyOut === -1) {
            colMap.qtyOut = idx;
          }
        } else if (
          colMap.ind === -1 &&
          (h.indexOf('INDICATOR') > -1 ||
            h.indexOf('COLOR') > -1 ||
            h.indexOf('STATUS') > -1)
        ) {
          colMap.ind = idx;
        }
      });
      break;
    }
  }

  if (colMap.date === -1) colMap.date = 0;
  if (colMap.kat === -1) colMap.kat = 1;
  if (colMap.item === -1) colMap.item = 2;
  if (colMap.uomIn === -1) colMap.uomIn = 3;
  if (colMap.qtyIn === -1) colMap.qtyIn = 4;
  if (colMap.uomOut === -1) colMap.uomOut = 5;
  if (colMap.qtyOut === -1) colMap.qtyOut = 6;
  if (colMap.ind === -1) colMap.ind = 7;

  const cols1Based: SheetColsMap = {
    date: colMap.date + 1,
    kat: colMap.kat + 1,
    item: colMap.item + 1,
    uomIn: colMap.uomIn + 1,
    qtyIn: colMap.qtyIn + 1,
    uomOut: colMap.uomOut + 1,
    qtyOut: colMap.qtyOut + 1,
    ind: colMap.ind + 1,
  };

  const startRow = headerRowIdx + 2;
  if (lastRow - startRow + 1 <= 0) {
    return {
      found: true,
      sheetName: realSheetName,
      sheetId: sheet.sheetId,
      cols: cols1Based,
      groups: [],
      dates: [],
    };
  }

  expandMergedValues(
    sheet,
    values,
    startRow,
    lastRow,
    lastCol,
    colMap.ind,
    -1,
    ''
  );
  expandMergedValues(
    sheet,
    dispValues,
    startRow,
    lastRow,
    lastCol,
    colMap.ind,
    -1,
    ''
  );

  const comboTracker: Record<
    string,
    { label: string; hasQtyOut: boolean; hasKgOut: boolean }
  > = {};
  const rowItems: CheckItem[] = [];
  let lastValidKat = '';
  let lastValidDate = '';

  for (let r = startRow; r <= lastRow; r++) {
    const rowArr = values[r - 1];
    const dispArr = dispValues[r - 1];
    let pmKategori = String(rowArr[colMap.kat] ?? '').trim();
    const pmItem = String(rowArr[colMap.item] ?? '').trim();

    if (
      !pmItem ||
      pmItem.toUpperCase() === 'ITEM' ||
      pmKategori.toUpperCase() === 'KATEGORI'
    ) {
      if (!pmItem && !pmKategori) {
        lastValidKat = '';
        lastValidDate = '';
      }
      continue;
    }

    const rawDateLabel = formatDateLabelCAR(
      dispArr[colMap.date] ?? rowArr[colMap.date]
    );
    const dateLabel = rawDateLabel || lastValidDate;

    if (!pmKategori) {
      if (lastValidKat && (!rawDateLabel || rawDateLabel === lastValidDate)) {
        pmKategori = lastValidKat;
      } else if (pmItem.toLowerCase().indexOf('uht') > -1) {
        pmKategori = 'Chia Puding';
      } else {
        continue;
      }
    }

    lastValidKat = pmKategori;
    if (dateLabel) lastValidDate = dateLabel;

    const indicator = String(rowArr[colMap.ind] ?? '')
      .trim()
      .toUpperCase();
    const rowJoinedUpper = rowArr
      .map((c) => String(c ?? '').trim().toUpperCase())
      .join(' ');
    if (
      indicator.indexOf('ADJUST BY CC') > -1 ||
      rowJoinedUpper.indexOf('ADJUST BY CC') > -1
    ) {
      continue;
    }

    const pmUomIn = String(rowArr[colMap.uomIn] ?? '').trim();
    const qtyInRaw = rowArr[colMap.qtyIn];
    const pmQtyProc =
      (typeof qtyInRaw === 'number'
        ? qtyInRaw
        : parseFloat(String(qtyInRaw ?? '').replace(',', '.'))) || 0;
    const qtyInDisp =
      typeof qtyInRaw === 'number'
        ? Number(qtyInRaw.toFixed(3))
        : String(qtyInRaw ?? '').trim();

    const pmUomOut = String(rowArr[colMap.uomOut] ?? '').trim();
    const qtyOutRaw = rowArr[colMap.qtyOut];
    const pmQtyHasil =
      (typeof qtyOutRaw === 'number'
        ? qtyOutRaw
        : parseFloat(String(qtyOutRaw ?? '').replace(',', '.'))) || 0;
    const qtyOutDisp =
      typeof qtyOutRaw === 'number'
        ? Number(qtyOutRaw.toFixed(3))
        : String(qtyOutRaw ?? '').trim();

    const rawNote = sheet.notes[r - 1]?.[colMap.ind] || '';
    const cellCommentInfo = sheet.cellComments?.[`${r - 1}:${colMap.ind}`];
    const noteComment = cellCommentInfo?.text || extractNoteComment(rawNote);

    const katUpper = pmKategori.toUpperCase();
    const itemLower = pmItem.toLowerCase();
    const uomInLower = pmUomIn.toLowerCase();
    const uomOutLower = pmUomOut.toLowerCase();

    const carIssues: string[] = [];
    const quickFixes: QuickFix[] = [];

    const isChia = katUpper.indexOf('CHIA') > -1;
    const isAloe = katUpper.indexOf('ALOE') > -1;
    const isComboMix = isChia || isAloe;
    const isExemptEmpty =
      itemLower.indexOf('pisang') > -1 ||
      isComboMix ||
      katUpper.indexOf('SELASIH') > -1;

    if (pmQtyProc > 0 && pmQtyHasil === 0 && !isExemptEmpty) {
      carIssues.push(
        `Process QTY diisi (${pmQtyProc}) tapi HASIL QTY kosong/0.`
      );
    }

    let comboKey = '';
    if (isComboMix) {
      comboKey = `${isChia ? 'CHIA' : 'ALOE'}|${dateLabel || `R${r}`}`;
      if (!comboTracker[comboKey]) {
        comboTracker[comboKey] = {
          label: isChia ? 'Chia Puding' : 'Aloe Vera + Selasih',
          hasQtyOut: false,
          hasKgOut: false,
        };
      }
      if (pmQtyHasil > 0) comboTracker[comboKey].hasQtyOut = true;
      if (uomOutLower === 'kg') comboTracker[comboKey].hasKgOut = true;
    }

    if (katUpper.indexOf('AIR TEH') > -1) {
      if (itemLower.indexOf('(gram)') === -1) {
        carIssues.push(
          `Salah Item Bahan Baku: '${pmItem}', seharusnya 'Teh (Gram)'.`
        );
        quickFixes.push({
          field: 'item',
          label: 'Item → Teh (Gram)',
          value: 'Teh (Gram)',
        });
      }
      if (uomInLower !== 'gram') {
        carIssues.push(
          `Salah UOM Input: '${pmUomIn}', seharusnya 'Gram'.`
        );
        quickFixes.push({
          field: 'uomIn',
          label: 'UOM In → Gram',
          value: 'Gram',
        });
      }
      if (uomOutLower !== 'liter') {
        carIssues.push(
          `Salah UOM Hasil: '${pmUomOut}', seharusnya 'Liter'.`
        );
        quickFixes.push({
          field: 'uomOut',
          label: 'UOM Hasil → Liter',
          value: 'Liter',
        });
      }
    } else if (katUpper.indexOf('GULA CAIR') > -1) {
      if (
        itemLower.indexOf('gula kuning') > -1 &&
        itemLower.indexOf('(kg)') === -1
      ) {
        carIssues.push(
          `Salah Item Bahan Baku: '${pmItem}', seharusnya 'Gula kuning (Kg)'.`
        );
        quickFixes.push({
          field: 'item',
          label: 'Item → Gula kuning (Kg)',
          value: 'Gula kuning (Kg)',
        });
      }
      if (uomInLower !== 'kg') {
        carIssues.push(`Salah UOM Input: '${pmUomIn}', seharusnya 'Kg'.`);
        quickFixes.push({
          field: 'uomIn',
          label: 'UOM In → Kg',
          value: 'Kg',
        });
      }
      if (uomOutLower !== 'liter') {
        carIssues.push(
          `Salah UOM Hasil: '${pmUomOut}', seharusnya 'Liter'.`
        );
        quickFixes.push({
          field: 'uomOut',
          label: 'UOM Hasil → Liter',
          value: 'Liter',
        });
      }
    } else if (katUpper.indexOf('BUAH PERAS') > -1) {
      const isLemon = itemLower.indexOf('lemon') > -1;
      if (itemLower.indexOf('potong') > -1 && !isLemon) {
        carIssues.push(
          'Bahan baku proses tidak boleh buah (Potong). Harus (Utuh).'
        );
      }
      if (
        isLemon &&
        (itemLower.indexOf('potong') > -1 || itemLower.indexOf('daging') > -1)
      ) {
        if (uomOutLower !== 'kg') {
          carIssues.push(
            `Salah UOM Hasil: '${pmUomOut}', seharusnya 'Kg'.`
          );
          quickFixes.push({
            field: 'uomOut',
            label: 'UOM Hasil → Kg',
            value: 'Kg',
          });
        }
      } else {
        if (uomOutLower !== 'liter') {
          carIssues.push(
            `Salah UOM Hasil: '${pmUomOut}', seharusnya 'Liter'.`
          );
          quickFixes.push({
            field: 'uomOut',
            label: 'UOM Hasil → Liter',
            value: 'Liter',
          });
        }
      }
    } else if (katUpper.indexOf('BUAH POTONG') > -1) {
      const isLemonBP = itemLower.indexOf('lemon') > -1;
      if (itemLower.indexOf('potong') > -1 && !isLemonBP) {
        carIssues.push(
          'Bahan baku proses tidak boleh buah (Potong). Harus (Utuh).'
        );
      }
      if (
        uomOutLower !== 'kg' &&
        itemLower.indexOf('pisang') === -1 &&
        itemLower.indexOf('kurma') === -1
      ) {
        carIssues.push(`Salah UOM Hasil: '${pmUomOut}', seharusnya 'Kg'.`);
        quickFixes.push({
          field: 'uomOut',
          label: 'UOM Hasil → Kg',
          value: 'Kg',
        });
      }
    } else if (isChia) {
      if (
        itemLower.indexOf('chia') > -1 &&
        (itemLower.indexOf('(gram)') === -1 || uomInLower !== 'gram')
      ) {
        carIssues.push("Chia Seed harus '(Gram)' dengan UOM Input 'Gram'.");
        quickFixes.push({
          field: 'uomIn',
          label: 'UOM In → Gram',
          value: 'Gram',
        });
      }
      if (
        itemLower.indexOf('uht') > -1 &&
        (itemLower.indexOf('(ml)') === -1 || uomInLower !== 'ml')
      ) {
        carIssues.push("UHT harus '(Ml)' dengan UOM Input 'Ml'.");
        quickFixes.push({
          field: 'uomIn',
          label: 'UOM In → Ml',
          value: 'Ml',
        });
      }
      if (uomOutLower !== '' && uomOutLower !== 'kg') {
        carIssues.push(`Salah UOM Hasil: '${pmUomOut}', seharusnya 'Kg'.`);
        quickFixes.push({
          field: 'uomOut',
          label: 'UOM Hasil → Kg',
          value: 'Kg',
        });
      }
    } else if (katUpper.indexOf('SELASIH') > -1 && !isAloe) {
      if (
        itemLower.indexOf('selasih') > -1 &&
        (itemLower.indexOf('(gram)') === -1 || uomInLower !== 'gram')
      ) {
        carIssues.push("Selasih harus '(Gram)' dengan UOM Input 'Gram'.");
        quickFixes.push({
          field: 'uomIn',
          label: 'UOM In → Gram',
          value: 'Gram',
        });
      }
      if (uomOutLower !== 'gram') {
        carIssues.push(`Salah UOM Hasil: '${pmUomOut}', seharusnya 'Gram'.`);
        quickFixes.push({
          field: 'uomOut',
          label: 'UOM Hasil → Gram',
          value: 'Gram',
        });
      }
    } else if (isAloe) {
      if (
        itemLower.indexOf('aloe vera') > -1 &&
        (itemLower.indexOf('(kg)') === -1 || uomInLower !== 'kg')
      ) {
        carIssues.push("Aloe Vera harus '(Kg)' dengan UOM Input 'Kg'.");
        quickFixes.push({
          field: 'uomIn',
          label: 'UOM In → Kg',
          value: 'Kg',
        });
      }
      if (
        itemLower.indexOf('selasih') > -1 &&
        (itemLower.indexOf('(gram)') === -1 || uomInLower !== 'gram')
      ) {
        carIssues.push("Selasih harus '(Gram)' dengan UOM Input 'Gram'.");
        quickFixes.push({
          field: 'uomIn',
          label: 'UOM In → Gram',
          value: 'Gram',
        });
      }
      if (uomOutLower !== '' && uomOutLower !== 'kg') {
        carIssues.push(`Salah UOM Hasil: '${pmUomOut}', seharusnya 'Kg'.`);
        quickFixes.push({
          field: 'uomOut',
          label: 'UOM Hasil → Kg',
          value: 'Kg',
        });
      }
    } else if (katUpper.indexOf('CREAMER') > -1) {
      if (
        itemLower.indexOf('creamer') > -1 &&
        (itemLower.indexOf('(gram)') === -1 || uomInLower !== 'gram')
      ) {
        carIssues.push("Creamer harus '(Gram)' dengan UOM Input 'Gram'.");
        quickFixes.push({
          field: 'uomIn',
          label: 'UOM In → Gram',
          value: 'Gram',
        });
      }
      if (uomOutLower !== 'liter') {
        carIssues.push(
          `Salah UOM Hasil: '${pmUomOut}', seharusnya 'Liter'.`
        );
        quickFixes.push({
          field: 'uomOut',
          label: 'UOM Hasil → Liter',
          value: 'Liter',
        });
      }
    } else if (katUpper.indexOf('SALAD') > -1) {
      if (
        itemLower.indexOf('yoghurt') > -1 &&
        (itemLower.indexOf('(pack)') === -1 || uomInLower !== 'pack')
      ) {
        carIssues.push(
          "Saus Yoghurt harus '(Pack)' dengan UOM Input 'Pack'."
        );
        quickFixes.push({
          field: 'uomIn',
          label: 'UOM In → Pack',
          value: 'Pack',
        });
      }
      if (
        itemLower.indexOf('skm') > -1 &&
        (itemLower.indexOf('(ml)') === -1 || uomInLower !== 'ml')
      ) {
        carIssues.push("SKM harus '(Ml)' dengan UOM Input 'Ml'.");
        quickFixes.push({
          field: 'uomIn',
          label: 'UOM In → Ml',
          value: 'Ml',
        });
      }
      if (uomOutLower !== 'gram') {
        carIssues.push(`Salah UOM Hasil: '${pmUomOut}', seharusnya 'Gram'.`);
        quickFixes.push({
          field: 'uomOut',
          label: 'UOM Hasil → Gram',
          value: 'Gram',
        });
      }
    }

    rowItems.push({
      row: r,
      date: dateLabel,
      kategori: pmKategori,
      item: pmItem,
      uomIn: pmUomIn,
      qtyIn: qtyInDisp,
      uomOut: pmUomOut,
      qtyOut: qtyOutDisp,
      status: indicator,
      comment: noteComment,
      openCommentThreadIds: cellCommentInfo?.openThreadIds,
      comboKey,
      carIssues,
      hasCarAnomaly: false,
      quickFixes,
    });
  }

  const groupsMap: Record<string, CheckGroup> = {};
  const groupOrder: string[] = [];
  const dateSet = new Set<string>();

  for (const it of rowItems) {
    if (it.comboKey && comboTracker[it.comboKey]) {
      const cb = comboTracker[it.comboKey];
      if (!cb.hasQtyOut) {
        it.carIssues.push(
          `${cb.label}: Kedua bahan campuran memiliki HASIL QTY kosong/0.`
        );
      } else if (!cb.hasKgOut) {
        it.carIssues.push(
          `${cb.label}: Salah satu bahan campuran harus memiliki UOM Hasil 'Kg'.`
        );
      }
    }
    it.hasCarAnomaly = it.carIssues.length > 0;

    if (it.date) dateSet.add(it.date);
    const gKey = `PROC_${it.date || '0'}_${it.kategori.toUpperCase()}`;
    if (!groupsMap[gKey]) {
      groupsMap[gKey] = {
        groupId: gKey,
        date: it.date,
        kategori: it.kategori,
        store: '',
        remark: '',
        info: '',
        imgUrl: '',
        items: [],
        isAllClear: false,
        hasCarAnomaly: false,
      };
      groupOrder.push(gKey);
    }
    groupsMap[gKey].items.push(it);
  }

  const groups = groupOrder.map((k) => {
    const g = groupsMap[k];
    g.isAllClear =
      g.items.length > 0 && g.items.every((it) => it.status === 'CLEAR');
    g.hasCarAnomaly = g.items.some((it) => it.hasCarAnomaly);
    return g;
  });

  const dates = Array.from(dateSet).sort((a, b) => Number(a) - Number(b));

  return {
    found: true,
    sheetName: realSheetName,
    sheetId: sheet.sheetId,
    cols: cols1Based,
    groups,
    dates,
  };
}

/* ============================================================================
   5. PUBLIC ENTRYPOINTS
   ============================================================================ */

const EMPTY_DAILY_SO: DailySoTabData = {
  found: false,
  sheetName: 'Daily - SO',
  items: [],
  anomalies: [],
  categories: [],
  availableDays: [],
};

const EMPTY_MATRIX_TAB = (
  kind: MatrixSheetKind,
  sheetName: string
): MatrixTabData => ({
  kind,
  found: false,
  sheetName,
  items: [],
  anomalies: [],
  categories: [],
  availableDays: [],
  redHighlightCount: 0,
});

export async function getStoreCheckData(
  spreadsheetId: string,
  token: string,
  mimeTypeHint?: string
): Promise<StoreCheckDataResult> {
  try {
    const wb = await loadStoreWorkbook(spreadsheetId, token, mimeTypeHint);
    const masterUOM = buildMasterUOMFromSO(wb);

    const intito = parseInTitoSheet(wb, masterUOM);
    const waste = parseWasteSheet(wb, masterUOM);
    const process = parseProcessSheet(wb);
    const dailySo = parseDailySoTab(wb);
    const penyusutan = parsePenyusutanTab(wb);
    const variance = parseVarianceTab(wb);
    const soldItem = parseSoldItemTab(wb);

    if (
      !intito.found &&
      !waste.found &&
      !process.found &&
      !dailySo.found &&
      !penyusutan.found &&
      !variance.found &&
      !soldItem.found
    ) {
      return {
        success: false,
        isGoogleSheet: wb.isGoogleSheet,
        intito,
        waste,
        process,
        dailySo,
        penyusutan,
        variance,
        soldItem,
        error:
          "Sheet 'In, TITO', 'Waste - Management', 'Process - Management', 'Daily - SO', 'Penyusutan', 'Variance - Usage', maupun 'Sold Item' tidak ditemukan.",
      };
    }

    const sheetNames = wb.sheets.map((s) => s.name);

    return {
      success: true,
      isGoogleSheet: wb.isGoogleSheet,
      sheetNames,
      intito,
      waste,
      process,
      dailySo,
      penyusutan,
      variance,
      soldItem,
    };
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'WorkspaceAuthError') {
      throw err;
    }
    const message = err instanceof Error ? err.message : 'Unknown error';
    return {
      success: false,
      isGoogleSheet: true,
      intito: { found: false, sheetName: 'In, TITO', cols: {}, groups: [], dates: [] },
      waste: { found: false, sheetName: 'Waste - Management', cols: {}, groups: [], dates: [] },
      process: { found: false, sheetName: 'Process - Management', cols: {}, groups: [], dates: [] },
      dailySo: EMPTY_DAILY_SO,
      penyusutan: EMPTY_MATRIX_TAB('PENYUSUTAN', 'Penyusutan'),
      variance: EMPTY_MATRIX_TAB('VARIANCE', 'Variance - Usage'),
      soldItem: EMPTY_MATRIX_TAB('SOLD_ITEM', 'Sold Item'),
      error: `Gagal membaca file store: ${message}`,
    };
  }
}

export async function resolveImgurPreview(
  imgurUrl: string
): Promise<{ success: boolean; images?: string[]; error?: string }> {
  try {
    const cleanUrl = String(imgurUrl || '').trim();
    if (!cleanUrl) return { success: false, error: 'Link kosong.' };
    if (/^https?:\/\/i\.imgur\.com\//i.test(cleanUrl)) {
      return {
        success: true,
        images: [cleanUrl.replace(/^http:/i, 'https:')],
      };
    }

    const res = await fetch('/api/imgur/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: cleanUrl }),
    });
    const json = (await res.json()) as {
      success: boolean;
      images?: string[];
      error?: string;
    };
    const validImages = Array.isArray(json.images)
      ? json.images
          .map((u) => String(u || '').trim())
          .filter((u) => u.length > 0 && /^https?:\/\//i.test(u))
      : [];
    if (json.success && validImages.length === 0) {
      return {
        success: false,
        error: "Gambar tidak dapat diekstrak otomatis. Gunakan tombol 'Buka Imgur'.",
      };
    }
    return {
      ...json,
      images: validImages,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return { success: false, error: `Gagal memuat preview Imgur: ${message}` };
  }
}

/* ============================================================================
   6. WRITE UPDATES VIA GOOGLE SHEETS BATCHUPDATE
   ============================================================================ */

async function resolveSheetMeta(
  spreadsheetId: string,
  sheetName: string,
  token: string
): Promise<{ sheetId: number; realName: string }> {
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties(sheetId,title)`;
  const data = await fetchWorkspaceJson<{
    sheets?: Array<{ properties?: { sheetId?: number; title?: string } }>;
  }>(url, token);

  const targetUpper = sheetName.trim().toUpperCase();
  const match = (data.sheets || []).find(
    (s) => (s.properties?.title || '').trim().toUpperCase() === targetUpper
  );
  if (!match || match.properties?.sheetId === undefined) {
    throw new Error(`Sheet '${sheetName}' tidak ditemukan.`);
  }
  return {
    sheetId: match.properties.sheetId,
    realName: match.properties.title || sheetName,
  };
}

export async function updateItemIndicators(
  spreadsheetId: string,
  sheetName: string,
  indCol: number,
  updates: Array<{
    row: number;
    status: string;
    comment: string;
    openThreadIds?: string[];
  }>,
  token: string,
  knownSheetId?: number
): Promise<{ success: boolean; error?: string }> {
  try {
    let sheetId = knownSheetId;
    if (sheetId === undefined) {
      const meta = await resolveSheetMeta(spreadsheetId, sheetName, token);
      sheetId = meta.sheetId;
    }

    const targetCol = Number(indCol) || 8;
    const requests: Array<Record<string, unknown>> = [];
    const resolveRequests: Array<Record<string, unknown>> = [];

    for (const u of updates) {
      const val = String(u.status || '')
        .trim()
        .toUpperCase();
      const noteText = String(u.comment || '').trim();
      const row0 = Number(u.row) - 1;
      const col0 = targetCol - 1;

      let bgColor: { red: number; green: number; blue: number } | undefined;
      let fgColor: { red: number; green: number; blue: number } = {
        red: 0,
        green: 0,
        blue: 0,
      };
      let bold = false;
      let fontFamily: string | undefined;
      let fontSize: number | undefined;

      if (val === 'CLEAR') {
        bgColor = { red: 0, green: 1, blue: 0 };
        fgColor = { red: 0, green: 0, blue: 0 };
        fontFamily = 'Lexend';
        fontSize = 9;
        bold = true;
      } else if (val === 'TO BE CONFIRM') {
        bgColor = { red: 1, green: 1, blue: 0 };
        fgColor = { red: 0, green: 0, blue: 0 };
        fontFamily = 'Lexend';
        fontSize = 9;
        bold = true;
      } else if (val === 'NOT CLEAR') {
        bgColor = { red: 1, green: 0, blue: 0 };
        fgColor = { red: 1, green: 1, blue: 1 };
        fontFamily = 'Lexend';
        fontSize = 9;
        bold = true;
      }

      const textFormat: Record<string, unknown> = {
        foregroundColor: fgColor,
        bold,
        ...(fontFamily ? { fontFamily } : {}),
        ...(fontSize ? { fontSize } : {}),
      };

      const cellData: Record<string, unknown> = {
        userEnteredValue: { stringValue: val },
        userEnteredFormat: {
          ...(bgColor ? { backgroundColor: bgColor } : {}),
          textFormat,
        },
        ...(val === 'CLEAR' || !val ? { note: '' } : {}),
      };

      const fieldParts = [
        'userEnteredValue',
        'userEnteredFormat.backgroundColor',
        'userEnteredFormat.textFormat',
      ];
      if (val === 'CLEAR' || !val) {
        fieldParts.push('note');
      }

      requests.push({
        updateCells: {
          range: {
            sheetId,
            startRowIndex: row0,
            endRowIndex: row0 + 1,
            startColumnIndex: col0,
            endColumnIndex: col0 + 1,
          },
          rows: [{ values: [cellData] }],
          fields: fieldParts.join(','),
        },
      });

      if ((val === 'TO BE CONFIRM' || val === 'NOT CLEAR') && noteText) {
        requests.push({
          insertComment: {
            content: noteText.slice(0, 2048),
            coordinate: {
              sheetId,
              rowIndex: row0,
              columnIndex: col0,
            },
          },
        });
      }

      if (val === 'CLEAR' && Array.isArray(u.openThreadIds)) {
        for (const commentId of u.openThreadIds) {
          if (!commentId) continue;
          resolveRequests.push({
            addCommentReply: {
              commentId,
              post: {
                content: 'CLEAR',
                commentAction: 'RESOLVE',
              },
            },
          });
        }
      }
    }

    await fetchWorkspaceJson(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
      token,
      {
        method: 'POST',
        body: JSON.stringify({ requests }),
      }
    );

    if (resolveRequests.length > 0) {
      try {
        await fetchWorkspaceJson(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
          token,
          {
            method: 'POST',
            body: JSON.stringify({ requests: resolveRequests }),
          }
        );
      } catch {
        // Best-effort resolve for existing open comment threads
      }
    }

    return { success: true };
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'WorkspaceAuthError') {
      throw err;
    }
    const message = err instanceof Error ? err.message : 'Unknown error';
    return { success: false, error: `Gagal menyimpan status: ${message}` };
  }
}

export async function adjustSheetRow(
  payload: {
    spreadsheetId: string;
    sheetName: string;
    sheetId?: number;
    row: number;
    cols: SheetColsMap;
    fields: Record<string, string | number | undefined>;
    comment: string;
  },
  token: string
): Promise<{ success: boolean; error?: string }> {
  try {
    if (!payload?.spreadsheetId || !payload?.sheetName || !payload?.row) {
      return { success: false, error: 'Parameter adjust tidak lengkap.' };
    }

    const meta =
      payload.sheetId !== undefined
        ? { sheetId: payload.sheetId, realName: payload.sheetName }
        : await resolveSheetMeta(payload.spreadsheetId, payload.sheetName, token);

    const rowNum = Number(payload.row);
    const rangeStr = encodeURIComponent(`'${meta.realName}'!A${rowNum}:K${rowNum}`);
    const rowRes = await fetchWorkspaceJson<{
      values?: Array<Array<string | number>>;
    }>(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(payload.spreadsheetId)}/values/${rangeStr}?valueRenderOption=UNFORMATTED_VALUE`,
      token
    );
    const currentRowVals = rowRes.values?.[0] || [];

    const ADJUST_ORANGE = { red: 1, green: 0.6, blue: 0 }; // #ff9900
    const requests: Array<Record<string, unknown>> = [];

    const queueCellWrite = (
      colNum: number | undefined,
      rawVal: string | number | undefined,
      isNumber: boolean
    ) => {
      if (!colNum || colNum < 1 || rawVal === undefined) return;
      const col0 = Number(colNum) - 1;
      const oldRaw = currentRowVals[col0];
      let isChanged = false;
      let userEnteredValue: Record<string, unknown>;

      if (isNumber) {
        const str = String(rawVal).replace(',', '.').trim();
        if (str === '') {
          isChanged = String(oldRaw ?? '').trim() !== '';
          userEnteredValue = { stringValue: '' };
        } else {
          const num = parseFloat(str);
          if (!isNaN(num)) {
            const oldNum =
              typeof oldRaw === 'number'
                ? oldRaw
                : parseFloat(String(oldRaw ?? '').replace(',', '.').trim());
            isChanged = isNaN(oldNum) || Math.abs(oldNum - num) > 1e-9;
            userEnteredValue = { numberValue: num };
          } else {
            isChanged = String(oldRaw ?? '').trim() !== String(rawVal).trim();
            userEnteredValue = { stringValue: String(rawVal) };
          }
        }
      } else {
        const oldStr = String(oldRaw ?? '').trim();
        const newStr = String(rawVal ?? '').trim();
        isChanged = oldStr !== newStr;
        userEnteredValue = { stringValue: newStr };
      }

      const cellData: Record<string, unknown> = {
        userEnteredValue,
      };
      const fields = ['userEnteredValue'];
      if (isChanged) {
        cellData.userEnteredFormat = { backgroundColor: ADJUST_ORANGE };
        fields.push('userEnteredFormat.backgroundColor');
      }

      requests.push({
        updateCells: {
          range: {
            sheetId: meta.sheetId,
            startRowIndex: rowNum - 1,
            endRowIndex: rowNum,
            startColumnIndex: col0,
            endColumnIndex: col0 + 1,
          },
          rows: [{ values: [cellData] }],
          fields: fields.join(','),
        },
      });
    };

    const { cols, fields } = payload;
    if (fields.kategori !== undefined)
      queueCellWrite(cols.kat, fields.kategori, false);
    if (fields.store !== undefined)
      queueCellWrite(cols.store, fields.store, false);
    if (fields.item !== undefined)
      queueCellWrite(cols.item, fields.item, false);
    if (fields.uom !== undefined) queueCellWrite(cols.uom, fields.uom, false);
    if (fields.qty !== undefined) queueCellWrite(cols.qty, fields.qty, true);
    if (fields.remark !== undefined)
      queueCellWrite(cols.remark, fields.remark, false);
    if (fields.uomIn !== undefined)
      queueCellWrite(cols.uomIn, fields.uomIn, false);
    if (fields.qtyIn !== undefined)
      queueCellWrite(cols.qtyIn, fields.qtyIn, true);
    if (fields.uomOut !== undefined)
      queueCellWrite(cols.uomOut, fields.uomOut, false);
    if (fields.qtyOut !== undefined)
      queueCellWrite(cols.qtyOut, fields.qtyOut, true);

    const indCol0 = (Number(cols.ind) || 8) - 1;
    const noteText = String(payload.comment || '').trim();
    const indNote = noteText
      ? `Cost Control [ADJUST BY CC]: ${noteText}`
      : 'Disesuaikan oleh Cost Control melalui MCU.';

    requests.push({
      updateCells: {
        range: {
          sheetId: meta.sheetId,
          startRowIndex: rowNum - 1,
          endRowIndex: rowNum,
          startColumnIndex: indCol0,
          endColumnIndex: indCol0 + 1,
        },
        rows: [
          {
            values: [
              {
                userEnteredValue: { stringValue: 'ADJUST BY CC' },
                userEnteredFormat: {
                  backgroundColor: ADJUST_ORANGE,
                  textFormat: {
                    foregroundColor: { red: 0, green: 0, blue: 0 },
                    fontFamily: 'Lexend',
                    fontSize: 9,
                    bold: true,
                  },
                },
                note: indNote,
              },
            ],
          },
        ],
        fields:
          'userEnteredValue,userEnteredFormat.backgroundColor,userEnteredFormat.textFormat,note',
      },
    });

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
    return { success: false, error: `Gagal menyimpan adjust: ${message}` };
  }
}

interface SheetValidationRule {
  condition?: {
    type?: string;
    values?: Array<{ userEnteredValue?: string }>;
  };
}

interface SheetValidationGridRes {
  sheets?: Array<{
    properties?: { title?: string };
    data?: Array<{
      rowData?: Array<{
        values?: Array<{
          dataValidation?: SheetValidationRule;
        }>;
      }>;
    }>;
  }>;
}

const adjustDropdownCache = new Map<string, AdjustFieldOptions>();

export function dedupeOptionStrings(
  ...lists: Array<string[] | undefined>
): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const list of lists) {
    if (!list) continue;
    for (const raw of list) {
      const clean = String(raw || '').trim();
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        result.push(clean);
      }
    }
  }
  return result;
}

async function resolveValidationOptions(
  spreadsheetId: string,
  refSheetTitle: string,
  rule: SheetValidationRule | undefined,
  rangeCache: Map<string, string[]>,
  token: string
): Promise<string[]> {
  const type = rule?.condition?.type;
  const vals = rule?.condition?.values || [];
  if (!type) return [];

  if (type === 'ONE_OF_LIST') {
    return dedupeOptionStrings(vals.map((v) => String(v.userEnteredValue || '')));
  }

  if (type === 'ONE_OF_RANGE') {
    const rawFormula = String(vals[0]?.userEnteredValue || '').trim();
    if (!rawFormula) return [];
    let rangeStr = rawFormula.startsWith('=') ? rawFormula.slice(1) : rawFormula;
    if (!rangeStr.includes('!')) {
      const safeTitle = refSheetTitle.replace(/'/g, "''");
      rangeStr = `'${safeTitle}'!${rangeStr}`;
    }
    const cached = rangeCache.get(rangeStr);
    if (cached) return cached;

    try {
      const res = await fetchWorkspaceJson<{ values?: Array<Array<string | number>> }>(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(rangeStr)}`,
        token
      );
      const list = dedupeOptionStrings(
        (res.values || []).flat().map((v) => String(v ?? ''))
      );
      rangeCache.set(rangeStr, list);
      return list;
    } catch (err) {
      if (err instanceof Error && err.name === 'WorkspaceAuthError') {
        throw err;
      }
      rangeCache.set(rangeStr, []);
      return [];
    }
  }

  return [];
}

/**
 * Mengambil opsi dropdown dari Data Validation sheet Data Analysis store
 * (kategori, store asal/tujuan, nama item, dan UOM) lalu menggabungkannya
 * dengan daftar nilai yang sudah ada di workbook sebagai fallback instan.
 */
export async function getAdjustFieldOptions(
  params: {
    spreadsheetId: string;
    sheetName: string;
    row: number;
    cols: SheetColsMap;
    isGoogleSheet: boolean;
    fallback?: Partial<AdjustFieldOptions>;
  },
  token: string | null
): Promise<AdjustFieldOptions> {
  const fb = params.fallback || {};
  const mergeWithFallback = (sheetOpts: AdjustFieldOptions): AdjustFieldOptions => {
    const mergedUom = dedupeOptionStrings(sheetOpts.uom, fb.uom);
    return {
      kategori: dedupeOptionStrings(sheetOpts.kategori, fb.kategori),
      store: dedupeOptionStrings(sheetOpts.store, fb.store),
      item: dedupeOptionStrings(sheetOpts.item, fb.item),
      uom: mergedUom,
      uomIn: dedupeOptionStrings(sheetOpts.uomIn, fb.uomIn, mergedUom),
      uomOut: dedupeOptionStrings(sheetOpts.uomOut, fb.uomOut, mergedUom),
    };
  };

  if (!params.isGoogleSheet || !token || !params.spreadsheetId || !params.sheetName) {
    return mergeWithFallback({
      kategori: [],
      store: [],
      item: [],
      uom: [],
      uomIn: [],
      uomOut: [],
    });
  }

  const cacheKey = `${params.spreadsheetId}:${params.sheetName}`;
  const cached = adjustDropdownCache.get(cacheKey);
  if (cached) {
    return mergeWithFallback(cached);
  }

  try {
    const safeTitle = params.sheetName.replace(/'/g, "''");
    const targetRow = Math.max(2, Number(params.row) || 2);
    const probeRows = targetRow === 2 ? [2] : [targetRow, 2];
    const rangeParams = probeRows
      .map((r) => `ranges=${encodeURIComponent(`'${safeTitle}'!A${r}:K${r}`)}`)
      .join('&');

    const meta = await fetchWorkspaceJson<SheetValidationGridRes>(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(params.spreadsheetId)}?${rangeParams}&fields=sheets(properties(title),data.rowData.values.dataValidation)`,
      token
    );

    const sheetBlock = meta.sheets?.[0];
    const realTitle = sheetBlock?.properties?.title || params.sheetName;
    const dataBlocks = sheetBlock?.data || [];
    const rangeCache = new Map<string, string[]>();

    const readColValidation = async (col1Based?: number): Promise<string[]> => {
      if (!col1Based || col1Based < 1) return [];
      const colIdx = col1Based - 1;
      for (const block of dataBlocks) {
        const rule = block.rowData?.[0]?.values?.[colIdx]?.dataValidation;
        if (!rule) continue;
        const resolved = await resolveValidationOptions(
          params.spreadsheetId,
          realTitle,
          rule,
          rangeCache,
          token
        );
        if (resolved.length > 0) return resolved;
      }
      return [];
    };

    const [kategori, store, item, uom, uomIn, uomOut] = await Promise.all([
      readColValidation(params.cols.kat),
      readColValidation(params.cols.store),
      readColValidation(params.cols.item),
      readColValidation(params.cols.uom),
      readColValidation(params.cols.uomIn),
      readColValidation(params.cols.uomOut),
    ]);

    const sheetOpts: AdjustFieldOptions = {
      kategori,
      store,
      item,
      uom,
      uomIn,
      uomOut,
    };
    adjustDropdownCache.set(cacheKey, sheetOpts);
    return mergeWithFallback(sheetOpts);
  } catch (err) {
    if (err instanceof Error && err.name === 'WorkspaceAuthError') {
      throw err;
    }
    return mergeWithFallback({
      kategori: [],
      store: [],
      item: [],
      uom: [],
      uomIn: [],
      uomOut: [],
    });
  }
}

/* ============================================================================
   7. COMPARE TRANSFER IN / OUT (CompareService.gs)
   ============================================================================ */

export async function getCompareInTitoData(
  targetSsId: string,
  token: string,
  mimeTypeHint?: string
): Promise<{
  success: boolean;
  data?: CompareSheetData;
  error?: string;
}> {
  try {
    if (!targetSsId) {
      return { success: false, error: 'ID spreadsheet store lawan kosong.' };
    }
    const wb = await loadStoreWorkbook(targetSsId, token, mimeTypeHint);
    const sh = findSheetByNames(wb, ['IN, TITO', 'IN,TITO', 'IN TITO']);
    if (!sh) {
      return {
        success: false,
        error: 'Sheet "In, TITO" tidak ditemukan pada file store lawan.',
      };
    }

    if (sh.lastRow < 2) {
      return {
        success: true,
        data: {
          indCol: 8,
          sheetId: sh.sheetId,
          sheetName: sh.name,
          isGoogleSheet: wb.isGoogleSheet,
          rows: [],
        },
      };
    }

    const dispVals = sh.displayValues.map((r) => r.slice(0, 8));
    expandMergedValues(sh, dispVals, 2, sh.lastRow, 7, -1, -1, '');

    const rows: CompareRow[] = [];
    for (let i = 1; i < dispVals.length; i++) {
      const rowNum = i + 1;
      const r = dispVals[i];

      let dateStr = String(r[0] || '')
        .trim()
        .replace(/^0+/, '');
      if (dateStr.indexOf('/') > -1) {
        dateStr = dateStr.split('/')[0].replace(/^0+/, '');
      }

      const kategori = String(r[1] || '').trim();
      const store = String(r[2] || '').trim();
      const item = String(r[3] || '').trim();
      const uom = String(r[4] || '').trim();
      const qty = String(r[5] || '').trim();
      const imgUrl = String(r[6] || '').trim();
      const status = String(r[7] || '')
        .trim()
        .toUpperCase();
      const cellCommentInfo = sh.cellComments?.[`${i}:7`];
      const note =
        cellCommentInfo?.text || extractNoteComment(sh.notes[i]?.[7] || '');

      if (!item || status === 'ADJUST BY CC') continue;
      if (!/TRANSFER|TI|TO/i.test(kategori)) continue;

      rows.push({
        row: rowNum,
        date: dateStr,
        kategori,
        store,
        item,
        uom,
        qty,
        imgUrl,
        status,
        comment: note,
        openCommentThreadIds: cellCommentInfo?.openThreadIds,
      });
    }

    return {
      success: true,
      data: {
        indCol: 8,
        sheetId: sh.sheetId,
        sheetName: sh.name,
        isGoogleSheet: wb.isGoogleSheet,
        rows,
      },
    };
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'WorkspaceAuthError') {
      throw err;
    }
    const message = err instanceof Error ? err.message : 'Unknown error';
    return { success: false, error: `Gagal membaca data lawan: ${message}` };
  }
}

export async function updateTransferPairIndicators(
  payload: {
    status: string;
    comment: string;
    current?: {
      ssId: string;
      sheetName?: string;
      sheetId?: number;
      indCol?: number;
      rows: number[];
      openThreadIdsByRow?: Record<number, string[]>;
    } | null;
    opponent?: {
      ssId: string;
      sheetName?: string;
      sheetId?: number;
      indCol?: number;
      rows: number[];
      openThreadIdsByRow?: Record<number, string[]>;
    } | null;
  },
  token: string
): Promise<{ success: boolean; updatedSummary?: string; error?: string }> {
  try {
    const status = String(payload.status || '')
      .trim()
      .toUpperCase();
    const comment = String(payload.comment || '').trim();
    const results: string[] = [];

    if (payload.current && payload.current.rows.length > 0) {
      const curUpdates = payload.current.rows.map((r) => ({
        row: r,
        status,
        comment,
        openThreadIds: payload.current?.openThreadIdsByRow?.[r],
      }));
      const resCur = await updateItemIndicators(
        payload.current.ssId,
        payload.current.sheetName || 'In, TITO',
        payload.current.indCol || 8,
        curUpdates,
        token,
        payload.current.sheetId
      );
      if (!resCur.success) return resCur;
      results.push(`Store aktif (${curUpdates.length} item)`);
    }

    if (
      payload.opponent &&
      payload.opponent.ssId &&
      payload.opponent.rows.length > 0
    ) {
      const oppUpdates = payload.opponent.rows.map((r) => ({
        row: r,
        status,
        comment,
        openThreadIds: payload.opponent?.openThreadIdsByRow?.[r],
      }));
      const resOpp = await updateItemIndicators(
        payload.opponent.ssId,
        payload.opponent.sheetName || 'In, TITO',
        payload.opponent.indCol || 8,
        oppUpdates,
        token,
        payload.opponent.sheetId
      );
      if (!resOpp.success) return resOpp;
      results.push(`Store lawan (${oppUpdates.length} item)`);
    }

    return {
      success: true,
      updatedSummary: results.join(' & '),
    };
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'WorkspaceAuthError') {
      throw err;
    }
    const message = err instanceof Error ? err.message : 'Unknown error';
    return {
      success: false,
      error: `Gagal memperbarui status 2 store: ${message}`,
    };
  }
}
