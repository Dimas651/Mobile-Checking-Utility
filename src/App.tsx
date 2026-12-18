import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  CheckCircle2,
  Clock,
  FolderCog,
  Image as ImageIcon,
  ImageOff,
  LogOut,
  RefreshCw,
} from 'lucide-react';
import { AdjustModal, type AdjustContext } from './components/AdjustModal';
import { CompareModal } from './components/CompareModal';
import { ConfirmMutationModal } from './components/ConfirmMutationModal';
import {
  DailySoAdjustModal,
  type DailySoAdjustContext,
  type DailySoAdjustSubmitPayload,
} from './components/DailySoAdjustModal';
import { DailySoView } from './components/DailySoView';
import { FolderSettingsModal } from './components/FolderSettingsModal';
import { ItemRowCard } from './components/ItemRowCard';
import { SignedOutScreen } from './components/SignedOutScreen';
import { SjModal } from './components/SjModal';
import { clearAccessToken, googleSignIn, initAuth, logout } from './lib/auth';
import { appendArfiFindingRow } from './services/arfiService';
import { DEFAULT_ROOT_CONFIG, WorkspaceAuthError } from './services/config';
import { updateDailySoCells } from './services/dailySoService';
import { getPeriodAndStores } from './services/driveService';
import {
  adjustSheetRow,
  getCompareInTitoData,
  getStoreCheckData,
  updateItemIndicators,
  updateTransferPairIndicators,
} from './services/evidenceService';
import type {
  CheckGroup,
  CompareRow,
  CompareSheetData,
  DailySoTabData,
  FilterMode,
  MonthOption,
  ParsedSheetTab,
  PendingMutationConfirmation,
  RootFolderConfig,
  SheetTabKey,
  StoreEntry,
} from './types/mcu';
import { findBestOpponentStore } from './utils/storeMatch';

const FOLDER_PREF_KEY = 'mcu_root_folder_config_v1';

const EMPTY_TAB = (sheetName: string): ParsedSheetTab => ({
  found: false,
  sheetName,
  cols: {},
  groups: [],
  dates: [],
});

const EMPTY_DAILY_SO: DailySoTabData = {
  found: false,
  sheetName: 'Daily - SO',
  items: [],
  anomalies: [],
  categories: [],
  availableDays: [],
};

function loadSavedFolderConfig(): RootFolderConfig {
  try {
    const raw = localStorage.getItem(FOLDER_PREF_KEY);
    if (!raw) return DEFAULT_ROOT_CONFIG;
    const parsed = JSON.parse(raw) as Partial<RootFolderConfig>;
    return {
      dataAnalysisRootId:
        parsed.dataAnalysisRootId || DEFAULT_ROOT_CONFIG.dataAnalysisRootId,
      findingRootId: parsed.findingRootId || DEFAULT_ROOT_CONFIG.findingRootId,
    };
  } catch {
    return DEFAULT_ROOT_CONFIG;
  }
}

