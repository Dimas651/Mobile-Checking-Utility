import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  FileSpreadsheet,
  Loader2,
  X,
  Zap,
} from 'lucide-react';
import {
  QUICK_ADJUST_DEFAULTS,
  getMasterFindingDropdowns,
  resolveArfiMatrixItem,
} from '../services/arfiService';
import {
  dedupeOptionStrings,
  getAdjustFieldOptions,
} from '../services/evidenceService';
import type {
  AdjustFieldOptions,
  CheckItem,
  CompareRow,
  MasterFindingDropdowns,
  SheetColsMap,
  SheetTabKey,
  StoreEntry,
} from '../types/mcu';
import { SearchableCombobox } from './SearchableCombobox';

export interface AdjustContext {
  tab: SheetTabKey;
  row: number;
  item: CheckItem | CompareRow;
  imgUrl?: string;
  spreadsheetId: string;
  sheetName: string;
  sheetId?: number;
  cols: SheetColsMap;
  isGoogleSheet: boolean;
  compareOptions?: {
    itemIdx: number;
    isOpponent: boolean;
    hasOpponent: boolean;
    currentStoreName: string;
    opp: StoreEntry;
    oppIndCol: number;
    match: CompareRow | null;
    diffSummary: string;
    onSwitchSide: (side: 'CURRENT' | 'OPPONENT') => void;
  };
}

