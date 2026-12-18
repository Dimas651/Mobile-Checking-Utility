/**
 * ============================================================================
 * EVIDENCE SERVICE (In, TITO | Waste - Management | Process - Management)
 * Terintegrasi Logika Deteksi Anomali CAR & Direct Adjust -> ADJUST BY CC
 * ============================================================================
 */

function getStoreCheckData(spreadsheetId) {
  let opened = null;
  try {
    opened = (typeof openStoreSpreadsheetSafe_ === 'function')
      ? openStoreSpreadsheetSafe_(spreadsheetId)
      : { ss: SpreadsheetApp.openById(spreadsheetId), tempId: null };

    const ss = opened.ss;
    const masterUOM = buildMasterUOMFromSO_(ss);

    const inTitoRes = parseInTitoSheet_(ss, masterUOM);
    const wasteRes = parseWasteSheet_(ss, masterUOM);
    const processRes = parseProcessSheet_(ss);

    if (!inTitoRes.found && !wasteRes.found && !processRes.found) {
      return {
        success: false,
        error: "Sheet 'In, TITO', 'Waste - Management', maupun 'Process - Management' tidak ditemukan."
      };
    }

    return {
      success: true,
      intito: inTitoRes,
      waste: wasteRes,
      process: processRes
    };
  } catch (e) {
    return { success: false, error: 'Gagal membaca file store: ' + e.message };
  } finally {
    if (opened && opened.tempId) {
      try { DriveApp.getFileById(opened.tempId).setTrashed(true); } catch (err) {}
    }
  }
}

/**
 * Helper Normalisasi Nama Item, UOM, & Tanggal (Selaras dengan CAR Helpers.gs)
 */
