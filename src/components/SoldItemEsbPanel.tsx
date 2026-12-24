import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileSearch,
  Loader2,
  RefreshCw,
  Replace,
  XCircle,
} from 'lucide-react';
import {
  applyEsbSlotReplace,
  listMasterRumusOptions,
  runSoldItemEsbAudit,
} from '../services/esbAuditService';
import type {
  EsbAuditSlotResult,
  EsbAuditTipe,
  EsbMasterOption,
  MatrixTabData,
  RootFolderConfig,
} from '../types/mcu';

interface SoldItemEsbPanelProps {
  spreadsheetId: string;
  storeName: string;
  year: string;
  month: number;
  isGoogleSheet: boolean;
  token: string | null;
  soldItem: MatrixTabData;
  folderConfig: RootFolderConfig;
  onAuthError: (err: unknown) => boolean;
  onApplied: (message: string) => void;
}

function fmtNum(val: number | null | undefined, raw: string): string {
  if (val === null || val === undefined || !Number.isFinite(val)) {
    return raw || '-';
  }
  return Number.isInteger(val) ? String(val) : val.toFixed(2).replace(/\.?0+$/, '');
}

export function SoldItemEsbPanel({
  spreadsheetId,
  storeName,
  year,
  month,
  isGoogleSheet,
  token,
  soldItem,
  folderConfig,
  onAuthError,
  onApplied,
}: SoldItemEsbPanelProps) {
  const daysInMonth = useMemo(() => {
    const y = Number(year) || new Date().getFullYear();
    const m = Number(month) || new Date().getMonth() + 1;
    return new Date(y, m, 0).getDate();
  }, [year, month]);

  const defaultDay = useMemo(() => {
    if (soldItem.availableDays.length > 0) {
      return soldItem.availableDays[soldItem.availableDays.length - 1];
    }
    return Math.min(new Date().getDate(), daysInMonth);
  }, [soldItem.availableDays, daysInMonth]);

  const [expanded, setExpanded] = useState(false);
  const [startDay, setStartDay] = useState(defaultDay);
  const [endDay, setEndDay] = useState(defaultDay);
  const [checkOffline, setCheckOffline] = useState(true);
  const [checkOnline, setCheckOnline] = useState(true);

  const [mastersLoaded, setMastersLoaded] = useState(false);
  const [mastersLoading, setMastersLoading] = useState(false);
  const [offlineMasters, setOfflineMasters] = useState<EsbMasterOption[]>([]);
  const [onlineMasters, setOnlineMasters] = useState<EsbMasterOption[]>([]);
  const [offMasterId, setOffMasterId] = useState('');
  const [onMasterId, setOnMasterId] = useState('');

  const [running, setRunning] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [progressDone, setProgressDone] = useState(0);
  const [progressTotal, setProgressTotal] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [slots, setSlots] = useState<EsbAuditSlotResult[]>([]);
  const [openDiffKey, setOpenDiffKey] = useState<string | null>(null);
  const [onlyDiffItems, setOnlyDiffItems] = useState(true);
  const [confirmReplaceKey, setConfirmReplaceKey] = useState<string | null>(
    null
  );
  const [confirmBulk, setConfirmBulk] = useState(false);
  const [applyingKey, setApplyingKey] = useState<string | null>(null);

  const lastSsIdRef = useRef(spreadsheetId);
  const lastRumusRootRef = useRef(folderConfig.rumusRootId);

  // Reset audit results when switching store
  useEffect(() => {
    if (lastSsIdRef.current === spreadsheetId) return;
    lastSsIdRef.current = spreadsheetId;
    setSlots([]);
    setOpenDiffKey(null);
    setConfirmReplaceKey(null);
    setConfirmBulk(false);
    setErrorMsg(null);
    setStartDay(defaultDay);
    setEndDay(defaultDay);
  }, [spreadsheetId, defaultDay]);

  const loadMasters = useCallback(async () => {
    if (!token || !folderConfig.rumusRootId) return;
    setMastersLoading(true);
    setErrorMsg(null);
    try {
      const res = await listMasterRumusOptions(
        folderConfig.rumusRootId,
        token
      );
      setOfflineMasters(res.offline);
      setOnlineMasters(res.online);
      setOffMasterId((prev) =>
        res.offline.some((m) => m.id === prev) ? prev : res.offline[0]?.id || ''
      );
      setOnMasterId((prev) =>
        res.online.some((m) => m.id === prev) ? prev : res.online[0]?.id || ''
      );
      setMastersLoaded(true);
    } catch (err) {
      if (!onAuthError(err)) {
        setErrorMsg(
          err instanceof Error
            ? `Gagal memuat Master Rumus: ${err.message}`
            : 'Gagal memuat Master Rumus.'
        );
      }
    } finally {
      setMastersLoading(false);
    }
  }, [token, folderConfig.rumusRootId, onAuthError]);

  useEffect(() => {
    if (lastRumusRootRef.current !== folderConfig.rumusRootId) {
      lastRumusRootRef.current = folderConfig.rumusRootId;
      setMastersLoaded(false);
    }
  }, [folderConfig.rumusRootId]);

  useEffect(() => {
    if (expanded && !mastersLoaded && !mastersLoading && token) {
      loadMasters();
    }
  }, [expanded, mastersLoaded, mastersLoading, token, loadMasters]);

  const safeStart = Math.max(1, Math.min(startDay, daysInMonth));
  const safeEnd = Math.max(safeStart, Math.min(endDay, daysInMonth));

  const handleRunAudit = async () => {
    if (!token) {
      setErrorMsg('Sesi Google Workspace belum aktif. Silakan masuk ulang.');
      return;
    }
    if (!isGoogleSheet) {
      setErrorMsg(
        'File store ini berupa Excel (.xlsx). Audit & Replace hanya mendukung Google Sheets.'
      );
      return;
    }
    if (!soldItem.found) {
      setErrorMsg('Tab Sold - Item tidak ditemukan di file store ini.');
      return;
    }
    if (!folderConfig.esbRootId || !folderConfig.rumusRootId) {
      setErrorMsg(
        'Folder ID Root ESB dan Root Master Rumus harus diisi di menu Folder Drive.'
      );
      return;
    }
    const tipes: EsbAuditTipe[] = [];
    if (checkOffline) tipes.push('OFFLINE');
    if (checkOnline) tipes.push('ONLINE');
    if (tipes.length === 0) {
      setErrorMsg('Pilih minimal 1 tipe tarikan (OFFLINE atau ONLINE).');
      return;
    }
    if (checkOffline && !offMasterId) {
      setErrorMsg('Pilih Master Rumus OFFLINE terlebih dahulu.');
      return;
    }
    if (checkOnline && !onMasterId) {
      setErrorMsg('Pilih Master Rumus ONLINE terlebih dahulu.');
      return;
    }

    const days: number[] = [];
    for (let d = safeStart; d <= safeEnd; d++) days.push(d);

    setRunning(true);
    setErrorMsg(null);
    setSlots([]);
    setOpenDiffKey(null);
    setConfirmReplaceKey(null);
    setConfirmBulk(false);
    setProgressDone(0);
    setProgressTotal(days.length * tipes.length);
    setProgressText('Menyiapkan pengecekan ESB...');

    try {
      const res = await runSoldItemEsbAudit({
        token,
        daSpreadsheetId: spreadsheetId,
        daSheetName: soldItem.sheetName || 'Sold - Item',
        storeName,
        year,
        month,
        days,
        tipes,
        esbRootId: folderConfig.esbRootId,
        offMasterId,
        onMasterId,
        onProgress: (text, done, total) => {
          setProgressText(text);
          setProgressDone(done);
          setProgressTotal(total);
        },
      });
      if (!res.success) {
        setErrorMsg(res.error || 'Gagal menjalankan cek ESB.');
        return;
      }
      setSlots(res.slots);
      const firstIssue = res.slots.find(
        (s) => s.status === 'DIFF' || s.status === 'MISSING_DA'
      );
      if (firstIssue) {
        setOpenDiffKey(firstIssue.key);
      }
    } catch (err) {
      if (!onAuthError(err)) {
        setErrorMsg(
          err instanceof Error ? err.message : 'Gagal menjalankan cek ESB.'
        );
      }
    } finally {
      setRunning(false);
    }
  };

  const handleApplySingle = async (slot: EsbAuditSlotResult) => {
    if (!token) return;
    setApplyingKey(slot.key);
    setErrorMsg(null);
    try {
      await applyEsbSlotReplace({
        spreadsheetId,
        sheetName: soldItem.sheetName || 'Sold - Item',
        slot,
        token,
      });
      setSlots((prev) =>
        prev.map((s) =>
          s.key === slot.key
            ? {
                ...s,
                applied: true,
                ignored: false,
                status: 'MATCH',
                diffCount: 0,
                missingDaCount: 0,
                matchCount: s.totalItems,
                message: `Berhasil diganti dari ESB (${s.totalItems} item ditulis ke kolom ${s.colLetter}).`,
              }
            : s
        )
      );
      setConfirmReplaceKey(null);
      onApplied(
        `Kolom ${slot.colLetter} (Tgl ${slot.day} ${slot.tipe}) berhasil diganti dari ESB.`
      );
    } catch (err) {
      if (!onAuthError(err)) {
        setErrorMsg(
          err instanceof Error ? err.message : 'Gagal mengganti data di DA.'
        );
      }
    } finally {
      setApplyingKey(null);
    }
  };

  const actionableSlots = useMemo(
    () =>
      slots.filter(
        (s) =>
          !s.applied &&
          !s.ignored &&
          s.esbValues.length > 0 &&
          (s.status === 'DIFF' || s.status === 'MISSING_DA')
      ),
    [slots]
  );

  const handleApplyBulk = async () => {
    if (!token || actionableSlots.length === 0) return;
    setApplyingKey('BULK');
    setErrorMsg(null);
    let doneCount = 0;
    try {
      for (const slot of actionableSlots) {
        await applyEsbSlotReplace({
          spreadsheetId,
          sheetName: soldItem.sheetName || 'Sold - Item',
          slot,
          token,
        });
        doneCount++;
        setSlots((prev) =>
          prev.map((s) =>
            s.key === slot.key
              ? {
                  ...s,
                  applied: true,
                  ignored: false,
                  status: 'MATCH',
                  diffCount: 0,
                  missingDaCount: 0,
                  matchCount: s.totalItems,
                  message: `Berhasil diganti dari ESB (${s.totalItems} item ditulis ke kolom ${s.colLetter}).`,
                }
              : s
          )
        );
      }
      setConfirmBulk(false);
      onApplied(`${doneCount} slot Sold Item berhasil diganti dari ESB.`);
    } catch (err) {
      if (!onAuthError(err)) {
        setErrorMsg(
          err instanceof Error ? err.message : 'Gagal mengganti sebagian data.'
        );
      }
    } finally {
      setApplyingKey(null);
    }
  };

  const summary = useMemo(() => {
    let match = 0;
    let diff = 0;
    let missingDa = 0;
    let missingEsb = 0;
    let err = 0;
    for (const s of slots) {
      if (s.status === 'MATCH') match++;
      else if (s.status === 'DIFF') diff++;
      else if (s.status === 'MISSING_DA') missingDa++;
      else if (s.status === 'MISSING_ESB') missingEsb++;
      else err++;
    }
    return { match, diff, missingDa, missingEsb, err };
  }, [slots]);

  return (
    <section className="bg-white border border-indigo-200 rounded-2xl shadow-xs overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left bg-indigo-50/70 hover:bg-indigo-50 transition-colors"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <FileSearch className="w-4 h-4 text-indigo-600 shrink-0" />
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-bold text-slate-900">
              Cek &amp; Verifikasi Sold Item vs ESB
            </div>
            <div className="text-[11px] text-slate-600 truncate">
              Hitung ulang dari file mentah ESB → Master Rumus → bandingkan
              dengan kolom {soldItem.sheetName || 'Sold - Item'}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {slots.length > 0 && !expanded && (
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-white border border-indigo-200 text-indigo-700 font-mono-tabular">
              {summary.diff + summary.missingDa > 0
                ? `${summary.diff + summary.missingDa} perlu cek`
                : `${summary.match} sesuai`}
            </span>
          )}
          <span className="text-xs font-semibold text-indigo-700 inline-flex items-center gap-1">
            <span>{expanded ? 'Tutup' : 'Buka Panel Cek'}</span>
            {expanded ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )}
          </span>
        </div>
      </button>

      {expanded && (
        <div className="p-4 space-y-4 border-t border-indigo-100">
          {/* Master Rumus */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            <div className="md:col-span-5">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Master Rumus OFFLINE
              </label>
              <select
                value={offMasterId}
                onChange={(e) => setOffMasterId(e.target.value)}
                disabled={mastersLoading || running}
                className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-800"
              >
                {mastersLoading ? (
                  <option value="">Memuat...</option>
                ) : offlineMasters.length === 0 ? (
                  <option value="">Folder offline kosong</option>
                ) : (
                  offlineMasters.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))
                )}
              </select>
            </div>
            <div className="md:col-span-5">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Master Rumus ONLINE (Kolom A–AT)
              </label>
              <select
                value={onMasterId}
                onChange={(e) => setOnMasterId(e.target.value)}
                disabled={mastersLoading || running}
                className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-800"
              >
                {mastersLoading ? (
                  <option value="">Memuat...</option>
                ) : onlineMasters.length === 0 ? (
                  <option value="">Folder online kosong</option>
                ) : (
                  onlineMasters.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))
                )}
              </select>
            </div>
            <div className="md:col-span-2">
              <button
                type="button"
                onClick={loadMasters}
                disabled={mastersLoading || running}
                className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center justify-center gap-1.5"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${mastersLoading ? 'animate-spin' : ''}`}
                />
                <span>Refresh</span>
              </button>
            </div>
          </div>

          {/* Rentang Tanggal & Tipe */}
          <div className="grid grid-cols-2 sm:grid-cols-12 gap-2.5 items-end">
            <div className="col-span-1 sm:col-span-2">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Dari Tgl
              </label>
              <select
                value={safeStart}
                disabled={running}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  setStartDay(n);
                  if (n > safeEnd) setEndDay(n);
                }}
                className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono-tabular font-semibold"
              >
                {Array.from({ length: daysInMonth }, (_, i) => i + 1).map(
                  (d) => (
                    <option key={d} value={d}>
                      Tgl {d}
                    </option>
                  )
                )}
              </select>
            </div>
            <div className="col-span-1 sm:col-span-2">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Sampai Tgl
              </label>
              <select
                value={safeEnd}
                disabled={running}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  setEndDay(n);
                  if (n < safeStart) setStartDay(n);
                }}
                className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono-tabular font-semibold"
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
            <div className="col-span-2 sm:col-span-4 flex items-center gap-2 min-h-[38px]">
              <label className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 px-2.5 rounded-lg border border-slate-300 bg-slate-50 text-xs font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={checkOffline}
                  disabled={running}
                  onChange={(e) => setCheckOffline(e.target.checked)}
                  className="accent-emerald-600"
                />
                <span>OFFLINE</span>
              </label>
              <label className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 px-2.5 rounded-lg border border-slate-300 bg-slate-50 text-xs font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={checkOnline}
                  disabled={running}
                  onChange={(e) => setCheckOnline(e.target.checked)}
                  className="accent-blue-600"
                />
                <span>ONLINE</span>
              </label>
            </div>
            <div className="col-span-2 sm:col-span-4">
              <button
                type="button"
                onClick={handleRunAudit}
                disabled={running || mastersLoading}
                className="w-full min-h-[38px] px-4 py-1.5 rounded-lg bg-[#0b1220] hover:bg-slate-800 disabled:bg-slate-400 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
              >
                {running ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Mengecek...</span>
                  </>
                ) : (
                  <>
                    <FileSearch className="w-3.5 h-3.5" />
                    <span>Cek Sold Item vs ESB</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Progress */}
          {running && (
            <div className="space-y-1.5 bg-slate-50 border border-slate-200 rounded-xl p-3">
              <div className="flex items-center justify-between text-xs text-slate-700 font-medium">
                <span>{progressText}</span>
                <span className="font-mono-tabular">
                  {progressDone} / {progressTotal}
                </span>
              </div>
              <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                <div
                  className="h-full bg-indigo-600 transition-all duration-300"
                  style={{
                    width: `${
                      progressTotal > 0
                        ? Math.round((progressDone / progressTotal) * 100)
                        : 0
                    }%`,
                  }}
                />
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2.5 text-xs text-red-800 flex items-start gap-2">
              <XCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Results */}
          {slots.length > 0 && (
            <div className="space-y-3 pt-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold">
                  <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 font-mono-tabular">
                    Sesuai: {summary.match}
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 font-mono-tabular">
                    Selisih: {summary.diff}
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-blue-100 text-blue-900 font-mono-tabular">
                    Kosong DA: {summary.missingDa}
                  </span>
                  {summary.missingEsb > 0 && (
                    <span className="px-2 py-0.5 rounded-md bg-slate-200 text-slate-800 font-mono-tabular">
                      ESB Belum Ada: {summary.missingEsb}
                    </span>
                  )}
                  {summary.err > 0 && (
                    <span className="px-2 py-0.5 rounded-md bg-red-100 text-red-800 font-mono-tabular">
                      Error: {summary.err}
                    </span>
                  )}
                </div>

                {actionableSlots.length > 0 && !confirmBulk && (
                  <button
                    type="button"
                    disabled={applyingKey !== null}
                    onClick={() => setConfirmBulk(true)}
                    className="min-h-[34px] px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-400 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Replace className="w-3.5 h-3.5" />
                    <span>
                      Ganti Semua ({actionableSlots.length} slot)
                    </span>
                  </button>
                )}
              </div>

              {confirmBulk && (
                <div className="rounded-xl bg-amber-50 border border-amber-300 p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
                  <span>
                    Timpa <strong>{actionableSlots.length} kolom</strong> di tab{' '}
                    <strong>{soldItem.sheetName || 'Sold - Item'}</strong> dengan
                    hasil hitung ulang ESB?
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setConfirmBulk(false)}
                      disabled={applyingKey === 'BULK'}
                      className="px-3 py-1.5 rounded-lg bg-white border border-amber-300 font-semibold"
                    >
                      Batal
                    </button>
                    <button
                      type="button"
                      onClick={handleApplyBulk}
                      disabled={applyingKey === 'BULK'}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold inline-flex items-center gap-1.5"
                    >
                      {applyingKey === 'BULK' && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      )}
                      <span>Ya, Ganti Semua</span>
                    </button>
                  </div>
                </div>
              )}

              <div className="space-y-2">
                {slots.map((slot) => {
                  const isOpen = openDiffKey === slot.key;
                  const canReplace =
                    !slot.applied &&
                    slot.esbValues.length > 0 &&
                    (slot.status === 'DIFF' || slot.status === 'MISSING_DA');
                  const shownDiffs = onlyDiffItems
                    ? slot.diffs.filter((d) => d.status !== 'MATCH')
                    : slot.diffs;

                  const badgeCls =
                    slot.status === 'MATCH'
                      ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                      : slot.status === 'DIFF'
                        ? 'bg-amber-100 text-amber-900 border-amber-200'
                        : slot.status === 'MISSING_DA'
                          ? 'bg-blue-100 text-blue-900 border-blue-200'
                          : slot.status === 'MISSING_ESB'
                            ? 'bg-slate-100 text-slate-700 border-slate-300'
                            : 'bg-red-100 text-red-800 border-red-200';

                  const badgeLabel = slot.applied
                    ? 'Sudah Diganti'
                    : slot.ignored
                      ? 'Diabaikan'
                      : slot.status === 'MATCH'
                        ? 'Sesuai'
                        : slot.status === 'DIFF'
                          ? `Selisih (${slot.diffCount + slot.missingDaCount})`
                          : slot.status === 'MISSING_DA'
                            ? 'Kosong di DA'
                            : slot.status === 'MISSING_ESB'
                              ? 'ESB Belum Ada'
                              : 'Error';

                  return (
                    <div
                      key={slot.key}
                      className="border border-slate-200 rounded-xl overflow-hidden bg-white"
                    >
                      <div className="px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70">
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <span className="font-mono-tabular text-xs font-bold text-slate-900">
                            Tgl {slot.day}
                          </span>
                          <span
                            className={`text-[11px] font-bold px-1.5 py-0.5 rounded ${
                              slot.tipe === 'OFFLINE'
                                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                : 'bg-blue-50 text-blue-800 border border-blue-200'
                            }`}
                          >
                            {slot.tipe}
                          </span>
                          <span className="text-[11px] font-mono-tabular text-slate-500">
                            Kol {slot.colLetter}
                          </span>
                          <span
                            className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border inline-flex items-center gap-1 ${badgeCls}`}
                          >
                            {slot.status === 'MATCH' ? (
                              <CheckCircle2 className="w-3 h-3" />
                            ) : slot.status === 'DIFF' ? (
                              <AlertTriangle className="w-3 h-3" />
                            ) : null}
                            <span>{badgeLabel}</span>
                          </span>
                          <span className="text-xs text-slate-600 truncate max-w-[340px]">
                            {slot.message}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {slot.diffs.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setOpenDiffKey(isOpen ? null : slot.key)
                              }
                              className="min-h-[32px] px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-700"
                            >
                              {isOpen ? 'Tutup Detail' : 'Lihat Perbandingan'}
                            </button>
                          )}
                          {canReplace && !slot.ignored && (
                            <>
                              <button
                                type="button"
                                disabled={applyingKey !== null}
                                onClick={() => setConfirmReplaceKey(slot.key)}
                                className="min-h-[32px] px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1"
                              >
                                <Replace className="w-3 h-3" />
                                <span>Ganti</span>
                              </button>
                              <button
                                type="button"
                                disabled={applyingKey !== null}
                                onClick={() =>
                                  setSlots((prev) =>
                                    prev.map((s) =>
                                      s.key === slot.key
                                        ? { ...s, ignored: true }
                                        : s
                                    )
                                  )
                                }
                                className="min-h-[32px] px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-600"
                              >
                                Abaikan
                              </button>
                            </>
                          )}
                          {slot.ignored && (
                            <button
                              type="button"
                              onClick={() =>
                                setSlots((prev) =>
                                  prev.map((s) =>
                                    s.key === slot.key
                                      ? { ...s, ignored: false }
                                      : s
                                  )
                                )
                              }
                              className="min-h-[32px] px-2.5 py-1 rounded-lg bg-white border border-slate-300 text-xs font-semibold text-slate-600"
                            >
                              Batalkan Abaikan
                            </button>
                          )}
                        </div>
                      </div>

                      {confirmReplaceKey === slot.key && (
                        <div className="px-3 py-2 bg-amber-50 border-t border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
                          <span>
                            Ganti kolom <strong>{slot.colLetter}</strong> (Tgl{' '}
                            {slot.day} {slot.tipe}) dengan{' '}
                            <strong>{slot.esbValues.length} baris</strong> hasil
                            ESB?
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setConfirmReplaceKey(null)}
                              disabled={applyingKey === slot.key}
                              className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 font-semibold"
                            >
                              Tidak
                            </button>
                            <button
                              type="button"
                              onClick={() => handleApplySingle(slot)}
                              disabled={applyingKey === slot.key}
                              className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold inline-flex items-center gap-1"
                            >
                              {applyingKey === slot.key ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Check className="w-3 h-3" />
                              )}
                              <span>Ya, Ganti di DA</span>
                            </button>
                          </div>
                        </div>
                      )}

                      {isOpen && slot.diffs.length > 0 && (
                        <div className="p-3 border-t border-slate-200 space-y-2">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="text-slate-600">
                              Sumber: <strong>{slot.esbFileName}</strong> ·{' '}
                              Menampilkan {shownDiffs.length} dari{' '}
                              {slot.diffs.length} baris
                            </span>
                            <label className="inline-flex items-center gap-1.5 cursor-pointer font-medium text-slate-700">
                              <input
                                type="checkbox"
                                checked={onlyDiffItems}
                                onChange={(e) =>
                                  setOnlyDiffItems(e.target.checked)
                                }
                                className="accent-indigo-600"
                              />
                              <span>Hanya yang beda / kosong</span>
                            </label>
                          </div>

                          {shownDiffs.length === 0 ? (
                            <div className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-center font-medium">
                              Semua item pada kolom ini sudah sesuai dengan hasil
                              ESB.
                            </div>
                          ) : (
                            <div className="overflow-x-auto max-h-80 border border-slate-200 rounded-lg">
                              <table className="w-full text-xs border-collapse">
                                <thead className="bg-slate-100 text-slate-700 sticky top-0">
                                  <tr>
                                    <th className="px-2.5 py-2 text-left border-b border-slate-200">
                                      Brs
                                    </th>
                                    <th className="px-2.5 py-2 text-left border-b border-slate-200">
                                      Item
                                    </th>
                                    <th className="px-2.5 py-2 text-right border-b border-slate-200">
                                      Di Sheet DA
                                    </th>
                                    <th className="px-2.5 py-2 text-right border-b border-slate-200">
                                      Hitung Ulang ESB
                                    </th>
                                    <th className="px-2.5 py-2 text-right border-b border-slate-200">
                                      Selisih
                                    </th>
                                    <th className="px-2.5 py-2 text-center border-b border-slate-200">
                                      Status
                                    </th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 font-mono-tabular">
                                  {shownDiffs.map((d) => (
                                    <tr
                                      key={d.row}
                                      className={
                                        d.status === 'DIFF'
                                          ? 'bg-amber-50/60'
                                          : d.status === 'MISSING_DA'
                                            ? 'bg-blue-50/60'
                                            : d.status === 'ONLY_DA'
                                              ? 'bg-red-50/50'
                                              : ''
                                      }
                                    >
                                      <td className="px-2.5 py-1.5 text-slate-500">
                                        {d.row}
                                      </td>
                                      <td className="px-2.5 py-1.5 font-sans font-medium text-slate-900">
                                        {d.itemName}
                                      </td>
                                      <td className="px-2.5 py-1.5 text-right text-slate-800">
                                        {fmtNum(d.daValue, d.daRaw)}
                                      </td>
                                      <td className="px-2.5 py-1.5 text-right font-bold text-slate-900">
                                        {fmtNum(d.esbValue, d.esbRaw)}
                                      </td>
                                      <td
                                        className={`px-2.5 py-1.5 text-right font-bold ${
                                          d.diff === null || d.diff === 0
                                            ? 'text-slate-400'
                                            : d.diff > 0
                                              ? 'text-amber-800'
                                              : 'text-red-700'
                                        }`}
                                      >
                                        {d.diff === null
                                          ? '-'
                                          : d.diff > 0
                                            ? `+${fmtNum(d.diff, '')}`
                                            : fmtNum(d.diff, '')}
                                      </td>
                                      <td className="px-2.5 py-1.5 text-center font-sans">
                                        {d.status === 'MATCH' ? (
                                          <span className="text-[11px] font-semibold text-emerald-700">
                                            Sesuai
                                          </span>
                                        ) : d.status === 'MISSING_DA' ? (
                                          <span className="text-[11px] font-semibold text-blue-700">
                                            Kosong DA
                                          </span>
                                        ) : d.status === 'ONLY_DA' ? (
                                          <span className="text-[11px] font-semibold text-red-700">
                                            Hanya di DA
                                          </span>
                                        ) : (
                                          <span className="text-[11px] font-semibold text-amber-800">
                                            Selisih
                                          </span>
                                        )}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
