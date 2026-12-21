import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  FileSpreadsheet,
  Highlighter,
  Loader2,
  X,
} from 'lucide-react';
import {
  QUICK_ADJUST_DEFAULTS,
  getMasterFindingDropdowns,
  resolveArfiMatrixItem,
} from '../services/arfiService';
import { formatRupiah } from '../services/matrixSheetsService';
import type {
  MasterFindingDropdowns,
  MatrixAnomaly,
  MatrixItem,
  MatrixSheetKind,
} from '../types/mcu';

export interface MatrixAdjustContext {
  kind: MatrixSheetKind;
  sheetName: string;
  sheetId?: number;
  item: MatrixItem;
  day: number;
  anomaly?: MatrixAnomaly;
}

export interface MatrixAdjustSubmitPayload {
  kind: MatrixSheetKind;
  sheetName: string;
  sheetId?: number;
  row: number;
  day: number;
  itemName: string;
  colIndices: number[];
  primaryCol?: number;
  editCellValue: boolean;
  primaryVal: string;
  updateStoreSheet: boolean;
  markAdjusted: boolean;
  comment: string;
  writeToArfi: boolean;
  targetRegion: 'REGION 1' | 'REGION 2';
  dataDate: number;
  dateConfirm: number;
  klasifikasi: string;
  findingSheet: string;
  findingItem: string;
  status: string;
  followUp: string;
  evidenceUrl: string;
}

interface MatrixAdjustModalProps {
  ctx: MatrixAdjustContext | null;
  storeName: string;
  storeRegion: string;
  isGoogleSheet: boolean;
  findingFile: { id: string; name: string } | null;
  year: string;
  month: number;
  token: string | null;
  onClose: () => void;
  onRequestSubmit: (payload: MatrixAdjustSubmitPayload) => void;
}

function getDefaultFindingSheet(kind: MatrixSheetKind): string {
  if (kind === 'PENYUSUTAN') return 'Penyusutan';
  if (kind === 'VARIANCE') return 'Analysis - Usage';
  return '-';
}

function getDefaultKlasifikasi(
  kind: MatrixSheetKind,
  anomaly?: MatrixAnomaly
): string {
  if (anomaly?.recommendedKlasifikasi) return anomaly.recommendedKlasifikasi;
  if (kind === 'PENYUSUTAN') return 'ANOMALI DATA';
  if (kind === 'VARIANCE') return 'Data Variance ±';
  return 'Kesalahan Penginputan';
}

