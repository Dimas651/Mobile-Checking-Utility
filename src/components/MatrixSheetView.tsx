import { type ReactNode, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarRange,
  CheckCircle2,
  Highlighter,
  PackagePlus,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import { formatRupiah } from '../services/matrixSheetsService';
import type {
  MatrixAnomaly,
  MatrixDayCell,
  MatrixItem,
  MatrixTabData,
} from '../types/mcu';

interface MatrixSheetViewProps {
  data: MatrixTabData;
  year: string;
  month: number;
  isGoogleSheet: boolean;
  onOpenAdjust: (
    item: MatrixItem,
    day: number,
    anomaly?: MatrixAnomaly
  ) => void;
  esbAuditSlot?: ReactNode;
}

interface WeekPreset {
  id: string;
  label: string;
  start: number;
  end: number;
}

interface RedHighlightEntry {
  id: string;
  item: MatrixItem;
  day: number;
  cell: MatrixDayCell;
  anomaly?: MatrixAnomaly;
}

function getTabTitleLabel(data: MatrixTabData): string {
  if (data.kind === 'PENYUSUTAN') return 'Penyusutan';
  if (data.kind === 'VARIANCE') return 'Variance Usage';
  return 'Sold Item';
}

export function MatrixSheetView({
  data,
  year,
  month,
  isGoogleSheet,
  onOpenAdjust,
  esbAuditSlot,
}: MatrixSheetViewProps) {
  const daysInMonth = useMemo(() => {
    const y = Number(year) || new Date().getFullYear();
    const m = Number(month) || new Date().getMonth() + 1;
    return new Date(y, m, 0).getDate();
  }, [year, month]);

  const weekPresets = useMemo<WeekPreset[]>(() => {
    const presets: WeekPreset[] = [
      { id: 'W1', label: 'Minggu 1 (1–7)', start: 1, end: Math.min(7, daysInMonth) },
      { id: 'W2', label: 'Minggu 2 (8–14)', start: 8, end: Math.min(14, daysInMonth) },
      { id: 'W3', label: 'Minggu 3 (15–21)', start: 15, end: Math.min(21, daysInMonth) },
      {
        id: 'W4',
        label: `Minggu 4 (22–${Math.min(28, daysInMonth)})`,
        start: 22,
        end: Math.min(28, daysInMonth),
      },
    ];
    if (daysInMonth > 28) {
      presets.push({
        id: 'W5',
        label: `Minggu 5 (29–${daysInMonth})`,
        start: 29,
        end: daysInMonth,
      });
    }
    presets.push({
      id: 'ALL',
      label: `Semua (1–${daysInMonth})`,
      start: 1,
      end: daysInMonth,
    });
    return presets;
  }, [daysInMonth]);

  const [startDay, setStartDay] = useState(1);
  const [endDay, setEndDay] = useState(() => Math.min(7, daysInMonth));
  const [filterFocus, setFilterFocus] = useState<'ALL' | 'CAR' | 'RED'>('ALL');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const safeStart = Math.max(1, Math.min(startDay, daysInMonth));
  const safeEnd = Math.max(safeStart, Math.min(endDay, daysInMonth));
  const isCarSupported = data.kind !== 'SOLD_ITEM';
  const effectiveFocus = !isCarSupported && filterFocus === 'CAR' ? 'ALL' : filterFocus;

  const visibleDays = useMemo(() => {
    const arr: number[] = [];
    for (let d = safeStart; d <= safeEnd; d++) arr.push(d);
    return arr;
  }, [safeStart, safeEnd]);

  const weekAlertCounts = useMemo(() => {
    const map: Record<string, { car: number; red: number }> = {};
    for (const p of weekPresets) {
      const car = data.anomalies.filter(
        (a) => a.date >= p.start && a.date <= p.end
      ).length;
      let red = 0;
      for (const it of data.items) {
        for (let d = p.start; d <= p.end; d++) {
          const c = it.days[d];
          if (c?.isRedHighlight && !c.adjustedByCc) red++;
        }
      }
      map[p.id] = { car, red };
    }
    return map;
  }, [weekPresets, data.anomalies, data.items]);

  const itemByRow = useMemo(() => {
    const map = new Map<number, MatrixItem>();
    for (const it of data.items) map.set(it.row, it);
    return map;
  }, [data.items]);

  const anomaliesInRange = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return data.anomalies.filter((a) => {
      if (a.date < safeStart || a.date > safeEnd) return false;
      if (selectedCategory !== 'ALL' && a.category !== selectedCategory) {
        return false;
      }
      if (
        q &&
        !a.item.toLowerCase().includes(q) &&
        !a.sku.toLowerCase().includes(q) &&
        !a.issue.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [data.anomalies, safeStart, safeEnd, selectedCategory, searchQuery]);

  const redHighlightsInRange = useMemo<RedHighlightEntry[]>(() => {
    const q = searchQuery.trim().toLowerCase();
    const list: RedHighlightEntry[] = [];
    for (const it of data.items) {
      if (selectedCategory !== 'ALL' && it.category !== selectedCategory) {
        continue;
      }
      if (
        q &&
        !it.item.toLowerCase().includes(q) &&
        !it.sku.toLowerCase().includes(q) &&
        !it.category.toLowerCase().includes(q)
      ) {
        continue;
      }
      for (let d = safeStart; d <= safeEnd; d++) {
        const cell = it.days[d];
        if (!cell?.isRedHighlight || cell.adjustedByCc) continue;
        const anomaly = it.anomalies.find((a) => a.date === d);
        list.push({
          id: `${it.row}:${d}`,
          item: it,
          day: d,
          cell,
          anomaly,
        });
      }
    }
    list.sort((a, b) => a.day - b.day || a.item.row - b.item.row);
    return list;
  }, [data.items, selectedCategory, searchQuery, safeStart, safeEnd]);

  // Highlight merah yang belum tercover di daftar Anomali CAR (atau semua highlight di Sold Item)
  const redOnlyHighlightsInRange = useMemo(() => {
    if (!isCarSupported) return redHighlightsInRange;
    const carKeySet = new Set(anomaliesInRange.map((a) => `${a.row}:${a.date}`));
    return redHighlightsInRange.filter((r) => !carKeySet.has(r.id));
  }, [isCarSupported, anomaliesInRange, redHighlightsInRange]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return data.items.filter((it) => {
      if (selectedCategory !== 'ALL' && it.category !== selectedCategory) {
        return false;
      }
      if (q) {
        const hit =
          it.item.toLowerCase().includes(q) ||
          it.sku.toLowerCase().includes(q) ||
          it.category.toLowerCase().includes(q);
        if (!hit) return false;
      }
      if (effectiveFocus === 'CAR') {
        return it.anomalies.some(
          (a) => a.date >= safeStart && a.date <= safeEnd
        );
      }
      if (effectiveFocus === 'RED') {
        return visibleDays.some((d) => {
          const c = it.days[d];
          return Boolean(c?.isRedHighlight && !c.adjustedByCc);
        });
      }
      return true;
    });
  }, [
    data.items,
    selectedCategory,
    searchQuery,
    effectiveFocus,
    safeStart,
    safeEnd,
    visibleDays,
  ]);

  const varianceRangeRp = useMemo(() => {
    if (data.kind !== 'VARIANCE') return null;
    let overuse = 0;
    let underuse = 0;
    for (const a of anomaliesInRange) {
      if (!a.lossRp) continue;
      if (a.isOveruse) overuse += a.lossRp;
      else underuse += a.lossRp;
    }
    return { overuse, underuse };
  }, [data.kind, anomaliesInRange]);

  const newArrivalsInRange = useMemo(() => {
    if (data.kind !== 'PENYUSUTAN' || !data.newArrivals) return [];
    return data.newArrivals
      .map((na) => ({
        item: na.item,
        dates: na.dates.filter((d) => d >= safeStart && d <= safeEnd),
      }))
      .filter((na) => na.dates.length > 0);
  }, [data.kind, data.newArrivals, safeStart, safeEnd]);

  if (!data.found) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm text-slate-500">
        Sheet <strong className="text-slate-800">{data.sheetName}</strong> tidak
        ditemukan di file store ini.
      </div>
    );
  }

  const tabTitle = getTabTitleLabel(data);

  return (
    <div className="space-y-4">
      {/* KONTROL MINGGU, RENTANG TANGGAL & FILTER */}
      <section className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
            <CalendarRange className="w-4 h-4 text-blue-600" />
            <span>Tampilan Mingguan &amp; Rentang Tanggal {tabTitle}</span>
          </div>
          <div className="text-xs text-slate-500 font-mono-tabular flex flex-wrap items-center gap-2">
            <span>
              Total: <strong>{data.items.length}</strong> item
            </span>
            {isCarSupported && (
              <>
                <span aria-hidden="true">·</span>
                <span
                  className={
                    data.anomalies.length > 0
                      ? 'text-red-700 font-semibold'
                      : 'text-emerald-700 font-semibold'
                  }
                >
                  {data.anomalies.length} anomali CAR
                </span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span
              className={
                data.redHighlightCount > 0
                  ? 'text-rose-700 font-semibold'
                  : 'text-slate-500'
              }
            >
              {data.redHighlightCount} highlight merah
            </span>
          </div>
        </div>

        {/* Preset Mingguan */}
        <div className="flex flex-wrap gap-1.5">
          {weekPresets.map((p) => {
            const active = safeStart === p.start && safeEnd === p.end;
            const counts = weekAlertCounts[p.id] || { car: 0, red: 0 };
            const totalBadge = isCarSupported ? counts.car : counts.red;
            const redExtra = isCarSupported && counts.car === 0 ? counts.red : 0;
            const badgeNum = totalBadge || redExtra;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setStartDay(p.start);
                  setEndDay(p.end);
                }}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
                  active
                    ? 'bg-[#0b1220] border-[#0b1220] text-white'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span>{p.label}</span>
                {badgeNum > 0 && (
                  <span
                    className={`font-mono-tabular px-1.5 py-0.5 rounded text-[11px] font-bold ${
                      active
                        ? 'bg-red-500 text-white'
                        : 'bg-red-100 text-red-700'
                    }`}
                  >
                    {badgeNum}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Rentang Tanggal Custom + Filter */}
        <div className="grid grid-cols-2 sm:grid-cols-12 gap-2.5 pt-1 items-end">
          <div className="col-span-1 sm:col-span-2">
            <label
              htmlFor={`mStartDay-${data.kind}`}
              className="block text-[11px] font-semibold text-slate-600 mb-1"
            >
              Dari Tgl
            </label>
            <select
              id={`mStartDay-${data.kind}`}
              value={safeStart}
              onChange={(e) => {
                const next = Number(e.target.value);
                setStartDay(next);
                if (next > safeEnd) setEndDay(next);
              }}
              className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm font-mono-tabular font-semibold text-slate-800 outline-none focus:border-blue-500"
            >
              {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((d) => (
                <option key={d} value={d}>
                  Tgl {d}
                </option>
              ))}
            </select>
          </div>

          <div className="col-span-1 sm:col-span-2">
            <label
              htmlFor={`mEndDay-${data.kind}`}
              className="block text-[11px] font-semibold text-slate-600 mb-1"
            >
              Sampai Tgl
            </label>
            <select
              id={`mEndDay-${data.kind}`}
              value={safeEnd}
              onChange={(e) => {
                const next = Number(e.target.value);
                setEndDay(next);
                if (next < safeStart) setStartDay(next);
              }}
              className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm font-mono-tabular font-semibold text-slate-800 outline-none focus:border-blue-500"
            >
              {Array.from(
                { length: daysInMonth - safeStart + 1 },
                (_, i) => safeStart + i
              ).map((d) => (
                <option key={d} value={d}>
                  Tgl {d}
                </option>
              ))}
            </select>
          </div>

          <div className="col-span-2 sm:col-span-3">
            <label
              htmlFor={`mCatSelect-${data.kind}`}
              className="block text-[11px] font-semibold text-slate-600 mb-1"
            >
              Kategori
            </label>
            <select
              id={`mCatSelect-${data.kind}`}
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm font-semibold text-slate-800 outline-none focus:border-blue-500"
            >
              <option value="ALL">Semua Kategori ({data.items.length})</option>
              {data.categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div className="col-span-2 sm:col-span-5">
            <label
              htmlFor={`mSearch-${data.kind}`}
              className="block text-[11px] font-semibold text-slate-600 mb-1"
            >
              Cari Item / SKU
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                id={`mSearch-${data.kind}`}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari item..."
                className="w-full min-h-[38px] pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm outline-none focus:border-blue-500"
              />
            </div>
          </div>
        </div>

        {/* Toggle Fokus Tampilan: Semua / Highlight Merah / Anomali CAR */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setFilterFocus('ALL')}
              className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                effectiveFocus === 'ALL'
                  ? 'bg-[#0b1220] border-[#0b1220] text-white'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              Semua Item ({data.items.length})
            </button>
            <button
              type="button"
              onClick={() =>
                setFilterFocus(effectiveFocus === 'RED' ? 'ALL' : 'RED')
              }
              className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold border transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
                effectiveFocus === 'RED'
                  ? 'bg-[#ea4335] border-[#ea4335] text-white'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-red-50'
              }`}
            >
              <span
                className={`w-2.5 h-2.5 rounded-xs ${
                  effectiveFocus === 'RED' ? 'bg-white' : 'bg-[#ea4335]'
                }`}
              />
              <span>
                Highlight Merah ({redHighlightsInRange.length})
              </span>
            </button>
            {isCarSupported && (
              <button
                type="button"
                onClick={() =>
                  setFilterFocus(effectiveFocus === 'CAR' ? 'ALL' : 'CAR')
                }
                className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                  effectiveFocus === 'CAR'
                    ? 'bg-red-700 border-red-700 text-white'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-red-50'
                }`}
              >
                Anomali CAR ({anomaliesInRange.length})
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#ea4335] inline-block" />
              Highlight Merah Sheet
            </span>
            {isCarSupported && (
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-red-100 border border-red-400 inline-block" />
                Anomali CAR
              </span>
            )}
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-amber-400 inline-block" />
              ADJUST BY CC
            </span>
          </div>
        </div>
      </section>

      {esbAuditSlot}

      {/* RINGKASAN RUPIAH VARIANCE USAGE (RENTANG TANGGAL) */}
      {data.kind === 'VARIANCE' &&
        varianceRangeRp &&
        (varianceRangeRp.overuse > 0 || varianceRangeRp.underuse > 0) && (
          <section className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="bg-red-50 border border-red-200 rounded-2xl px-4 py-3 flex items-center justify-between gap-3">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-red-700">
                  Potensi Rugi / Lebih Pakai (Tgl {safeStart}–{safeEnd})
                </div>
                <div className="text-base sm:text-lg font-bold font-mono-tabular text-red-900 mt-0.5">
                  {formatRupiah(varianceRangeRp.overuse)}
                </div>
              </div>
              <span className="text-xs font-semibold text-red-700 bg-white border border-red-200 px-2.5 py-1 rounded-lg">
                Actual &gt; Sys
              </span>
            </div>
            <div className="bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3 flex items-center justify-between gap-3">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-amber-800">
                  Nilai Selisih / Kurang Pakai (Tgl {safeStart}–{safeEnd})
                </div>
                <div className="text-base sm:text-lg font-bold font-mono-tabular text-amber-950 mt-0.5">
                  {formatRupiah(varianceRangeRp.underuse)}
                </div>
              </div>
              <span className="text-xs font-semibold text-amber-800 bg-white border border-amber-200 px-2.5 py-1 rounded-lg">
                Actual &lt; Sys
              </span>
            </div>
          </section>
        )}

      {/* INFO BARANG BARU DATANG UTUH (KHUSUS PENYUSUTAN) */}
      {data.kind === 'PENYUSUTAN' && newArrivalsInRange.length > 0 && (
        <section className="bg-blue-50/80 border border-blue-200 rounded-2xl px-4 py-3 space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-bold text-blue-900">
            <PackagePlus className="w-4 h-4 text-blue-600 shrink-0" />
            <span>
              Barang Baru Datang Utuh (🔴 QTY 0 · Bukan Temuan Penyusutan)
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5 text-[11px] text-blue-900">
            {newArrivalsInRange.map((na) => (
              <span
                key={na.item}
                className="px-2 py-0.5 rounded-md bg-white border border-blue-200 font-medium"
              >
                <strong>{na.item}</strong> (Tgl {na.dates.join(', ')})
              </span>
            ))}
          </div>
        </section>
      )}

      {/* DAFTAR ANOMALI CAR (KHUSUS PENYUSUTAN & VARIANCE USAGE) */}
      {isCarSupported &&
        (anomaliesInRange.length > 0 ? (
          <section className="bg-red-50/70 border border-red-200 rounded-2xl p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-red-900">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                <span>
                  Anomali CAR Terdeteksi (Tgl {safeStart}–{safeEnd}):{' '}
                  {anomaliesInRange.length} temuan
                </span>
              </div>
              {!isGoogleSheet && (
                <span className="text-[11px] font-medium text-amber-800 bg-amber-100 px-2 py-0.5 rounded-md">
                  Mode Baca (.xlsx)
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {anomaliesInRange.map((anom) => {
                const parentItem = itemByRow.get(anom.row);
                return (
                  <div
                    key={anom.id}
                    className="bg-white border border-red-200 rounded-xl p-3 flex items-start justify-between gap-3 shadow-2xs"
                  >
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="font-mono-tabular font-bold px-1.5 py-0.5 rounded bg-red-100 text-red-800">
                          Tgl {anom.date}
                        </span>
                        <span className="font-semibold text-slate-600">
                          {anom.category}
                        </span>
                        {anom.isRedHighlight && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#ea4335] text-white font-bold">
                            Highlight Merah
                          </span>
                        )}
                      </div>

                      <div className="text-sm font-bold text-slate-900 truncate">
                        {anom.item}
                      </div>

                      <div className="text-xs text-red-800 font-semibold">
                        {anom.summary || anom.issue}
                      </div>

                      <div className="text-[11px] text-slate-600 font-mono-tabular">
                        Sys: <strong>{anom.sys?.toFixed(2) ?? '-'}</strong> ·
                        Act: <strong>{anom.act?.toFixed(2) ?? '-'}</strong> ·
                        Pct:{' '}
                        <strong>
                          {anom.pct !== null && anom.pct !== undefined
                            ? `${anom.pct.toFixed(1)}%`
                            : '-'}
                        </strong>
                      </div>

                      {anom.lossRp !== undefined && anom.lossRp > 0 && (
                        <div
                          className={`text-[11px] px-2 py-1 rounded-lg border font-medium ${
                            anom.isOveruse
                              ? 'bg-red-50 border-red-200 text-red-900'
                              : 'bg-amber-50 border-amber-200 text-amber-900'
                          }`}
                        >
                          <strong>
                            {anom.isOveruse ? 'Potensi Rugi' : 'Nilai Selisih'}:{' '}
                            {formatRupiah(anom.lossRp)}
                          </strong>
                          {anom.priceNote && (
                            <span className="text-slate-600">
                              {' '}
                              ({anom.priceNote})
                            </span>
                          )}
                        </div>
                      )}

                      {anom.causes.length > 0 && (
                        <ul className="text-[11px] text-slate-700 space-y-0.5 pl-3 list-disc">
                          {anom.causes.map((c, idx) => (
                            <li key={idx}>{c}</li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={!parentItem}
                      onClick={() => {
                        if (parentItem) {
                          onOpenAdjust(parentItem, anom.date, anom);
                        }
                      }}
                      className="min-h-[38px] px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      <span>Adjust</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        ) : (
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 text-xs sm:text-sm text-emerald-900 font-medium flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              Tidak ada anomali CAR pada {tabTitle} rentang Tgl {safeStart}–
              {safeEnd}.
            </span>
          </div>
        ))}

      {/* HIGHLIGHT MERAH DATA ANALYSIS (UNTUK DIANALISA) */}
      {redOnlyHighlightsInRange.length > 0 && (
        <section className="bg-rose-50/70 border border-rose-300 rounded-2xl p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-rose-950">
              <Highlighter className="w-4 h-4 text-[#ea4335] shrink-0" />
              <span>
                Sel Highlight Merah di Data Analysis (Tgl {safeStart}–{safeEnd}):{' '}
                {redOnlyHighlightsInRange.length} sel
              </span>
            </div>
            <span className="text-[11px] font-semibold text-rose-800">
              Klik Analisa / Adjust untuk tindak lanjut
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {redOnlyHighlightsInRange.map((entry) => (
              <div
                key={entry.id}
                className="bg-white border border-rose-200 rounded-xl p-3 flex items-start justify-between gap-2.5 shadow-2xs"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#ea4335] inline-block shrink-0" />
                    <span className="font-mono-tabular font-bold px-1.5 py-0.5 rounded bg-rose-100 text-rose-900">
                      Tgl {entry.day}
                    </span>
                    <span className="text-slate-500 font-semibold truncate">
                      {entry.item.category}
                    </span>
                  </div>
                  <div className="text-sm font-bold text-slate-900 truncate">
                    {entry.item.item}
                  </div>
                  <div className="text-xs font-mono-tabular text-rose-900 font-semibold">
                    {data.kind === 'SOLD_ITEM' ? (
                      <>
                        Qty:{' '}
                        <strong>{entry.cell.valRaw || '0'}</strong>{' '}
                        {entry.item.uom}
                        {entry.cell.subRaw ? ` · ${entry.cell.subRaw}` : ''}
                      </>
                    ) : (
                      <>
                        Var: <strong>{entry.cell.valRaw || '0'}</strong>{' '}
                        {entry.item.uom} ({entry.cell.subRaw || '-'}){' '}
                        {entry.cell.lamp || ''}
                      </>
                    )}
                  </div>
                  {data.kind !== 'SOLD_ITEM' && (
                    <div className="text-[11px] font-mono-tabular text-slate-500">
                      Sys: {entry.cell.sysRaw ?? '-'} · Act:{' '}
                      {entry.cell.actRaw ?? '-'}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() =>
                    onOpenAdjust(entry.item, entry.day, entry.anomaly)
                  }
                  className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#ea4335] hover:bg-red-700 text-white text-xs font-semibold shrink-0"
                >
                  Analisa
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* TABEL MINGGUAN / RENTANG TANGGAL (DESKTOP) */}
      {filteredItems.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm text-slate-500">
          Tidak ada item {tabTitle} yang cocok dengan filter ini.
        </div>
      ) : (
        <>
          <div className="hidden md:block bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-900 text-white">
                    <th className="sticky left-0 z-20 bg-slate-900 px-3 py-2.5 font-semibold border-r border-slate-700 min-w-[220px]">
                      Item &amp; Kategori
                    </th>
                    <th className="px-2.5 py-2.5 font-semibold border-r border-slate-700 text-center whitespace-nowrap">
                      UOM
                    </th>
                    {visibleDays.map((d) => (
                      <th
                        key={d}
                        className="px-2 py-2 font-mono-tabular font-bold text-center border-r border-slate-700 whitespace-nowrap min-w-[92px]"
                      >
                        <div>Tgl {d}</div>
                        <div className="text-[10px] font-normal text-slate-300">
                          {data.kind === 'SOLD_ITEM' ? 'Sold' : 'Qty / %'}
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredItems.map((it) => (
                    <tr
                      key={it.row}
                      className="hover:bg-slate-50/80 transition-colors"
                    >
                      <td className="sticky left-0 z-10 bg-white px-3 py-2 border-r border-slate-200 align-top">
                        <div className="font-bold text-slate-900 leading-snug">
                          {it.item}
                        </div>
                        <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-1.5 mt-0.5">
                          <span>{it.category}</span>
                          <span className="font-mono-tabular text-slate-400">
                            · {it.sku}
                          </span>
                          {it.isRowAdjustedByCc && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold">
                              ADJUST BY CC
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-2.5 py-2 border-r border-slate-200 text-center text-[11px] text-slate-600 whitespace-nowrap align-middle">
                        {it.uom || '-'}
                      </td>
                      {visibleDays.map((d) => {
                        const cell = it.days[d];
                        const dayAnom = it.anomalies.find((a) => a.date === d);
                        const isAdj = Boolean(cell?.adjustedByCc);
                        const isRedCell = Boolean(
                          cell?.isRedHighlight && !isAdj
                        );
                        const hasAnom = Boolean(dayAnom);

                        const btnTone = isRedCell
                          ? 'bg-red-100 border-red-500 text-red-950 font-bold hover:bg-red-200/80 shadow-2xs'
                          : hasAnom
                            ? 'bg-red-50 border-red-300 text-red-900 font-bold hover:bg-red-100'
                            : isAdj
                              ? 'bg-amber-100 border-amber-400 text-amber-950 font-semibold hover:bg-amber-200/70'
                              : 'bg-slate-50/50 border-slate-200/80 text-slate-700 hover:border-blue-300 hover:bg-blue-50/40';

                        return (
                          <td
                            key={d}
                            className="p-1 border-r border-slate-200 align-middle"
                          >
                            <button
                              type="button"
                              title={
                                dayAnom
                                  ? dayAnom.issue
                                  : isRedCell
                                    ? `Highlight Merah Data Analysis · Klik untuk analisa ${it.item} Tgl ${d}`
                                    : isAdj
                                      ? cell?.note || 'Adjusted by CC'
                                      : `Klik untuk Adjust ${it.item} Tgl ${d}`
                              }
                              onClick={() => onOpenAdjust(it, d, dayAnom)}
                              className={`w-full rounded-lg px-2 py-1.5 border text-center font-mono-tabular transition-colors relative ${btnTone}`}
                            >
                              {isRedCell && (
                                <span
                                  aria-label="Highlight merah"
                                  className="absolute top-1 right-1 w-2 h-2 rounded-xs bg-[#ea4335]"
                                />
                              )}
                              {cell ? (
                                data.kind === 'SOLD_ITEM' ? (
                                  <div className="space-y-0.5">
                                    <div className="truncate font-semibold">
                                      {cell.valRaw !== '' ? cell.valRaw : '-'}
                                    </div>
                                    {cell.subRaw && (
                                      <div className="text-[10px] opacity-75 truncate">
                                        {cell.subRaw}
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <div className="space-y-0.5">
                                    <div className="flex items-center justify-center gap-1 truncate">
                                      <span>{cell.valRaw || '0'}</span>
                                      {cell.lamp && (
                                        <span className="text-[10px] leading-none">
                                          {cell.lamp}
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[10px] opacity-80 truncate">
                                      {cell.subRaw || '-'}
                                    </div>
                                  </div>
                                )
                              ) : (
                                '-'
                              )}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* KARTU ITEM MOBILE */}
          <div className="md:hidden space-y-3">
            {filteredItems.map((it) => {
              const itemAnomsInRange = it.anomalies.filter(
                (a) => a.date >= safeStart && a.date <= safeEnd
              );
              const itemRedInRange = visibleDays.filter((d) => {
                const c = it.days[d];
                return Boolean(c?.isRedHighlight && !c.adjustedByCc);
              }).length;

              return (
                <article
                  key={it.row}
                  className={`rounded-2xl border p-3.5 shadow-2xs space-y-2.5 ${
                    itemAnomsInRange.length > 0 || itemRedInRange > 0
                      ? 'border-red-300 bg-red-50/20'
                      : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-slate-500">
                        {it.category} ·{' '}
                        <span className="font-mono-tabular">{it.sku}</span>
                      </div>
                      <h3 className="text-sm font-bold text-slate-900">
                        {it.item}
                      </h3>
                      <div className="text-[11px] text-slate-600 mt-0.5">
                        UOM: <strong>{it.uom || '-'}</strong>
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      {itemAnomsInRange.length > 0 && (
                        <span className="px-2 py-0.5 rounded-md bg-red-100 text-red-800 text-[11px] font-bold">
                          {itemAnomsInRange.length} Anomali
                        </span>
                      )}
                      {itemRedInRange > 0 && (
                        <span className="px-2 py-0.5 rounded-md bg-[#ea4335] text-white text-[11px] font-bold">
                          {itemRedInRange} Merah
                        </span>
                      )}
                    </div>
                  </div>

                  {itemAnomsInRange.length > 0 && (
                    <div className="space-y-1.5">
                      {itemAnomsInRange.map((a) => (
                        <div
                          key={a.id}
                          className="rounded-xl bg-red-50 border border-red-200 px-2.5 py-2 flex items-center justify-between gap-2"
                        >
                          <div className="text-xs text-red-900 min-w-0">
                            <span className="font-mono-tabular font-bold">
                              Tgl {a.date}:
                            </span>{' '}
                            {a.summary || a.issue}
                          </div>
                          <button
                            type="button"
                            onClick={() => onOpenAdjust(it, a.date, a)}
                            className="min-h-[32px] px-2.5 py-1 rounded-lg bg-blue-600 text-white text-[11px] font-semibold shrink-0"
                          >
                            Adjust
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-1.5 pt-1">
                    {visibleDays.map((d) => {
                      const cell = it.days[d];
                      const dayAnom = itemAnomsInRange.find((a) => a.date === d);
                      const isAdj = Boolean(cell?.adjustedByCc);
                      const isRedCell = Boolean(
                        cell?.isRedHighlight && !isAdj
                      );

                      return (
                        <button
                          key={d}
                          type="button"
                          onClick={() => onOpenAdjust(it, d, dayAnom)}
                          className={`rounded-lg border px-2 py-1.5 text-left font-mono-tabular transition-colors relative ${
                            isRedCell
                              ? 'bg-red-100 border-red-500 text-red-950 font-bold'
                              : dayAnom
                                ? 'bg-red-50 border-red-300 text-red-900'
                                : isAdj
                                  ? 'bg-amber-100 border-amber-400 text-amber-950'
                                  : 'bg-slate-50 border-slate-200 text-slate-700'
                          }`}
                        >
                          <div className="flex items-center justify-between text-[10px] font-bold opacity-80">
                            <span>Tgl {d}</span>
                            {isRedCell ? (
                              <span className="w-2 h-2 rounded-xs bg-[#ea4335]" />
                            ) : (
                              cell?.lamp && <span>{cell.lamp}</span>
                            )}
                          </div>
                          <div className="text-xs font-semibold truncate">
                            {cell
                              ? data.kind === 'SOLD_ITEM'
                                ? cell.valRaw || '-'
                                : `${cell.valRaw || '0'} (${cell.subRaw || '-'})`
                              : '-'}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