export interface AdjustArfiPayload {
  writeToArfi: boolean;
  targetStoreName: string;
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

interface AdjustModalProps {
  ctx: AdjustContext | null;
  storeName: string;
  storeRegion: string;
  findingFile: { id: string; name: string } | null;
  year: string;
  month: number;
  token: string | null;
  fallbackOptions?: Partial<AdjustFieldOptions>;
  onClose: () => void;
  onRequestSaveAdjust: (
    ctx: AdjustContext,
    fields: Record<string, string | number | undefined>,
    comment: string,
    arfiPayload: AdjustArfiPayload | null
  ) => void;
}

const ADJ_CHIPS = [
  'Revisi QTY sesuai Surat Jalan',
  'Koreksi UOM sesuai Master SO',
  'Samakan QTY Transfer dengan store lawan',
  'Sesuaikan nama item',
];

const EMPTY_OPTIONS: AdjustFieldOptions = {
  kategori: [],
  store: [],
  item: [],
  uom: [],
  uomIn: [],
  uomOut: [],
};

function getDefaultArfiFindingSheet(
  tab: SheetTabKey,
  kategori: string
): string {
  if (tab === 'PROCESS') return 'Process - Management';
  if (tab === 'WASTE') return 'Waste- Management';
  const katUp = String(kategori || '').trim().toUpperCase();
  if (
    katUp.includes('TRANSFER') ||
    katUp.includes('TITO') ||
    /^T[IO]\b/.test(katUp)
  ) {
    return 'TITO';
  }
  return 'IN';
}

function getDefaultArfiKlasifikasi(
  issues: string[],
  fallbackNote: string
): string {
  const text = [...issues, fallbackNote].join(' ').toUpperCase();
  if (text.includes('UOM') || text.includes('SATUAN')) {
    return 'Kesalahan Penginputan UOM';
  }
  if (
    text.includes('SURAT JALAN') ||
    text.includes('EVIDENCE') ||
    text.includes('FOTO') ||
    text.includes('UPLOAD')
  ) {
    return 'Tidak Ada Evidence Pendukung';
  }
  if (
    text.includes('HASIL') ||
    text.includes('OUTPUT') ||
    text.includes('QTY OUT')
  ) {
    return 'Tidak Input Hasil';
  }
  if (
    text.includes('QTY') ||
    text.includes('JUMLAH') ||
    text.includes('BEDA') ||
    text.includes('SELISIH')
  ) {
    return 'Qty Tidak Sesuai';
  }
  return 'Kesalahan Penginputan';
}

function parseDataDateNumber(rawDate: string | number | undefined, maxDay: number): number {
  const s = String(rawDate ?? '').trim();
  const m = s.match(/\d+/);
  const num = m ? parseInt(m[0], 10) : new Date().getDate();
  if (isNaN(num) || num < 1) return Math.min(new Date().getDate(), maxDay);
  return Math.min(num, maxDay);
}

export function AdjustModal({
  ctx,
  storeName,
  storeRegion,
  findingFile,
  year,
  month,
  token,
  fallbackOptions,
  onClose,
  onRequestSaveAdjust,
}: AdjustModalProps) {
  const daysInMonth = useMemo(() => {
    const y = Number(year) || new Date().getFullYear();
    const m = Number(month) || new Date().getMonth() + 1;
    return new Date(y, m, 0).getDate();
  }, [year, month]);

  const [kategori, setKategori] = useState('');
  const [store, setStore] = useState('');
  const [itemName, setItemName] = useState('');
  const [uom, setUom] = useState('');
  const [qty, setQty] = useState('');
  const [remark, setRemark] = useState('');
  const [uomIn, setUomIn] = useState('');
  const [qtyIn, setQtyIn] = useState('');
  const [uomOut, setUomOut] = useState('');
  const [qtyOut, setQtyOut] = useState('');
  const [comment, setComment] = useState('');
  const [highlightedField, setHighlightedField] = useState<string | null>(null);
  const [fieldOptions, setFieldOptions] =
    useState<AdjustFieldOptions>(EMPTY_OPTIONS);
  const [optionsLoading, setOptionsLoading] = useState(false);

  // Master Daily Finding (ARFI) state
  const [writeToArfi, setWriteToArfi] = useState(true);
  const [loadingArfiDropdowns, setLoadingArfiDropdowns] = useState(false);
  const [arfiDropdowns, setArfiDropdowns] = useState<MasterFindingDropdowns>(
    QUICK_ADJUST_DEFAULTS
  );
  const [targetRegion, setTargetRegion] = useState<'REGION 1' | 'REGION 2'>(
    'REGION 1'
  );
  const [dataDate, setDataDate] = useState(1);
  const [dateConfirm, setDateConfirm] = useState(1);
  const [klasifikasi, setKlasifikasi] = useState('Kesalahan Penginputan');
  const [findingSheet, setFindingSheet] = useState('IN');
  const [findingItem, setFindingItem] = useState('');
  const [status, setStatus] = useState('Clear');
  const [followUp, setFollowUp] = useState('Adjusment');
  const [evidenceUrl, setEvidenceUrl] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const activeTargetStoreName = ctx?.compareOptions?.isOpponent
    ? ctx.compareOptions.opp.name
    : storeName;
  const activeTargetStoreRegion = ctx?.compareOptions?.isOpponent
    ? ctx.compareOptions.opp.region
    : storeRegion;

  useEffect(() => {
    if (!ctx) return;
    const it = ctx.item as CheckItem;
    setKategori(it.kategori || '');
    setStore(it.store || '');
    setItemName(it.item || '');
    setUom(it.uom || '');
    setQty(it.qty !== undefined ? String(it.qty) : '');
    setRemark(it.remark || '');
    setUomIn(it.uomIn || '');
    setQtyIn(it.qtyIn !== undefined ? String(it.qtyIn) : '');
    setUomOut(it.uomOut || '');
    setQtyOut(it.qtyOut !== undefined ? String(it.qtyOut) : '');
    setHighlightedField(null);
    setFormError(null);

    const issues = it.carIssues || [];
    const defaultNote =
      issues.length > 0
        ? issues[0]
        : ctx.compareOptions?.diffSummary || '';
    setComment(defaultNote);

    const defSheet = getDefaultArfiFindingSheet(ctx.tab, it.kategori || '');
    const defKlas = getDefaultArfiKlasifikasi(issues, defaultNote);
    setWriteToArfi(Boolean(findingFile?.id));
    setDataDate(parseDataDateNumber(it.date, daysInMonth));
    setDateConfirm(Math.min(new Date().getDate(), daysInMonth));
    setFindingSheet(defSheet);
    setKlasifikasi(defKlas);
    setFindingItem(
      resolveArfiMatrixItem(
        it.item || '',
        defSheet,
        it.kategori || '',
        [],
        it.uom || it.uomIn || ''
      )
    );
    setStatus('Clear');
    setFollowUp('Adjusment');
    const rawEv = (ctx.imgUrl || (ctx.item as CompareRow).imgUrl || '').trim();
    setEvidenceUrl(/^https?:\/\//i.test(rawEv) ? rawEv : '');

    const initialReg: 'REGION 1' | 'REGION 2' =
      activeTargetStoreRegion === 'REGION 2' ? 'REGION 2' : 'REGION 1';
    setTargetRegion(initialReg);

    if (findingFile?.id && token) {
      let cancelled = false;
      setLoadingArfiDropdowns(true);
      getMasterFindingDropdowns(
        findingFile.id,
        activeTargetStoreName,
        token,
        activeTargetStoreRegion
      )
        .then((meta) => {
          if (cancelled) return;
          setArfiDropdowns(meta);
          if (meta.detectedRegion) {
            setTargetRegion(meta.detectedRegion);
          }

          const matchedKlas =
            meta.klasifikasiList.find(
              (k) => k.toUpperCase() === defKlas.toUpperCase()
            ) ||
            meta.klasifikasiList.find((k) => {
              const ku = k.toUpperCase();
              if (defKlas.toUpperCase().includes('UOM')) {
                return ku.includes('UOM');
              }
              if (defKlas.toUpperCase().includes('EVIDENCE')) {
                return ku.includes('EVIDENCE');
              }
              if (defKlas.toUpperCase().includes('HASIL')) {
                return ku.includes('HASIL');
              }
              if (defKlas.toUpperCase().includes('QTY')) {
                return ku.includes('QTY');
              }
              return ku.includes('KESALAHAN PENGINPUTAN');
            }) ||
            defKlas;
          setKlasifikasi(matchedKlas);

          const matchedSheet =
            meta.findingSheetList.find(
              (s) => s.toUpperCase() === defSheet.toUpperCase()
            ) ||
            meta.findingSheetList.find((s) => {
              const su = s.toUpperCase();
              if (ctx.tab === 'PROCESS') return su.includes('PROCESS');
              if (ctx.tab === 'WASTE') return su.includes('WASTE');
              if (defSheet === 'TITO') return su.includes('TITO');
              return su === 'IN';
            }) ||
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
            it.item || '',
            matchedSheet,
            it.kategori || '',
            meta.itemList,
            it.uom || it.uomIn || ''
          );
          setFindingItem(resolvedItem);
        })
        .finally(() => {
          if (!cancelled) setLoadingArfiDropdowns(false);
        });
      return () => {
        cancelled = true;
      };
    } else {
      setArfiDropdowns(QUICK_ADJUST_DEFAULTS);
      setLoadingArfiDropdowns(false);
    }
  }, [
    ctx,
    findingFile,
    token,
    activeTargetStoreName,
    activeTargetStoreRegion,
    daysInMonth,
  ]);

  useEffect(() => {
    if (!ctx) return;
    let active = true;
    const fb = fallbackOptions || {};
    const mergedFallbackUom = dedupeOptionStrings(fb.uom);
    setFieldOptions({
      kategori: dedupeOptionStrings(fb.kategori),
      store: dedupeOptionStrings(fb.store),
      item: dedupeOptionStrings(fb.item),
      uom: mergedFallbackUom,
      uomIn: dedupeOptionStrings(fb.uomIn, mergedFallbackUom),
      uomOut: dedupeOptionStrings(fb.uomOut, mergedFallbackUom),
    });

    if (!ctx.isGoogleSheet || !token) {
      setOptionsLoading(false);
      return;
    }

    setOptionsLoading(true);
    void getAdjustFieldOptions(
      {
        spreadsheetId: ctx.spreadsheetId,
        sheetName: ctx.sheetName,
        row: ctx.row,
        cols: ctx.cols,
        isGoogleSheet: ctx.isGoogleSheet,
        fallback: fb,
      },
      token
    )
      .then((opts) => {
        if (active) setFieldOptions(opts);
      })
      .catch(() => {
        // Fallback options already populated
      })
      .finally(() => {
        if (active) setOptionsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [ctx, token, fallbackOptions]);

  if (!ctx) return null;

  const it = ctx.item;
  const storePrefix = ctx.compareOptions
    ? `${ctx.compareOptions.isOpponent ? ctx.compareOptions.opp.name : ctx.compareOptions.currentStoreName} · `
    : '';

  const applyQuickFix = (fieldKey: string, val: string) => {
    if (fieldKey === 'uom') setUom(val);
    else if (fieldKey === 'item') setItemName(val);
    else if (fieldKey === 'uomIn') setUomIn(val);
    else if (fieldKey === 'uomOut') setUomOut(val);
    setHighlightedField(fieldKey);
  };

  const isDirectAdjust =
    followUp.toLowerCase().includes('adjus') ||
    status.toUpperCase() === 'CLEAR';
  const dueDatePreview = isDirectAdjust
    ? 'Kosong (Direct Adjusment / Clear)'
    : `Tgl ${Math.min(dateConfirm + 2, daysInMonth)}`;

  const handleSubmit = () => {
    if (writeToArfi) {
      if (!findingFile?.id) {
        setFormError('File Master Daily Finding bulan ini belum tersedia.');
        return;
      }
      if (!klasifikasi.trim()) {
        setFormError('Klasifikasi Master Finding wajib dipilih.');
        return;
      }
      if (!findingItem.trim()) {
        setFormError('Item Master Finding wajib diisi.');
        return;
      }
    }
    setFormError(null);

    const fields: Record<string, string | number | undefined> = {};
    if (ctx.tab === 'PROCESS') {
      fields.kategori = kategori;
      fields.item = itemName;
      fields.uomIn = uomIn;
      fields.qtyIn = qtyIn;
      fields.uomOut = uomOut;
      fields.qtyOut = qtyOut;
    } else if (ctx.tab === 'WASTE') {
      fields.kategori = kategori;
      fields.item = itemName;
      fields.uom = uom;
      fields.qty = qty;
      fields.remark = remark;
    } else {
      fields.kategori = kategori;
      fields.store = store;
      fields.item = itemName;
      fields.uom = uom;
      fields.qty = qty;
    }

    const arfiPayload: AdjustArfiPayload | null =
      writeToArfi && findingFile?.id
        ? {
            writeToArfi: true,
            targetStoreName: activeTargetStoreName,
            targetRegion,
            dataDate,
            dateConfirm,
            klasifikasi: klasifikasi.trim(),
            findingSheet: findingSheet.trim() || '-',
            findingItem: findingItem.trim(),
            status: status.trim() || 'Clear',
            followUp: followUp.trim() || 'Adjusment',
            evidenceUrl: evidenceUrl.trim(),
          }
        : null;

    onRequestSaveAdjust(ctx, fields, comment.trim(), arfiPayload);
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
              {storePrefix}
              {ctx.sheetName} · Baris {ctx.row}
            </div>
            <h3 className="text-base font-bold text-slate-900 mt-0.5">
              {it.item} (Tgl {it.date || '-'})
            </h3>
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
          {ctx.compareOptions?.hasOpponent && (
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200">
              <span className="text-xs font-semibold text-slate-700">
                Target Store Adjust:
              </span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => ctx.compareOptions?.onSwitchSide('CURRENT')}
                  className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                    !ctx.compareOptions.isOpponent
                      ? 'bg-blue-600 border-blue-600 text-white'
                      : 'bg-white border-blue-300 text-blue-700'
                  }`}
                >
                  {ctx.compareOptions.currentStoreName}
                </button>
                <button
                  type="button"
                  onClick={() => ctx.compareOptions?.onSwitchSide('OPPONENT')}
                  className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                    ctx.compareOptions.isOpponent
                      ? 'bg-blue-600 border-blue-600 text-white'
                      : 'bg-white border-blue-300 text-blue-700'
                  }`}
                >
                  {ctx.compareOptions.opp.name}
                </button>
              </div>
            </div>
          )}

          {((it.carIssues && it.carIssues.length > 0) ||
            ctx.compareOptions?.diffSummary) && (
            <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-900 space-y-1.5">
              {it.carIssues && it.carIssues.length > 0 ? (
                <>
                  <div className="font-semibold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>Temuan Anomali CAR</span>
                  </div>
                  {it.carIssues.map((m, i) => (
                    <div key={i}>• {m}</div>
                  ))}
                  {it.quickFixes && it.quickFixes.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1.5">
                      {it.quickFixes.map((fx, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => applyQuickFix(fx.field, fx.value)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 border border-blue-300 text-blue-800 font-semibold hover:bg-blue-100"
                        >
                          <Zap className="w-3 h-3" />
                          <span>{fx.label}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <div className="font-medium text-amber-900">
                  {ctx.compareOptions?.diffSummary}
                </div>
              )}
            </div>
          )}

          {ctx.tab === 'PROCESS' ? (
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Kategori Proses
                </label>
                <SearchableCombobox
                  ariaLabel="Kategori Proses"
                  value={kategori}
                  onChange={setKategori}
                  options={fieldOptions.kategori}
                  loading={optionsLoading}
                  placeholder="Pilih atau ketik kategori..."
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Item Bahan Baku
                </label>
                <SearchableCombobox
                  ariaLabel="Item Bahan Baku"
                  value={itemName}
                  onChange={setItemName}
                  options={fieldOptions.item}
                  loading={optionsLoading}
                  highlighted={highlightedField === 'item'}
                  placeholder="Ketik 1-2 kata nama item..."
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    UOM Input
                  </label>
                  <SearchableCombobox
                    ariaLabel="UOM Input"
                    value={uomIn}
                    onChange={setUomIn}
                    options={
                      fieldOptions.uomIn && fieldOptions.uomIn.length > 0
                        ? fieldOptions.uomIn
                        : fieldOptions.uom
                    }
                    loading={optionsLoading}
                    highlighted={highlightedField === 'uomIn'}
                    placeholder="Pilih UOM..."
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Process QTY (Input)
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={qtyIn}
                    onChange={(e) => setQtyIn(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono-tabular font-semibold outline-none focus:border-blue-500"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    UOM Hasil
                  </label>
                  <SearchableCombobox
                    ariaLabel="UOM Hasil"
                    value={uomOut}
                    onChange={setUomOut}
                    options={
                      fieldOptions.uomOut && fieldOptions.uomOut.length > 0
                        ? fieldOptions.uomOut
                        : fieldOptions.uom
                    }
                    loading={optionsLoading}
                    highlighted={highlightedField === 'uomOut'}
                    placeholder="Pilih UOM..."
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Hasil QTY (Output)
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={qtyOut}
                    onChange={(e) => setQtyOut(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono-tabular font-semibold outline-none focus:border-blue-500"
                  />
                </div>
              </div>
            </div>
          ) : ctx.tab === 'WASTE' ? (
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Kategori Waste
                </label>
                <SearchableCombobox
                  ariaLabel="Kategori Waste"
                  value={kategori}
                  onChange={setKategori}
                  options={fieldOptions.kategori}
                  loading={optionsLoading}
                  placeholder="Pilih atau ketik kategori..."
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Nama Item
                </label>
                <SearchableCombobox
                  ariaLabel="Nama Item"
                  value={itemName}
                  onChange={setItemName}
                  options={fieldOptions.item}
                  loading={optionsLoading}
                  highlighted={highlightedField === 'item'}
                  placeholder="Ketik 1-2 kata nama item..."
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    UOM
                  </label>
                  <SearchableCombobox
                    ariaLabel="UOM"
                    value={uom}
                    onChange={setUom}
                    options={fieldOptions.uom}
                    loading={optionsLoading}
                    highlighted={highlightedField === 'uom'}
                    placeholder="Pilih UOM..."
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    QTY
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={qty}
                    onChange={(e) => setQty(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono-tabular font-semibold outline-none focus:border-blue-500"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Remark
                </label>
                <input
                  type="text"
                  value={remark}
                  onChange={(e) => setRemark(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 rounded-lg border border-slate-300 text-sm font-medium outline-none focus:border-blue-500"
                />
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Kategori
                  </label>
                  <SearchableCombobox
                    ariaLabel="Kategori"
                    value={kategori}
                    onChange={setKategori}
                    options={fieldOptions.kategori}
                    loading={optionsLoading}
                    placeholder="Pilih kategori..."
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Store Asal / Tujuan
                  </label>
                  <SearchableCombobox
                    ariaLabel="Store Asal / Tujuan"
                    value={store}
                    onChange={setStore}
                    options={fieldOptions.store}
                    loading={optionsLoading}
                    placeholder="Pilih atau ketik store..."
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Nama Item
                </label>
                <SearchableCombobox
                  ariaLabel="Nama Item"
                  value={itemName}
                  onChange={setItemName}
                  options={fieldOptions.item}
                  loading={optionsLoading}
                  highlighted={highlightedField === 'item'}
                  placeholder="Ketik 1-2 kata nama item..."
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    UOM
                  </label>
                  <SearchableCombobox
                    ariaLabel="UOM"
                    value={uom}
                    onChange={setUom}
                    options={fieldOptions.uom}
                    loading={optionsLoading}
                    highlighted={highlightedField === 'uom'}
                    placeholder="Pilih UOM..."
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    QTY
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={qty}
                    onChange={(e) => setQty(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono-tabular font-semibold outline-none focus:border-blue-500"
                  />
                </div>
              </div>
            </div>
          )}

          <div className="space-y-2 pt-1">
            <label className="block text-xs font-semibold text-slate-600">
              Catatan Adjust (disimpan ke sel sheet)
            </label>
            <div className="flex flex-wrap gap-1.5">
              {ADJ_CHIPS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setComment(c)}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-slate-700 text-xs font-medium hover:bg-slate-200"
                >
                  + {c}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Contoh: Koreksi UOM sesuai master / revisi QTY..."
              className="w-full min-h-[42px] px-3 py-2 rounded-lg border border-slate-300 text-sm outline-none focus:border-blue-500"
            />
          </div>

          <div className="rounded-xl bg-blue-50 border border-blue-200 px-3 py-2.5 text-xs text-blue-900">
            Sel yang nilainya berubah akan diwarnai oranye (#ff9900) dan{' '}
            <span className="font-semibold">Color Indicator</span> otomatis
            menjadi <span className="font-semibold">ADJUST BY CC</span>.
          </div>

          {/* BAGIAN 2: MASTER DAILY FINDING (LOGIKA ARFI) */}
          <div className="rounded-xl border border-blue-200 p-3.5 space-y-3 bg-blue-50/30">
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-blue-700 shrink-0" />
                <span className="text-xs font-bold text-slate-900">
                  Catat langsung ke Master Daily Finding (Logika ARFI)
                </span>
              </div>
              <input
                type="checkbox"
                checked={writeToArfi}
                disabled={!findingFile?.id}
                onChange={(e) => setWriteToArfi(e.target.checked)}
                className="w-4 h-4 accent-blue-600"
              />
            </label>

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
                      File: <strong>{findingFile.name}</strong> · Store:{' '}
                      <strong>{activeTargetStoreName}</strong>
                    </span>
                    {loadingArfiDropdowns && (
                      <span className="inline-flex items-center gap-1 text-blue-700 font-semibold">
                        <Loader2 className="w-3 h-3 animate-spin" />
                        Memuat dropdown...
                      </span>
                    )}
                  </div>

                  {arfiDropdowns.error && (
                    <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                      {arfiDropdowns.error} (Menggunakan daftar standar ARFI)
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
                        {!arfiDropdowns.klasifikasiList.includes(klasifikasi) &&
                          klasifikasi && (
                            <option value={klasifikasi}>{klasifikasi}</option>
                          )}
                        {arfiDropdowns.klasifikasiList.map((k) => (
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
                        {!arfiDropdowns.findingSheetList.includes(
                          findingSheet
                        ) &&
                          findingSheet && (
                            <option value={findingSheet}>{findingSheet}</option>
                          )}
                        {arfiDropdowns.findingSheetList.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Item Master Finding (Kolom G)
                    </label>
                    <SearchableCombobox
                      ariaLabel="Item Master Finding"
                      value={findingItem}
                      onChange={setFindingItem}
                      options={
                        arfiDropdowns.itemList.length > 0
                          ? arfiDropdowns.itemList
                          : fieldOptions.item
                      }
                      loading={loadingArfiDropdowns}
                      placeholder="Pilih atau ketik item Master Finding..."
                    />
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
                        {!arfiDropdowns.statusList.includes(status) &&
                          status && <option value={status}>{status}</option>}
                        {arfiDropdowns.statusList.map((st) => (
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
                        {!arfiDropdowns.followUpList.includes(followUp) &&
                          followUp && (
                            <option value={followUp}>{followUp}</option>
                          )}
                        {arfiDropdowns.followUpList.map((fu) => (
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

          {!ctx.isGoogleSheet && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2.5 text-xs text-amber-900">
              File store ini berformat Excel (.xlsx). Simpan sebagai Google
              Sheets di Drive agar perubahan dapat ditulis langsung.
            </div>
          )}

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
              disabled={!ctx.isGoogleSheet}
              onClick={handleSubmit}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-slate-400 text-white text-sm font-semibold flex-[1.7]"
            >
              {writeToArfi && findingFile?.id
                ? 'Simpan & Kirim ke Master Finding'
                : 'Simpan & Set ADJUST BY CC'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