export function MatrixAdjustModal({
  ctx,
  storeName,
  storeRegion,
  isGoogleSheet,
  findingFile,
  year,
  month,
  token,
  onClose,
  onRequestSubmit,
}: MatrixAdjustModalProps) {
  const daysInMonth = useMemo(() => {
    const y = Number(year) || new Date().getFullYear();
    const m = Number(month) || new Date().getMonth() + 1;
    return new Date(y, m, 0).getDate();
  }, [year, month]);

  const [updateStoreSheet, setUpdateStoreSheet] = useState(true);
  const [editCellValue, setEditCellValue] = useState(false);
  const [primaryVal, setPrimaryVal] = useState('');
  const [markAdjusted, setMarkAdjusted] = useState(true);
  const [comment, setComment] = useState('');

  const [writeToArfi, setWriteToArfi] = useState(true);
  const [loadingDropdowns, setLoadingDropdowns] = useState(false);
  const [dropdowns, setDropdowns] = useState<MasterFindingDropdowns>(
    QUICK_ADJUST_DEFAULTS
  );

  const [targetRegion, setTargetRegion] = useState<'REGION 1' | 'REGION 2'>(
    'REGION 1'
  );
  const [dataDate, setDataDate] = useState(1);
  const [dateConfirm, setDateConfirm] = useState(1);
  const [klasifikasi, setKlasifikasi] = useState('ANOMALI DATA');
  const [findingSheet, setFindingSheet] = useState('Penyusutan');
  const [findingItem, setFindingItem] = useState('');
  const [itemSearch, setItemSearch] = useState('');
  const [status, setStatus] = useState('On Progress');
  const [followUp, setFollowUp] = useState('Follow Up');
  const [evidenceUrl, setEvidenceUrl] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!ctx) return;
    const cell = ctx.item.days[ctx.day];
    setUpdateStoreSheet(isGoogleSheet);
    setEditCellValue(ctx.kind === 'SOLD_ITEM');
    setPrimaryVal(cell?.valRaw || '');
    setMarkAdjusted(true);
    setComment(
      ctx.anomaly?.summary ||
        ctx.anomaly?.issue ||
        (cell?.isRedHighlight ? 'Analisa highlight merah Data Analysis' : '')
    );

    setWriteToArfi(Boolean(findingFile?.id) && ctx.kind !== 'SOLD_ITEM');
    setDataDate(ctx.day);
    setDateConfirm(Math.min(new Date().getDate(), daysInMonth));

    const defSheet = getDefaultFindingSheet(ctx.kind);
    const defKlas = getDefaultKlasifikasi(ctx.kind, ctx.anomaly);
    setFindingSheet(defSheet);
    setKlasifikasi(defKlas);
    setFindingItem(
      resolveArfiMatrixItem(
        ctx.item.item,
        defSheet,
        ctx.item.category,
        [],
        ctx.item.uom
      )
    );
    setItemSearch('');
    setStatus('Clear');
    setFollowUp('Adjusment');
    setEvidenceUrl('');
    setFormError(null);

    const initialReg: 'REGION 1' | 'REGION 2' =
      storeRegion === 'REGION 2' ? 'REGION 2' : 'REGION 1';
    setTargetRegion(initialReg);

    if (findingFile?.id && token) {
      let cancelled = false;
      setLoadingDropdowns(true);
      getMasterFindingDropdowns(
        findingFile.id,
        storeName,
        token,
        storeRegion
      )
        .then((meta) => {
          if (cancelled) return;
          setDropdowns(meta);
          if (meta.detectedRegion) {
            setTargetRegion(meta.detectedRegion);
          }

          const matchedKlas =
            meta.klasifikasiList.find(
              (k) => k.toUpperCase() === defKlas.toUpperCase()
            ) ||
            meta.klasifikasiList.find((k) =>
              ctx.kind === 'VARIANCE'
                ? k.toUpperCase().includes('VARIANCE')
                : k.toUpperCase().includes('ANOMALI')
            ) ||
            defKlas;
          setKlasifikasi(matchedKlas);

          const matchedSheet =
            meta.findingSheetList.find(
              (s) => s.toUpperCase() === defSheet.toUpperCase()
            ) ||
            meta.findingSheetList.find((s) =>
              ctx.kind === 'PENYUSUTAN'
                ? s.toUpperCase().includes('PENYUSUTAN')
                : ctx.kind === 'VARIANCE'
                  ? s.toUpperCase().includes('USAGE')
                  : false
            ) ||
            defSheet;
          setFindingSheet(matchedSheet);

          const matchedStatus =
            meta.statusList.find((s) => s.toUpperCase() === 'CLEAR') || 'Clear';
          setStatus(matchedStatus);

          const matchedFollowUp =
            meta.followUpList.find((f) =>
              f.toUpperCase().includes('ADJUS')
            ) || 'Adjusment';
          setFollowUp(matchedFollowUp);

          const resolvedItem = resolveArfiMatrixItem(
            ctx.item.item,
            matchedSheet,
            ctx.item.category,
            meta.itemList,
            ctx.item.uom
          );
          setFindingItem(resolvedItem);
        })
        .finally(() => {
          if (!cancelled) setLoadingDropdowns(false);
        });
      return () => {
        cancelled = true;
      };
    }
  }, [ctx, findingFile, token, storeName, storeRegion, isGoogleSheet, daysInMonth]);

  const filteredMasterItems = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    const base = dropdowns.itemList || [];
    if (!q) return base.slice(0, 80);
    return base.filter((it) => it.toLowerCase().includes(q)).slice(0, 80);
  }, [dropdowns.itemList, itemSearch]);

  if (!ctx) return null;

  const cell = ctx.item.days[ctx.day];
  const colIndices = cell?.colIndices || [];
  const primaryCol =
    ctx.kind === 'SOLD_ITEM'
      ? colIndices[0]
      : colIndices.length >= 3
        ? colIndices[2]
        : colIndices[0];

  const isDirectAdjust =
    followUp.toLowerCase().includes('adjus') ||
    status.toUpperCase() === 'CLEAR';
  const dueDatePreview = isDirectAdjust
    ? 'Kosong (Direct Adjusment / Clear)'
    : `Tgl ${Math.min(dateConfirm + 2, daysInMonth)}`;

  const handleSubmit = () => {
    if (!updateStoreSheet && !writeToArfi) {
      setFormError(
        `Pilih minimal satu aksi: tandai ${ctx.sheetName} atau tulis ke Master Finding.`
      );
      return;
    }
    if (writeToArfi) {
      if (!findingFile?.id) {
        setFormError('File Master Daily Finding bulan ini belum tersedia.');
        return;
      }
      if (!klasifikasi.trim()) {
        setFormError('Klasifikasi Master Finding wajib diisi.');
        return;
      }
      if (!findingItem.trim()) {
        setFormError('Item Master Finding wajib diisi.');
        return;
      }
    }
    setFormError(null);
    onRequestSubmit({
      kind: ctx.kind,
      sheetName: ctx.sheetName,
      sheetId: ctx.sheetId,
      row: ctx.item.row,
      day: ctx.day,
      itemName: ctx.item.item,
      colIndices,
      primaryCol,
      editCellValue,
      primaryVal,
      updateStoreSheet,
      markAdjusted,
      comment: comment.trim(),
      writeToArfi,
      targetRegion,
      dataDate,
      dateConfirm,
      klasifikasi: klasifikasi.trim(),
      findingSheet: findingSheet.trim() || '-',
      findingItem: findingItem.trim(),
      status: status.trim() || 'Clear',
      followUp: followUp.trim() || 'Adjusment',
      evidenceUrl: evidenceUrl.trim(),
    });
  };

  return (
    <div
      className="fixed inset-0 z-[260] bg-slate-950/70 backdrop-blur-xs flex items-end sm:items-center justify-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-white rounded-t-2xl sm:rounded-2xl border border-slate-200 shadow-2xl max-h-[92dvh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-3 sticky top-0 bg-white z-10">
          <div>
            <div className="font-mono-tabular text-xs font-semibold text-blue-700">
              {storeName} · {ctx.sheetName} · Baris {ctx.item.row} · Tgl{' '}
              {ctx.day}
            </div>
            <h3 className="text-base font-bold text-slate-900 mt-0.5">
              {ctx.item.item}
            </h3>
            <div className="text-[11px] text-slate-500">
              {ctx.item.category} · SKU {ctx.item.sku} · UOM{' '}
              {ctx.item.uom || '-'}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
            aria-label="Tutup modal adjust"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* RINGKASAN METRIK SEL & HIGHLIGHT MERAH */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-slate-800">
                Data Sel Tgl {ctx.day}
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {cell?.isRedHighlight && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#ea4335] text-white text-[11px] font-bold">
                    <Highlighter className="w-3 h-3" />
                    Highlight Merah Sheet
                  </span>
                )}
                {cell?.lamp && (
                  <span className="px-2 py-0.5 rounded bg-white border border-slate-200 font-semibold">
                    Lamp: {cell.lamp}
                  </span>
                )}
              </div>
            </div>

            {ctx.kind === 'SOLD_ITEM' ? (
              <div className="font-mono-tabular text-slate-800">
                Qty Terjual: <strong>{cell?.valRaw || '0'}</strong>{' '}
                {ctx.item.uom}
                {cell?.subRaw ? ` · ${cell.subRaw}` : ''}
              </div>
            ) : (
              <div className="grid grid-cols-4 gap-2 font-mono-tabular">
                <div className="bg-white rounded-lg border border-slate-200 px-2 py-1.5">
                  <div className="text-[10px] text-slate-500">System</div>
                  <div className="font-bold text-slate-900">
                    {cell?.sysRaw ?? '-'}
                  </div>
                </div>
                <div className="bg-white rounded-lg border border-slate-200 px-2 py-1.5">
                  <div className="text-[10px] text-slate-500">Actual</div>
                  <div className="font-bold text-slate-900">
                    {cell?.actRaw ?? '-'}
                  </div>
                </div>
                <div className="bg-white rounded-lg border border-slate-200 px-2 py-1.5">
                  <div className="text-[10px] text-slate-500">Var Qty</div>
                  <div className="font-bold text-slate-900">
                    {cell?.valRaw || '0'}
                  </div>
                </div>
                <div className="bg-white rounded-lg border border-slate-200 px-2 py-1.5">
                  <div className="text-[10px] text-slate-500">Var %</div>
                  <div className="font-bold text-slate-900">
                    {cell?.subRaw || '-'}
                  </div>
                </div>
              </div>
            )}
          </div>

          {ctx.anomaly && (
            <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-900 space-y-1.5">
              <div className="font-bold flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                <span>Anomali CAR Terdeteksi</span>
              </div>
              <div className="font-semibold">
                {ctx.anomaly.summary || ctx.anomaly.issue}
              </div>
              {ctx.anomaly.lossRp !== undefined && ctx.anomaly.lossRp > 0 && (
                <div className="font-mono-tabular">
                  {ctx.anomaly.isOveruse ? 'Potensi Rugi' : 'Nilai Selisih'}:{' '}
                  <strong>{formatRupiah(ctx.anomaly.lossRp)}</strong>
                  {ctx.anomaly.priceNote ? ` (${ctx.anomaly.priceNote})` : ''}
                </div>
              )}
              {ctx.anomaly.causes.length > 0 && (
                <ul className="pl-4 list-disc space-y-0.5 text-[11px] text-red-950">
                  {ctx.anomaly.causes.map((c, idx) => (
                    <li key={idx}>{c}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* BAGIAN 1: TANDAI / KOREKSI SHEET STORE */}
          <div className="rounded-xl border border-slate-200 p-3.5 space-y-3 bg-slate-50/50">
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span className="text-xs font-bold text-slate-800">
                1. Tandai / Koreksi Sheet {ctx.sheetName} (Tgl {ctx.day})
              </span>
              <input
                type="checkbox"
                checked={updateStoreSheet}
                disabled={!isGoogleSheet}
                onChange={(e) => setUpdateStoreSheet(e.target.checked)}
                className="w-4 h-4 accent-blue-600"
              />
            </label>

            {!isGoogleSheet && (
              <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                File store berformat Excel (.xlsx) — koreksi sel store
                dinonaktifkan.
              </div>
            )}

            {updateStoreSheet && (
              <>
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editCellValue}
                    onChange={(e) => setEditCellValue(e.target.checked)}
                    className="w-4 h-4 accent-blue-600"
                  />
                  <span>
                    Ubah nilai kolom utama (
                    {ctx.kind === 'SOLD_ITEM'
                      ? 'Qty Sold'
                      : 'Var Qty — biarkan nonaktif jika sel rumus'}
                    )
                  </span>
                </label>

                {editCellValue && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Nilai Baru ({ctx.item.uom || '-'})
                    </label>
                    <input
                      type="text"
                      value={primaryVal}
                      onChange={(e) => setPrimaryVal(e.target.value)}
                      className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-sm font-mono-tabular font-semibold outline-none focus:border-blue-500"
                    />
                  </div>
                )}

                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={markAdjusted}
                    onChange={(e) => setMarkAdjusted(e.target.checked)}
                    className="w-4 h-4 accent-amber-500"
                  />
                  <span>
                    Warnai sel oranye (#ff9900) &amp; tulis Note{' '}
                    <strong>ADJUST BY CC</strong>
                  </span>
                </label>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Catatan Analisa / Koreksi (Note Sel)
                  </label>
                  <input
                    type="text"
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    placeholder="Keterangan analisa atau penyesuaian..."
                    className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm outline-none focus:border-blue-500"
                  />
                </div>
              </>
            )}
          </div>

          {/* BAGIAN 2: MASTER DAILY FINDING (LOGIKA ARFI) */}
          <div className="rounded-xl border border-blue-200 p-3.5 space-y-3 bg-blue-50/30">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-blue-700 shrink-0" />
                <span className="text-xs font-bold text-slate-900">
                  2. Catat ke Master Daily Finding (Logika ARFI)
                </span>
              </div>
              <input
                type="checkbox"
                checked={writeToArfi}
                disabled={!findingFile?.id}
                onChange={(e) => setWriteToArfi(e.target.checked)}
                className="w-4 h-4 accent-blue-600"
              />
            </div>

            {!findingFile?.id ? (
              <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                File Master Daily Finding untuk periode ini tidak ditemukan di
                folder Finding.
              </div>
            ) : (
              writeToArfi && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 bg-white border border-blue-100 rounded-lg px-2.5 py-1.5">
                    <span className="truncate font-medium">
                      File: <strong>{findingFile.name}</strong>
                    </span>
                    {loadingDropdowns && (
                      <span className="inline-flex items-center gap-1 text-blue-700 font-semibold">
                        <Loader2 className="w-3 h-3 animate-spin" />
                        Memuat dropdown...
                      </span>
                    )}
                  </div>

                  {dropdowns.error && (
                    <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                      {dropdowns.error} (Menggunakan daftar standar ARFI)
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Sheet Tujuan
                      </label>
                      <select
                        value={targetRegion}
                        onChange={(e) =>
                          setTargetRegion(
                            e.target.value as 'REGION 1' | 'REGION 2'
                          )
                        }
                        className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold outline-none focus:border-blue-500"
                      >
                        <option value="REGION 1">REGION 1</option>
                        <option value="REGION 2">REGION 2</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Data Date
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={daysInMonth}
                        value={dataDate}
                        onChange={(e) =>
                          setDataDate(
                            Math.max(
                              1,
                              Math.min(daysInMonth, Number(e.target.value) || 1)
                            )
                          )
                        }
                        className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono-tabular font-semibold outline-none focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Date Confirm
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={daysInMonth}
                        value={dateConfirm}
                        onChange={(e) =>
                          setDateConfirm(
                            Math.max(
                              1,
                              Math.min(daysInMonth, Number(e.target.value) || 1)
                            )
                          )
                        }
                        className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono-tabular font-semibold outline-none focus:border-blue-500"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Klasifikasi (Kolom E)
                      </label>
                      <select
                        value={klasifikasi}
                        onChange={(e) => setKlasifikasi(e.target.value)}
                        className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium outline-none focus:border-blue-500"
                      >
                        {!dropdowns.klasifikasiList.includes(klasifikasi) &&
                          klasifikasi && (
                            <option value={klasifikasi}>{klasifikasi}</option>
                          )}
                        {dropdowns.klasifikasiList.map((k) => (
                          <option key={k} value={k}>
                            {k}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Finding Sheet (Kolom F)
                      </label>
                      <select
                        value={findingSheet}
                        onChange={(e) => setFindingSheet(e.target.value)}
                        className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium outline-none focus:border-blue-500"
                      >
                        {!dropdowns.findingSheetList.includes(findingSheet) &&
                          findingSheet && (
                            <option value={findingSheet}>{findingSheet}</option>
                          )}
                        {dropdowns.findingSheetList.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-[11px] font-semibold text-slate-600">
                      Item Master Finding (Kolom G)
                    </label>
                    <input
                      type="text"
                      value={findingItem}
                      onChange={(e) => setFindingItem(e.target.value)}
                      placeholder="Nama item sesuai dropdown Master Finding..."
                      className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm font-semibold outline-none focus:border-blue-500"
                    />
                    {dropdowns.itemList.length > 0 && (
                      <div className="space-y-1">
                        <input
                          type="text"
                          value={itemSearch}
                          onChange={(e) => setItemSearch(e.target.value)}
                          placeholder="Cari dari dropdown Master Finding..."
                          className="w-full min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-xs outline-none focus:border-blue-400"
                        />
                        <div className="max-h-28 overflow-y-auto rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
                          {filteredMasterItems.map((opt) => (
                            <button
                              key={opt}
                              type="button"
                              onClick={() => setFindingItem(opt)}
                              className={`w-full text-left px-2.5 py-1.5 text-xs hover:bg-blue-50 ${
                                opt === findingItem
                                  ? 'bg-blue-50 text-blue-800 font-bold'
                                  : 'text-slate-700'
                              }`}
                            >
                              {opt}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Status (Kolom H)
                      </label>
                      <select
                        value={status}
                        onChange={(e) => setStatus(e.target.value)}
                        className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold outline-none focus:border-blue-500"
                      >
                        {!dropdowns.statusList.includes(status) && status && (
                          <option value={status}>{status}</option>
                        )}
                        {dropdowns.statusList.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Follow Up (Kolom I)
                      </label>
                      <select
                        value={followUp}
                        onChange={(e) => setFollowUp(e.target.value)}
                        className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold outline-none focus:border-blue-500"
                      >
                        {!dropdowns.followUpList.includes(followUp) &&
                          followUp && (
                            <option value={followUp}>{followUp}</option>
                          )}
                        {dropdowns.followUpList.map((fu) => (
                          <option key={fu} value={fu}>
                            {fu}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-center">
                    <div className="text-[11px] text-slate-600 bg-white border border-slate-200 rounded-lg px-2.5 py-2">
                      Due Date (Kolom C):{' '}
                      <strong className="text-slate-900">
                        {dueDatePreview}
                      </strong>
                    </div>
                    <div>
                      <input
                        type="url"
                        value={evidenceUrl}
                        onChange={(e) => setEvidenceUrl(e.target.value)}
                        placeholder="Link Evidence (Opsional, Imgur/Drive)"
                        className="w-full min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-xs outline-none focus:border-blue-500"
                      />
                    </div>
                  </div>
                </div>
              )
            )}
          </div>

          {formError && (
            <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs font-semibold text-red-800">
              {formError}
            </div>
          )}

          <div className="flex gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-sm font-semibold flex-1 hover:bg-slate-50"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold flex-[1.7]"
            >
              Simpan &amp; Proses Temuan
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
