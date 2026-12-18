import { Fragment, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarRange,
  CheckCircle2,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  DailySoAnomaly,
  DailySoItem,
  DailySoTabData,
} from '../types/mcu';

interface DailySoViewProps {
  data: DailySoTabData;
  year: string;
  month: number;
  isGoogleSheet: boolean;
  onOpenAdjust: (
    item: DailySoItem,
    day: number,
    anomaly?: DailySoAnomaly
  ) => void;
}

interface WeekPreset {
  id: string;
  label: string;
  start: number;
  end: number;
}

function formatQtyDisp(num: number, raw: string): string {
  if (raw !== '') return raw;
  if (num === 0) return '0';
  return Number.isInteger(num) ? String(num) : String(Number(num.toFixed(2)));
}

export function DailySoView({
  data,
  year,
  month,
  isGoogleSheet,
  onOpenAdjust,
}: DailySoViewProps) {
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
  const [onlyAnomalies, setOnlyAnomalies] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const safeStart = Math.max(1, Math.min(startDay, daysInMonth));
  const safeEnd = Math.max(safeStart, Math.min(endDay, daysInMonth));

  const visibleDays = useMemo(() => {
    const arr: number[] = [];
    for (let d = safeStart; d <= safeEnd; d++) arr.push(d);
    return arr;
  }, [safeStart, safeEnd]);

  const weekAnomalyCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const p of weekPresets) {
      map[p.id] = data.anomalies.filter(
        (a) => a.date >= p.start && a.date <= p.end
      ).length;
    }
    return map;
  }, [weekPresets, data.anomalies]);

  const anomaliesInRange = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return data.anomalies.filter((a) => {
      if (a.date < safeStart || a.date > safeEnd) return false;
      if (selectedCategory !== 'ALL' && a.category !== selectedCategory)
        return false;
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

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return data.items.filter((it) => {
      if (selectedCategory !== 'ALL' && it.category !== selectedCategory)
        return false;
      if (q) {
        const hit =
          it.item.toLowerCase().includes(q) ||
          it.sku.toLowerCase().includes(q) ||
          it.category.toLowerCase().includes(q);
        if (!hit) return false;
      }
      if (onlyAnomalies) {
        return it.anomalies.some(
          (a) => a.date >= safeStart && a.date <= safeEnd
        );
      }
      return true;
    });
  }, [
    data.items,
    selectedCategory,
    searchQuery,
    onlyAnomalies,
    safeStart,
    safeEnd,
  ]);

  const itemByRow = useMemo(() => {
    const map = new Map<number, DailySoItem>();
    for (const it of data.items) map.set(it.row, it);
    return map;
  }, [data.items]);

  if (!data.found) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm text-slate-500">
        Sheet <strong className="text-slate-800">{data.sheetName}</strong> tidak
        ditemukan di file store ini.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* KONTROL MINGGU, RENTANG TANGGAL & FILTER */}
      <section className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
            <CalendarRange className="w-4 h-4 text-blue-600" />
            <span>Tampilan Mingguan &amp; Rentang Tanggal Daily SO</span>
          </div>
          <div className="text-xs text-slate-500 font-mono-tabular">
            Total bulan ini: <strong>{data.items.length}</strong> item ·{' '}
            <span
              className={
                data.anomalies.length > 0
                  ? 'text-red-700 font-semibold'
                  : 'text-emerald-700 font-semibold'
              }
            >
              {data.anomalies.length} anomali CAR
            </span>
          </div>
        </div>

        {/* Preset Mingguan */}
        <div className="flex flex-wrap gap-1.5">
          {weekPresets.map((p) => {
            const active = safeStart === p.start && safeEnd === p.end;
            const cnt = weekAnomalyCounts[p.id] || 0;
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
                {cnt > 0 && (
                  <span
                    className={`font-mono-tabular px-1.5 py-0.5 rounded text-[11px] font-bold ${
                      active
                        ? 'bg-red-500 text-white'
                        : 'bg-red-100 text-red-700'
                    }`}
                  >
                    {cnt}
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
              htmlFor="dsoStartDay"
              className="block text-[11px] font-semibold text-slate-600 mb-1"
            >
              Dari Tgl
            </label>
            <select
              id="dsoStartDay"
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
              htmlFor="dsoEndDay"
              className="block text-[11px] font-semibold text-slate-600 mb-1"
            >
              Sampai Tgl
            </label>
            <select
              id="dsoEndDay"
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
              htmlFor="dsoCatSelect"
              className="block text-[11px] font-semibold text-slate-600 mb-1"
            >
              Kategori
            </label>
            <select
              id="dsoCatSelect"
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

          <div className="col-span-2 sm:col-span-3">
            <label
              htmlFor="dsoSearchInput"
              className="block text-[11px] font-semibold text-slate-600 mb-1"
            >
              Cari Item / SKU
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                id="dsoSearchInput"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari item..."
                className="w-full min-h-[38px] pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <div className="col-span-2 sm:col-span-2">
            <button
              type="button"
              onClick={() => setOnlyAnomalies((v) => !v)}
              className={`w-full min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                onlyAnomalies
                  ? 'bg-red-600 border-red-600 text-white'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-red-50'
              }`}
            >
              {onlyAnomalies
                ? `Hanya Anomali (${anomaliesInRange.length})`
                : `Filter Anomali (${anomaliesInRange.length})`}
            </button>
          </div>
        </div>
      </section>

      {/* DAFTAR ANOMALI CAR PADA RENTANG TANGGAL */}
      {anomaliesInRange.length > 0 ? (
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
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="font-mono-tabular font-bold px-1.5 py-0.5 rounded bg-red-100 text-red-800">
                        Tgl {anom.date}
                      </span>
                      <span className="font-semibold text-slate-600">
                        {anom.category}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">
                        Area: {anom.area}
                      </span>
                    </div>
                    <div className="text-sm font-bold text-slate-900 truncate">
                      {anom.item}
                    </div>
                    <div className="text-xs text-red-800 font-medium">
                      {anom.issue}
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono-tabular">
                      Utuh: <strong>{anom.utuh}</strong> {anom.uomUtuh || '-'} ·
                      Potong: <strong>{anom.potong}</strong>{' '}
                      {anom.uomPotong || '-'}
                    </div>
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
            Tidak ada anomali CAR pada rentang tanggal Tgl {safeStart}–{safeEnd}.
          </span>
        </div>
      )}

      {/* TABEL MINGGUAN / RENTANG TANGGAL (DESKTOP) */}
      {filteredItems.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm text-slate-500">
          Tidak ada item Daily SO yang cocok dengan filter ini.
        </div>
      ) : (
        <>
          <div className="hidden md:block bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-900 text-white">
                    <th
                      rowSpan={2}
                      className="sticky left-0 z-20 bg-slate-900 px-3 py-2.5 font-semibold border-r border-slate-700 min-w-[230px]"
                    >
                      Item &amp; Kategori
                    </th>
                    <th
                      rowSpan={2}
                      className="px-2.5 py-2.5 font-semibold border-r border-slate-700 text-center whitespace-nowrap"
                    >
                      UOM (U / P)
                    </th>
                    {visibleDays.map((d) => (
                      <th
                        key={d}
                        colSpan={2}
                        className="px-2 py-1.5 font-mono-tabular font-bold text-center border-r border-slate-700 whitespace-nowrap"
                      >
                        Tgl {d}
                      </th>
                    ))}
                  </tr>
                  <tr className="bg-slate-800 text-slate-200 text-[11px]">
                    {visibleDays.map((d) => (
                      <Fragment key={d}>
                        <th className="px-2 py-1 text-center font-medium border-r border-slate-700/50 min-w-[54px]">
                          Utuh
                        </th>
                        <th className="px-2 py-1 text-center font-medium border-r border-slate-700/70 min-w-[54px]">
                          Potong
                        </th>
                      </Fragment>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredItems.map((it) => {
                    return (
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
                          <div>{it.uomUtuh || '-'}</div>
                          <div className="text-slate-400">
                            {it.uomPotong || '-'}
                          </div>
                        </td>
                        {visibleDays.map((d) => {
                          const cell = it.days[d];
                          const dayAnoms = it.anomalies.filter(
                            (a) => a.date === d
                          );
                          const primaryAnom = dayAnoms[0];
                          const hasAnom = dayAnoms.length > 0;
                          const isAdj = Boolean(cell?.adjustedByCc);

                          return (
                            <td
                              key={d}
                              colSpan={2}
                              className="p-1 border-r border-slate-200 align-middle"
                            >
                              <button
                                type="button"
                                title={
                                  hasAnom
                                    ? dayAnoms.map((a) => a.issue).join('\n')
                                    : isAdj
                                      ? cell?.utuhNote ||
                                        cell?.potongNote ||
                                        'Adjusted by CC'
                                      : `Klik untuk Adjust ${it.item} Tgl ${d}`
                                }
                                onClick={() =>
                                  onOpenAdjust(it, d, primaryAnom)
                                }
                                className={`w-full rounded-lg px-2 py-1.5 border text-center font-mono-tabular transition-colors grid grid-cols-2 gap-1 ${
                                  hasAnom
                                    ? 'bg-red-50 border-red-300 text-red-900 font-bold hover:bg-red-100'
                                    : isAdj
                                      ? 'bg-amber-50 border-amber-300 text-amber-900 font-semibold hover:bg-amber-100'
                                      : 'bg-slate-50/50 border-slate-200/80 text-slate-700 hover:border-blue-300 hover:bg-blue-50/40'
                                }`}
                              >
                                <span className="truncate">
                                  {cell
                                    ? formatQtyDisp(cell.utuh, cell.utuhRaw)
                                    : '-'}
                                </span>
                                <span className="truncate border-l border-current/15 pl-1">
                                  {cell
                                    ? formatQtyDisp(cell.potong, cell.potongRaw)
                                    : '-'}
                                </span>
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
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
              return (
                <article
                  key={it.row}
                  className={`rounded-2xl border p-3.5 shadow-2xs space-y-2.5 ${
                    itemAnomsInRange.length > 0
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
                        Utuh: <strong>{it.uomUtuh || '-'}</strong> · Potong:{' '}
                        <strong>{it.uomPotong || '-'}</strong>
                      </div>
                    </div>
                    {itemAnomsInRange.length > 0 && (
                      <span className="px-2 py-0.5 rounded-md bg-red-100 text-red-800 text-[11px] font-bold shrink-0">
                        {itemAnomsInRange.length} Anomali
                      </span>
                    )}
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
                              Tgl {a.date} ({a.area}):
                            </span>{' '}
                            {a.issue}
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
                      return (
                        <button
                          key={d}
                          type="button"
                          onClick={() => onOpenAdjust(it, d, dayAnom)}
                          className={`rounded-lg border px-2 py-1.5 text-left font-mono-tabular transition-colors ${
                            dayAnom
                              ? 'bg-red-50 border-red-300 text-red-900'
                              : isAdj
                                ? 'bg-amber-50 border-amber-300 text-amber-900'
                                : 'bg-slate-50 border-slate-200 text-slate-700'
                          }`}
                        >
                          <div className="text-[10px] font-bold opacity-75">
                            Tgl {d}
                          </div>
                          <div className="text-xs font-semibold truncate">
                            {cell
                              ? `${formatQtyDisp(cell.utuh, cell.utuhRaw)} / ${formatQtyDisp(cell.potong, cell.potongRaw)}`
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