export default function App() {
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [folderConfig, setFolderConfig] = useState<RootFolderConfig>(
    loadSavedFolderConfig
  );
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [years, setYears] = useState<string[]>([]);
  const [months, setMonths] = useState<MonthOption[]>([]);
  const [selectedYear, setSelectedYear] = useState('');
  const [selectedMonth, setSelectedMonth] = useState(0);
  const [stores, setStores] = useState<StoreEntry[]>([]);
  const [findingFile, setFindingFile] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [periodLoading, setPeriodLoading] = useState(false);
  const [periodError, setPeriodError] = useState<string | null>(null);
  const [periodWarning, setPeriodWarning] = useState('');

  const [ssId, setSsId] = useState('');
  const [storeSearch, setStoreSearch] = useState('');
  const [storeLoading, setStoreLoading] = useState(false);
  const [storeError, setStoreError] = useState<string | null>(null);
  const [isGoogleSheet, setIsGoogleSheet] = useState(true);

  const [activeTab, setActiveTab] = useState<SheetTabKey>('INTITO');
  const [filterMode, setFilterMode] = useState<FilterMode>('PENDING');
  const [selectedDate, setSelectedDate] = useState('ALL');

  const [intito, setIntito] = useState<ParsedSheetTab>(EMPTY_TAB('In, TITO'));
  const [waste, setWaste] = useState<ParsedSheetTab>(
    EMPTY_TAB('Waste - Management')
  );
  const [processTab, setProcessTab] = useState<ParsedSheetTab>(
    EMPTY_TAB('Process - Management')
  );
  const [dailySo, setDailySo] = useState<DailySoTabData>(EMPTY_DAILY_SO);

  const [imgCache, setImgCache] = useState<Record<string, string[]>>({});
  const [compareCache, setCompareCache] = useState<
    Record<string, CompareSheetData>
  >({});

  const [sjModalGroup, setSjModalGroup] = useState<{
    tab: SheetTabKey;
    groupId: string;
  } | null>(null);
  const [compareState, setCompareState] = useState<{
    isOpen: boolean;
    groupId: string;
    opp: StoreEntry | null;
    loading: boolean;
    error: string | null;
  }>({
    isOpen: false,
    groupId: '',
    opp: null,
    loading: false,
    error: null,
  });
  const [adjustCtx, setAdjustCtx] = useState<AdjustContext | null>(null);
  const [dailySoAdjustCtx, setDailySoAdjustCtx] =
    useState<DailySoAdjustContext | null>(null);
  const [confirmation, setConfirmation] =
    useState<PendingMutationConfirmation | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const clearInFlightRef = useRef<Set<string>>(new Set());

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
  }, []);

  const handleCacheImages = useCallback((url: string, imgs: string[]) => {
    setImgCache((prev) => ({ ...prev, [url]: imgs }));
  }, []);

  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(null), 3000);
    return () => clearTimeout(t);
  }, [toastMsg]);

  const handleWorkspaceError = useCallback((err: unknown) => {
    if (err instanceof WorkspaceAuthError) {
      clearAccessToken();
      setToken(null);
      setNeedsAuth(true);
      setAuthNotice(err.message);
      return true;
    }
    return false;
  }, []);

  const fetchPeriods = useCallback(
    async (
      activeToken: string,
      year = '',
      month = 0,
      cfg: RootFolderConfig = folderConfig
    ) => {
      setPeriodLoading(true);
      setPeriodError(null);
      setPeriodWarning('');
      try {
        const res = await getPeriodAndStores(activeToken, year, month, cfg);
        if (!res.success) {
          setPeriodError(res.error || 'Gagal memuat folder Drive.');
          setStores([]);
          setFindingFile(null);
          return;
        }
        setYears(res.years);
        setMonths(res.months);
        setSelectedYear(res.selectedYear);
        setSelectedMonth(res.selectedMonth);
        setStores(res.stores);
        setFindingFile(res.findingFile || null);
        setPeriodWarning(res.warning || '');
      } catch (err) {
        if (!handleWorkspaceError(err)) {
          setPeriodError(
            err instanceof Error ? err.message : 'Gagal memuat folder.'
          );
        }
      } finally {
        setPeriodLoading(false);
      }
    },
    [folderConfig, handleWorkspaceError]
  );

  useEffect(() => {
    const unsubscribe = initAuth(
      (signedInUser, accessToken) => {
        setUser(signedInUser);
        setToken(accessToken);
        setNeedsAuth(false);
        setIsCheckingAuth(false);
      },
      () => {
        setUser(null);
        setToken(null);
        setNeedsAuth(true);
        setIsCheckingAuth(false);
      }
    );
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (token && !needsAuth) {
      fetchPeriods(token, '', 0, folderConfig);
    }
  }, [token, needsAuth, folderConfig, fetchPeriods]);

  const handleLogin = async () => {
    setIsLoggingIn(true);
    setAuthNotice(null);
    try {
      const result = await googleSignIn();
      setToken(result.accessToken);
      setUser(result.user);
      setNeedsAuth(false);
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : 'Login dibatalkan atau pop-up diblokir browser.';
      setAuthNotice(message);
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    await logout();
    setToken(null);
    setUser(null);
    setNeedsAuth(true);
    setSsId('');
    setStores([]);
    setFindingFile(null);
    setIntito(EMPTY_TAB('In, TITO'));
    setWaste(EMPTY_TAB('Waste - Management'));
    setProcessTab(EMPTY_TAB('Process - Management'));
    setDailySo(EMPTY_DAILY_SO);
  };

  const handleSaveFolderConfig = (next: RootFolderConfig) => {
    setFolderConfig(next);
    try {
      localStorage.setItem(FOLDER_PREF_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
    setSsId('');
    setIntito(EMPTY_TAB('In, TITO'));
    setWaste(EMPTY_TAB('Waste - Management'));
    setProcessTab(EMPTY_TAB('Process - Management'));
    setDailySo(EMPTY_DAILY_SO);
    if (token) {
      fetchPeriods(token, '', 0, next);
    }
  };

  const loadStore = async (nextSsId: string) => {
    setSsId(nextSsId);
    setSelectedDate('ALL');
    setStoreError(null);
    if (!nextSsId || !token) return;

    const entry = stores.find((s) => s.id === nextSsId);
    setStoreLoading(true);
    try {
      const res = await getStoreCheckData(nextSsId, token, entry?.mimeType);
      if (!res.success) {
        setStoreError(res.error || 'Gagal membaca spreadsheet store.');
        setIntito(EMPTY_TAB('In, TITO'));
        setWaste(EMPTY_TAB('Waste - Management'));
        setProcessTab(EMPTY_TAB('Process - Management'));
        setDailySo(EMPTY_DAILY_SO);
        return;
      }
      setIsGoogleSheet(res.isGoogleSheet);
      setIntito(res.intito);
      setWaste(res.waste);
      setProcessTab(res.process);
      setDailySo(res.dailySo);
    } catch (err) {
      if (!handleWorkspaceError(err)) {
        setStoreError(
          err instanceof Error ? err.message : 'Gagal membaca file store.'
        );
      }
    } finally {
      setStoreLoading(false);
    }
  };

  const getTabState = useCallback(
    (tab: SheetTabKey): ParsedSheetTab => {
      if (tab === 'WASTE') return waste;
      if (tab === 'PROCESS') return processTab;
      return intito;
    },
    [intito, waste, processTab]
  );

  const updateTabState = useCallback(
    (tab: SheetTabKey, updater: (prev: ParsedSheetTab) => ParsedSheetTab) => {
      if (tab === 'WASTE') setWaste(updater);
      else if (tab === 'PROCESS') setProcessTab(updater);
      else setIntito(updater);
    },
    []
  );

  const countPending = (t: ParsedSheetTab) =>
    t.groups.reduce(
      (acc, g) =>
        acc +
        g.items.filter(
          (it) => it.status !== 'CLEAR' && it.status !== 'ADJUST BY CC'
        ).length,
      0
    );

  const countCar = (t: ParsedSheetTab) =>
    t.groups.reduce(
      (acc, g) =>
        acc +
        g.items.filter(
          (it) =>
            it.hasCarAnomaly &&
            it.status !== 'CLEAR' &&
            it.status !== 'ADJUST BY CC'
        ).length,
      0
    );

  const curTabData = getTabState(activeTab);
  const currentStoreObj = useMemo(
    () => stores.find((s) => s.id === ssId) || null,
    [stores, ssId]
  );
  const currentStoreName = currentStoreObj?.name || 'STORE AKTIF';

  const filteredStores = useMemo(() => {
    const q = storeSearch.trim().toLowerCase();
    if (!q) return stores;
    return stores.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.region.toLowerCase().includes(q)
    );
  }, [stores, storeSearch]);

  const filteredGroups = useMemo(() => {
    return (curTabData.groups || []).filter((g) => {
      if (selectedDate !== 'ALL' && String(g.date) !== String(selectedDate)) {
        return false;
      }
      const activeItems = g.items.filter((it) => it.status !== 'ADJUST BY CC');
      if (activeItems.length === 0) return false;

      if (filterMode === 'PENDING') {
        return activeItems.some((it) => it.status !== 'CLEAR');
      }
      if (filterMode === 'CAR') {
        return activeItems.some(
          (it) => it.hasCarAnomaly && it.status !== 'CLEAR'
        );
      }
      if (filterMode === 'CLEAR') {
        return activeItems.every((it) => it.status === 'CLEAR');
      }
      return true;
    });
  }, [curTabData.groups, selectedDate, filterMode]);

  const activeSjModal = useMemo(() => {
    if (!sjModalGroup) return null;
    const tData = getTabState(sjModalGroup.tab);
    const group = tData.groups.find((g) => g.groupId === sjModalGroup.groupId);
    if (!group) return null;
    return { tab: sjModalGroup.tab, group, sheetName: tData.sheetName };
  }, [sjModalGroup, getTabState]);

  const activeCompareGroup = useMemo(() => {
    if (!compareState.isOpen) return null;
    return (
      intito.groups.find((g) => g.groupId === compareState.groupId) || null
    );
  }, [compareState.isOpen, compareState.groupId, intito.groups]);

  /* =========================================================================
     CONFIRMED MUTATION HANDLERS
     ========================================================================= */

  const requestItemStatusChange = (
    tab: SheetTabKey,
    row: number,
    newStatus: string,
    comment: string
  ) => {
    if (!token || !ssId) return;
    if (!isGoogleSheet) {
      showToast(
        'File Excel (.xlsx) hanya mode baca. Konversi ke Google Sheets untuk menyimpan.'
      );
      return;
    }

    const tabData = getTabState(tab);
    let targetItemName = `Baris ${row}`;
    let foundItemOpenThreadIds: string[] | undefined;
    for (const g of tabData.groups) {
      const found = g.items.find((it) => it.row === row);
      if (found) {
        targetItemName = found.item;
        foundItemOpenThreadIds = found.openCommentThreadIds;
        break;
      }
    }

    const executeStatusUpdate = async () => {
      try {
        const indCol = tabData.cols.ind || 8;
        const res = await updateItemIndicators(
          ssId,
          tabData.sheetName,
          indCol,
          [
            {
              row,
              status: newStatus,
              comment,
              openThreadIds: foundItemOpenThreadIds,
            },
          ],
          token,
          tabData.sheetId
        );
        if (!res.success) {
          showToast(res.error || 'Gagal menyimpan status.');
          return;
        }
        updateTabState(tab, (prev) => ({
          ...prev,
          groups: prev.groups.map((g) => {
            const nextItems = g.items.map((it) =>
              it.row === row
                ? {
                    ...it,
                    status: newStatus,
                    comment:
                      newStatus === 'CLEAR'
                        ? ''
                        : comment || it.comment || '',
                    openCommentThreadIds:
                      newStatus === 'CLEAR' ? [] : it.openCommentThreadIds,
                  }
                : it
            );
            return {
              ...g,
              items: nextItems,
              isAllClear:
                nextItems.length > 0 &&
                nextItems.every((it) => it.status === 'CLEAR'),
            };
          }),
        }));
        setConfirmation(null);
        showToast(`Tersimpan: ${newStatus}`);
      } catch (err) {
        setConfirmation(null);
        if (!handleWorkspaceError(err)) {
          showToast(
            err instanceof Error ? err.message : 'Gagal menyimpan status.'
          );
        }
      }
    };

    if (newStatus === 'CLEAR') {
      const flightKey = `item:${tab}:${row}`;
      if (clearInFlightRef.current.has(flightKey)) return;
      clearInFlightRef.current.add(flightKey);
      showToast('Menyimpan CLEAR...');
      void executeStatusUpdate().finally(() => {
        clearInFlightRef.current.delete(flightKey);
      });
      return;
    }

    const tone = newStatus === 'TO BE CONFIRM' ? 'amber' : 'red';

    setConfirmation({
      title: `Simpan Status ${newStatus}`,
      description: `Perbarui Color Indicator di Google Sheets untuk item ini?`,
      details: [
        `Store: ${currentStoreName}`,
        `Sheet: ${tabData.sheetName} · Baris ${row}`,
        `Item: ${targetItemName}`,
        `Status baru: ${newStatus}`,
        ...(comment ? [`Comment sel: "${comment}"`] : []),
      ],
      confirmLabel: `Simpan ${newStatus}`,
      tone,
      onConfirm: executeStatusUpdate,
    });
  };

  const requestClearWholeGroup = (tab: SheetTabKey, group: CheckGroup) => {
    if (!token || !ssId) return;
    if (!isGoogleSheet) {
      showToast(
        'File Excel (.xlsx) hanya mode baca. Konversi ke Google Sheets untuk menyimpan.'
      );
      return;
    }

    const tabData = getTabState(tab);
    const targets = group.items.filter(
      (it) => it.status !== 'CLEAR' && it.status !== 'ADJUST BY CC'
    );
    if (targets.length === 0) return;

    const flightKey = `group:${tab}:${group.groupId}`;
    if (clearInFlightRef.current.has(flightKey)) return;
    clearInFlightRef.current.add(flightKey);
    showToast(`Menyimpan CLEAR (${targets.length} item)...`);

    void (async () => {
      try {
        const indCol = tabData.cols.ind || 8;
        const updates = targets.map((it) => ({
          row: it.row,
          status: 'CLEAR',
          comment: '',
          openThreadIds: it.openCommentThreadIds,
        }));
        const res = await updateItemIndicators(
          ssId,
          tabData.sheetName,
          indCol,
          updates,
          token,
          tabData.sheetId
        );
        if (!res.success) {
          showToast(res.error || 'Gagal CLEAR grup.');
          return;
        }
        const targetRowSet = new Set(targets.map((t) => t.row));
        updateTabState(tab, (prev) => ({
          ...prev,
          groups: prev.groups.map((g) => {
            if (g.groupId !== group.groupId) return g;
            const nextItems = g.items.map((it) =>
              targetRowSet.has(it.row)
                ? {
                    ...it,
                    status: 'CLEAR',
                    comment: '',
                    openCommentThreadIds: [],
                  }
                : it
            );
            return { ...g, items: nextItems, isAllClear: true };
          }),
        }));
        if (sjModalGroup?.groupId === group.groupId) {
          setSjModalGroup(null);
        }
        showToast(`Grup ditandai CLEAR (${targets.length} item)`);
      } catch (err) {
        if (!handleWorkspaceError(err)) {
          showToast(
            err instanceof Error ? err.message : 'Gagal CLEAR grup.'
          );
        }
      } finally {
        clearInFlightRef.current.delete(flightKey);
      }
    })();
  };

  const openDirectAdjust = (tab: SheetTabKey, row: number) => {
    const tabData = getTabState(tab);
    for (const g of tabData.groups) {
      const found = g.items.find((it) => it.row === row);
      if (found) {
        setAdjustCtx({
          tab,
          row,
          item: found,
          spreadsheetId: ssId,
          sheetName: tabData.sheetName,
          sheetId: tabData.sheetId,
          cols: tabData.cols,
          isGoogleSheet,
        });
        return;
      }
    }
  };

  const requestSaveAdjust = (
    ctx: AdjustContext,
    fields: Record<string, string | number | undefined>,
    comment: string
  ) => {
    if (!token) return;
    const summaryLines = Object.entries(fields)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => `${k}: ${String(v)}`);
    summaryLines.push('Color Indicator → ADJUST BY CC (#ff9900)');
    if (comment) summaryLines.push(`Catatan: "${comment}"`);

    setConfirmation({
      title: 'Simpan Adjust & Set ADJUST BY CC',
      description: `Perbarui baris ${ctx.row} pada sheet '${ctx.sheetName}'? Sel yang berubah akan ditandai oranye.`,
      details: summaryLines,
      confirmLabel: 'Simpan Adjust',
      tone: 'blue',
      onConfirm: async () => {
        try {
          const res = await adjustSheetRow(
            {
              spreadsheetId: ctx.spreadsheetId,
              sheetName: ctx.sheetName,
              sheetId: ctx.sheetId,
              row: ctx.row,
              cols: ctx.cols,
              fields,
              comment,
            },
            token
          );
          if (!res.success) {
            showToast(res.error || 'Gagal menyimpan adjust.');
            return;
          }

          if (ctx.compareOptions?.isOpponent && ctx.compareOptions.opp) {
            const oppId = ctx.compareOptions.opp.id;
            setCompareCache((prev) => {
              const cur = prev[oppId];
              if (!cur) return prev;
              return {
                ...prev,
                [oppId]: {
                  ...cur,
                  rows: cur.rows.map((r) =>
                    r.row === ctx.row
                      ? {
                          ...r,
                          status: 'ADJUST BY CC',
                          item:
                            fields.item !== undefined
                              ? String(fields.item)
                              : r.item,
                          uom:
                            fields.uom !== undefined
                              ? String(fields.uom)
                              : r.uom,
                          qty:
                            fields.qty !== undefined
                              ? String(fields.qty)
                              : r.qty,
                          kategori:
                            fields.kategori !== undefined
                              ? String(fields.kategori)
                              : r.kategori,
                          store:
                            fields.store !== undefined
                              ? String(fields.store)
                              : r.store,
                          comment: comment || r.comment,
                        }
                      : r
                  ),
                },
              };
            });
          } else {
            updateTabState(ctx.tab, (prev) => ({
              ...prev,
              groups: prev.groups.map((g) => ({
                ...g,
                items: g.items.map((it) =>
                  it.row === ctx.row
                    ? {
                        ...it,
                        status: 'ADJUST BY CC',
                        item:
                          fields.item !== undefined
                            ? String(fields.item)
                            : it.item,
                        uom:
                          fields.uom !== undefined
                            ? String(fields.uom)
                            : it.uom,
                        qty:
                          fields.qty !== undefined ? fields.qty : it.qty,
                        uomIn:
                          fields.uomIn !== undefined
                            ? String(fields.uomIn)
                            : it.uomIn,
                        qtyIn:
                          fields.qtyIn !== undefined
                            ? fields.qtyIn
                            : it.qtyIn,
                        uomOut:
                          fields.uomOut !== undefined
                            ? String(fields.uomOut)
                            : it.uomOut,
                        qtyOut:
                          fields.qtyOut !== undefined
                            ? fields.qtyOut
                            : it.qtyOut,
                        kategori:
                          fields.kategori !== undefined
                            ? String(fields.kategori)
                            : it.kategori,
                        store:
                          fields.store !== undefined
                            ? String(fields.store)
                            : it.store,
                        comment: comment || it.comment,
                      }
                    : it
                ),
              })),
            }));
          }

          setConfirmation(null);
          setAdjustCtx(null);
          showToast('Berhasil Adjust & Set ADJUST BY CC');
        } catch (err) {
          setConfirmation(null);
          if (!handleWorkspaceError(err)) {
            showToast(
              err instanceof Error ? err.message : 'Gagal menyimpan adjust.'
            );
          }
        }
      },
    });
  };

  const openCompareModal = async (group: CheckGroup) => {
    const opp = findBestOpponentStore(group.store, stores, ssId);
    setCompareState({
      isOpen: true,
      groupId: group.groupId,
      opp,
      loading: Boolean(opp && !compareCache[opp.id]),
      error: null,
    });

    if (!opp || !token || compareCache[opp.id]) return;

    try {
      const res = await getCompareInTitoData(opp.id, token, opp.mimeType);
      if (!res.success || !res.data) {
        setCompareState((prev) => ({
          ...prev,
          loading: false,
          error: res.error || 'Gagal membaca data store lawan.',
        }));
        return;
      }
      setCompareCache((prev) => ({ ...prev, [opp.id]: res.data! }));
      setCompareState((prev) => ({ ...prev, loading: false }));
    } catch (err) {
      if (!handleWorkspaceError(err)) {
        setCompareState((prev) => ({
          ...prev,
          loading: false,
          error:
            err instanceof Error ? err.message : 'Gagal membaca store lawan.',
        }));
      }
    }
  };

  const openCompareItemAdjust = (
    itemIdx: number,
    targetSide: 'CURRENT' | 'OPPONENT',
    match: CompareRow | null,
    diffSummary: string,
    oppIndCol: number
  ) => {
    if (!activeCompareGroup || !compareState.opp) return;
    const curItem = activeCompareGroup.items[itemIdx];
    if (!curItem) return;
    const opp = compareState.opp;
    const oppCached = compareCache[opp.id];
    const isOpp = targetSide === 'OPPONENT' && Boolean(match);

    setAdjustCtx({
      tab: 'INTITO',
      row: isOpp && match ? match.row : curItem.row,
      item: isOpp && match ? match : curItem,
      spreadsheetId: isOpp ? opp.id : ssId,
      sheetName: isOpp ? oppCached?.sheetName || 'In, TITO' : intito.sheetName,
      sheetId: isOpp ? oppCached?.sheetId : intito.sheetId,
      cols: isOpp
        ? {
            date: 1,
            kat: 2,
            store: 3,
            item: 4,
            uom: 5,
            qty: 6,
            link: 7,
            ind: oppIndCol || 8,
          }
        : intito.cols,
      isGoogleSheet: isOpp ? opp.isGoogleSheet : isGoogleSheet,
      compareOptions: {
        itemIdx,
        isOpponent: isOpp,
        hasOpponent: Boolean(match),
        currentStoreName,
        opp,
        oppIndCol,
        match,
        diffSummary,
        onSwitchSide: (nextSide) =>
          openCompareItemAdjust(
            itemIdx,
            nextSide,
            match,
            diffSummary,
            oppIndCol
          ),
      },
    });
  };

  const requestCompareUpdate = (params: {
    title: string;
    description: string;
    newStatus: string;
    commentVal: string;
    currentRows: number[];
    oppRows: number[];
    oppIndCol: number;
    targetLabel: string;
  }) => {
    if (!token) return;
    const opp = compareState.opp;
    const oppCached = opp ? compareCache[opp.id] : undefined;

    if (params.currentRows.length > 0 && !isGoogleSheet) {
      showToast('File store aktif berformat .xlsx (hanya baca).');
      return;
    }
    if (params.oppRows.length > 0 && opp && !opp.isGoogleSheet) {
      showToast(`File ${opp.name} berformat .xlsx (hanya baca).`);
      return;
    }

    const details: string[] = [];
    if (params.currentRows.length > 0) {
      details.push(
        `${currentStoreName}: baris ${params.currentRows.join(', ')}`
      );
    }
    if (params.oppRows.length > 0 && opp) {
      details.push(`${opp.name}: baris ${params.oppRows.join(', ')}`);
    }
    details.push(`Status baru: ${params.newStatus}`);
    if (params.commentVal) details.push(`Comment: "${params.commentVal}"`);

    const currentOpenThreadsByRow: Record<number, string[]> = {};
    if (params.currentRows.length > 0) {
      const curRowSet = new Set(params.currentRows);
      for (const g of intito.groups) {
        for (const it of g.items) {
          if (curRowSet.has(it.row) && it.openCommentThreadIds?.length) {
            currentOpenThreadsByRow[it.row] = it.openCommentThreadIds;
          }
        }
      }
    }

    const oppOpenThreadsByRow: Record<number, string[]> = {};
    if (params.oppRows.length > 0 && oppCached) {
      const oppRowSet = new Set(params.oppRows);
      for (const r of oppCached.rows) {
        if (oppRowSet.has(r.row) && r.openCommentThreadIds?.length) {
          oppOpenThreadsByRow[r.row] = r.openCommentThreadIds;
        }
      }
    }

    const executeCompareUpdate = async () => {
      try {
        const res = await updateTransferPairIndicators(
          {
            status: params.newStatus,
            comment: params.commentVal,
            current:
              params.currentRows.length > 0
                ? {
                    ssId,
                    sheetName: intito.sheetName || 'In, TITO',
                    sheetId: intito.sheetId,
                    indCol: intito.cols.ind || 8,
                    rows: params.currentRows,
                    openThreadIdsByRow: currentOpenThreadsByRow,
                  }
                : null,
            opponent:
              params.oppRows.length > 0 && opp
                ? {
                    ssId: opp.id,
                    sheetName: oppCached?.sheetName || 'In, TITO',
                    sheetId: oppCached?.sheetId,
                    indCol: params.oppIndCol || 8,
                    rows: params.oppRows,
                    openThreadIdsByRow: oppOpenThreadsByRow,
                  }
                : null,
          },
          token
        );

        if (!res.success) {
          showToast(res.error || 'Gagal menyimpan status.');
          return;
        }

        if (params.currentRows.length > 0) {
          const rowSet = new Set(params.currentRows);
          setIntito((prev) => ({
            ...prev,
            groups: prev.groups.map((g) => {
              const nextItems = g.items.map((it) =>
                rowSet.has(it.row)
                  ? {
                      ...it,
                      status: params.newStatus,
                      comment:
                        params.newStatus === 'TO BE CONFIRM'
                          ? params.commentVal || it.comment || ''
                          : '',
                      openCommentThreadIds:
                        params.newStatus === 'CLEAR'
                          ? []
                          : it.openCommentThreadIds,
                    }
                  : it
              );
              return {
                ...g,
                items: nextItems,
                isAllClear:
                  nextItems.length > 0 &&
                  nextItems.every((it) => it.status === 'CLEAR'),
              };
            }),
          }));
        }

        if (params.oppRows.length > 0 && opp) {
          const oppRowSet = new Set(params.oppRows);
          setCompareCache((prev) => {
            const cur = prev[opp.id];
            if (!cur) return prev;
            return {
              ...prev,
              [opp.id]: {
                ...cur,
                rows: cur.rows.map((r) =>
                  oppRowSet.has(r.row)
                    ? {
                        ...r,
                        status: params.newStatus,
                        comment:
                          params.newStatus === 'TO BE CONFIRM'
                            ? params.commentVal || r.comment || ''
                            : '',
                        openCommentThreadIds:
                          params.newStatus === 'CLEAR'
                            ? []
                            : r.openCommentThreadIds,
                      }
                    : r
                ),
              },
            };
          });
        }

        setConfirmation(null);
        showToast(`${params.newStatus} (${params.targetLabel})`);
      } catch (err) {
        setConfirmation(null);
        if (!handleWorkspaceError(err)) {
          showToast(
            err instanceof Error ? err.message : 'Gagal menyimpan status.'
          );
        }
      }
    };

    if (params.newStatus === 'CLEAR') {
      const flightKey = `compare:${params.currentRows.join(',')}:${params.oppRows.join(',')}`;
      if (clearInFlightRef.current.has(flightKey)) return;
      clearInFlightRef.current.add(flightKey);
      showToast(`Menyimpan CLEAR (${params.targetLabel})...`);
      void executeCompareUpdate().finally(() => {
        clearInFlightRef.current.delete(flightKey);
      });
      return;
    }

    setConfirmation({
      title: params.title,
      description: params.description,
      details,
      confirmLabel: `Simpan ${params.newStatus}`,
      tone: 'amber',
      onConfirm: executeCompareUpdate,
    });
  };

  const requestDailySoAdjustSubmit = (payload: DailySoAdjustSubmitPayload) => {
    if (!token) return;

    const details: string[] = [
      `Store: ${currentStoreName}`,
      `Item: ${payload.itemName} (Tgl ${payload.day})`,
    ];

    if (payload.updateStoreSheet) {
      details.push(
        `Daily - SO: Utuh = ${payload.utuhVal}, Potong = ${payload.potongVal}${payload.markAdjusted ? ' (#ff9900 + Note ADJUST BY CC)' : ''}`
      );
    }
    if (payload.writeToArfi && findingFile) {
      details.push(
        `Master Finding (${payload.targetRegion}): ${payload.findingItem} · ${payload.klasifikasi} · ${payload.status} (${payload.followUp})`
      );
    }

    setConfirmation({
      title: 'Konfirmasi Adjust Daily SO & Master Finding',
      description:
        'Terapkan penyesuaian ini ke Google Sheets sesuai pilihan Anda?',
      details,
      confirmLabel: 'Simpan & Kirim',
      tone: 'blue',
      onConfirm: async () => {
        try {
          if (payload.updateStoreSheet) {
            const storeRes = await updateDailySoCells(
              {
                spreadsheetId: ssId,
                sheetName: dailySo.sheetName || 'Daily - SO',
                sheetId: dailySo.sheetId,
                row: payload.row,
                day: payload.day,
                utuhVal: payload.utuhVal,
                potongVal: payload.potongVal,
                markAdjusted: payload.markAdjusted,
                comment: payload.comment,
              },
              token
            );
            if (!storeRes.success) {
              setConfirmation(null);
              showToast(storeRes.error || 'Gagal memperbarui Daily - SO.');
              return;
            }
          }

          let arfiMsg = '';
          if (payload.writeToArfi && findingFile?.id) {
            const arfiRes = await appendArfiFindingRow(
              {
                findingFileId: findingFile.id,
                targetRegion: payload.targetRegion,
                year: Number(selectedYear) || new Date().getFullYear(),
                month: Number(selectedMonth) || new Date().getMonth() + 1,
                dataDate: payload.dataDate,
                dateConfirm: payload.dateConfirm,
                storeName: currentStoreName,
                klasifikasi: payload.klasifikasi,
                findingSheet: payload.findingSheet,
                item: payload.findingItem,
                status: payload.status,
                followUp: payload.followUp,
                evidenceUrl: payload.evidenceUrl,
              },
              token
            );
            if (!arfiRes.success) {
              setConfirmation(null);
              showToast(
                arfiRes.error || 'Gagal menulis ke Master Daily Finding.'
              );
              return;
            }
            arfiMsg = ` → Master Finding ${arfiRes.region} baris ${arfiRes.row}`;
          }

          if (payload.updateStoreSheet) {
            const nextUtuh =
              parseFloat(String(payload.utuhVal).replace(',', '.')) || 0;
            const nextPotong =
              parseFloat(String(payload.potongVal).replace(',', '.')) || 0;

            setDailySo((prev) => {
              const nextItems = prev.items.map((it) => {
                if (it.row !== payload.row) return it;
                const oldCell = it.days[payload.day];
                const nextCell = {
                  day: payload.day,
                  utuh: nextUtuh,
                  potong: nextPotong,
                  total: nextUtuh + nextPotong,
                  utuhRaw: String(payload.utuhVal),
                  potongRaw: String(payload.potongVal),
                  adjustedByCc:
                    payload.markAdjusted || Boolean(oldCell?.adjustedByCc),
                  utuhNote: payload.markAdjusted
                    ? `Cost Control [ADJUST BY CC]: ${payload.comment}`
                    : oldCell?.utuhNote,
                  potongNote: payload.markAdjusted
                    ? `Cost Control [ADJUST BY CC]: ${payload.comment}`
                    : oldCell?.potongNote,
                };
                const nextAnomalies = it.anomalies.filter(
                  (a) => a.date !== payload.day
                );
                return {
                  ...it,
                  days: { ...it.days, [payload.day]: nextCell },
                  anomalies: nextAnomalies,
                  hasAnomaly: nextAnomalies.length > 0,
                };
              });

              return {
                ...prev,
                items: nextItems,
                anomalies: prev.anomalies.filter(
                  (a) => !(a.row === payload.row && a.date === payload.day)
                ),
              };
            });
          }

          setConfirmation(null);
          setDailySoAdjustCtx(null);
          showToast(`Adjust Daily SO berhasil${arfiMsg}`);
        } catch (err) {
          setConfirmation(null);
          if (!handleWorkspaceError(err)) {
            showToast(
              err instanceof Error ? err.message : 'Gagal menyimpan adjust.'
            );
          }
        }
      },
    });
  };

  /* =========================================================================
     AUTH GATING VIEWS
     ========================================================================= */

  if (isCheckingAuth) {
    return (
      <div className="min-h-screen bg-[#f4f6f8] flex items-center justify-center p-6">
        <div className="text-sm font-medium text-slate-600">
          Memeriksa sesi Google Workspace...
        </div>
      </div>
    );
  }

  if (needsAuth) {
    return (
      <SignedOutScreen
        onSignIn={handleLogin}
        isSigningIn={isLoggingIn}
        notice={authNotice}
      />
    );
  }

  const selectedMonthName =
    months.find((m) => m.value === selectedMonth)?.name || '';
  const totalPendingTab = countPending(curTabData);
  const totalCarTab = countCar(curTabData);

  return (
    <div className="min-h-screen bg-[#f4f6f8] text-slate-900 pb-12">
      {/* TOP BAR CONTRACT: 1-line brand, workspace nav links, 1 primary action */}
      <header className="sticky top-0 z-30 bg-[#0b1220] text-white border-b border-slate-800 px-4 sm:px-6">
        <div className="max-w-6xl mx-auto h-14 flex items-center justify-between gap-4 sm:gap-8">
          <span className="text-sm sm:text-base font-bold tracking-tight whitespace-nowrap shrink-0">
            MCU · Mobile Checking Utility
          </span>

          <nav className="hidden md:flex items-center gap-6 text-xs font-medium text-slate-300">
            <button
              type="button"
              onClick={() => setActiveTab('INTITO')}
              className={`hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'INTITO' ? 'text-white underline underline-offset-4' : ''
              }`}
            >
              In, TITO
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('WASTE')}
              className={`hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'WASTE' ? 'text-white underline underline-offset-4' : ''
              }`}
            >
              Waste
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('PROCESS')}
              className={`hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'PROCESS' ? 'text-white underline underline-offset-4' : ''
              }`}
            >
              Process
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('DAILY_SO')}
              className={`hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'DAILY_SO' ? 'text-white underline underline-offset-4' : ''
              }`}
            >
              Daily SO
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Folder Drive
            </button>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleLogout}
              className="min-h-[36px] px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-100 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Keluar</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 pt-4 space-y-4">
        {/* WORKSPACE CONTEXT & PERIOD / STORE SELECTOR */}
        <section className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-slate-700">
                {user?.email || 'Terhubung ke Google Workspace'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">
                {periodLoading
                  ? 'Memuat folder Drive...'
                  : `${selectedMonthName} ${selectedYear} · ${stores.length} Store`}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="md:hidden inline-flex items-center gap-1 text-xs font-semibold text-blue-700"
            >
              <FolderCog className="w-3.5 h-3.5" />
              <span>Folder Drive</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            <div className="md:col-span-2">
              <label
                htmlFor="yearSelect"
                className="block text-xs font-semibold text-slate-600 mb-1"
              >
                Tahun
              </label>
              <select
                id="yearSelect"
                value={selectedYear}
                disabled={periodLoading}
                onChange={(e) => {
                  const y = e.target.value;
                  setSsId('');
                  setIntito(EMPTY_TAB('In, TITO'));
                  setWaste(EMPTY_TAB('Waste - Management'));
                  setProcessTab(EMPTY_TAB('Process - Management'));
                  setDailySo(EMPTY_DAILY_SO);
                  if (token) fetchPeriods(token, y, selectedMonth);
                }}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-900 outline-none focus:border-blue-500"
              >
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-3">
              <label
                htmlFor="monthSelect"
                className="block text-xs font-semibold text-slate-600 mb-1"
              >
                Bulan
              </label>
              <div className="flex gap-2">
                <select
                  id="monthSelect"
                  value={selectedMonth}
                  disabled={periodLoading}
                  onChange={(e) => {
                    const m = Number(e.target.value);
                    setSsId('');
                    setIntito(EMPTY_TAB('In, TITO'));
                    setWaste(EMPTY_TAB('Waste - Management'));
                    setProcessTab(EMPTY_TAB('Process - Management'));
                    setDailySo(EMPTY_DAILY_SO);
                    if (token) fetchPeriods(token, selectedYear, m);
                  }}
                  className="flex-1 min-h-[42px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-900 outline-none focus:border-blue-500"
                >
                  {months.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.name}
                      {m.hasData ? '' : ' (Kosong)'}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  title="Muat ulang folder Drive"
                  disabled={periodLoading}
                  onClick={() => {
                    if (token) fetchPeriods(token, selectedYear, selectedMonth);
                  }}
                  className="min-h-[42px] min-w-[42px] rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 inline-flex items-center justify-center text-slate-700"
                >
                  <RefreshCw
                    className={`w-4 h-4 ${periodLoading ? 'animate-spin' : ''}`}
                  />
                </button>
              </div>
            </div>

            {stores.length > 12 && (
              <div className="md:col-span-3">
                <label
                  htmlFor="storeFilter"
                  className="block text-xs font-semibold text-slate-600 mb-1"
                >
                  Cari Store
                </label>
                <input
                  id="storeFilter"
                  type="text"
                  value={storeSearch}
                  onChange={(e) => setStoreSearch(e.target.value)}
                  placeholder="Ketik nama store / region..."
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm outline-none focus:border-blue-500"
                />
              </div>
            )}

            <div
              className={
                stores.length > 12 ? 'md:col-span-4' : 'md:col-span-7'
              }
            >
              <label
                htmlFor="storeSelect"
                className="block text-xs font-semibold text-slate-600 mb-1"
              >
                Pilih Store
              </label>
              <select
                id="storeSelect"
                value={ssId}
                disabled={periodLoading || stores.length === 0}
                onChange={(e) => loadStore(e.target.value)}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-900 outline-none focus:border-blue-500"
              >
                <option value="">
                  {periodLoading
                    ? 'Memuat daftar store...'
                    : stores.length === 0
                      ? 'Tidak ada file store'
                      : `-- Pilih Store (${filteredStores.length}) --`}
                </option>
                {filteredStores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                    {s.region ? ` [${s.region}]` : ''}
                    {s.isGoogleSheet ? '' : ' (.xlsx)'}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {periodError && (
            <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs sm:text-sm text-red-800 flex items-center justify-between gap-3">
              <span>{periodError}</span>
              <button
                type="button"
                onClick={() => {
                  if (token) fetchPeriods(token, selectedYear, selectedMonth);
                }}
                className="px-3 py-1 rounded-lg bg-white border border-red-300 text-red-800 text-xs font-semibold shrink-0"
              >
                Coba Lagi
              </button>
            </div>
          )}

          {!periodError && periodWarning && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs sm:text-sm text-amber-900">
              {periodWarning}
            </div>
          )}
        </section>

        {/* SEGMENTED SHEET TABS & FILTER BAR */}
        {ssId && !storeLoading && !storeError && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 bg-slate-200/80 p-1 rounded-xl">
              {(
                [
                  ['INTITO', 'In, TITO', countPending(intito), false],
                  ['WASTE', 'Waste', countPending(waste), false],
                  ['PROCESS', 'Process', countPending(processTab), false],
                  [
                    'DAILY_SO',
                    'Daily SO',
                    dailySo.anomalies.length,
                    dailySo.anomalies.length > 0,
                  ],
                ] as const
              ).map(([key, label, cnt, isAlertBadge]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setActiveTab(key);
                    setSelectedDate('ALL');
                  }}
                  className={`min-h-[42px] px-3 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap ${
                    activeTab === key
                      ? 'bg-[#0b1220] text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <span>{label}</span>
                  <span
                    className={`font-mono-tabular text-xs px-1.5 py-0.5 rounded-md ${
                      isAlertBadge
                        ? 'bg-red-600 text-white'
                        : activeTab === key
                          ? 'bg-white/20 text-white'
                          : 'bg-slate-300/70 text-slate-700'
                    }`}
                  >
                    {cnt}
                  </span>
                </button>
              ))}
            </div>

            {activeTab !== 'DAILY_SO' && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setFilterMode('PENDING')}
                      className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                        filterMode === 'PENDING'
                          ? 'bg-[#0b1220] border-[#0b1220] text-white'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      Perlu Dicek
                    </button>
                    <button
                      type="button"
                      onClick={() => setFilterMode('CAR')}
                      className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                        filterMode === 'CAR'
                          ? 'bg-red-600 border-red-600 text-white'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-red-50'
                      }`}
                    >
                      Anomali CAR{totalCarTab > 0 ? ` (${totalCarTab})` : ''}
                    </button>
                    <button
                      type="button"
                      onClick={() => setFilterMode('ALL')}
                      className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                        filterMode === 'ALL'
                          ? 'bg-[#0b1220] border-[#0b1220] text-white'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      Semua
                    </button>
                    <button
                      type="button"
                      onClick={() => setFilterMode('CLEAR')}
                      className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                        filterMode === 'CLEAR'
                          ? 'bg-emerald-600 border-emerald-600 text-white'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-emerald-50'
                      }`}
                    >
                      Clear
                    </button>
                  </div>

                  <select
                    value={selectedDate}
                    onChange={(e) => setSelectedDate(e.target.value)}
                    aria-label="Filter tanggal"
                    className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm font-semibold text-slate-800 outline-none focus:border-blue-500"
                  >
                    <option value="ALL">Semua Tgl</option>
                    {curTabData.dates.map((d) => (
                      <option key={d} value={d}>
                        Tgl {d}
                      </option>
                    ))}
                  </select>
                </div>

                {curTabData.found && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 font-medium">
                    <div className="font-mono-tabular">
                      Menampilkan <strong>{filteredGroups.length}</strong> grup ·{' '}
                      <strong>{totalPendingTab}</strong> item belum CLEAR
                    </div>
                    <div
                      className={`font-semibold ${
                        totalCarTab > 0 ? 'text-red-700' : 'text-emerald-700'
                      }`}
                    >
                      {totalCarTab > 0
                        ? `${totalCarTab} Anomali CAR terdeteksi`
                        : 'Bebas Anomali CAR'}
                    </div>
                  </div>
                )}
              </>
            )}
          </>
        )}

        {/* MAIN CONTENT AREA */}
        {!ssId ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm text-slate-500">
            Pilih store di atas untuk mulai mengecek{' '}
            <strong className="text-slate-800">In, TITO</strong>,{' '}
            <strong className="text-slate-800">Waste - Management</strong>,{' '}
            <strong className="text-slate-800">Process - Management</strong>, dan{' '}
            <strong className="text-slate-800">Daily - SO</strong>.
          </div>
        ) : storeLoading ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {[1, 2, 3, 4].map((n) => (
              <div
                key={n}
                className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3 animate-pulse"
              >
                <div className="h-4 w-40 bg-slate-200 rounded" />
                <div className="h-3 w-28 bg-slate-100 rounded" />
                <div className="h-12 w-full bg-slate-100 rounded-lg" />
              </div>
            ))}
          </div>
        ) : storeError ? (
          <div className="bg-white border border-red-200 rounded-2xl p-8 text-center space-y-3">
            <div className="text-sm font-medium text-red-700">{storeError}</div>
            <button
              type="button"
              onClick={() => loadStore(ssId)}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold"
            >
              Muat Ulang Store
            </button>
          </div>
        ) : activeTab === 'DAILY_SO' ? (
          <DailySoView
            data={dailySo}
            year={selectedYear}
            month={selectedMonth}
            isGoogleSheet={isGoogleSheet}
            onOpenAdjust={(item, day, anomaly) =>
              setDailySoAdjustCtx({ item, day, anomaly })
            }
          />
        ) : !curTabData.found ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm text-slate-500">
            Sheet <strong className="text-slate-800">{curTabData.sheetName}</strong>{' '}
            tidak ditemukan di file store ini.
          </div>
        ) : filteredGroups.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm text-slate-500">
            Tidak ada transaksi pada filter ini.
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
            {filteredGroups.map((g) => {
              const visibleItems = g.items.filter((it) => {
                if (it.status === 'ADJUST BY CC') return false;
                if (filterMode === 'CAR') {
                  return it.hasCarAnomaly && it.status !== 'CLEAR';
                }
                return true;
              });

              const isAllClear =
                visibleItems.length > 0 &&
                visibleItems.every((it) => it.status === 'CLEAR');
              const hasTbc = visibleItems.some(
                (it) =>
                  it.status === 'TO BE CONFIRM' || it.status === 'NOT CLEAR'
              );
              const hasCar = visibleItems.some((it) => it.hasCarAnomaly);
              const isTransfer = /TRANSFER|TI|TO/i.test(g.kategori);
              const hasImg = Boolean(g.imgUrl && g.imgUrl.startsWith('http'));

              const cardBorder = isAllClear
                ? 'border-emerald-200 bg-white/90'
                : hasCar
                  ? 'border-red-300 bg-red-50/20'
                  : hasTbc
                    ? 'border-amber-300 bg-amber-50/20'
                    : 'border-slate-200 bg-white';

              return (
                <article
                  key={g.groupId}
                  className={`rounded-2xl border p-4 shadow-xs space-y-3 ${cardBorder}`}
                >
                  <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="font-mono-tabular font-bold text-slate-900">
                        Tgl {g.date || '-'}
                      </span>
                      <span className="text-slate-300" aria-hidden="true">
                        ·
                      </span>
                      <span
                        className={`font-semibold ${
                          activeTab === 'PROCESS'
                            ? 'text-purple-700'
                            : isTransfer
                              ? 'text-blue-700'
                              : 'text-slate-700'
                        }`}
                      >
                        {g.kategori}
                      </span>
                    </div>

                    <div
                      className={`inline-flex items-center gap-1 text-xs font-semibold shrink-0 ${
                        isAllClear
                          ? 'text-emerald-700'
                          : hasCar
                            ? 'text-red-700'
                            : hasTbc
                              ? 'text-amber-700'
                              : 'text-slate-500'
                      }`}
                    >
                      {isAllClear ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Clear</span>
                        </>
                      ) : hasCar ? (
                        <>
                          <AlertTriangle className="w-3.5 h-3.5" />
                          <span>Anomali CAR</span>
                        </>
                      ) : hasTbc ? (
                        <>
                          <AlertTriangle className="w-3.5 h-3.5" />
                          <span>Follow Up</span>
                        </>
                      ) : (
                        <>
                          <Clock className="w-3.5 h-3.5" />
                          <span>Belum Cek</span>
                        </>
                      )}
                    </div>
                  </div>

                  {activeTab === 'INTITO' && g.store && (
                    <div className="text-sm font-bold text-slate-900">
                      Store Lawan: {g.store}
                    </div>
                  )}

                  {activeTab === 'WASTE' && (g.remark || g.info) && (
                    <div className="text-xs text-slate-600 bg-slate-50 border border-slate-100 rounded-lg px-3 py-2">
                      {[g.remark, g.info].filter(Boolean).join(' · ')}
                    </div>
                  )}

                  <div>
                    {visibleItems.map((it, idx) => (
                      <ItemRowCard
                        key={it.row}
                        tab={activeTab}
                        item={it}
                        indexNumber={idx + 1}
                        onRequestStatusChange={requestItemStatusChange}
                        onOpenAdjust={openDirectAdjust}
                      />
                    ))}
                  </div>

                  {(activeTab === 'INTITO' ||
                    activeTab === 'WASTE' ||
                    !isAllClear) && (
                    <div className="pt-2 border-t border-slate-100 flex flex-wrap gap-2">
                      {(activeTab === 'INTITO' || activeTab === 'WASTE') && (
                        <button
                          type="button"
                          onClick={() =>
                            setSjModalGroup({
                              tab: activeTab,
                              groupId: g.groupId,
                            })
                          }
                          className={`min-h-[40px] px-3 py-2 rounded-xl text-xs font-semibold border inline-flex items-center justify-center gap-1.5 flex-1 whitespace-nowrap ${
                            hasImg
                              ? 'bg-blue-50 border-blue-200 text-blue-700 hover:bg-blue-100'
                              : 'bg-red-50 border-red-200 text-red-700 hover:bg-red-100'
                          }`}
                        >
                          {hasImg ? (
                            <>
                              <ImageIcon className="w-3.5 h-3.5" />
                              <span>
                                {activeTab === 'WASTE'
                                  ? 'Foto Waste'
                                  : 'Surat Jalan'}
                              </span>
                            </>
                          ) : (
                            <>
                              <ImageOff className="w-3.5 h-3.5" />
                              <span>Tanpa Foto</span>
                            </>
                          )}
                        </button>
                      )}

                      {activeTab === 'INTITO' && isTransfer && g.store && (
                        <button
                          type="button"
                          onClick={() => openCompareModal(g)}
                          className="min-h-[40px] px-3 py-2 rounded-xl text-xs font-semibold border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 inline-flex items-center justify-center gap-1.5 flex-1 whitespace-nowrap"
                        >
                          <ArrowLeftRight className="w-3.5 h-3.5" />
                          <span className="truncate max-w-[140px]">
                            Compare {g.store}
                          </span>
                        </button>
                      )}

                      {!isAllClear && (
                        <button
                          type="button"
                          onClick={() => requestClearWholeGroup(activeTab, g)}
                          className="min-h-[40px] px-3 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center justify-center gap-1.5 flex-1 whitespace-nowrap"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>CLEAR Grup</span>
                        </button>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </main>

      {/* MODALS */}
      <SjModal
        activeModal={
          activeSjModal
            ? { tab: activeSjModal.tab, group: activeSjModal.group }
            : null
        }
        sheetName={activeSjModal?.sheetName || ''}
        imgCache={imgCache}
        onCacheImages={handleCacheImages}
        onClose={() => setSjModalGroup(null)}
        onRequestStatusChange={requestItemStatusChange}
        onOpenAdjust={openDirectAdjust}
        onClearWholeGroup={requestClearWholeGroup}
      />

      <CompareModal
        isOpen={compareState.isOpen}
        group={activeCompareGroup}
        currentStoreName={currentStoreName}
        currentSsId={ssId}
        stores={stores}
        opp={compareState.opp}
        oppData={
          compareState.opp ? compareCache[compareState.opp.id] || null : null
        }
        loadingOpp={compareState.loading}
        oppError={compareState.error}
        imgCache={imgCache}
        onCacheImages={handleCacheImages}
        onClose={() =>
          setCompareState({
            isOpen: false,
            groupId: '',
            opp: null,
            loading: false,
            error: null,
          })
        }
        onOpenCompareAdjust={openCompareItemAdjust}
        onRequestCompareUpdate={requestCompareUpdate}
      />

      <AdjustModal
        ctx={adjustCtx}
        onClose={() => setAdjustCtx(null)}
        onRequestSaveAdjust={requestSaveAdjust}
      />

      <DailySoAdjustModal
        ctx={dailySoAdjustCtx}
        storeName={currentStoreName}
        storeRegion={currentStoreObj?.region || ''}
        isGoogleSheet={isGoogleSheet}
        findingFile={findingFile}
        year={selectedYear}
        month={selectedMonth}
        token={token}
        onClose={() => setDailySoAdjustCtx(null)}
        onRequestSubmit={requestDailySoAdjustSubmit}
      />

      <FolderSettingsModal
        isOpen={settingsOpen}
        config={folderConfig}
        onSave={handleSaveFolderConfig}
        onClose={() => setSettingsOpen(false)}
      />

      <ConfirmMutationModal
        confirmation={confirmation}
        onCancel={() => setConfirmation(null)}
      />

      {toastMsg && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[320] bg-[#0b1220] text-white px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold shadow-lg whitespace-nowrap">
          {toastMsg}
        </div>
      )}
    </div>
  );
}
