import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardPaste,
  ExternalLink,
  Highlighter,
  Lock,
  RefreshCw,
  Rocket,
  Search,
  Unlock,
  X,
} from 'lucide-react';
import type {
  ArfiAppOptions,
  ArfiLockAction,
  ArfiRunResult,
  ArfiStoreOption,
  ArfiTabKey,
  ArfiTargetMode,
  ArfiTargetSheet,
} from '../types/arfi';
import type { MasterFindingDropdowns, RootFolderConfig } from '../types/mcu';
import {
  DEFAULT_ARFI_DATA_SHEETS,
  getArfiAppOptions,
  getArfiQuickAdjustDropdowns,
  runArfiAutoHighlight,
  runArfiAutoLock,
  runArfiAutoRecap,
  runArfiAutoUpdateStatus,
  runArfiQuickAdjust,
} from '../services/arfiEngineService';
import { QUICK_ADJUST_DEFAULTS } from '../services/arfiService';
import { SearchableCombo } from './SearchableCombo';

interface ArfiViewProps {
  isActive: boolean;
  token: string | null;
  userEmail: string;
  folderConfig: RootFolderConfig;
  onAuthError: (err: unknown) => boolean;
}

const TARGET_MODE_OPTIONS: Array<{
  value: ArfiTargetMode;
  title: string;
  desc: string;
}> = [
  {
    value: 'ALL',
    title: 'Semua',
    desc: 'Variance usage, penyusutan, dan kitchen supplies',
  },
  {
    value: 'BOTH',
    title: 'Penyusutan dan variance usage',
    desc: 'Periksa keduanya sekaligus',
  },
  {
    value: 'PENYUSUTAN',
    title: 'Penyusutan',
    desc: 'Sheet Penyusutan',
  },
  {
    value: 'VARIANCE',
    title: 'Variance usage',
    desc: 'Sheet Variance - Usage',
  },
  {
    value: 'KITCHEN',
    title: 'Kitchen Supplies - SO',
    desc: 'Sheet Kitchen Supplies - SO (usage minus)',
  },
];