function cleanItemNameCAR_(name) {
  if (!name) return '';
  return String(name)
    .toLowerCase()
    .replace(/\(.*?\)/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function simplifyUOMCAR_(uom) {
  if (!uom) return '';
  const u = String(uom).toLowerCase().trim();
  if (u === 'gr' || u === 'g' || u === 'gram' || u === 'grams') return 'gram';
  if (u === 'kg' || u === 'kilogram' || u === 'kgs') return 'kg';
  if (u === 'ml' || u === 'mili' || u === 'mililiter') return 'ml';
  if (u === 'l' || u === 'lt' || u === 'liter' || u === 'litre') return 'liter';
  if (u === 'pcs' || u === 'pc' || u === 'buah' || u === 'biji' || u === 'butir') return 'pcs';
  if (u === 'pck' || u === 'pack' || u === 'pak' || u === 'bungkus' || u === 'bks') return 'pack';
  if (u === 'btl' || u === 'botol') return 'botol';
  if (u === 'klg' || u === 'kaleng') return 'kaleng';
  if (u === 'box' || u === 'dus' || u === 'karton' || u === 'ctn') return 'box';
  return u;
}

function formatDateLabelCAR_(rawDate) {
  if (rawDate instanceof Date && !isNaN(rawDate.getTime())) {
    return String(rawDate.getDate());
  }
  let s = String(rawDate || '').trim().replace(/^0+/, '');
  if (s.indexOf('/') > -1) {
    s = s.split('/')[0].replace(/^0+/, '');
  }
  return s;
}

function buildMasterUOMFromSO_(ss) {
  const masterUOM = {};
  const soSheet = ss.getSheets().find(function(s) {
    return s.getName().trim().toUpperCase() === 'DAILY SO';
  });
  if (!soSheet) return masterUOM;

  const lastRow = soSheet.getLastRow();
  if (lastRow < 3) return masterUOM;

  const dataSO = soSheet.getRange(1, 1, lastRow, 6).getValues();
  for (let i = 2; i < dataSO.length; i++) {
    const itemCode = dataSO[i][1];
    const itemName = dataSO[i][2];
    const uomUtuh = dataSO[i][4] ? String(dataSO[i][4]).toLowerCase().trim() : '';
    if (itemCode && String(itemCode).toUpperCase() !== 'SKU' && itemName && uomUtuh) {
      masterUOM[cleanItemNameCAR_(itemName)] = uomUtuh;
    }
  }
  return masterUOM;
}

function findSheetByNames_(ss, candidatesUpper) {
  const sheets = ss.getSheets();
  for (let i = 0; i < candidatesUpper.length; i++) {
    const target = candidatesUpper[i];
    const found = sheets.find(function(s) {
      return s.getName().trim().toUpperCase() === target;
    });
    if (found) return found;
  }
  return null;
}

function extractNoteComment_(rawNote) {
  if (!rawNote) return '';
  return String(rawNote)
    .replace(/^Cost Control\s*(\[ADJUST BY CC\])?\s*:\s*/i, '')
    .trim();
}

/**
 * Ekspansi nilai sel yang di-merge secara aman (terbatas pada lastRow & lastCol)
 */
function expandMergedValues_(sheet, values, startRow, lastRow, lastCol, skipColIdx, linkCol1Based, groupPrefix) {
  const rowGroupKey = {};
  const numDataRows = lastRow - startRow + 1;
  if (numDataRows <= 0 || lastCol <= 0) return rowGroupKey;

  const dataRange = sheet.getRange(startRow, 1, numDataRows, lastCol);
  const allMerges = dataRange.getMergedRanges();

  allMerges.forEach(function(mr) {
    const rStart = mr.getRow();
    const rEnd = Math.min(rStart + mr.getNumRows() - 1, lastRow);
    const cStart = mr.getColumn();
    const cEnd = Math.min(cStart + mr.getNumColumns() - 1, lastCol);

    if (!values[rStart - 1]) return;
    const topVal = values[rStart - 1][cStart - 1];

    for (let r = rStart; r <= rEnd; r++) {
      if (!values[r - 1]) continue;
      for (let c = cStart; c <= cEnd; c++) {
        if (c - 1 !== skipColIdx) {
          values[r - 1][c - 1] = topVal;
        }
      }
      if (linkCol1Based > 0 && cStart <= linkCol1Based && linkCol1Based <= cEnd) {
        rowGroupKey[r] = groupPrefix + rStart;
      }
    }
  });

  return rowGroupKey;
}

/**
 * ============================================================================
 * 1. PARSER & CAR ANALYZER: IN, TITO
 * ============================================================================
 */
function parseInTitoSheet_(ss, masterUOM) {
  const sheet = findSheetByNames_(ss, ['IN, TITO', 'IN,TITO', 'IN TITO']);
  if (!sheet) {
    return { found: false, sheetName: 'In, TITO', cols: {}, groups: [], dates: [] };
  }

  const realSheetName = sheet.getName();
  const lastRow = sheet.getLastRow();
  const lastCol = Math.min(Math.max(sheet.getLastColumn(), 8), 10);
  const defaultCols = { date: 1, kat: 2, store: 3, item: 4, uom: 5, qty: 6, link: 7, ind: 8 };

  if (lastRow < 2) {
    return { found: true, sheetName: realSheetName, cols: defaultCols, groups: [], dates: [] };
  }

  const values = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  let headerRowIdx = 0;
  const colMap = { date: -1, kat: -1, store: -1, item: -1, uom: -1, qty: -1, link: -1, ind: -1 };

  for (let r = 0; r < Math.min(10, values.length); r++) {
    const rowStr = values[r].map(function(c) { return String(c).trim().toUpperCase(); });
    if (rowStr.indexOf('ITEM') > -1 && (rowStr.indexOf('KATEGORI') > -1 || rowStr.indexOf('UOM') > -1)) {
      headerRowIdx = r;
      rowStr.forEach(function(h, idx) {
        if (colMap.date === -1 && (h.indexOf('TANGGAL') > -1 || h === 'DATE')) colMap.date = idx;
        else if (colMap.kat === -1 && h.indexOf('KATEGORI') > -1) colMap.kat = idx;
        else if (colMap.store === -1 && (h.indexOf('STORE') > -1 || h.indexOf('OUTLET') > -1)) colMap.store = idx;
        else if (colMap.item === -1 && (h === 'ITEM' || h.indexOf('NAMA ITEM') > -1)) colMap.item = idx;
        else if (colMap.uom === -1 && (h === 'UOM' || h.indexOf('SATUAN') > -1)) colMap.uom = idx;
        else if (colMap.qty === -1 && (h === 'QTY' || h.indexOf('JUMLAH') > -1)) colMap.qty = idx;
        else if (colMap.link === -1 && (h.indexOf('SURAT JALAN') > -1 || h.indexOf('EVIDENCE') > -1 || h.indexOf('UPLOAD') > -1)) colMap.link = idx;
        else if (colMap.ind === -1 && (h.indexOf('INDICATOR') > -1 || h.indexOf('COLOR') > -1 || h.indexOf('STATUS') > -1)) colMap.ind = idx;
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

  const cols1Based = {
    date: colMap.date + 1,
    kat: colMap.kat + 1,
    store: colMap.store + 1,
    item: colMap.item + 1,
    uom: colMap.uom + 1,
    qty: colMap.qty + 1,
    link: colMap.link + 1,
    ind: colMap.ind + 1
  };

  const startRow = headerRowIdx + 2;
  const numDataRows = lastRow - startRow + 1;
  if (numDataRows <= 0) {
    return { found: true, sheetName: realSheetName, cols: cols1Based, groups: [], dates: [] };
  }

  const rowGroupKey = expandMergedValues_(
    sheet, values, startRow, lastRow, lastCol, colMap.ind, cols1Based.link, 'INTITO_M_'
  );

  // Warisi Tanggal / Kategori / Store jika dalam 1 blok merge SJ ada sel lanjutan yang dibiarkan kosong
  for (let r = startRow + 1; r <= lastRow; r++) {
    if (rowGroupKey[r] && rowGroupKey[r] === rowGroupKey[r - 1]) {
      const curRow = values[r - 1];
      const prevRow = values[r - 2];
      if (!String(curRow[colMap.date] || '').trim()) curRow[colMap.date] = prevRow[colMap.date];
      if (!String(curRow[colMap.kat] || '').trim()) curRow[colMap.kat] = prevRow[colMap.kat];
      if (!String(curRow[colMap.store] || '').trim()) curRow[colMap.store] = prevRow[colMap.store];
    }
  }

  const indNotes = sheet.getRange(startRow, cols1Based.ind, numDataRows, 1).getNotes();

  // Pass 1: Hitung frekuensi duplikat sesuai CAR CheckInTito.gs
  const dupCounter = {};
  const parsedRows = [];

  for (let r = startRow; r <= lastRow; r++) {
    const rowArr = values[r - 1];
    const item = String(rowArr[colMap.item] || '').trim();
    const kat = String(rowArr[colMap.kat] || '').trim();
    if (!item && !kat) continue;

    const indicator = String(rowArr[colMap.ind] || '').trim().toUpperCase();
    const rowJoinedUpper = rowArr.map(function(c) { return String(c || '').trim().toUpperCase(); }).join(' ');
    if (indicator.indexOf('ADJUST BY CC') > -1 || rowJoinedUpper.indexOf('ADJUST BY CC') > -1) {
      continue;
    }

    const dateLabel = formatDateLabelCAR_(rowArr[colMap.date]);
    const store = String(rowArr[colMap.store] || '').trim();
    const uom = String(rowArr[colMap.uom] || '').trim();
    const qtyRaw = rowArr[colMap.qty];
    const qtyNum = parseFloat(qtyRaw);
    const qtyDisp = (typeof qtyRaw === 'number') ? Number(qtyRaw.toFixed(3)) : String(qtyRaw || '').trim();
    const imgUrl = String(rowArr[colMap.link] || '').trim();
    const noteComment = extractNoteComment_(indNotes[r - startRow][0]);

    const cleanIt = cleanItemNameCAR_(item);
    const katUp = kat.toUpperCase();
    const storeUp = store.toUpperCase();
    const qtyKey = isNaN(qtyNum) ? 0 : qtyNum;
    const dupKey = dateLabel + '-' + katUp + '-' + storeUp + '-' + cleanIt + '-' + qtyKey;
    if (dateLabel && item) {
      dupCounter[dupKey] = (dupCounter[dupKey] || 0) + 1;
    }

    parsedRows.push({
      row: r,
      date: dateLabel,
      kategori: kat,
      store: store,
      item: item,
      uom: uom,
      qty: qtyDisp,
      qtyRaw: qtyRaw,
      qtyNum: qtyNum,
      imgUrl: imgUrl,
      status: indicator,
      comment: noteComment,
      dupKey: dupKey,
      cleanIt: cleanIt
    });
  }

  // Pass 2: Evaluasi anomali CAR & kelompokkan kartu
  const groupsMap = {};
  const groupOrder = [];
  const dateSet = {};

  parsedRows.forEach(function(pr) {
    if (pr.date) dateSet[pr.date] = true;

    const carIssues = [];
    const quickFixes = [];
    const katUp = pr.kategori.toUpperCase();

    if (pr.date && pr.item && dupCounter[pr.dupKey] > 1) {
      carIssues.push('Indikasi DOUBLE INPUT (' + dupCounter[pr.dupKey] + 'x dengan Store & QTY sama: ' + pr.qty + ')');
    }

    if (pr.qtyRaw === '' || pr.qtyRaw === null || pr.qtyRaw === undefined || isNaN(pr.qtyNum) || pr.qtyNum <= 0) {
      carIssues.push('QTY belum diisi / bernilai 0');
    }

    const expectedUom = masterUOM[pr.cleanIt] || '';
    if (expectedUom) {
      const u1 = simplifyUOMCAR_(pr.uom);
      const u2 = simplifyUOMCAR_(expectedUom);
      if (u1 !== u2 && u1 !== '' && u2 !== '') {
        const capUom = expectedUom.charAt(0).toUpperCase() + expectedUom.slice(1);
        carIssues.push("Salah UOM: '" + pr.uom + "', seharusnya '" + capUom + "' (Master SO)");
        quickFixes.push({ field: 'uom', label: 'Ubah UOM → ' + capUom, value: capUom });
      }
    }

    if (katUp === 'IN' && (!pr.imgUrl || pr.imgUrl.trim() === '')) {
      carIssues.push('Barang IN tapi Surat Jalan belum di-upload');
    }

    const gKey = rowGroupKey[pr.row] || ('INTITO_S_' + pr.row);
    if (!groupsMap[gKey]) {
      groupsMap[gKey] = {
        groupId: gKey,
        date: pr.date,
        kategori: pr.kategori,
        store: pr.store,
        remark: '',
        info: '',
        imgUrl: pr.imgUrl,
        items: []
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
      carIssues: carIssues,
      hasCarAnomaly: carIssues.length > 0,
      quickFixes: quickFixes
    });
  });

  const groups = groupOrder.map(function(k) {
    const g = groupsMap[k];
    g.isAllClear = g.items.length > 0 && g.items.every(function(it) { return it.status === 'CLEAR'; });
    g.hasCarAnomaly = g.items.some(function(it) { return it.hasCarAnomaly; });
    return g;
  });

  const dates = Object.keys(dateSet).sort(function(a, b) { return Number(a) - Number(b); });

  return {
    found: true,
    sheetName: realSheetName,
    cols: cols1Based,
    groups: groups,
    dates: dates
  };
}

/**
 * ============================================================================
 * 2. PARSER & CAR ANALYZER: WASTE - MANAGEMENT
 * ============================================================================
 */
function parseWasteSheet_(ss, masterUOM) {
  const sheet = findSheetByNames_(ss, ['WASTE - MANAGEMENT', 'WASTE MANAGEMENT', 'WASTE']);
  if (!sheet) {
    return { found: false, sheetName: 'Waste - Management', cols: {}, groups: [], dates: [] };
  }

  const realSheetName = sheet.getName();
  const lastRow = sheet.getLastRow();
  const lastCol = Math.min(Math.max(sheet.getLastColumn(), 9), 11);
  const defaultCols = { date: 1, kat: 2, item: 3, uom: 4, qty: 5, link: 6, ind: 7, remark: 8, info: 9 };

  if (lastRow < 2) {
    return { found: true, sheetName: realSheetName, cols: defaultCols, groups: [], dates: [] };
  }

  const values = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  let headerRowIdx = 0;
  const colMap = { date: -1, kat: -1, item: -1, uom: -1, qty: -1, link: -1, ind: -1, remark: -1, info: -1 };

  for (let r = 0; r < Math.min(10, values.length); r++) {
    const rowStr = values[r].map(function(c) { return String(c).trim().toUpperCase(); });
    if (rowStr.indexOf('ITEM') > -1 && (rowStr.indexOf('KATEGORI') > -1 || rowStr.indexOf('UOM') > -1)) {
      headerRowIdx = r;
      rowStr.forEach(function(h, idx) {
        if (colMap.date === -1 && (h.indexOf('TANGGAL') > -1 || h === 'DATE')) colMap.date = idx;
        else if (colMap.kat === -1 && h.indexOf('KATEGORI') > -1) colMap.kat = idx;
        else if (colMap.item === -1 && (h === 'ITEM' || h.indexOf('NAMA ITEM') > -1)) colMap.item = idx;
        else if (colMap.uom === -1 && (h === 'UOM' || h.indexOf('SATUAN') > -1)) colMap.uom = idx;
        else if (colMap.qty === -1 && (h === 'QTY' || h.indexOf('JUMLAH') > -1)) colMap.qty = idx;
        else if (colMap.link === -1 && (h.indexOf('SURAT JALAN') > -1 || h.indexOf('EVIDENCE') > -1 || h.indexOf('UPLOAD') > -1)) colMap.link = idx;
        else if (colMap.ind === -1 && (h.indexOf('INDICATOR') > -1 || h.indexOf('COLOR') > -1 || h.indexOf('STATUS') > -1)) colMap.ind = idx;
        else if (colMap.remark === -1 && h.indexOf('REMARK') > -1) colMap.remark = idx;
        else if (colMap.info === -1 && (h.indexOf('ADDITIONAL') > -1 || h.indexOf('INFORMATION') > -1 || h.indexOf('KETERANGAN') > -1)) colMap.info = idx;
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

  const cols1Based = {
    date: colMap.date + 1,
    kat: colMap.kat + 1,
    item: colMap.item + 1,
    uom: colMap.uom + 1,
    qty: colMap.qty + 1,
    link: colMap.link + 1,
    ind: colMap.ind + 1,
    remark: colMap.remark + 1,
    info: colMap.info + 1
  };

  const startRow = headerRowIdx + 2;
  const numDataRows = lastRow - startRow + 1;
  if (numDataRows <= 0) {
    return { found: true, sheetName: realSheetName, cols: cols1Based, groups: [], dates: [] };
  }

  const rowGroupKey = expandMergedValues_(
    sheet, values, startRow, lastRow, lastCol, colMap.ind, cols1Based.link, 'WASTE_M_'
  );

  // Warisi Tanggal / Kategori jika dalam 1 blok merge evidence ada sel lanjutan yang dibiarkan kosong
  for (let r = startRow + 1; r <= lastRow; r++) {
    if (rowGroupKey[r] && rowGroupKey[r] === rowGroupKey[r - 1]) {
      const curRow = values[r - 1];
      const prevRow = values[r - 2];
      if (!String(curRow[colMap.date] || '').trim()) curRow[colMap.date] = prevRow[colMap.date];
      if (!String(curRow[colMap.kat] || '').trim()) curRow[colMap.kat] = prevRow[colMap.kat];
    }
  }

  const indNotes = sheet.getRange(startRow, cols1Based.ind, numDataRows, 1).getNotes();
  const groupsMap = {};
  const groupOrder = [];
  const dateSet = {};

  for (let r = startRow; r <= lastRow; r++) {
    const rowArr = values[r - 1];
    const item = String(rowArr[colMap.item] || '').trim();
    const kat = String(rowArr[colMap.kat] || '').trim();
    if (!item && !kat) continue;

    const indicator = String(rowArr[colMap.ind] || '').trim().toUpperCase();
    const rowJoinedUpper = rowArr.map(function(c) { return String(c || '').trim().toUpperCase(); }).join(' ');
    if (indicator.indexOf('ADJUST BY CC') > -1 || rowJoinedUpper.indexOf('ADJUST BY CC') > -1) {
      continue;
    }

    const dateLabel = formatDateLabelCAR_(rowArr[colMap.date]);
    if (dateLabel) dateSet[dateLabel] = true;

    const uom = String(rowArr[colMap.uom] || '').trim();
    const qtyRaw = rowArr[colMap.qty];
    const qtyNum = parseFloat(qtyRaw);
    const qtyDisp = (typeof qtyRaw === 'number') ? Number(qtyRaw.toFixed(3)) : String(qtyRaw || '').trim();
    const remark = colMap.remark >= 0 ? String(rowArr[colMap.remark] || '').trim() : '';
    const info = colMap.info >= 0 ? String(rowArr[colMap.info] || '').trim() : '';
    const noteComment = extractNoteComment_(indNotes[r - startRow][0]);

    const gKey = rowGroupKey[r] || ('WASTE_S_' + r);
    const imgUrl = String(rowArr[colMap.link] || '').trim();

    // Validasi CAR untuk Waste
    const carIssues = [];
    const quickFixes = [];
    if (qtyRaw === '' || qtyRaw === null || qtyRaw === undefined || isNaN(qtyNum) || qtyNum <= 0) {
      carIssues.push('QTY Waste belum diisi / bernilai 0');
    }
    const cleanIt = cleanItemNameCAR_(item);
    const expectedUom = masterUOM[cleanIt] || '';
    if (expectedUom) {
      const u1 = simplifyUOMCAR_(uom);
      const u2 = simplifyUOMCAR_(expectedUom);
      if (u1 !== u2 && u1 !== '' && u2 !== '') {
        const capUom = expectedUom.charAt(0).toUpperCase() + expectedUom.slice(1);
        carIssues.push("Salah UOM: '" + uom + "', seharusnya '" + capUom + "' (Master SO)");
        quickFixes.push({ field: 'uom', label: 'Ubah UOM → ' + capUom, value: capUom });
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
        remark: remark,
        info: info,
        imgUrl: imgUrl,
        items: []
      };
      groupOrder.push(gKey);
    }

    groupsMap[gKey].items.push({
      row: r,
      date: dateLabel,
      kategori: kat,
      item: item,
      uom: uom,
      qty: qtyDisp,
      remark: remark,
      info: info,
      status: indicator,
      comment: noteComment,
      carIssues: carIssues,
      hasCarAnomaly: carIssues.length > 0,
      quickFixes: quickFixes
    });
  }

  const groups = groupOrder.map(function(k) {
    const g = groupsMap[k];
    g.isAllClear = g.items.length > 0 && g.items.every(function(it) { return it.status === 'CLEAR'; });
    g.hasCarAnomaly = g.items.some(function(it) { return it.hasCarAnomaly; });
    return g;
  });

  const dates = Object.keys(dateSet).sort(function(a, b) { return Number(a) - Number(b); });

  return {
    found: true,
    sheetName: realSheetName,
    cols: cols1Based,
    groups: groups,
    dates: dates
  };
}

/**
 * ============================================================================
 * 3. PARSER & CAR ANALYZER: PROCESS - MANAGEMENT
 * Mengadopsi aturan analyzeProcessManagement + Mewarisi Kategori Baris Lanjutan
 * ============================================================================
 */
function parseProcessSheet_(ss) {
  const sheet = findSheetByNames_(ss, ['PROCESS - MANAGEMENT', 'PROCESS MANAGEMENT', 'PROCESS']);
  if (!sheet) {
    return { found: false, sheetName: 'Process - Management', cols: {}, groups: [], dates: [] };
  }

  const realSheetName = sheet.getName();
  const lastRow = sheet.getLastRow();
  const lastCol = Math.min(Math.max(sheet.getLastColumn(), 8), 10);
  const defaultCols = { date: 1, kat: 2, item: 3, uomIn: 4, qtyIn: 5, uomOut: 6, qtyOut: 7, ind: 8 };

  if (lastRow < 2) {
    return { found: true, sheetName: realSheetName, cols: defaultCols, groups: [], dates: [] };
  }

  const values = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  let headerRowIdx = 0;
  const colMap = { date: -1, kat: -1, item: -1, uomIn: -1, qtyIn: -1, uomOut: -1, qtyOut: -1, ind: -1 };

  for (let r = 0; r < Math.min(10, values.length); r++) {
    const rowStr = values[r].map(function(c) { return String(c).trim().toUpperCase(); });
    if (rowStr.indexOf('ITEM') > -1 && (rowStr.indexOf('KATEGORI') > -1 || rowStr.indexOf('UOM') > -1)) {
      headerRowIdx = r;
      rowStr.forEach(function(h, idx) {
        if (colMap.date === -1 && (h.indexOf('TANGGAL') > -1 || h === 'DATE')) {
          colMap.date = idx;
        } else if (colMap.kat === -1 && h.indexOf('KATEGORI') > -1) {
          colMap.kat = idx;
        } else if (colMap.item === -1 && (h === 'ITEM' || h.indexOf('NAMA ITEM') > -1)) {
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
        } else if (colMap.ind === -1 && (h.indexOf('INDICATOR') > -1 || h.indexOf('COLOR') > -1 || h.indexOf('STATUS') > -1)) {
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

  const cols1Based = {
    date: colMap.date + 1,
    kat: colMap.kat + 1,
    item: colMap.item + 1,
    uomIn: colMap.uomIn + 1,
    qtyIn: colMap.qtyIn + 1,
    uomOut: colMap.uomOut + 1,
    qtyOut: colMap.qtyOut + 1,
    ind: colMap.ind + 1
  };

  const startRow = headerRowIdx + 2;
  const numDataRows = lastRow - startRow + 1;
  if (numDataRows <= 0) {
    return { found: true, sheetName: realSheetName, cols: cols1Based, groups: [], dates: [] };
  }

  expandMergedValues_(sheet, values, startRow, lastRow, lastCol, colMap.ind, -1, '');

  const indNotes = sheet.getRange(startRow, cols1Based.ind, numDataRows, 1).getNotes();
  const comboTracker = {};
  const rowItems = [];
  let lastValidKat = '';
  let lastValidDate = '';

  for (let r = startRow; r <= lastRow; r++) {
    const rowArr = values[r - 1];
    let pmKategori = String(rowArr[colMap.kat] || '').trim();
    const pmItem = String(rowArr[colMap.item] || '').trim();

    if (!pmItem || pmItem.toUpperCase() === 'ITEM' || pmKategori.toUpperCase() === 'KATEGORI') {
      if (!pmItem && !pmKategori) {
        lastValidKat = '';
        lastValidDate = '';
      }
      continue;
    }

    const rawDateLabel = formatDateLabelCAR_(rowArr[colMap.date]);
    const dateLabel = rawDateLabel || lastValidDate;

    // Jika kolom KATEGORI kosong pada baris bahan lanjutan (misal UHT di bawah Chia Puding)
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

    const indicator = String(rowArr[colMap.ind] || '').trim().toUpperCase();
    const rowJoinedUpper = rowArr.map(function(c) { return String(c || '').trim().toUpperCase(); }).join(' ');
    if (indicator.indexOf('ADJUST BY CC') > -1 || rowJoinedUpper.indexOf('ADJUST BY CC') > -1) {
      continue;
    }

    const pmUomIn = String(rowArr[colMap.uomIn] || '').trim();
    const qtyInRaw = rowArr[colMap.qtyIn];
    const pmQtyProc = parseFloat(qtyInRaw) || 0;
    const qtyInDisp = (typeof qtyInRaw === 'number') ? Number(qtyInRaw.toFixed(3)) : String(qtyInRaw || '').trim();

    const pmUomOut = String(rowArr[colMap.uomOut] || '').trim();
    const qtyOutRaw = rowArr[colMap.qtyOut];
    const pmQtyHasil = parseFloat(qtyOutRaw) || 0;
    const qtyOutDisp = (typeof qtyOutRaw === 'number') ? Number(qtyOutRaw.toFixed(3)) : String(qtyOutRaw || '').trim();

    const noteComment = extractNoteComment_(indNotes[r - startRow][0]);

    const katUpper = pmKategori.toUpperCase();
    const itemLower = pmItem.toLowerCase();
    const uomInLower = pmUomIn.toLowerCase();
    const uomOutLower = pmUomOut.toLowerCase();

    const carIssues = [];
    const quickFixes = [];

    const isChia = katUpper.indexOf('CHIA') > -1;
    const isAloe = katUpper.indexOf('ALOE') > -1;
    const isComboMix = (isChia || isAloe);
    const isExemptEmpty = (
      itemLower.indexOf('pisang') > -1 ||
      isComboMix ||
      katUpper.indexOf('SELASIH') > -1
    );

    if (pmQtyProc > 0 && pmQtyHasil === 0 && !isExemptEmpty) {
      carIssues.push('Process QTY diisi (' + pmQtyProc + ') tapi HASIL QTY kosong/0.');
    }

    let comboKey = '';
    if (isComboMix) {
      comboKey = (isChia ? 'CHIA' : 'ALOE') + '|' + (dateLabel || ('R' + r));
      if (!comboTracker[comboKey]) {
        comboTracker[comboKey] = {
          label: (isChia ? 'Chia Puding' : 'Aloe Vera + Selasih'),
          hasQtyOut: false,
          hasKgOut: false
        };
      }
      if (pmQtyHasil > 0) comboTracker[comboKey].hasQtyOut = true;
      if (uomOutLower === 'kg') comboTracker[comboKey].hasKgOut = true;
    }

    if (katUpper.indexOf('AIR TEH') > -1) {
      if (itemLower.indexOf('(gram)') === -1) {
        carIssues.push("Salah Item Bahan Baku: '" + pmItem + "', seharusnya 'Teh (Gram)'.");
        quickFixes.push({ field: 'item', label: 'Item → Teh (Gram)', value: 'Teh (Gram)' });
      }
      if (uomInLower !== 'gram') {
        carIssues.push("Salah UOM Input: '" + pmUomIn + "', seharusnya 'Gram'.");
        quickFixes.push({ field: 'uomIn', label: 'UOM In → Gram', value: 'Gram' });
      }
      if (uomOutLower !== 'liter') {
        carIssues.push("Salah UOM Hasil: '" + pmUomOut + "', seharusnya 'Liter'.");
        quickFixes.push({ field: 'uomOut', label: 'UOM Hasil → Liter', value: 'Liter' });
      }
    } else if (katUpper.indexOf('GULA CAIR') > -1) {
      if (itemLower.indexOf('gula kuning') > -1 && itemLower.indexOf('(kg)') === -1) {
        carIssues.push("Salah Item Bahan Baku: '" + pmItem + "', seharusnya 'Gula kuning (Kg)'.");
        quickFixes.push({ field: 'item', label: 'Item → Gula kuning (Kg)', value: 'Gula kuning (Kg)' });
      }
      if (uomInLower !== 'kg') {
        carIssues.push("Salah UOM Input: '" + pmUomIn + "', seharusnya 'Kg'.");
        quickFixes.push({ field: 'uomIn', label: 'UOM In → Kg', value: 'Kg' });
      }
      if (uomOutLower !== 'liter') {
        carIssues.push("Salah UOM Hasil: '" + pmUomOut + "', seharusnya 'Liter'.");
        quickFixes.push({ field: 'uomOut', label: 'UOM Hasil → Liter', value: 'Liter' });
      }
    } else if (katUpper.indexOf('BUAH PERAS') > -1) {
      const isLemon = itemLower.indexOf('lemon') > -1;
      if (itemLower.indexOf('potong') > -1 && !isLemon) {
        carIssues.push('Bahan baku proses tidak boleh buah (Potong). Harus (Utuh).');
      }
      if (isLemon && (itemLower.indexOf('potong') > -1 || itemLower.indexOf('daging') > -1)) {
        if (uomOutLower !== 'kg') {
          carIssues.push("Salah UOM Hasil: '" + pmUomOut + "', seharusnya 'Kg'.");
          quickFixes.push({ field: 'uomOut', label: 'UOM Hasil → Kg', value: 'Kg' });
        }
      } else {
        if (uomOutLower !== 'liter') {
          carIssues.push("Salah UOM Hasil: '" + pmUomOut + "', seharusnya 'Liter'.");
          quickFixes.push({ field: 'uomOut', label: 'UOM Hasil → Liter', value: 'Liter' });
        }
      }
    } else if (katUpper.indexOf('BUAH POTONG') > -1) {
      const isLemonBP = itemLower.indexOf('lemon') > -1;
      if (itemLower.indexOf('potong') > -1 && !isLemonBP) {
        carIssues.push('Bahan baku proses tidak boleh buah (Potong). Harus (Utuh).');
      }
      if (uomOutLower !== 'kg' && itemLower.indexOf('pisang') === -1 && itemLower.indexOf('kurma') === -1) {
        carIssues.push("Salah UOM Hasil: '" + pmUomOut + "', seharusnya 'Kg'.");
        quickFixes.push({ field: 'uomOut', label: 'UOM Hasil → Kg', value: 'Kg' });
      }
    } else if (isChia) {
      if (itemLower.indexOf('chia') > -1 && (itemLower.indexOf('(gram)') === -1 || uomInLower !== 'gram')) {
        carIssues.push("Chia Seed harus '(Gram)' dengan UOM Input 'Gram'.");
        quickFixes.push({ field: 'uomIn', label: 'UOM In → Gram', value: 'Gram' });
      }
      if (itemLower.indexOf('uht') > -1 && (itemLower.indexOf('(ml)') === -1 || uomInLower !== 'ml')) {
        carIssues.push("UHT harus '(Ml)' dengan UOM Input 'Ml'.");
        quickFixes.push({ field: 'uomIn', label: 'UOM In → Ml', value: 'Ml' });
      }
      if (uomOutLower !== '' && uomOutLower !== 'kg') {
        carIssues.push("Salah UOM Hasil: '" + pmUomOut + "', seharusnya 'Kg'.");
        quickFixes.push({ field: 'uomOut', label: 'UOM Hasil → Kg', value: 'Kg' });
      }
    } else if (katUpper.indexOf('SELASIH') > -1 && !isAloe) {
      if (itemLower.indexOf('selasih') > -1 && (itemLower.indexOf('(gram)') === -1 || uomInLower !== 'gram')) {
        carIssues.push("Selasih harus '(Gram)' dengan UOM Input 'Gram'.");
        quickFixes.push({ field: 'uomIn', label: 'UOM In → Gram', value: 'Gram' });
      }
      if (uomOutLower !== 'gram') {
        carIssues.push("Salah UOM Hasil: '" + pmUomOut + "', seharusnya 'Gram'.");
        quickFixes.push({ field: 'uomOut', label: 'UOM Hasil → Gram', value: 'Gram' });
      }
    } else if (isAloe) {
      if (itemLower.indexOf('aloe vera') > -1 && (itemLower.indexOf('(kg)') === -1 || uomInLower !== 'kg')) {
        carIssues.push("Aloe Vera harus '(Kg)' dengan UOM Input 'Kg'.");
        quickFixes.push({ field: 'uomIn', label: 'UOM In → Kg', value: 'Kg' });
      }
      if (itemLower.indexOf('selasih') > -1 && (itemLower.indexOf('(gram)') === -1 || uomInLower !== 'gram')) {
        carIssues.push("Selasih harus '(Gram)' dengan UOM Input 'Gram'.");
        quickFixes.push({ field: 'uomIn', label: 'UOM In → Gram', value: 'Gram' });
      }
      if (uomOutLower !== '' && uomOutLower !== 'kg') {
        carIssues.push("Salah UOM Hasil: '" + pmUomOut + "', seharusnya 'Kg'.");
        quickFixes.push({ field: 'uomOut', label: 'UOM Hasil → Kg', value: 'Kg' });
      }
    } else if (katUpper.indexOf('CREAMER') > -1) {
      if (itemLower.indexOf('creamer') > -1 && (itemLower.indexOf('(gram)') === -1 || uomInLower !== 'gram')) {
        carIssues.push("Creamer harus '(Gram)' dengan UOM Input 'Gram'.");
        quickFixes.push({ field: 'uomIn', label: 'UOM In → Gram', value: 'Gram' });
      }
      if (uomOutLower !== 'liter') {
        carIssues.push("Salah UOM Hasil: '" + pmUomOut + "', seharusnya 'Liter'.");
        quickFixes.push({ field: 'uomOut', label: 'UOM Hasil → Liter', value: 'Liter' });
      }
    } else if (katUpper.indexOf('SALAD') > -1) {
      if (itemLower.indexOf('yoghurt') > -1 && (itemLower.indexOf('(pack)') === -1 || uomInLower !== 'pack')) {
        carIssues.push("Saus Yoghurt harus '(Pack)' dengan UOM Input 'Pack'.");
        quickFixes.push({ field: 'uomIn', label: 'UOM In → Pack', value: 'Pack' });
      }
      if (itemLower.indexOf('skm') > -1 && (itemLower.indexOf('(ml)') === -1 || uomInLower !== 'ml')) {
        carIssues.push("SKM harus '(Ml)' dengan UOM Input 'Ml'.");
        quickFixes.push({ field: 'uomIn', label: 'UOM In → Ml', value: 'Ml' });
      }
      if (uomOutLower !== 'gram') {
        carIssues.push("Salah UOM Hasil: '" + pmUomOut + "', seharusnya 'Gram'.");
        quickFixes.push({ field: 'uomOut', label: 'UOM Hasil → Gram', value: 'Gram' });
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
      comboKey: comboKey,
      carIssues: carIssues,
      quickFixes: quickFixes
    });
  }

  // Validasi campuran 2 bahan (Chia Puding & Aloe Vera + Selasih)
  const groupsMap = {};
  const groupOrder = [];
  const dateSet = {};

  rowItems.forEach(function(it) {
    if (it.comboKey && comboTracker[it.comboKey]) {
      const cb = comboTracker[it.comboKey];
      if (!cb.hasQtyOut) {
        it.carIssues.push(cb.label + ': Kedua bahan campuran memiliki HASIL QTY kosong/0.');
      } else if (!cb.hasKgOut) {
        it.carIssues.push(cb.label + ": Salah satu bahan campuran harus memiliki UOM Hasil 'Kg'.");
      }
    }
    it.hasCarAnomaly = it.carIssues.length > 0;

    if (it.date) dateSet[it.date] = true;
    const gKey = 'PROC_' + (it.date || '0') + '_' + it.kategori.toUpperCase();
    if (!groupsMap[gKey]) {
      groupsMap[gKey] = {
        groupId: gKey,
        date: it.date,
        kategori: it.kategori,
        store: '',
        remark: '',
        info: '',
        imgUrl: '',
        items: []
      };
      groupOrder.push(gKey);
    }
    groupsMap[gKey].items.push(it);
  });

  const groups = groupOrder.map(function(k) {
    const g = groupsMap[k];
    g.isAllClear = g.items.length > 0 && g.items.every(function(it) { return it.status === 'CLEAR'; });
    g.hasCarAnomaly = g.items.some(function(it) { return it.hasCarAnomaly; });
    return g;
  });

  const dates = Object.keys(dateSet).sort(function(a, b) { return Number(a) - Number(b); });

  return {
    found: true,
    sheetName: realSheetName,
    cols: cols1Based,
    groups: groups,
    dates: dates
  };
}

/**
 * ============================================================================
 * 4. EKSTRAK GAMBAR IMGUR LANGSUNG DI SERVER
 * ============================================================================
 */
function resolveImgurPreview(imgurUrl) {
  try {
    if (!imgurUrl) return { success: false, error: 'Link kosong.' };
    const cleanUrl = imgurUrl.trim();

    if (/^https?:\/\/i\.imgur\.com\//i.test(cleanUrl)) {
      return { success: true, images: [cleanUrl] };
    }

    const images = [];
    const seen = {};
    const addImg = function(u) {
      if (!u) return;
      const clean = u.split('?')[0].replace(/^http:/i, 'https:');
      if (!seen[clean]) {
        seen[clean] = true;
        images.push(clean);
      }
    };

    const albumMatch = cleanUrl.match(/imgur\.com\/(?:a|gallery)\/([a-zA-Z0-9]+)/i);
    if (albumMatch && albumMatch[1]) {
      const albumId = albumMatch[1];
      const apiEndpoints = [
        'https://api.imgur.com/post/v1/albums/' + albumId + '?client_id=546c25a59c58ad7&include=media',
        'https://imgur.com/ajaxalbums/getimages/' + albumId + '/hit.json?all=true'
      ];

      for (let i = 0; i < apiEndpoints.length && images.length === 0; i++) {
        try {
          const apiRes = UrlFetchApp.fetch(apiEndpoints[i], {
            muteHttpExceptions: true,
            headers: { 'User-Agent': 'Mozilla/5.0' }
          });
          if (apiRes.getResponseCode() === 200) {
            const json = JSON.parse(apiRes.getContentText());
            if (json && Array.isArray(json.media)) {
              json.media.forEach(function(m) {
                if (m && m.url) addImg(m.url);
              });
            } else if (json && json.data && json.data.image && Array.isArray(json.data.image.images)) {
              json.data.image.images.forEach(function(im) {
                if (im && im.hash && im.ext) addImg('https://i.imgur.com/' + im.hash + im.ext);
              });
            }
          }
        } catch (e) {}
      }
    }

    if (images.length === 0) {
      const res = UrlFetchApp.fetch(cleanUrl, {
        muteHttpExceptions: true,
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
      });
      const html = res.getContentText();

      const regex = /"hash"\s*:\s*"([a-zA-Z0-9]{5,10})"[^}]*?"ext"\s*:\s*"(\.(?:jpg|jpeg|png|webp))"/gi;
      let m;
      while ((m = regex.exec(html)) !== null) {
        addImg('https://i.imgur.com/' + m[1] + m[2]);
      }

      if (images.length === 0) {
        const ogMatch = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);
        if (ogMatch && ogMatch[1]) addImg(ogMatch[1]);
      }
    }

    if (images.length === 0) {
      return { success: false, error: "Gambar tidak dapat diekstrak otomatis. Gunakan tombol 'Buka Imgur'." };
    }

    return { success: true, images: images };
  } catch (e) {
    return { success: false, error: 'Gagal memuat preview Imgur: ' + e.message };
  }
}

/**
 * ============================================================================
 * 5. UPDATE STATUS COLOR INDICATOR + CATATAN SEL GOOGLE SHEETS
 * ============================================================================
 */
function updateItemIndicators(spreadsheetId, sheetName, indCol, updates) {
  try {
    const ss = SpreadsheetApp.openById(spreadsheetId);
    const sheet = ss.getSheets().find(function(s) {
      return s.getName().trim().toUpperCase() === sheetName.trim().toUpperCase();
    });
    if (!sheet) return { success: false, error: "Sheet '" + sheetName + "' tidak ditemukan." };

    const targetCol = Number(indCol) || 8;

    updates.forEach(function(u) {
      const cell = sheet.getRange(Number(u.row), targetCol);
      const val = String(u.status || '').trim().toUpperCase();
      const noteText = String(u.comment || '').trim();

      cell.setValue(val);

      if (val === 'CLEAR') {
        cell.setBackground('#00ff00');
        cell.setFontColor('#000000');
        cell.setFontWeight('bold');
        cell.clearNote();
      } else if (val === 'TO BE CONFIRM') {
        cell.setBackground('#ffff00');
        cell.setFontColor('#000000');
        cell.setFontWeight('bold');
        if (noteText) {
          cell.setNote('Cost Control: ' + noteText);
        }
      } else if (val === 'NOT CLEAR') {
        cell.setBackground('#ff0000');
        cell.setFontColor('#ffffff');
        cell.setFontWeight('bold');
        if (noteText) {
          cell.setNote('Cost Control: ' + noteText);
        }
      } else {
        cell.setBackground(null);
        cell.setFontColor('#000000');
        cell.clearNote();
      }
    });

    SpreadsheetApp.flush();
    return { success: true };
  } catch (e) {
    return { success: false, error: 'Gagal menyimpan status: ' + e.message };
  }
}

/**
 * ============================================================================
 * 6. DIRECT ADJUST BARIS SHEET + WARNAI ORANYE (#ff9900) SEL YANG DIUBAH
 *    & OTOMATIS UBAH COLOR INDICATOR = ADJUST BY CC
 * ============================================================================
 */
function adjustSheetRow(payload) {
  try {
    if (!payload || !payload.spreadsheetId || !payload.sheetName || !payload.row) {
      return { success: false, error: 'Parameter adjust tidak lengkap.' };
    }

    const ss = SpreadsheetApp.openById(payload.spreadsheetId);
    const sheet = ss.getSheets().find(function(s) {
      return s.getName().trim().toUpperCase() === String(payload.sheetName).trim().toUpperCase();
    });
    if (!sheet) {
      return { success: false, error: "Sheet '" + payload.sheetName + "' tidak ditemukan." };
    }

    const row = Number(payload.row);
    const cols = payload.cols || {};
    const fields = payload.fields || {};
    const ADJUST_ORANGE = '#ff9900';

    function writeCellVal(colNum, rawVal, isNumber) {
      if (!colNum || colNum < 1 || rawVal === undefined) return;
      const cell = sheet.getRange(row, Number(colNum));
      const oldRaw = cell.getValue();
      let isChanged = false;

      if (isNumber) {
        const str = String(rawVal).replace(',', '.').trim();
        if (str === '') {
          isChanged = String(oldRaw == null ? '' : oldRaw).trim() !== '';
          cell.setValue('');
        } else {
          const num = parseFloat(str);
          if (!isNaN(num)) {
            const oldNum = (typeof oldRaw === 'number')
              ? oldRaw
              : parseFloat(String(oldRaw == null ? '' : oldRaw).replace(',', '.').trim());
            isChanged = isNaN(oldNum) || Math.abs(oldNum - num) > 1e-9;
            cell.setValue(num);
          } else {
            isChanged = String(oldRaw == null ? '' : oldRaw).trim() !== String(rawVal).trim();
            cell.setValue(rawVal);
          }
        }
      } else {
        const oldStr = String(oldRaw == null ? '' : oldRaw).trim();
        const newStr = String(rawVal == null ? '' : rawVal).trim();
        isChanged = oldStr !== newStr;
        cell.setValue(newStr);
      }

      // Warnai oranye (#ff9900) hanya pada sel yang nilainya berubah
      if (isChanged) {
        cell.setBackground(ADJUST_ORANGE);
      }
    }

    if (fields.kategori !== undefined) writeCellVal(cols.kat, fields.kategori, false);
    if (fields.store !== undefined) writeCellVal(cols.store, fields.store, false);
    if (fields.item !== undefined) writeCellVal(cols.item, fields.item, false);
    if (fields.uom !== undefined) writeCellVal(cols.uom, fields.uom, false);
    if (fields.qty !== undefined) writeCellVal(cols.qty, fields.qty, true);
    if (fields.remark !== undefined) writeCellVal(cols.remark, fields.remark, false);

    // Khusus Process - Management (Input & Hasil terpisah)
    if (fields.uomIn !== undefined) writeCellVal(cols.uomIn, fields.uomIn, false);
    if (fields.qtyIn !== undefined) writeCellVal(cols.qtyIn, fields.qtyIn, true);
    if (fields.uomOut !== undefined) writeCellVal(cols.uomOut, fields.uomOut, false);
    if (fields.qtyOut !== undefined) writeCellVal(cols.qtyOut, fields.qtyOut, true);

    // Set COLOR INDICATOR -> ADJUST BY CC (Oranye #ff9900 + Teks Hitam Tebal)
    const indCol = Number(cols.ind) || 8;
    const indCell = sheet.getRange(row, indCol);
    indCell.setValue('ADJUST BY CC');
    indCell.setBackground(ADJUST_ORANGE);
    indCell.setFontColor('#000000');
    indCell.setFontWeight('bold');

    const noteText = String(payload.comment || '').trim();
    if (noteText) {
      indCell.setNote('Cost Control [ADJUST BY CC]: ' + noteText);
    } else {
      indCell.setNote('Disesuaikan oleh Cost Control melalui MCU.');
    }

    SpreadsheetApp.flush();
    return { success: true };
  } catch (e) {
    return { success: false, error: 'Gagal menyimpan adjust: ' + e.message };
  }
}