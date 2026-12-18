/**
 * Membaca data In, TITO milik store lawan untuk fitur Compare Transfer IN / OUT
 */
function getCompareInTitoData(targetSsId) {
  let opened = null;
  try {
    if (!targetSsId) return { success: false, error: 'ID spreadsheet store lawan kosong.' };

    const cache = CacheService.getScriptCache();
    const cacheKey = 'CMP_TITO_V5_' + targetSsId;
    const cached = cache.get(cacheKey);
    if (cached) {
      return JSON.parse(cached);
    }

    opened = (typeof openStoreSpreadsheetSafe_ === 'function')
      ? openStoreSpreadsheetSafe_(targetSsId)
      : { ss: SpreadsheetApp.openById(targetSsId), tempId: null };

    const ss = opened.ss;
    const sh = ss.getSheets().find(function(s) {
      const n = s.getName().trim().toUpperCase();
      return n === 'IN, TITO' || n === 'IN,TITO' || n === 'IN TITO';
    });
    if (!sh) {
      return { success: false, error: 'Sheet "In, TITO" tidak ditemukan pada file store lawan.' };
    }

    const lastRow = sh.getLastRow();
    if (lastRow < 2) {
      return { success: true, indCol: 8, rows: [] };
    }

    // Baca kolom A sampai H (DATE, KATEGORI, STORE, ITEM, UOM, QTY, UPLOAD SURAT JALAN, COLOR INDICATOR)
    const vals = sh.getRange(1, 1, lastRow, 8).getDisplayValues();
    const notes = sh.getRange(1, 8, lastRow, 1).getNotes();

    // Ekspansi merge cell pada kolom A s.d. G (DATE, KATEGORI, STORE, & UPLOAD SURAT JALAN)
    const mergedRanges = sh.getRange(2, 1, lastRow - 1, 7).getMergedRanges();
    mergedRanges.forEach(function(rng) {
      const rStart = rng.getRow();
      const rEnd = Math.min(rStart + rng.getNumRows() - 1, lastRow);
      const cStart = rng.getColumn();
      const cEnd = Math.min(cStart + rng.getNumColumns() - 1, 7);
      const topVal = vals[rStart - 1][cStart - 1];

      for (let r = rStart; r <= rEnd; r++) {
        for (let c = cStart; c <= cEnd; c++) {
          vals[r - 1][c - 1] = topVal;
        }
      }
    });

    const rows = [];
    for (let i = 1; i < vals.length; i++) {
      const rowNum = i + 1;
      const r = vals[i];

      // Normalisasi tanggal ("05" -> "5", "13/12/2026" -> "13")
      let dateStr = String(r[0] || '').trim().replace(/^0+/, '');
      if (dateStr.indexOf('/') > -1) {
        dateStr = dateStr.split('/')[0].replace(/^0+/, '');
      }

      const kategori = String(r[1] || '').trim();
      const store = String(r[2] || '').trim();
      const item = String(r[3] || '').trim();
      const uom = String(r[4] || '').trim();
      const qty = String(r[5] || '').trim();
      const imgUrl = String(r[6] || '').trim();
      const status = String(r[7] || '').trim().toUpperCase();
      const note = String(notes[i][0] || '').replace(/^Cost Control\s*(\[ADJUST BY CC\])?\s*:\s*/i, '').trim();

      if (!item || status === 'ADJUST BY CC') continue;
      if (!/TRANSFER|TI|TO/i.test(kategori)) continue;

      rows.push({
        row: rowNum,
        date: dateStr,
        kategori: kategori,
        store: store,
        item: item,
        uom: uom,
        qty: qty,
        imgUrl: imgUrl,
        status: status,
        comment: note
      });
    }

    const payload = { success: true, indCol: 8, rows: rows };
    try {
      cache.put(cacheKey, JSON.stringify(payload), 300);
    } catch (e) {}

    return payload;
  } catch (err) {
    return { success: false, error: 'Gagal membaca data lawan: ' + err.message };
  } finally {
    if (opened && opened.tempId) {
      try { DriveApp.getFileById(opened.tempId).setTrashed(true); } catch (e) {}
    }
  }
}

/**
 * Update status & catatan sel sekaligus untuk Store Aktif dan Store Lawan (Pengirim & Penerima)
 */
function updateTransferPairIndicators(payload) {
  try {
    const status = String(payload.status || '').trim().toUpperCase();
    const comment = String(payload.comment || '').trim();
    const results = [];
    const cache = CacheService.getScriptCache();

    // 1. Update Store Aktif
    if (payload.current && Array.isArray(payload.current.rows) && payload.current.rows.length > 0) {
      const curUpdates = payload.current.rows.map(function(r) {
        return { row: r, status: status, comment: comment };
      });
      const resCur = updateItemIndicators(
        payload.current.ssId,
        payload.current.sheetName || 'In, TITO',
        payload.current.indCol || 8,
        curUpdates
      );
      if (!resCur.success) return resCur;
      results.push('Store aktif (' + curUpdates.length + ' item)');
      try { cache.remove('CMP_TITO_V5_' + payload.current.ssId); } catch (e) {}
    }

    // 2. Update Store Lawan (jika barisnya ditemukan)
    if (payload.opponent && payload.opponent.ssId && Array.isArray(payload.opponent.rows) && payload.opponent.rows.length > 0) {
      const oppUpdates = payload.opponent.rows.map(function(r) {
        return { row: r, status: status, comment: comment };
      });
      const resOpp = updateItemIndicators(
        payload.opponent.ssId,
        'In, TITO',
        payload.opponent.indCol || 8,
        oppUpdates
      );
      if (!resOpp.success) return resOpp;
      results.push('Store lawan (' + oppUpdates.length + ' item)');
      try { cache.remove('CMP_TITO_V5_' + payload.opponent.ssId); } catch (e) {}
    }

    return {
      success: true,
      updatedSummary: results.join(' & ')
    };
  } catch (err) {
    return { success: false, error: 'Gagal memperbarui status 2 store: ' + err.message };
  }
}