export function ArfiView({
  isActive,
  token,
  userEmail,
  folderConfig,
  onAuthError,
}: ArfiViewProps) {
  const [activeTab, setActiveTab] = useState<ArfiTabKey>('RECAP');
  const [loading, setLoading] = useState(false);
  const [options, setOptions] = useState<ArfiAppOptions | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedYear, setSelectedYear] = useState('');
  const [selectedMonth, setSelectedMonth] = useState(0);

  const [targetMode, setTargetMode] = useState<ArfiTargetMode>('ALL');
  const [targetSheet, setTargetSheet] = useState<ArfiTargetSheet>('AUTO');
  const [lockAction, setLockAction] = useState<ArfiLockAction>('LOCK');
  const [startDay, setStartDay] = useState(1);
  const [endDay, setEndDay] = useState(31);

  const [searchStore, setSearchStore] = useState('');
  const [selectedStoreNames, setSelectedStoreNames] = useState<Set<string>>(
    () => new Set()
  );
  const [selectedSheetNames, setSelectedSheetNames] = useState<Set<string>>(
    () => new Set()
  );

  // Quick Adjust state
  const [qaDropdowns, setQaDropdowns] = useState<MasterFindingDropdowns>(
    QUICK_ADJUST_DEFAULTS
  );
  const [adjStore, setAdjStore] = useState('');
  const [adjDataDate, setAdjDataDate] = useState('');
  const [adjDateConfirm, setAdjDateConfirm] = useState(() =>
    String(new Date().getDate())
  );
  const [adjFindingSheet, setAdjFindingSheet] = useState(
    'Process - Management'
  );
  const [adjKlasifikasi, setAdjKlasifikasi] = useState('');
  const [adjItem, setAdjItem] = useState('');
  const [adjStatus, setAdjStatus] = useState('Clear');
  const [adjFollowUp, setAdjFollowUp] = useState('Adjusment');
  const [adjTargetSheet, setAdjTargetSheet] =
    useState<ArfiTargetSheet>('AUTO');
  const [adjManualEvidenceUrl, setAdjManualEvidenceUrl] = useState('');
  const [adjImageBase64, setAdjImageBase64] = useState('');
  const [adjMarkStore, setAdjMarkStore] = useState(false);

  // Run / progress / result dialog
  const [running, setRunning] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [progressPct, setProgressPct] = useState(0);
  const [lastResult, setLastResult] = useState<ArfiRunResult | null>(null);
  const [showBanner, setShowBanner] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);

  const reqIdRef = useRef(0);
  const hasLoadedInitialRef = useRef(false);

  const loadOptions = useCallback(
    async (year = '', month = 0) => {
      if (!token) return;
      const id = ++reqIdRef.current;
      setLoading(true);
      setErrorMsg(null);
      setShowBanner(false);
      try {
        const res = await getArfiAppOptions(token, folderConfig, year, month);
        if (id !== reqIdRef.current) return;
        setOptions(res);
        setSelectedYear(res.selectedYear);
        setSelectedMonth(res.selectedMonth);
        setSelectedStoreNames(new Set());

        const availSheets =
          res.availableSheets.length > 0
            ? res.availableSheets
            : DEFAULT_ARFI_DATA_SHEETS;
        setSelectedSheetNames((prev) => {
          const next = new Set<string>();
          for (const s of availSheets) {
            if (prev.has(s)) next.add(s);
          }
          return next;
        });

        const dim = new Date(
          Number(res.selectedYear),
          Number(res.selectedMonth),
          0
        ).getDate();
        const now = new Date();
        const isCurrent =
          Number(res.selectedYear) === now.getFullYear() &&
          Number(res.selectedMonth) === now.getMonth() + 1;
        if (isCurrent) {
          const yday = Math.max(1, now.getDate() - 1);
          setStartDay(yday);
          setEndDay(yday);
        } else {
          setStartDay(1);
          setEndDay(dim);
        }

        // Load Quick Adjust dropdowns from Master Finding
        if (res.findingFileId) {
          try {
            const meta = await getArfiQuickAdjustDropdowns(
              res.findingFileId,
              token
            );
            if (id !== reqIdRef.current) return;
            setQaDropdowns(meta);
            setAdjFindingSheet((cur) =>
              meta.findingSheetList.includes(cur)
                ? cur
                : meta.findingSheetList.includes('Process - Management')
                  ? 'Process - Management'
                  : meta.findingSheetList[0] || cur
            );
            setAdjKlasifikasi((cur) => {
              if (cur && meta.klasifikasiList.includes(cur)) return cur;
              const uom = meta.klasifikasiList.find((v) =>
                v.toLowerCase().includes('uom')
              );
              return uom || meta.klasifikasiList[0] || '';
            });
            setAdjFollowUp((cur) =>
              meta.followUpList.includes(cur)
                ? cur
                : meta.followUpList.includes('Adjusment')
                  ? 'Adjusment'
                  : meta.followUpList[0] || 'Adjusment'
            );
          } catch {
            // keep default dropdowns
          }
        } else {
          setQaDropdowns(QUICK_ADJUST_DEFAULTS);
        }
      } catch (err) {
        if (id !== reqIdRef.current) return;
        if (!onAuthError(err)) {
          setErrorMsg(
            err instanceof Error ? err.message : 'Gagal memuat data ARFI.'
          );
        }
      } finally {
        if (id === reqIdRef.current) {
          setLoading(false);
        }
      }
    },
    [token, folderConfig, onAuthError]
  );

  // Lazy-load on first visit to ARFI sub-app (or when folderConfig changes after load)
  useEffect(() => {
    if (isActive && token && !hasLoadedInitialRef.current) {
      hasLoadedInitialRef.current = true;
      void loadOptions();
    }
  }, [isActive, token, loadOptions]);

  const prevConfigRef = useRef(folderConfig);
  useEffect(() => {
    if (prevConfigRef.current !== folderConfig) {
      prevConfigRef.current = folderConfig;
      if (hasLoadedInitialRef.current && token) {
        void loadOptions();
      }
    }
  }, [folderConfig, token, loadOptions]);

  // Global clipboard paste handler strictly gated to active ARFI Quick Adjust tab
  useEffect(() => {
    if (!isActive || activeTab !== 'ADJUST') return;
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.includes('image')) {
          const file = items[i].getAsFile();
          if (!file) continue;
          const reader = new FileReader();
          reader.onload = (ev) => {
            if (typeof ev.target?.result === 'string') {
              setAdjImageBase64(ev.target.result);
            }
          };
          reader.readAsDataURL(file);
          e.preventDefault();
          break;
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [isActive, activeTab]);

  const allStores = useMemo(() => options?.stores || [], [options]);
  const availableSheets = useMemo(
    () =>
      options?.availableSheets?.length
        ? options.availableSheets
        : DEFAULT_ARFI_DATA_SHEETS,
    [options]
  );

  const daysInMonth = useMemo(() => {
    const y = Number(selectedYear) || new Date().getFullYear();
    const m = Number(selectedMonth) || new Date().getMonth() + 1;
    return new Date(y, m, 0).getDate();
  }, [selectedYear, selectedMonth]);

  const isCurrentPeriod = useMemo(() => {
    const now = new Date();
    return (
      Number(selectedYear) === now.getFullYear() &&
      Number(selectedMonth) === now.getMonth() + 1
    );
  }, [selectedYear, selectedMonth]);

  const filteredStores = useMemo(() => {
    const q = searchStore.trim().toUpperCase();
    if (!q) return allStores;
    return allStores.filter((s) => s.name.toUpperCase().includes(q));
  }, [allStores, searchStore]);

  const r1Count = useMemo(
    () => allStores.filter((s) => s.region === 'REGION 1').length,
    [allStores]
  );
  const r2Count = useMemo(
    () => allStores.filter((s) => s.region === 'REGION 2').length,
    [allStores]
  );
  const hasRegions = r1Count > 0 || r2Count > 0;

  const selectedStoreObjects = useMemo<ArfiStoreOption[]>(
    () => allStores.filter((s) => selectedStoreNames.has(s.name)),
    [allStores, selectedStoreNames]
  );

  const monthNameClean = useMemo(
    () =>
      options?.months.find((m) => m.value === selectedMonth)?.name || '',
    [options, selectedMonth]
  );

  const adjStoreMatch = useMemo(() => {
    const q = adjStore.trim().toUpperCase();
    if (!q) return null;
    const compactQ = q.replace(/\s+/g, '');
    return (
      allStores.find(
        (s) =>
          s.name.toUpperCase() === q ||
          s.name.toUpperCase().replace(/\s+/g, '') === compactQ
      ) || null
    );
  }, [allStores, adjStore]);

  const activeNotice = useMemo(() => {
    if (!options) return '';
    return activeTab === 'RECAP' ||
      activeTab === 'STATUS' ||
      activeTab === 'ADJUST'
      ? options.warning
      : options.dataWarning;
  }, [options, activeTab]);

  const toggleStore = (name: string) => {
    setSelectedStoreNames((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const selectStoresByFilter = (mode: 'ALL' | 'REGION 1' | 'REGION 2' | 'NONE') => {
    if (mode === 'NONE') {
      setSelectedStoreNames(new Set());
      return;
    }
    const next = new Set<string>();
    for (const s of allStores) {
      if (mode === 'ALL' || s.region === mode) next.add(s.name);
    }
    setSelectedStoreNames(next);
  };

  const toggleLockSheet = (name: string) => {
    setSelectedSheetNames((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const setAllLockSheets = (checked: boolean) => {
    setSelectedSheetNames(checked ? new Set(availableSheets) : new Set());
  };

  const validateDateRange = (): boolean => {
    if (selectedStoreObjects.length === 0) {
      setErrorMsg('Pilih minimal 1 store terlebih dahulu.');
      return false;
    }
    if (
      !Number.isFinite(startDay) ||
      !Number.isFinite(endDay) ||
      startDay < 1 ||
      endDay > daysInMonth ||
      startDay > endDay
    ) {
      setErrorMsg(
        `Rentang tanggal tidak valid. Bulan ini memiliki ${daysInMonth} hari.`
      );
      return false;
    }
    return true;
  };

  const handleRunMain = async () => {
    if (!token || !options) return;
    setErrorMsg(null);
    setShowBanner(false);

    if (activeTab === 'LOCK' && selectedSheetNames.size === 0) {
      setErrorMsg('Pilih minimal 1 sheet Data Analysis.');
      return;
    }
    if (!validateDateRange()) return;

    setRunning(true);
    setProgressPct(5);
    setProgressText(`Menyiapkan ${selectedStoreObjects.length} store...`);

    const onProgress = (text: string, done: number, total: number) => {
      setProgressText(text);
      const pct = total > 0 ? Math.min(95, Math.round((done / total) * 90) + 5) : 50;
      setProgressPct(pct);
    };

    try {
      let result: ArfiRunResult;
      if (activeTab === 'RECAP') {
        result = await runArfiAutoRecap({
          token,
          findingFileId: options.findingFileId,
          findingFileName: options.findingFileName,
          year: selectedYear,
          month: selectedMonth,
          startDay,
          endDay,
          selectedStores: selectedStoreObjects,
          targetMode,
          targetSheet,
          onProgress,
        });
      } else if (activeTab === 'FINDING') {
        result = await runArfiAutoHighlight({
          token,
          year: selectedYear,
          month: selectedMonth,
          startDay,
          endDay,
          selectedStores: selectedStoreObjects,
          targetMode,
          onProgress,
        });
      } else if (activeTab === 'STATUS') {
        result = await runArfiAutoUpdateStatus({
          token,
          findingFileId: options.findingFileId,
          findingFileName: options.findingFileName,
          year: selectedYear,
          month: selectedMonth,
          startDay,
          endDay,
          selectedStores: selectedStoreObjects,
          targetMode,
          onProgress,
        });
      } else {
        result = await runArfiAutoLock({
          token,
          userEmail,
          year: selectedYear,
          month: selectedMonth,
          startDay,
          endDay,
          selectedStores: selectedStoreObjects,
          selectedSheets: Array.from(selectedSheetNames),
          lockAction,
          onProgress,
        });
      }

      setProgressPct(100);
      setLastResult(result);
      setShowBanner(true);
      setDialogOpen(true);
    } catch (err) {
      if (!onAuthError(err)) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setRunning(false);
    }
  };

  const handleSubmitQuickAdjust = async () => {
    if (!token || !options) return;
    setErrorMsg(null);
    setShowBanner(false);

    const dataDateNum = parseInt(adjDataDate, 10);
    const dateConfirmNum = parseInt(adjDateConfirm, 10) || new Date().getDate();
    if (!adjStore.trim()) {
      setErrorMsg('Nama Store wajib diisi.');
      return;
    }
    if (isNaN(dataDateNum) || dataDateNum < 1 || dataDateNum > daysInMonth) {
      setErrorMsg(`Data Date harus antara 1 s.d. ${daysInMonth}.`);
      return;
    }
    if (!adjFindingSheet.trim()) {
      setErrorMsg('Finding Sheet wajib diisi.');
      return;
    }
    if (!adjKlasifikasi.trim()) {
      setErrorMsg('Klasifikasi wajib dipilih.');
      return;
    }
    if (!adjItem.trim()) {
      setErrorMsg('Nama Item wajib diisi.');
      return;
    }

    setRunning(true);
    setProgressPct(35);
    setProgressText('Mengunggah evidence & menulis ke Master Finding...');
    try {
      const res = await runArfiQuickAdjust({
        token,
        findingFileId: options.findingFileId,
        findingFileName: options.findingFileName,
        year: selectedYear,
        month: selectedMonth,
        storeName: adjStore,
        stores: allStores,
        dataDate: dataDateNum,
        dateConfirm: dateConfirmNum,
        findingSheet: adjFindingSheet,
        klasifikasi: adjKlasifikasi,
        item: adjItem,
        status: adjStatus,
        followUp: adjFollowUp,
        targetSheet: adjTargetSheet,
        imageBase64: adjImageBase64,
        manualEvidenceUrl: adjManualEvidenceUrl,
        autoMarkStoreSheet: adjMarkStore,
      });
      setAdjImageBase64('');
      setAdjManualEvidenceUrl('');
      setAdjItem('');
      setProgressPct(100);
      setLastResult(res);
      setShowBanner(true);
      setDialogOpen(true);
    } catch (err) {
      if (!onAuthError(err)) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setRunning(false);
    }
  };

  const noRegionSelectedCount = useMemo(() => {
    if (activeTab !== 'RECAP' || targetSheet !== 'AUTO') return 0;
    return selectedStoreObjects.filter((s) => !s.region).length;
  }, [activeTab, targetSheet, selectedStoreObjects]);

  const runBtnDisabled =
    running ||
    loading ||
    selectedStoreObjects.length === 0 ||
    (activeTab === 'LOCK' && selectedSheetNames.size === 0) ||
    ((activeTab === 'RECAP' || activeTab === 'STATUS') &&
      !options?.findingFileId);

  const runBtnLabel =
    activeTab === 'FINDING'
      ? 'Highlight temuan'
      : activeTab === 'STATUS'
        ? 'Update status'
        : activeTab === 'LOCK'
          ? lockAction === 'LOCK'
            ? 'Kunci sheet'
            : 'Buka kunci'
          : 'Tulis finding';

  const runBtnClass =
    activeTab === 'FINDING'
      ? 'bg-red-600 hover:bg-red-700'
      : activeTab === 'STATUS'
        ? 'bg-emerald-600 hover:bg-emerald-700'
        : activeTab === 'LOCK'
          ? lockAction === 'LOCK'
            ? 'bg-indigo-600 hover:bg-indigo-700'
            : 'bg-teal-600 hover:bg-teal-700'
          : 'bg-blue-600 hover:bg-blue-700';

  const bannerSummary = useMemo(() => {
    if (!lastResult) return '';
    if (lastResult.mode === 'ADJUST') {
      return `Finding adjust tersimpan ke ${lastResult.region} baris ${lastResult.row} (${lastResult.store} — ${lastResult.item})`;
    }
    if (lastResult.mode === 'STATUS') {
      return lastResult.totalChanged > 0
        ? `${lastResult.totalChanged} status diperbarui (${lastResult.month} ${lastResult.year})`
        : `Pemeriksaan selesai, tidak ada status yang berubah (${lastResult.month} ${lastResult.year})`;
    }
    if (lastResult.mode === 'FINDING') {
      return lastResult.totalCells > 0
        ? `${lastResult.totalCells} sel temuan di-highlight #ea4335 (${lastResult.month} ${lastResult.year})`
        : `Pemindaian selesai, tidak ada temuan untuk di-highlight (${lastResult.month} ${lastResult.year})`;
    }
    if (lastResult.mode === 'LOCK') {
      const verb = lastResult.lockAction === 'LOCK' ? 'dikunci' : 'dibuka kuncinya';
      return lastResult.rangesAffected > 0
        ? `${lastResult.rangesAffected} rentang tanggal berhasil ${verb} (${lastResult.month} ${lastResult.year})`
        : `Selesai, tidak ada rentang kunci ARFI yang ${lastResult.lockAction === 'LOCK' ? 'ditambahkan' : 'ditemukan untuk dibuka'}`;
    }
    const total = lastResult.region1Added + lastResult.region2Added;
    return total > 0
      ? `${total} temuan baru ditulis (${lastResult.month} ${lastResult.year})`
      : `Pemindaian selesai, tidak ada temuan baru (${lastResult.month} ${lastResult.year})`;
  }, [lastResult]);

  const stepNums =
    activeTab === 'FINDING' || activeTab === 'STATUS'
      ? { period: 1, mode: 2, date: 3, store: 4 }
      : { period: 1, mode: 2, mid: 3, date: 4, store: 5 };

  return (
    <div className="space-y-4 pb-24">
      {/* ARFI Sub-App Banner & 5 Tabs */}
      <section className="rounded-2xl bg-[#0b1220] text-white border border-slate-800 p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg sm:text-xl font-bold tracking-tight flex items-center gap-2">
              <span className="font-mono text-cyan-400">&gt;_</span>
              <span>ARFI</span>
            </h1>
            <p className="text-xs text-cyan-200/80 mt-0.5 font-mono">
              Automatically Recap Findings Identification
            </p>
          </div>

          <div className="flex items-center gap-2 text-xs">
            {options?.findingFileName && (
              <a
                href={`https://docs.google.com/spreadsheets/d/${encodeURIComponent(options.findingFileId)}/edit`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 font-medium"
              >
                <span className="truncate max-w-[200px]">
                  {options.findingFileName}
                </span>
                <ExternalLink className="w-3.5 h-3.5 shrink-0" />
              </a>
            )}
            <button
              type="button"
              disabled={loading || running}
              onClick={() => void loadOptions(selectedYear, selectedMonth)}
              className="min-h-[34px] px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
              />
              <span>Muat Ulang</span>
            </button>
          </div>
        </div>

        <div
          role="tablist"
          aria-label="Menu ARFI"
          className="flex overflow-x-auto gap-1.5 p-1 rounded-xl bg-slate-900/90 border border-slate-800"
        >
          {(
            [
              ['RECAP', '1. Auto Recap'],
              ['FINDING', '2. Auto Highlight'],
              ['STATUS', '3. Auto Update Status'],
              ['LOCK', '4. Auto Lock'],
              ['ADJUST', '5. Quick Adjust'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={activeTab === key}
              disabled={running}
              onClick={() => {
                setActiveTab(key);
                setShowBanner(false);
                setErrorMsg(null);
              }}
              className={`min-h-[38px] flex-1 min-w-fit px-3.5 py-2 rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                activeTab === key
                  ? 'bg-cyan-400 text-slate-950 shadow-xs'
                  : 'text-slate-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      {/* Main 2-column layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* LEFT SIDEBAR */}
        <aside className="lg:col-span-4 space-y-3 lg:sticky lg:top-[72px]">
          {/* Step 1: Periode */}
          <section className="bg-white border border-slate-200 border-t-[3px] border-t-blue-600 rounded-2xl p-4 shadow-xs space-y-3">
            <div className="flex items-center gap-2.5">
              <span className="w-7 h-7 rounded-lg bg-blue-600 text-white font-mono font-bold text-xs grid place-items-center shrink-0">
                {stepNums.period}
              </span>
              <div>
                <h2 className="text-sm font-bold text-slate-900">Periode</h2>
                <p className="text-[11px] text-slate-500">
                  Pilih tahun dan bulan
                </p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label
                  htmlFor="arfiYear"
                  className="block text-xs font-semibold text-slate-600 mb-1"
                >
                  Tahun
                </label>
                <select
                  id="arfiYear"
                  value={selectedYear}
                  disabled={loading || running}
                  onChange={(e) =>
                    void loadOptions(e.target.value, selectedMonth)
                  }
                  className="w-full min-h-[40px] px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-sm font-semibold outline-none focus:border-blue-500"
                >
                  {(options?.years || []).map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="arfiMonth"
                  className="block text-xs font-semibold text-slate-600 mb-1"
                >
                  Bulan
                </label>
                <select
                  id="arfiMonth"
                  value={selectedMonth}
                  disabled={loading || running}
                  onChange={(e) =>
                    void loadOptions(selectedYear, Number(e.target.value))
                  }
                  className="w-full min-h-[40px] px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-sm font-semibold outline-none focus:border-blue-500"
                >
                  {(options?.months || []).map((m) => {
                    let suffix = '';
                    if (!m.hasData && !m.hasFinding) suffix = ' (belum ada)';
                    else if (!m.hasData) suffix = ' (data kosong)';
                    else if (!m.hasFinding) suffix = ' (Finding kosong)';
                    return (
                      <option key={m.value} value={m.value}>
                        {m.name}
                        {suffix}
                      </option>
                    );
                  })}
                </select>
              </div>
            </div>
          </section>

          {/* Step 2: Mode / Lock Sheets / Quick Adjust Guide */}
          {(activeTab === 'RECAP' ||
            activeTab === 'FINDING' ||
            activeTab === 'STATUS') && (
            <section className="bg-white border border-slate-200 border-t-[3px] border-t-cyan-600 rounded-2xl p-4 shadow-xs space-y-2.5">
              <div className="flex items-center gap-2.5">
                <span className="w-7 h-7 rounded-lg bg-cyan-600 text-white font-mono font-bold text-xs grid place-items-center shrink-0">
                  {stepNums.mode}
                </span>
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    Yang diperiksa
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Pilih jenis analisis
                  </p>
                </div>
              </div>
              <div className="space-y-1.5">
                {TARGET_MODE_OPTIONS.map((opt) => {
                  const active = targetMode === opt.value;
                  return (
                    <label
                      key={opt.value}
                      className={`flex items-start gap-2.5 p-2.5 rounded-xl border cursor-pointer transition-colors ${
                        active
                          ? 'bg-cyan-50 border-cyan-500'
                          : 'bg-slate-50/70 border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <input
                        type="radio"
                        name="arfiTargetMode"
                        value={opt.value}
                        checked={active}
                        onChange={() => setTargetMode(opt.value)}
                        className="mt-0.5 accent-cyan-600"
                      />
                      <span className="min-w-0">
                        <span className="block text-xs font-bold text-slate-900">
                          {opt.title}
                        </span>
                        <span className="block text-[11px] text-slate-500">
                          {opt.desc}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </section>
          )}

          {activeTab === 'LOCK' && (
            <section className="bg-white border border-slate-200 border-t-[3px] border-t-cyan-600 rounded-2xl p-4 shadow-xs space-y-2.5">
              <div className="flex items-center gap-2.5">
                <span className="w-7 h-7 rounded-lg bg-cyan-600 text-white font-mono font-bold text-xs grid place-items-center shrink-0">
                  2
                </span>
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    Pilih sheet
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Sheet pada Data Analysis
                  </p>
                </div>
              </div>
              <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                {availableSheets.map((sh) => {
                  const checked = selectedSheetNames.has(sh);
                  return (
                    <label
                      key={sh}
                      className={`flex items-center gap-2.5 px-2.5 py-2 rounded-xl border cursor-pointer text-xs font-semibold transition-colors ${
                        checked
                          ? 'bg-cyan-50 border-cyan-500 text-cyan-950'
                          : 'bg-slate-50/70 border-slate-200 text-slate-700 hover:border-slate-300'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleLockSheet(sh)}
                        className="accent-cyan-600"
                      />
                      <span className="truncate">{sh}</span>
                    </label>
                  );
                })}
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setAllLockSheets(true)}
                  className="px-3 py-1 rounded-full bg-cyan-50 text-cyan-700 text-[11px] font-bold hover:bg-cyan-100"
                >
                  Pilih semua
                </button>
                <button
                  type="button"
                  onClick={() => setAllLockSheets(false)}
                  className="px-3 py-1 rounded-full bg-slate-100 text-slate-700 text-[11px] font-bold hover:bg-slate-200"
                >
                  Kosongkan
                </button>
              </div>
            </section>
          )}

          {activeTab === 'ADJUST' && (
            <section className="bg-white border border-slate-200 border-t-[3px] border-t-cyan-600 rounded-2xl p-4 shadow-xs space-y-2.5">
              <div className="flex items-center gap-2.5">
                <span className="w-7 h-7 rounded-lg bg-cyan-600 text-white font-mono font-bold text-xs grid place-items-center shrink-0">
                  i
                </span>
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    Alur Cepat Adjust
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Tanpa perlu buka file Master Finding
                  </p>
                </div>
              </div>
              <ol className="list-decimal pl-5 text-xs text-slate-600 space-y-1.5 leading-relaxed">
                <li>
                  <strong className="text-slate-900">Adjust</strong> data di
                  file store &amp; ambil screenshot (<code>Win+Shift+S</code>).
                </li>
                <li>
                  Isi Store, Tanggal, &amp; Item lalu tekan{' '}
                  <strong className="text-slate-900">Ctrl + V</strong> untuk
                  menempel Evidence.
                </li>
                <li>
                  Klik{' '}
                  <strong className="text-slate-900">
                    Kirim ke Master Finding
                  </strong>{' '}
                  — otomatis masuk ke REGION 1 / 2 beserta link Evidence.
                </li>
              </ol>
            </section>
          )}

          {/* Step 3: Target Sheet (Recap only) */}
          {activeTab === 'RECAP' && (
            <section className="bg-white border border-slate-200 border-t-[3px] border-t-orange-500 rounded-2xl p-4 shadow-xs space-y-2.5">
              <div className="flex items-center gap-2.5">
                <span className="w-7 h-7 rounded-lg bg-orange-500 text-white font-mono font-bold text-xs grid place-items-center shrink-0">
                  3
                </span>
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    Tulis ke sheet
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Tujuan di file Finding
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-orange-50">
                {(
                  [
                    ['AUTO', 'Otomatis'],
                    ['REGION 1', 'Region 1'],
                    ['REGION 2', 'Region 2'],
                  ] as const
                ).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setTargetSheet(val)}
                    className={`py-2 rounded-lg text-xs font-bold transition-colors ${
                      targetSheet === val
                        ? 'bg-orange-500 text-white shadow-xs'
                        : 'text-slate-700 hover:bg-orange-100'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-slate-500">
                Otomatis mengikuti sheet STORE HANDLE.
              </p>
            </section>
          )}

          {/* Step 3: Lock / Unlock Action */}
          {activeTab === 'LOCK' && (
            <section className="bg-white border border-slate-200 border-t-[3px] border-t-orange-500 rounded-2xl p-4 shadow-xs space-y-2.5">
              <div className="flex items-center gap-2.5">
                <span className="w-7 h-7 rounded-lg bg-orange-500 text-white font-mono font-bold text-xs grid place-items-center shrink-0">
                  3
                </span>
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    Aksi kunci
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Pilih kunci atau buka kunci
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-orange-50">
                <button
                  type="button"
                  onClick={() => setLockAction('LOCK')}
                  className={`py-2 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors ${
                    lockAction === 'LOCK'
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'text-slate-700 hover:bg-orange-100'
                  }`}
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>Lock</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLockAction('UNLOCK')}
                  className={`py-2 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors ${
                    lockAction === 'UNLOCK'
                      ? 'bg-teal-600 text-white shadow-xs'
                      : 'text-slate-700 hover:bg-orange-100'
                  }`}
                >
                  <Unlock className="w-3.5 h-3.5" />
                  <span>Unlock</span>
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                {lockAction === 'LOCK'
                  ? 'Mengunci baris/kolom tanggal terpilih agar tidak bisa diedit tim store.'
                  : 'Membuka kunci ARFI pada tanggal terpilih agar tim store bisa mengedit kembali.'}
              </p>
            </section>
          )}

          {/* Date range (Tabs 1–4) */}
          {activeTab !== 'ADJUST' && (
            <section className="bg-white border border-slate-200 border-t-[3px] border-t-violet-600 rounded-2xl p-4 shadow-xs space-y-2.5">
              <div className="flex items-center gap-2.5">
                <span className="w-7 h-7 rounded-lg bg-violet-600 text-white font-mono font-bold text-xs grid place-items-center shrink-0">
                  {stepNums.date}
                </span>
                <div>
                  <h2 className="text-sm font-bold text-slate-900">Tanggal</h2>
                  <p className="text-[11px] text-slate-500">
                    {activeTab === 'LOCK'
                      ? 'Rentang tanggal yang dikunci / dibuka'
                      : 'Rentang data yang dipindai'}
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label
                    htmlFor="arfiStartDay"
                    className="block text-xs font-semibold text-slate-600 mb-1"
                  >
                    Dari
                  </label>
                  <input
                    id="arfiStartDay"
                    type="number"
                    min={1}
                    max={daysInMonth}
                    value={startDay}
                    onChange={(e) => setStartDay(Number(e.target.value))}
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-sm font-semibold outline-none focus:border-violet-500"
                  />
                </div>
                <div>
                  <label
                    htmlFor="arfiEndDay"
                    className="block text-xs font-semibold text-slate-600 mb-1"
                  >
                    Sampai
                  </label>
                  <input
                    id="arfiEndDay"
                    type="number"
                    min={1}
                    max={daysInMonth}
                    value={endDay}
                    onChange={(e) => setEndDay(Number(e.target.value))}
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-sm font-semibold outline-none focus:border-violet-500"
                  />
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={!isCurrentPeriod}
                  onClick={() => {
                    const y = Math.max(1, new Date().getDate() - 1);
                    setStartDay(y);
                    setEndDay(y);
                  }}
                  className="px-3 py-1 rounded-full bg-violet-50 text-violet-700 text-[11px] font-bold hover:bg-violet-100 disabled:opacity-40"
                >
                  Kemarin
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStartDay(1);
                    setEndDay(daysInMonth);
                  }}
                  className="px-3 py-1 rounded-full bg-violet-50 text-violet-700 text-[11px] font-bold hover:bg-violet-100"
                >
                  Seluruh bulan
                </button>
              </div>
            </section>
          )}
        </aside>

        {/* MAIN COLUMN */}
        <div className="lg:col-span-8 space-y-3">
          {showBanner && lastResult && (
            <div className="rounded-2xl bg-emerald-50 border border-emerald-300 px-4 py-3 flex flex-wrap items-center gap-3 text-emerald-900">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
              <p className="text-xs sm:text-sm font-semibold flex-1 min-w-[180px]">
                {bannerSummary}
              </p>
              <button
                type="button"
                onClick={() => setDialogOpen(true)}
                className="px-3 py-1.5 rounded-full bg-white border border-emerald-300 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
              >
                Lihat detail
              </button>
            </div>
          )}

          {activeNotice && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
              <span>{activeNotice}</span>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs sm:text-sm text-red-800 font-medium"
            >
              Gagal: {errorMsg}
            </div>
          )}

          {/* TABS 1-4: STORE SELECTOR */}
          {activeTab !== 'ADJUST' ? (
            <section className="bg-white border border-slate-200 border-t-[3px] border-t-emerald-600 rounded-2xl p-4 shadow-xs space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="w-7 h-7 rounded-lg bg-emerald-600 text-white font-mono font-bold text-xs grid place-items-center shrink-0">
                    {stepNums.store}
                  </span>
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">
                      Pilih store
                    </h2>
                    <p className="text-[11px] text-slate-500">
                      Dari file Data Analysis bulan ini
                    </p>
                  </div>
                </div>
                <div className="text-center px-3 py-1.5 rounded-xl bg-emerald-50 text-emerald-700 shrink-0">
                  <span className="block font-mono font-bold text-xl leading-none">
                    {selectedStoreObjects.length}
                  </span>
                  <span className="text-[10px] font-bold">dipilih</span>
                </div>
              </div>

              {activeTab === 'FINDING' && (
                <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-900 flex items-center gap-2">
                  <span className="w-3.5 h-3.5 rounded bg-[#ea4335] shrink-0" />
                  <span>
                    Sel temuan di file Data Analysis akan diwarnai{' '}
                    <strong>#ea4335</strong> (Variance: <strong>QTY</strong> ·
                    Penyusutan: <strong>QTY &amp; %</strong> · Kitchen SO:{' '}
                    <strong>USAGE minus</strong>).
                  </span>
                </div>
              )}

              {activeTab === 'STATUS' && (
                <div className="rounded-xl bg-cyan-50 border border-cyan-200 px-3 py-2.5 text-xs text-cyan-950 space-y-1">
                  <div className="font-bold">Auto Update Status</div>
                  <p className="text-cyan-900">
                    Membaca temuan di REGION 1 &amp; 2 yang berstatus On
                    Progress / Not Clear lalu membandingkannya dengan data
                    terbaru di Data Analysis:
                  </p>
                  <ul className="list-disc pl-5 space-y-0.5 text-cyan-900">
                    <li>
                      Masih masuk threshold: <strong>Not Clear</strong>
                    </li>
                    <li>
                      Sudah bersih &amp; belum lewat due:{' '}
                      <strong>Clear + On Time</strong>
                    </li>
                    <li>
                      Sudah bersih &amp; lewat due:{' '}
                      <strong>Clear + Over Due</strong>
                    </li>
                  </ul>
                </div>
              )}

              {activeTab === 'LOCK' && (
                <div className="rounded-xl bg-indigo-50 border border-indigo-200 px-3 py-2 text-xs text-indigo-950 flex items-start gap-2">
                  <Lock className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                  <span>
                    <strong>Auto Lock</strong> mendeteksi kolom tanggal
                    horizontal maupun baris tanggal vertikal secara otomatis.
                    Hanya <strong>{userEmail || 'akun Anda'}</strong> yang tetap
                    dapat mengedit sel terkunci.
                  </span>
                </div>
              )}

              <div className="space-y-2.5">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={searchStore}
                    onChange={(e) => setSearchStore(e.target.value)}
                    placeholder="Cari nama store..."
                    className="w-full min-h-[40px] pl-9 pr-3 py-1.5 rounded-xl border border-slate-300 bg-slate-50 text-sm outline-none focus:bg-white focus:border-emerald-500"
                  />
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => selectStoresByFilter('ALL')}
                    className="px-3 py-1.5 rounded-full border border-slate-300 bg-white hover:border-blue-500 hover:text-blue-700 text-xs font-semibold text-slate-700"
                  >
                    Pilih semua{' '}
                    <span className="ml-1 font-mono text-[11px] px-1.5 py-0.5 rounded-full bg-slate-100">
                      {allStores.length}
                    </span>
                  </button>
                  {hasRegions && (
                    <>
                      <button
                        type="button"
                        onClick={() => selectStoresByFilter('REGION 1')}
                        className="px-3 py-1.5 rounded-full border border-slate-300 bg-white hover:border-cyan-600 hover:text-cyan-700 text-xs font-semibold text-slate-700"
                      >
                        Region 1{' '}
                        <span className="ml-1 font-mono text-[11px] px-1.5 py-0.5 rounded-full bg-cyan-50 text-cyan-700">
                          {r1Count}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => selectStoresByFilter('REGION 2')}
                        className="px-3 py-1.5 rounded-full border border-slate-300 bg-white hover:border-orange-500 hover:text-orange-700 text-xs font-semibold text-slate-700"
                      >
                        Region 2{' '}
                        <span className="ml-1 font-mono text-[11px] px-1.5 py-0.5 rounded-full bg-orange-50 text-orange-700">
                          {r2Count}
                        </span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => selectStoresByFilter('NONE')}
                    className="px-3 py-1.5 rounded-full border border-slate-300 bg-white hover:border-red-500 hover:text-red-700 text-xs font-semibold text-slate-700"
                  >
                    Kosongkan
                  </button>
                </div>
              </div>

              {loading ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <div
                      key={n}
                      className="h-16 rounded-xl bg-slate-100 animate-pulse"
                    />
                  ))}
                </div>
              ) : filteredStores.length === 0 ? (
                <div className="py-10 text-center text-xs sm:text-sm text-slate-500">
                  {allStores.length
                    ? 'Tidak ada store yang cocok dengan pencarian.'
                    : activeNotice || 'Tidak ada store untuk periode ini.'}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2 max-h-[520px] overflow-y-auto pr-1">
                  {filteredStores.map((st) => {
                    const checked = selectedStoreNames.has(st.name);
                    const isR1 = st.region === 'REGION 1';
                    const isR2 = st.region === 'REGION 2';
                    const showMeta =
                      isR1 ||
                      isR2 ||
                      activeTab === 'RECAP' ||
                      activeTab === 'STATUS';

                    const activeStyle = isR1
                      ? 'border-cyan-600 bg-cyan-50/70'
                      : isR2
                        ? 'border-orange-500 bg-orange-50/70'
                        : 'border-slate-500 bg-slate-100';
                    const badgeStyle = isR1
                      ? 'bg-cyan-100 text-cyan-800'
                      : isR2
                        ? 'bg-orange-100 text-orange-800'
                        : 'bg-slate-200 text-slate-600';

                    return (
                      <button
                        key={st.id}
                        type="button"
                        title={st.fileName}
                        onClick={() => toggleStore(st.name)}
                        className={`text-left p-3 rounded-xl border transition-colors flex items-center justify-between gap-2 ${
                          checked
                            ? activeStyle
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900 truncate">
                            {st.name}
                          </div>
                          {showMeta && (
                            <span
                              className={`inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                checked ? 'bg-white text-slate-800' : badgeStyle
                              }`}
                            >
                              {isR1
                                ? 'Region 1'
                                : isR2
                                  ? 'Region 2'
                                  : 'Belum di STORE HANDLE'}
                            </span>
                          )}
                          {!st.isGoogleSheet && (
                            <span className="inline-block ml-1 mt-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                              .xlsx
                            </span>
                          )}
                        </div>
                        <span
                          className={`w-5 h-5 rounded-full border shrink-0 grid place-items-center ${
                            checked
                              ? isR1
                                ? 'bg-cyan-600 border-cyan-600 text-white'
                                : isR2
                                  ? 'bg-orange-500 border-orange-500 text-white'
                                  : 'bg-slate-700 border-slate-700 text-white'
                              : 'border-slate-300 bg-white'
                          }`}
                        >
                          {checked && <Check className="w-3 h-3" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {noRegionSelectedCount > 0 && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900">
                  {noRegionSelectedCount} store terpilih belum ada di STORE
                  HANDLE, jadi dilewati pada mode Otomatis. Pilih Region 1 atau
                  Region 2, atau tambahkan store ke STORE HANDLE.
                </div>
              )}

              {activeTab === 'RECAP' &&
                (options?.unmatchedHandle.length || 0) > 0 &&
                allStores.length > 0 && (
                  <details className="text-xs text-slate-600 pt-1">
                    <summary className="cursor-pointer font-semibold text-slate-700">
                      {options?.unmatchedHandle.length} store di STORE HANDLE
                      belum punya file Data Analysis bulan ini
                    </summary>
                    <ul className="list-disc pl-5 mt-1.5 max-h-40 overflow-y-auto space-y-0.5">
                      {options?.unmatchedHandle.map((n) => (
                        <li key={n}>{n}</li>
                      ))}
                    </ul>
                  </details>
                )}
            </section>
          ) : (
            /* TAB 5: QUICK ADJUST */
            <section className="bg-white border border-slate-200 border-t-[3px] border-t-orange-500 rounded-2xl p-4 sm:p-5 shadow-xs space-y-4">
              <div className="flex items-center gap-2.5">
                <span className="w-7 h-7 rounded-lg bg-orange-500 text-white font-mono font-bold text-xs grid place-items-center shrink-0">
                  2
                </span>
                <div>
                  <h2 className="text-sm sm:text-base font-bold text-slate-900">
                    Quick Input Finding (Adjust)
                  </h2>
                  <p className="text-xs text-slate-500">
                    Tempel screenshot (Ctrl+V) lalu kirim langsung ke Master
                    Finding
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                <div>
                  <label
                    htmlFor="arfiAdjStore"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Store
                  </label>
                  <SearchableCombo
                    id="arfiAdjStore"
                    value={adjStore}
                    options={allStores.map((s) => s.name)}
                    placeholder="Ketik atau pilih nama store (contoh: CIKARANG)"
                    onChange={setAdjStore}
                  />
                  {adjStore.trim() && (
                    <span
                      className={`inline-block mt-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                        adjStoreMatch?.region === 'REGION 1'
                          ? 'bg-cyan-100 text-cyan-800'
                          : adjStoreMatch?.region === 'REGION 2'
                            ? 'bg-orange-100 text-orange-800'
                            : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      {adjStoreMatch?.region
                        ? `Tujuan: ${adjStoreMatch.region}`
                        : 'Store belum terpetakan di STORE HANDLE (pilih tujuan manual)'}
                    </span>
                  )}
                </div>

                {!adjStoreMatch?.region && adjStore.trim() && (
                  <div>
                    <span className="block text-xs font-semibold text-slate-700 mb-1">
                      Tujuan Sheet Manual
                    </span>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(['AUTO', 'REGION 1', 'REGION 2'] as const).map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setAdjTargetSheet(r)}
                          className={`py-2 rounded-xl border text-xs font-bold ${
                            adjTargetSheet === r
                              ? 'bg-orange-500 border-orange-500 text-white'
                              : 'bg-white border-slate-300 text-slate-700'
                          }`}
                        >
                          {r === 'AUTO' ? 'Otomatis' : r}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="arfiAdjDataDate"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Data Date (Tgl Data)
                    </label>
                    <input
                      id="arfiAdjDataDate"
                      type="number"
                      min={1}
                      max={daysInMonth}
                      value={adjDataDate}
                      placeholder={`1 - ${daysInMonth}`}
                      onChange={(e) => setAdjDataDate(e.target.value)}
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm outline-none focus:border-orange-500"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="arfiAdjDateConfirm"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Date Confirm
                    </label>
                    <input
                      id="arfiAdjDateConfirm"
                      type="number"
                      min={1}
                      max={daysInMonth}
                      value={adjDateConfirm}
                      onChange={(e) => setAdjDateConfirm(e.target.value)}
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm outline-none focus:border-orange-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="arfiAdjSheet"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Finding Sheet
                    </label>
                    <SearchableCombo
                      id="arfiAdjSheet"
                      value={adjFindingSheet}
                      options={qaDropdowns.findingSheetList}
                      placeholder="Pilih Finding Sheet"
                      onChange={setAdjFindingSheet}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="arfiAdjKlas"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Klasifikasi
                    </label>
                    <SearchableCombo
                      id="arfiAdjKlas"
                      value={adjKlasifikasi}
                      options={qaDropdowns.klasifikasiList}
                      placeholder="Pilih Klasifikasi"
                      onChange={setAdjKlasifikasi}
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="arfiAdjItem"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Item
                  </label>
                  <SearchableCombo
                    id="arfiAdjItem"
                    value={adjItem}
                    options={qaDropdowns.itemList}
                    placeholder="Ketik atau pilih item (contoh: Gula Kuning (Kg))"
                    onChange={setAdjItem}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="arfiAdjStatus"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Status
                    </label>
                    <select
                      id="arfiAdjStatus"
                      value={adjStatus}
                      onChange={(e) => setAdjStatus(e.target.value)}
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm outline-none focus:border-orange-500"
                    >
                      {qaDropdowns.statusList.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="arfiAdjFollowUp"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Follow Up
                    </label>
                    <SearchableCombo
                      id="arfiAdjFollowUp"
                      value={adjFollowUp}
                      options={qaDropdowns.followUpList}
                      placeholder="Pilih Follow Up"
                      onChange={setAdjFollowUp}
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Evidence Screenshot (Langsung Ctrl + V)
                  </label>
                  {adjImageBase64 ? (
                    <div className="space-y-2">
                      <img
                        src={adjImageBase64}
                        alt="Preview Screenshot"
                        className="w-full max-h-56 object-contain rounded-xl border border-slate-200 bg-slate-50"
                      />
                      <button
                        type="button"
                        onClick={() => setAdjImageBase64('')}
                        className="px-3 py-1 rounded-full bg-red-50 text-red-700 text-xs font-bold hover:bg-red-100 inline-flex items-center gap-1"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Hapus Screenshot</span>
                      </button>
                    </div>
                  ) : (
                    <div
                      tabIndex={0}
                      className="rounded-xl border-2 border-dashed border-slate-300 hover:border-orange-400 focus:border-orange-500 bg-slate-50 hover:bg-orange-50/40 px-4 py-6 text-center cursor-pointer outline-none transition-colors"
                    >
                      <ClipboardPaste className="w-5 h-5 text-orange-500 mx-auto mb-1.5" />
                      <div className="text-xs font-bold text-slate-800">
                        Klik di sini lalu tekan Ctrl + V
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Screenshot otomatis diunggah ke folder Google Drive
                        Evidence Finding CC
                      </div>
                    </div>
                  )}
                  <input
                    type="url"
                    value={adjManualEvidenceUrl}
                    onChange={(e) => setAdjManualEvidenceUrl(e.target.value)}
                    placeholder="Atau tempel link Evidence manual (Imgur / Drive)..."
                    className="mt-2 w-full min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs outline-none focus:border-orange-500"
                  />
                </div>

                <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={adjMarkStore}
                    onChange={(e) => setAdjMarkStore(e.target.checked)}
                    className="mt-0.5 accent-orange-500"
                  />
                  <span>
                    <span className="block text-xs font-bold text-slate-900">
                      Otomatis tandai ADJUST BY CC di sheet store
                    </span>
                    <span className="block text-[11px] text-slate-500">
                      Ubah kolom Color Indicator menjadi oranye (#ff9900)
                    </span>
                  </span>
                </label>

                <button
                  type="button"
                  disabled={running || !options?.findingFileId}
                  onClick={() => void handleSubmitQuickAdjust()}
                  className="w-full min-h-[46px] rounded-xl bg-orange-600 hover:bg-orange-700 disabled:bg-slate-300 text-white font-bold text-sm inline-flex items-center justify-center gap-2 shadow-xs"
                >
                  <Rocket className="w-4 h-4" />
                  <span>
                    {running
                      ? 'Mengunggah & Menyimpan...'
                      : 'Kirim ke Master Finding'}
                  </span>
                </button>
              </div>
            </section>
          )}
        </div>
      </div>

      {/* Sticky Bottom Action Bar (Tabs 1–4) */}
      {isActive && activeTab !== 'ADJUST' && (
        <div className="fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur border-t border-slate-200 px-4 sm:px-6 py-3 shadow-lg">
          <div className="max-w-6xl mx-auto flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900 truncate">
                {activeTab === 'LOCK'
                  ? selectedStoreObjects.length === 0 &&
                    selectedSheetNames.size === 0
                    ? 'Pilih sheet & store dulu'
                    : selectedSheetNames.size === 0
                      ? `${selectedStoreObjects.length} store · Pilih minimal 1 sheet`
                      : selectedStoreObjects.length === 0
                        ? `${selectedSheetNames.size} sheet · Pilih store dulu`
                        : `${selectedStoreObjects.length} store · ${selectedSheetNames.size} sheet dipilih`
                  : selectedStoreObjects.length > 0
                    ? `${selectedStoreObjects.length} store dipilih`
                    : 'Pilih store dulu'}
              </div>
              <div className="text-xs text-slate-500 truncate">
                {activeTab === 'FINDING'
                  ? 'Auto Highlight'
                  : activeTab === 'STATUS'
                    ? 'Auto Update Status'
                    : activeTab === 'LOCK'
                      ? `Auto Lock (${lockAction === 'LOCK' ? 'Lock' : 'Unlock'})`
                      : 'Auto Recap'}{' '}
                · Tanggal {startDay}
                {startDay === endDay ? '' : ` sampai ${endDay}`} ·{' '}
                {monthNameClean} {selectedYear}
              </div>
            </div>

            <button
              type="button"
              disabled={runBtnDisabled}
              onClick={() => void handleRunMain()}
              className={`min-h-[44px] px-5 sm:px-6 rounded-xl text-white font-bold text-sm inline-flex items-center gap-2 shrink-0 transition-colors disabled:bg-slate-300 disabled:cursor-not-allowed ${runBtnClass}`}
            >
              {activeTab === 'FINDING' && (
                <Highlighter className="w-4 h-4 shrink-0" />
              )}
              {activeTab === 'LOCK' &&
                (lockAction === 'LOCK' ? (
                  <Lock className="w-4 h-4 shrink-0" />
                ) : (
                  <Unlock className="w-4 h-4 shrink-0" />
                ))}
              <span>{running ? 'Memproses...' : runBtnLabel}</span>
            </button>
          </div>
        </div>
      )}

      {/* Progress Overlay */}
      {running && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white rounded-2xl p-6 text-center shadow-2xl space-y-3">
            <RefreshCw className="w-8 h-8 text-cyan-600 animate-spin mx-auto" />
            <h3 className="text-base font-bold text-slate-900">
              Memproses ARFI...
            </h3>
            <p className="text-xs text-slate-600">{progressText}</p>
            <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-cyan-500 transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <div className="font-mono text-xs font-bold text-cyan-700">
              {progressPct}%
            </div>
          </div>
        </div>
      )}

      {/* Result Modal */}
      {dialogOpen && lastResult && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setDialogOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[90vh] overflow-y-auto bg-white rounded-2xl p-6 text-center shadow-2xl space-y-4"
          >
            <div className="w-14 h-14 mx-auto rounded-full bg-emerald-600 text-white grid place-items-center">
              <Check className="w-7 h-7" />
            </div>

            <div>
              <h3 className="text-lg font-bold text-slate-900">
                {lastResult.mode === 'ADJUST'
                  ? 'Finding Adjust Tersimpan'
                  : lastResult.mode === 'STATUS'
                    ? lastResult.totalChanged > 0
                      ? `${lastResult.totalChanged} status berhasil diperbarui`
                      : 'Tidak ada status yang berubah'
                    : lastResult.mode === 'FINDING'
                      ? lastResult.totalCells > 0
                        ? `${lastResult.totalCells} sel berhasil di-highlight`
                        : 'Tidak ada temuan baru'
                      : lastResult.mode === 'LOCK'
                        ? lastResult.rangesAffected > 0
                          ? `${lastResult.rangesAffected} rentang berhasil ${lastResult.lockAction === 'LOCK' ? 'dikunci' : 'dibuka'}`
                          : 'Tidak ada rentang kunci berubah'
                        : lastResult.region1Added + lastResult.region2Added > 0
                          ? `${lastResult.region1Added + lastResult.region2Added} temuan berhasil ditulis`
                          : 'Tidak ada temuan baru'}
              </h3>
              <p className="text-xs text-slate-500 mt-1">
                {lastResult.mode === 'ADJUST'
                  ? `${lastResult.store} · ${lastResult.item}`
                  : `${lastResult.month} ${lastResult.year} · Tgl ${lastResult.startDay}${lastResult.startDay === lastResult.endDay ? '' : `–${lastResult.endDay}`}`}
              </p>
            </div>

            {/* Stats Grid */}
            {lastResult.mode === 'ADJUST' && (
              <div className="grid grid-cols-3 gap-2">
                <div className="p-2.5 rounded-xl bg-blue-50 text-blue-700">
                  <div className="font-mono font-bold text-sm">
                    {lastResult.region}
                  </div>
                  <div className="text-[11px] font-semibold">Sheet</div>
                </div>
                <div className="p-2.5 rounded-xl bg-cyan-50 text-cyan-700">
                  <div className="font-mono font-bold text-xl">
                    {lastResult.row}
                  </div>
                  <div className="text-[11px] font-semibold">Baris</div>
                </div>
                <div className="p-2.5 rounded-xl bg-orange-50 text-orange-700">
                  <div className="font-mono font-bold text-xl">
                    {lastResult.evidenceUrl ? 'OK' : '-'}
                  </div>
                  <div className="text-[11px] font-semibold">Evidence</div>
                </div>
              </div>
            )}

            {lastResult.mode === 'RECAP' && (
              <div className="grid grid-cols-3 gap-2">
                <div className="p-2.5 rounded-xl bg-blue-50 text-blue-700">
                  <div className="font-mono font-bold text-xl">
                    {lastResult.processedCount}/{lastResult.selectedCount}
                  </div>
                  <div className="text-[11px] font-semibold">Store</div>
                </div>
                <div className="p-2.5 rounded-xl bg-cyan-50 text-cyan-700">
                  <div className="font-mono font-bold text-xl">
                    +{lastResult.region1Added}
                  </div>
                  <div className="text-[11px] font-semibold">Region 1</div>
                </div>
                <div className="p-2.5 rounded-xl bg-orange-50 text-orange-700">
                  <div className="font-mono font-bold text-xl">
                    +{lastResult.region2Added}
                  </div>
                  <div className="text-[11px] font-semibold">Region 2</div>
                </div>
              </div>
            )}

            {lastResult.mode === 'FINDING' && (
              <div className="grid grid-cols-2 gap-2">
                <div className="p-2.5 rounded-xl bg-blue-50 text-blue-700">
                  <div className="font-mono font-bold text-xl">
                    {lastResult.processedCount}/{lastResult.selectedCount}
                  </div>
                  <div className="text-[11px] font-semibold">Store dipindai</div>
                </div>
                <div className="p-2.5 rounded-xl bg-cyan-50 text-cyan-700">
                  <div className="font-mono font-bold text-xl">
                    {lastResult.varianceCells}
                  </div>
                  <div className="text-[11px] font-semibold">Sel Variance</div>
                </div>
                <div className="p-2.5 rounded-xl bg-orange-50 text-orange-700">
                  <div className="font-mono font-bold text-xl">
                    {lastResult.penyusutanCells}
                  </div>
                  <div className="text-[11px] font-semibold">Sel Penyusutan</div>
                </div>
                <div className="p-2.5 rounded-xl bg-violet-50 text-violet-700">
                  <div className="font-mono font-bold text-xl">
                    {lastResult.kitchenCells}
                  </div>
                  <div className="text-[11px] font-semibold">Sel Kitchen SO</div>
                </div>
              </div>
            )}

            {lastResult.mode === 'STATUS' && (
              <div className="grid grid-cols-2 gap-2">
                <div className="p-2.5 rounded-xl bg-red-50 text-red-700">
                  <div className="font-mono font-bold text-xl">
                    {lastResult.toNotClear}
                  </div>
                  <div className="text-[11px] font-semibold">Not Clear</div>
                </div>
                <div className="p-2.5 rounded-xl bg-emerald-50 text-emerald-700">
                  <div className="font-mono font-bold text-xl">
                    {lastResult.toClearOnTime}
                  </div>
                  <div className="text-[11px] font-semibold">Clear · On Time</div>
                </div>
                <div className="p-2.5 rounded-xl bg-amber-50 text-amber-700">
                  <div className="font-mono font-bold text-xl">
                    {lastResult.toClearOverdue}
                  </div>
                  <div className="text-[11px] font-semibold">Clear · Over Due</div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-100 text-slate-700">
                  <div className="font-mono font-bold text-xl">
                    {lastResult.unchanged}
                  </div>
                  <div className="text-[11px] font-semibold">Tetap Not Clear</div>
                </div>
              </div>
            )}

            {lastResult.mode === 'LOCK' && (
              <div className="grid grid-cols-3 gap-2">
                <div className="p-2.5 rounded-xl bg-blue-50 text-blue-700">
                  <div className="font-mono font-bold text-xl">
                    {lastResult.processedCount}/{lastResult.selectedCount}
                  </div>
                  <div className="text-[11px] font-semibold">Store</div>
                </div>
                <div className="p-2.5 rounded-xl bg-cyan-50 text-cyan-700">
                  <div className="font-mono font-bold text-xl">
                    {lastResult.sheetsAffected}
                  </div>
                  <div className="text-[11px] font-semibold">Sheet</div>
                </div>
                <div className="p-2.5 rounded-xl bg-indigo-50 text-indigo-700">
                  <div className="font-mono font-bold text-xl">
                    {lastResult.rangesAffected}
                  </div>
                  <div className="text-[11px] font-semibold">
                    {lastResult.lockAction === 'LOCK' ? 'Dikunci' : 'Dibuka'}
                  </div>
                </div>
              </div>
            )}

            {/* Details & Warnings */}
            <div className="space-y-2 text-left text-xs">
              {lastResult.mode === 'ADJUST' &&
                (lastResult.evidenceUrl || lastResult.storeMarkNote) && (
                  <details
                    open
                    className="rounded-xl bg-slate-50 border border-slate-200 p-3"
                  >
                    <summary className="cursor-pointer font-bold text-slate-800">
                      Detail penyimpanan
                    </summary>
                    <ul className="list-disc pl-5 mt-1.5 space-y-1 text-slate-600 break-all">
                      {lastResult.evidenceUrl && (
                        <li>
                          Evidence:{' '}
                          <a
                            href={lastResult.evidenceUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="text-blue-600 underline"
                          >
                            {lastResult.evidenceUrl}
                          </a>
                        </li>
                      )}
                      {lastResult.storeMarkNote && (
                        <li>{lastResult.storeMarkNote}</li>
                      )}
                    </ul>
                  </details>
                )}

              {'missingFiles' in lastResult &&
                lastResult.missingFiles.length > 0 && (
                  <details
                    open
                    className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-amber-900"
                  >
                    <summary className="cursor-pointer font-bold">
                      Perlu diperiksa ({lastResult.missingFiles.length})
                    </summary>
                    <ul className="list-disc pl-5 mt-1.5 max-h-40 overflow-y-auto space-y-0.5">
                      {lastResult.missingFiles.map((w, i) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  </details>
                )}

              {'storeDetails' in lastResult &&
                lastResult.storeDetails.length > 0 && (
                  <details
                    open
                    className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-slate-700"
                  >
                    <summary className="cursor-pointer font-bold">
                      Rincian per store ({lastResult.storeDetails.length})
                    </summary>
                    <ul className="list-disc pl-5 mt-1.5 max-h-40 overflow-y-auto space-y-0.5">
                      {lastResult.storeDetails.map((d, i) => (
                        <li key={i}>{d}</li>
                      ))}
                    </ul>
                  </details>
                )}

              {'newArrivalNotes' in lastResult &&
                lastResult.newArrivalNotes.length > 0 && (
                  <details className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-slate-600">
                    <summary className="cursor-pointer font-bold">
                      Indikasi barang baru ({lastResult.newArrivalNotes.length})
                    </summary>
                    <ul className="list-disc pl-5 mt-1.5 max-h-36 overflow-y-auto space-y-0.5">
                      {lastResult.newArrivalNotes.map((n, i) => (
                        <li key={i}>{n}</li>
                      ))}
                    </ul>
                  </details>
                )}
            </div>

            <div className="space-y-2 pt-1">
              {(lastResult.mode === 'RECAP' ||
                lastResult.mode === 'STATUS' ||
                lastResult.mode === 'ADJUST') &&
                lastResult.findingFileId && (
                  <a
                    href={`https://docs.google.com/spreadsheets/d/${encodeURIComponent(lastResult.findingFileId)}/edit`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full min-h-[42px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm inline-flex items-center justify-center gap-2"
                  >
                    <span>Buka file Finding</span>
                    <ExternalLink className="w-4 h-4" />
                  </a>
                )}
              <button
                type="button"
                onClick={() => setDialogOpen(false)}
                className="w-full min-h-[42px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-sm"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
