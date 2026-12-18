import { useEffect, useState } from 'react';
import { AlertTriangle, X, Zap } from 'lucide-react';
import type {
  CheckItem,
  CompareRow,
  SheetColsMap,
  SheetTabKey,
  StoreEntry,
} from '../types/mcu';

export interface AdjustContext {
  tab: SheetTabKey;
  row: number;
  item: CheckItem | CompareRow;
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

interface AdjustModalProps {
  ctx: AdjustContext | null;
  onClose: () => void;
  onRequestSaveAdjust: (
    ctx: AdjustContext,
    fields: Record<string, string | number | undefined>,
    comment: string
  ) => void;
}

const ADJ_CHIPS = [
  'Revisi QTY sesuai Surat Jalan',
  'Koreksi UOM sesuai Master SO',
  'Samakan QTY Transfer dengan store lawan',
  'Sesuaikan nama item',
];

export function AdjustModal({
  ctx,
  onClose,
  onRequestSaveAdjust,
}: AdjustModalProps) {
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

    const defaultNote =
      it.carIssues && it.carIssues.length > 0
        ? it.carIssues[0]
        : ctx.compareOptions?.diffSummary || '';
    setComment(defaultNote);
  }, [ctx]);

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

  const handleSubmit = () => {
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
    onRequestSaveAdjust(ctx, fields, comment.trim());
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
                <input
                  type="text"
                  value={kategori}
                  onChange={(e) => setKategori(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 rounded-lg border border-slate-300 text-sm font-medium outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Item Bahan Baku
                </label>
                <input
                  type="text"
                  value={itemName}
                  onChange={(e) => setItemName(e.target.value)}
                  className={`w-full min-h-[42px] px-3 py-2 rounded-lg border text-sm font-medium outline-none focus:border-blue-500 ${
                    highlightedField === 'item'
                      ? 'bg-blue-50 border-blue-400'
                      : 'border-slate-300'
                  }`}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    UOM Input
                  </label>
                  <input
                    type="text"
                    value={uomIn}
                    onChange={(e) => setUomIn(e.target.value)}
                    className={`w-full min-h-[42px] px-3 py-2 rounded-lg border text-sm font-medium outline-none focus:border-blue-500 ${
                      highlightedField === 'uomIn'
                        ? 'bg-blue-50 border-blue-400'
                        : 'border-slate-300'
                    }`}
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
                  <input
                    type="text"
                    value={uomOut}
                    onChange={(e) => setUomOut(e.target.value)}
                    className={`w-full min-h-[42px] px-3 py-2 rounded-lg border text-sm font-medium outline-none focus:border-blue-500 ${
                      highlightedField === 'uomOut'
                        ? 'bg-blue-50 border-blue-400'
                        : 'border-slate-300'
                    }`}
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
                <input
                  type="text"
                  value={kategori}
                  onChange={(e) => setKategori(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 rounded-lg border border-slate-300 text-sm font-medium outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Nama Item
                </label>
                <input
                  type="text"
                  value={itemName}
                  onChange={(e) => setItemName(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 rounded-lg border border-slate-300 text-sm font-medium outline-none focus:border-blue-500"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    UOM
                  </label>
                  <input
                    type="text"
                    value={uom}
                    onChange={(e) => setUom(e.target.value)}
                    className={`w-full min-h-[42px] px-3 py-2 rounded-lg border text-sm font-medium outline-none focus:border-blue-500 ${
                      highlightedField === 'uom'
                        ? 'bg-blue-50 border-blue-400'
                        : 'border-slate-300'
                    }`}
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
                  <input
                    type="text"
                    value={kategori}
                    onChange={(e) => setKategori(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-lg border border-slate-300 text-sm font-medium outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Store Asal / Tujuan
                  </label>
                  <input
                    type="text"
                    value={store}
                    onChange={(e) => setStore(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-lg border border-slate-300 text-sm font-medium outline-none focus:border-blue-500"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Nama Item
                </label>
                <input
                  type="text"
                  value={itemName}
                  onChange={(e) => setItemName(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 rounded-lg border border-slate-300 text-sm font-medium outline-none focus:border-blue-500"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    UOM
                  </label>
                  <input
                    type="text"
                    value={uom}
                    onChange={(e) => setUom(e.target.value)}
                    className={`w-full min-h-[42px] px-3 py-2 rounded-lg border text-sm font-medium outline-none focus:border-blue-500 ${
                      highlightedField === 'uom'
                        ? 'bg-blue-50 border-blue-400'
                        : 'border-slate-300'
                    }`}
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

          {!ctx.isGoogleSheet && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2.5 text-xs text-amber-900">
              File store ini berformat Excel (.xlsx). Simpan sebagai Google
              Sheets di Drive agar perubahan dapat ditulis langsung.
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
              Simpan &amp; Set ADJUST BY CC
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
