import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  FolderCog,
  Image as ImageIcon,
  ImageOff,
  LogOut,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  AdjustModal,
  type AdjustArfiPayload,
  type AdjustContext,
} from './components/AdjustModal';
import { ArfiView } from './components/ArfiView';
import { AutoAnalystView } from './components/AutoAnalystView';
import type { McuSubApp } from './types/arfi';
import { CompareModal } from './components/CompareModal';
import { ConfirmMutationModal } from './components/ConfirmMutationModal';
import { CriticalFindingView } from './components/CriticalFindingView';
import {
  DailySoAdjustModal,
  type DailySoAdjustContext,
  type DailySoAdjustSubmitPayload,
} from './components/DailySoAdjustModal';
import { DailySoView } from './components/DailySoView';
import { FolderSettingsModal } from './components/FolderSettingsModal';
import { ItemRowCard } from './components/ItemRowCard';
import {
  MatrixAdjustModal,
  type MatrixAdjustContext,
  type MatrixAdjustSubmitPayload,
} from './components/MatrixAdjustModal';
import { MatrixSheetView } from './components/MatrixSheetView';
import { RtaDetailModal } from './components/RtaDetailModal';
import { SignedOutScreen } from './components/SignedOutScreen';
import { SjModal } from './components/SjModal';
import { SoldItemEsbPanel } from './components/SoldItemEsbPanel';
import {
  StoreHealthDashboard,
  type StoreHealthRow,
} from './components/StoreHealthDashboard';
import {
  clearAccessToken,
  googleSignIn,
  initAuth,
  logout,
  reauthGoogleSession,
} from './lib/auth';
import { appendArfiFindingRow } from './services/arfiService';
import { DEFAULT_ROOT_CONFIG, WorkspaceAuthError } from './services/config';
import { updateDailySoCells } from './services/dailySoService';
import { getPeriodAndStores } from './services/driveService';
import {
  adjustSheetRow,
  dedupeOptionStrings,
  getCompareInTitoData,
  getStoreCheckData,
  updateItemIndicators,
  updateTransferPairIndicators,
} from './services/evidenceService';
import { markMatrixDayAdjusted } from './services/matrixSheetsService';
import {
  getRtaData,
  isReturCategory,
  matchWasteReturToRta,
  RTA_SHEET_URL,
} from './services/rtaService';
import type {
  AdjustFieldOptions,
  CheckGroup,
  CheckItem,
  CompareRow,
  CompareSheetData,
  DailySoTabData,
  FilterMode,
  MatrixSheetKind,
  MatrixTabData,
  MonthOption,
  ParsedSheetTab,
  PendingMutationConfirmation,
  RootFolderConfig,
  RtaMatchResult,
  RtaRow,
  SheetTabKey,
  StoreEntry,
} from './types/mcu';
import {
  buildCrossTabIndex,
  type CrossCheckTargetTab,
} from './utils/crossTabCheck';
import { findBestOpponentStore } from './utils/storeMatch';

const FOLDER_PREF_KEY = 'mcu_root_folder_config_v1';
const SHOW_SOLD_ITEM_MENU = false;
const SHOW_AUTO_ANALYST_MENU = false;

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

const EMPTY_MATRIX = (
  kind: MatrixSheetKind,
  sheetName: string
): MatrixTabData => ({
  kind,
  found: false,
  sheetName,
  items: [],
  anomalies: [],
  categories: [],
  availableDays: [],
  redHighlightCount: 0,
});

function loadSavedFolderConfig(): RootFolderConfig {
  try {
    const raw = localStorage.getItem(FOLDER_PREF_KEY);
    if (!raw) return DEFAULT_ROOT_CONFIG;
    const parsed = JSON.parse(raw) as Partial<RootFolderConfig>;
    return {
      dataAnalysisRootId:
        parsed.dataAnalysisRootId || DEFAULT_ROOT_CONFIG.dataAnalysisRootId,
      findingRootId: parsed.findingRootId || DEFAULT_ROOT_CONFIG.findingRootId,
      esbRootId: parsed.esbRootId || DEFAULT_ROOT_CONFIG.esbRootId,
      rumusRootId: parsed.rumusRootId || DEFAULT_ROOT_CONFIG.rumusRootId,
    };
  } catch {
    return DEFAULT_ROOT_CONFIG;
  }
}

export default function App() {
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [isReauthing, setIsReauthing] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const hasActiveSessionRef = useRef(false);
  const lastFetchedFolderKeyRef = useRef('');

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

  const [activeSubApp, setActiveSubApp] = useState<McuSubApp>('CHECK');
  const [activeTab, setActiveTab] = useState<SheetTabKey>('INTITO');
  const [filterMode, setFilterMode] = useState<FilterMode>('PENDING');
  const [dateFrom, setDateFrom] = useState('ALL');
  const [dateTo, setDateTo] = useState('ALL');
  const [itemSearch, setItemSearch] = useState('');
  const [checkedRows, setCheckedRows] = useState<Record<string, boolean>>({});
  const [bulkConfirmGroupId, setBulkConfirmGroupId] = useState<string | null>(
    null
  );
  const [bulkConfirmComment, setBulkConfirmComment] = useState('');
  const [showHealthDashboard, setShowHealthDashboard] = useState(false);
  const [healthCache, setHealthCache] = useState<
    Record<string, StoreHealthRow[]>
  >({});
  const [dailySoJump, setDailySoJump] = useState<{
    key: number;
    day: number;
    query: string;
  } | null>(null);

  const [intito, setIntito] = useState<ParsedSheetTab>(EMPTY_TAB('In, TITO'));
  const [waste, setWaste] = useState<ParsedSheetTab>(
    EMPTY_TAB('Waste - Management')
  );
  const [processTab, setProcessTab] = useState<ParsedSheetTab>(
    EMPTY_TAB('Process - Management')
  );
  const [dailySo, setDailySo] = useState<DailySoTabData>(EMPTY_DAILY_SO);
  const [penyusutan, setPenyusutan] = useState<MatrixTabData>(
    EMPTY_MATRIX('PENYUSUTAN', 'Penyusutan')
  );
  const [variance, setVariance] = useState<MatrixTabData>(
    EMPTY_MATRIX('VARIANCE', 'Variance - Usage')
  );
  const [soldItem, setSoldItem] = useState<MatrixTabData>(
    EMPTY_MATRIX('SOLD_ITEM', 'Sold Item')
  );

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
  const [matrixAdjustCtx, setMatrixAdjustCtx] =
    useState<MatrixAdjustContext | null>(null);
  const [confirmation, setConfirmation] =
    useState<PendingMutationConfirmation | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const clearInFlightRef = useRef<Set<string>>(new Set());
  const loadSeqRef = useRef(0);
  const [loadedSheetNames, setLoadedSheetNames] = useState<string[]>([]);

  const [rtaRows, setRtaRows] = useState<RtaRow[]>([]);
  const [rtaLoading, setRtaLoading] = useState(false);
  const [rtaLoaded, setRtaLoaded] = useState(false);
  const [rtaError, setRtaError] = useState<string | null>(null);
  const [rtaModalCtx, setRtaModalCtx] = useState<{
    item: CheckItem;
    match: RtaMatchResult;
  } | null>(null);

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

  useEffect(() => {
    hasActiveSessionRef.current = Boolean(user && !needsAuth);
  }, [user, needsAuth]);

  const handleWorkspaceError = useCallback((err: unknown) => {
    if (err instanceof WorkspaceAuthError) {
      clearAccessToken();
      setToken(null);
      setAuthNotice(err.message);
      if (hasActiveSessionRef.current) {
        setSessionExpired(true);
      } else {
        setNeedsAuth(true);
      }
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
        setSessionExpired(false);
        setIsCheckingAuth(false);
      },
      () => {
        if (hasActiveSessionRef.current) {
          setToken(null);
          setSessionExpired(true);
        } else {
          setUser(null);
          setToken(null);
          setNeedsAuth(true);
        }
        setIsCheckingAuth(false);
      }
    );
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!token || needsAuth) return;
    const folderKey = JSON.stringify(folderConfig);
    if (lastFetchedFolderKeyRef.current === folderKey && stores.length > 0) {
      return;
    }
    lastFetchedFolderKeyRef.current = folderKey;
    fetchPeriods(token, '', 0, folderConfig);
  }, [token, needsAuth, folderConfig, stores.length, fetchPeriods]);

  const handleLogin = async () => {
    setIsLoggingIn(true);
    setAuthNotice(null);
    try {
      const result = await googleSignIn();
      lastFetchedFolderKeyRef.current = '';
      setToken(result.accessToken);
      setUser(result.user);
      setSessionExpired(false);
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

  const handleRenewSession = async () => {
    setIsReauthing(true);
    setAuthNotice(null);
    try {
      const result = await reauthGoogleSession(user?.email || undefined);
      setToken(result.accessToken);
      setUser(result.user);
      setSessionExpired(false);
      setNeedsAuth(false);
      showToast('Sesi diperbarui. Silakan lanjutkan pekerjaan.');
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : 'Pembaruan sesi dibatalkan atau pop-up diblokir browser.';
      setAuthNotice(message);
    } finally {
      setIsReauthing(false);
    }
  };

  const resetAllTabs = useCallback(() => {
    setIntito(EMPTY_TAB('In, TITO'));
    setWaste(EMPTY_TAB('Waste - Management'));
    setProcessTab(EMPTY_TAB('Process - Management'));
    setDailySo(EMPTY_DAILY_SO);
    setPenyusutan(EMPTY_MATRIX('PENYUSUTAN', 'Penyusutan'));
    setVariance(EMPTY_MATRIX('VARIANCE', 'Variance - Usage'));
    setSoldItem(EMPTY_MATRIX('SOLD_ITEM', 'Sold Item'));
    setLoadedSheetNames([]);
  }, []);

  const handleLogout = async () => {
    await logout();
    lastFetchedFolderKeyRef.current = '';
    setToken(null);
    setUser(null);
    setSessionExpired(false);
    setAuthNotice(null);
    setNeedsAuth(true);
    setSsId('');
    setStores([]);
    setFindingFile(null);
    setRtaRows([]);
    setRtaLoaded(false);
    setRtaError(null);
    setRtaModalCtx(null);
    resetAllTabs();
  };

  const handleSaveFolderConfig = (next: RootFolderConfig) => {
    setFolderConfig(next);
    lastFetchedFolderKeyRef.current = JSON.stringify(next);
    try {
      localStorage.setItem(FOLDER_PREF_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
    setSsId('');
    resetAllTabs();
    if (token) {
      fetchPeriods(token, '', 0, next);
    }
  };

  const loadStore = async (nextSsId: string) => {
    const seq = ++loadSeqRef.current;
    setSsId(nextSsId);
    setDateFrom('ALL');
    setDateTo('ALL');
    setItemSearch('');
    setCheckedRows({});
    setBulkConfirmGroupId(null);
    setBulkConfirmComment('');
    setStoreError(null);
    if (!nextSsId) {
      resetAllTabs();
      return;
    }
    if (!token) {
      setStoreError(
        'Sesi Google Workspace belum siap. Silakan muat ulang atau masuk ulang.'
      );
      resetAllTabs();
      return;
    }

    const entry = stores.find((s) => s.id === nextSsId);
    setStoreLoading(true);
    try {
      const res = await getStoreCheckData(
        nextSsId,
        token,
        entry?.mimeType,
        selectedYear,
        selectedMonth
      );
      if (seq !== loadSeqRef.current) return;
      if (!res.success) {
        setStoreError(res.error || 'Gagal membaca spreadsheet store.');
        resetAllTabs();
        return;
      }
      setIsGoogleSheet(res.isGoogleSheet);
      setLoadedSheetNames(res.sheetNames || []);
      setIntito(res.intito);
      setWaste(res.waste);
      setProcessTab(res.process);
      setDailySo(res.dailySo);
      setPenyusutan(res.penyusutan);
      setVariance(res.variance);
      setSoldItem(res.soldItem);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      if (!handleWorkspaceError(err)) {
        setStoreError(
          err instanceof Error ? err.message : 'Gagal membaca file store.'
        );
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setStoreLoading(false);
      }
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

  const normStatus = (st?: string) =>
    String(st || '')
      .trim()
      .toUpperCase();

  const isUncheckedStatus = (st?: string) => {
    const s = normStatus(st);
    return (
      s !== 'CLEAR' &&
      s !== 'TO BE CONFIRM' &&
      s !== 'ADJUST BY CC' &&
      s !== 'NOT CLEAR'
    );
  };

  const countPending = (t: ParsedSheetTab) =>
    t.groups.reduce(
      (acc, g) =>
        acc + g.items.filter((it) => isUncheckedStatus(it.status)).length,
      0
    );

  const countTbc = (t: ParsedSheetTab) =>
    t.groups.reduce(
      (acc, g) =>
        acc +
        g.items.filter((it) => normStatus(it.status) === 'TO BE CONFIRM')
          .length,
      0
    );

  const countNotClear = (t: ParsedSheetTab) =>
    t.groups.reduce(
      (acc, g) =>
        acc +
        g.items.filter((it) => normStatus(it.status) === 'NOT CLEAR').length,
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

  const hasWasteRetur = useMemo(
    () =>
      (waste.groups || []).some(
        (g) =>
          isReturCategory(g.kategori) ||
          g.items.some((it) => isReturCategory(it.kategori))
      ),
    [waste.groups]
  );

  const fetchRta = useCallback(
    async (forceRefresh = false) => {
      if (!token) return;
      setRtaLoading(true);
      setRtaError(null);
      try {
        const res = await getRtaData(token, forceRefresh);
        setRtaRows(res.rows);
        setRtaLoaded(true);
        if (forceRefresh) {
          showToast(`Data RTA diperbarui (${res.rows.length} baris)`);
        }
      } catch (err) {
        if (!handleWorkspaceError(err)) {
          const msg =
            err instanceof Error
              ? err.message
              : 'Gagal memuat data Sheet RTA.';
          setRtaError(msg);
          setRtaLoaded(true);
        }
      } finally {
        setRtaLoading(false);
      }
    },
    [token, handleWorkspaceError, showToast]
  );

  useEffect(() => {
    if (token && hasWasteRetur && !rtaLoaded && !rtaLoading) {
      fetchRta(false);
    }
  }, [token, hasWasteRetur, rtaLoaded, rtaLoading, fetchRta]);

  const rtaMatchByRow = useMemo(() => {
    const map: Record<number, RtaMatchResult> = {};
    if (!hasWasteRetur || !rtaLoaded || rtaRows.length === 0) return map;
    for (const g of waste.groups || []) {
      for (const it of g.items) {
        if (isReturCategory(it.kategori) || isReturCategory(g.kategori)) {
          map[it.row] = matchWasteReturToRta(
            it,
            currentStoreName,
            stores,
            ssId,
            rtaRows,
            selectedYear,
            selectedMonth
          );
        }
      }
    }
    return map;
  }, [
    hasWasteRetur,
    rtaLoaded,
    rtaRows,
    waste.groups,
    currentStoreName,
    stores,
    ssId,
    selectedYear,
    selectedMonth,
  ]);

  const activeSheetUrl = useMemo(() => {
    if (!ssId) return '';
    const isSheet = currentStoreObj ? currentStoreObj.isGoogleSheet : isGoogleSheet;
    if (!isSheet) {
      return `https://drive.google.com/file/d/${encodeURIComponent(ssId)}/view`;
    }
    const gidMap: Record<SheetTabKey, number | undefined> = {
      INTITO: intito.sheetId,
      WASTE: waste.sheetId,
      PROCESS: processTab.sheetId,
      DAILY_SO: dailySo.sheetId,
      PENYUSUTAN: penyusutan.sheetId,
      VARIANCE: variance.sheetId,
      SOLD_ITEM: soldItem.sheetId,
      ANALYST: variance.sheetId,
    };
    const gid = gidMap[activeTab];
    return `https://docs.google.com/spreadsheets/d/${encodeURIComponent(ssId)}/edit${
      gid !== undefined ? `#gid=${gid}` : ''
    }`;
  }, [
    ssId,
    currentStoreObj,
    isGoogleSheet,
    activeTab,
    intito.sheetId,
    waste.sheetId,
    processTab.sheetId,
    dailySo.sheetId,
    penyusutan.sheetId,
    variance.sheetId,
    soldItem.sheetId,
  ]);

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
    const q = itemSearch.trim().toLowerCase();
    const itemMatchesQuery = (
      it: CheckGroup['items'][number],
      g: CheckGroup
    ) => {
      if (!q) return true;
      return (
        it.item.toLowerCase().includes(q) ||
        it.kategori.toLowerCase().includes(q) ||
        (it.store || g.store || '').toLowerCase().includes(q) ||
        it.carIssues.some((issue) => issue.toLowerCase().includes(q))
      );
    };

    const hasFrom = dateFrom !== 'ALL';
    const hasTo = dateTo !== 'ALL';
    const fromNum = hasFrom ? Number(dateFrom) : NaN;
    const toNum = hasTo ? Number(dateTo) : NaN;
    const useNumericRange =
      (!hasFrom || Number.isFinite(fromNum)) &&
      (!hasTo || Number.isFinite(toNum));
    const lowNum =
      useNumericRange && hasFrom && hasTo ? Math.min(fromNum, toNum) : fromNum;
    const highNum =
      useNumericRange && hasFrom && hasTo ? Math.max(fromNum, toNum) : toNum;

    return (curTabData.groups || []).filter((g) => {
      if (hasFrom || hasTo) {
        const gDateStr = String(g.date);
        const gDateNum = Number(gDateStr);
        if (useNumericRange && Number.isFinite(gDateNum)) {
          if (hasFrom && gDateNum < lowNum) return false;
          if (hasTo && gDateNum > highNum) return false;
        } else {
          if (hasFrom && gDateStr !== dateFrom && gDateStr !== dateTo) {
            return false;
          }
          if (!hasFrom && hasTo && gDateStr !== dateTo) return false;
        }
      }
      const activeItems = g.items.filter((it) => it.status !== 'ADJUST BY CC');
      if (activeItems.length === 0) return false;

      const matchedItems = q
        ? activeItems.filter((it) => itemMatchesQuery(it, g))
        : activeItems;
      if (matchedItems.length === 0) return false;

      if (filterMode === 'PENDING') {
        return matchedItems.some((it) => isUncheckedStatus(it.status));
      }
      if (filterMode === 'TBC') {
        return matchedItems.some(
          (it) => normStatus(it.status) === 'TO BE CONFIRM'
        );
      }
      if (filterMode === 'NOT_CLEAR') {
        return matchedItems.some((it) => normStatus(it.status) === 'NOT CLEAR');
      }
      if (filterMode === 'CAR') {
        return matchedItems.some(
          (it) => it.hasCarAnomaly && it.status !== 'CLEAR'
        );
      }
      if (filterMode === 'CLEAR') {
        return activeItems.every((it) => it.status === 'CLEAR');
      }
      return true;
    });
  }, [curTabData.groups, dateFrom, dateTo, filterMode, itemSearch]);

  const activeSjModal = useMemo(() => {
    if (!sjModalGroup) return null;
    const tData = getTabState(sjModalGroup.tab);
    const group = tData.groups.find((g) => g.groupId === sjModalGroup.groupId);
    if (!group) return null;
    return { tab: sjModalGroup.tab, group, sheetName: tData.sheetName };
  }, [sjModalGroup, getTabState]);

  const closeCompareModal = useCallback(() => {
    setCompareState({
      isOpen: false,
      groupId: '',
      opp: null,
      loading: false,
      error: null,
    });
  }, []);

  const isTransferCompareGroup = useCallback(
    (tab: SheetTabKey, group: CheckGroup) =>
      tab === 'INTITO' &&
      /TRANSFER|TI|TO/i.test(group.kategori) &&
      Boolean(group.store),
    []
  );

  const openGroupByNav = useCallback(
    (tab: SheetTabKey, group: CheckGroup) => {
      if (isTransferCompareGroup(tab, group)) {
        setSjModalGroup(null);
        void openCompareModal(group);
      } else {
        closeCompareModal();
        setSjModalGroup({ tab, groupId: group.groupId });
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isTransferCompareGroup, closeCompareModal, stores, ssId, token, compareCache, handleWorkspaceError]
  );

  const buildGroupNavInfo = useCallback(
    (tab: SheetTabKey, groupId: string) => {
      const sourceList =
        tab === activeTab && filteredGroups.some((g) => g.groupId === groupId)
          ? filteredGroups
          : getTabState(tab).groups;
      const idx = sourceList.findIndex((g) => g.groupId === groupId);
      if (idx === -1 || sourceList.length <= 1) return null;
      return {
        index: idx,
        total: sourceList.length,
        canPrev: idx > 0,
        canNext: idx < sourceList.length - 1,
        onPrev: () => {
          if (idx > 0) openGroupByNav(tab, sourceList[idx - 1]);
        },
        onNext: () => {
          if (idx < sourceList.length - 1) {
            openGroupByNav(tab, sourceList[idx + 1]);
          }
        },
      };
    },
    [activeTab, filteredGroups, getTabState, openGroupByNav]
  );

  const sjModalNavInfo = useMemo(() => {
    if (!activeSjModal) return null;
    return buildGroupNavInfo(activeSjModal.tab, activeSjModal.group.groupId);
  }, [activeSjModal, buildGroupNavInfo]);

  const compareModalNavInfo = useMemo(() => {
    if (!compareState.isOpen || !compareState.groupId) return null;
    return buildGroupNavInfo('INTITO', compareState.groupId);
  }, [compareState.isOpen, compareState.groupId, buildGroupNavInfo]);

  const crossTabIndex = useMemo(
    () => buildCrossTabIndex({ intito, waste, processTab, dailySo }),
    [intito, waste, processTab, dailySo]
  );

  const handleJumpFromVariance = useCallback(
    (tab: CrossCheckTargetTab, day: number, query: string) => {
      setShowHealthDashboard(false);
      setActiveTab(tab);
      if (tab === 'DAILY_SO') {
        setDailySoJump({ key: Date.now(), day, query });
      } else {
        setFilterMode('ALL');
        setItemSearch(query);
        const targetTab =
          tab === 'INTITO' ? intito : tab === 'WASTE' ? waste : processTab;
        const matchedDate = targetTab.dates.find(
          (d) => Number(String(d).split('/')[0]) === day
        );
        if (matchedDate) {
          setDateFrom(matchedDate);
          setDateTo(matchedDate);
        } else {
          setDateFrom('ALL');
          setDateTo('ALL');
        }
      }
    },
    [intito, waste, processTab]
  );

  const handleCheckInTitoFromDailySo = useCallback(
    (itemName: string, day: number) => {
      const cleanQuery =
        String(itemName || '')
          .replace(/\(.*?\)/g, '')
          .replace(/\s+/g, ' ')
          .trim() || String(itemName || '').trim();
      setShowHealthDashboard(false);
      setActiveTab('INTITO');
      setFilterMode('ALL');
      setDateFrom('ALL');
      setDateTo('ALL');
      setItemSearch(cleanQuery);

      const qLower = cleanQuery.toLowerCase();
      let matchedCount = 0;
      for (const g of intito.groups) {
        for (const it of g.items) {
          if (it.item.toLowerCase().includes(qLower)) matchedCount++;
        }
      }
      if (matchedCount > 0) {
        showToast(
          `Ditemukan ${matchedCount} baris In, TITO "${cleanQuery}" (fokus cek Tgl ${day}).`
        );
      } else {
        showToast(
          `Tidak ditemukan In, TITO "${cleanQuery}" pada bulan ini (cek Tgl ${day}).`
        );
      }
    },
    [intito.groups, showToast]
  );

  const activeCompareGroup = useMemo(() => {
    if (!compareState.isOpen) return null;
    return (
      intito.groups.find((g) => g.groupId === compareState.groupId) || null
    );
  }, [compareState.isOpen, compareState.groupId, intito.groups]);

  const adjustFallbackOptions = useMemo<Partial<AdjustFieldOptions>>(() => {
    const targetTab = adjustCtx?.tab || activeTab;
    const targetParsed = getTabState(targetTab);
    const tabItems = targetParsed.groups.flatMap((g) => g.items);

    const kategoriDefaults =
      targetTab === 'INTITO' ? ['IN', 'Transfer IN', 'Transfer OUT'] : [];

    const kategori = dedupeOptionStrings(
      targetParsed.groups.map((g) => g.kategori),
      tabItems.map((it) => it.kategori),
      kategoriDefaults
    );

    const store = dedupeOptionStrings(
      intito.groups.map((g) => g.store),
      ['Warehouse / Supplier', 'Pusat'],
      stores.map((s) => s.name)
    );

    const item = dedupeOptionStrings(
      tabItems.map((it) => it.item),
      dailySo.items.map((it) => it.item),
      penyusutan.items.map((it) => it.item),
      variance.items.map((it) => it.item),
      soldItem.items.map((it) => it.item)
    );

    const stdUoms = [
      'Botol',
      'Gram',
      'Kg',
      'Liter',
      'Ml',
      'Pack',
      'Pcs',
      'Box',
      'Roll',
      'Kaleng',
    ];

    const uom = dedupeOptionStrings(
      tabItems.map((it) => it.uom || ''),
      dailySo.items.flatMap((it) => [it.uomUtuh, it.uomPotong]),
      stdUoms
    );

    const uomIn = dedupeOptionStrings(
      tabItems.map((it) => it.uomIn || ''),
      uom
    );

    const uomOut = dedupeOptionStrings(
      tabItems.map((it) => it.uomOut || ''),
      uom
    );

    return { kategori, store, item, uom, uomIn, uomOut };
  }, [
    adjustCtx?.tab,
    activeTab,
    getTabState,
    intito.groups,
    stores,
    dailySo.items,
    penyusutan.items,
    variance.items,
    soldItem.items,
  ]);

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

  const toggleCheckRow = (tab: SheetTabKey, row: number) => {
    const key = `${tab}:${row}`;
    setCheckedRows((prev) => {
      const next = { ...prev };
      if (next[key]) delete next[key];
      else next[key] = true;
      return next;
    });
  };

  const clearGroupChecks = (tab: SheetTabKey, rows: number[]) => {
    setCheckedRows((prev) => {
      const next = { ...prev };
      rows.forEach((r) => {
        delete next[`${tab}:${r}`];
      });
      return next;
    });
  };

  const requestClearWholeGroup = (
    tab: SheetTabKey,
    group: CheckGroup,
    onlyRows?: number[]
  ) => {
    if (!token || !ssId) return;
    if (!isGoogleSheet) {
      showToast(
        'File Excel (.xlsx) hanya mode baca. Konversi ke Google Sheets untuk menyimpan.'
      );
      return;
    }

    const tabData = getTabState(tab);
    const hasOnlyRows = Array.isArray(onlyRows) && onlyRows.length > 0;
    const onlyRowSet = hasOnlyRows ? new Set(onlyRows) : null;
    const targets = group.items.filter((it) => {
      const st = String(it.status || '').toUpperCase();
      if (st === 'CLEAR' || st === 'ADJUST BY CC') return false;
      if (onlyRowSet) return onlyRowSet.has(it.row);
      return st !== 'TO BE CONFIRM' && st !== 'NOT CLEAR';
    });
    const skippedProtected = onlyRowSet
      ? 0
      : group.items.filter((it) => {
          const st = String(it.status || '').toUpperCase();
          return st === 'TO BE CONFIRM' || st === 'NOT CLEAR';
        }).length;

    if (targets.length === 0) {
      if (skippedProtected > 0) {
        showToast(
          `${skippedProtected} item masih To Be Confirm / Not Clear (dilewati). Centang jika ingin di-CLEAR.`
        );
      }
      return;
    }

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
        let groupIsNowAllClear = false;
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
            const remainingActive = nextItems.filter(
              (it) => it.status !== 'ADJUST BY CC'
            );
            groupIsNowAllClear =
              remainingActive.length === 0 ||
              remainingActive.every((it) => it.status === 'CLEAR');
            return { ...g, items: nextItems, isAllClear: groupIsNowAllClear };
          }),
        }));
        clearGroupChecks(
          tab,
          targets.map((t) => t.row)
        );
        if (sjModalGroup?.groupId === group.groupId && groupIsNowAllClear) {
          setSjModalGroup(null);
        }
        showToast(
          skippedProtected > 0
            ? `Ditandai CLEAR (${targets.length} item · ${skippedProtected} TBC/Not Clear dilewati)`
            : `Ditandai CLEAR (${targets.length} item)`
        );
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

  const requestConfirmWholeGroup = (
    tab: SheetTabKey,
    group: CheckGroup,
    comment: string,
    onlyRows?: number[]
  ) => {
    if (!token || !ssId) return;
    if (!isGoogleSheet) {
      showToast(
        'File Excel (.xlsx) hanya mode baca. Konversi ke Google Sheets untuk menyimpan.'
      );
      return;
    }

    const tabData = getTabState(tab);
    const hasOnlyRows = Array.isArray(onlyRows) && onlyRows.length > 0;
    const onlyRowSet = hasOnlyRows ? new Set(onlyRows) : null;
    const targets = group.items.filter((it) => {
      const st = String(it.status || '').toUpperCase();
      if (st === 'CLEAR' || st === 'ADJUST BY CC') return false;
      if (onlyRowSet) return onlyRowSet.has(it.row);
      return st !== 'TO BE CONFIRM';
    });

    if (targets.length === 0) {
      showToast(
        'Tidak ada item baru untuk di-Confirm. Centang item jika ingin memperbarui catatan.'
      );
      return;
    }

    const cleanComment = comment.trim();
    const executeConfirmGroup = async () => {
      const flightKey = `confirm-group:${tab}:${group.groupId}`;
      if (clearInFlightRef.current.has(flightKey)) return;
      clearInFlightRef.current.add(flightKey);
      try {
        const indCol = tabData.cols.ind || 8;
        const updates = targets.map((it) => ({
          row: it.row,
          status: 'TO BE CONFIRM',
          comment: cleanComment,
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
          showToast(res.error || 'Gagal menyimpan TO BE CONFIRM grup.');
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
                    status: 'TO BE CONFIRM',
                    comment: cleanComment || it.comment || '',
                  }
                : it
            );
            const remainingActive = nextItems.filter(
              (it) => it.status !== 'ADJUST BY CC'
            );
            return {
              ...g,
              items: nextItems,
              isAllClear:
                remainingActive.length === 0 ||
                remainingActive.every((it) => it.status === 'CLEAR'),
            };
          }),
        }));
        clearGroupChecks(
          tab,
          targets.map((t) => t.row)
        );
        setBulkConfirmGroupId(null);
        setBulkConfirmComment('');
        setConfirmation(null);
        showToast(`Ditandai TO BE CONFIRM (${targets.length} item)`);
      } catch (err) {
        setConfirmation(null);
        if (!handleWorkspaceError(err)) {
          showToast(
            err instanceof Error
              ? err.message
              : 'Gagal menyimpan TO BE CONFIRM grup.'
          );
        }
      } finally {
        clearInFlightRef.current.delete(flightKey);
      }
    };

    setConfirmation({
      title: `Confirm Grup (${targets.length} Item)`,
      description: `Tandai ${targets.length} item dalam grup ini sebagai TO BE CONFIRM di Google Sheets?`,
      details: [
        `Store: ${currentStoreName}`,
        `Sheet: ${tabData.sheetName}`,
        `Grup: Tgl ${group.date || '-'} · ${group.kategori}${group.store ? ` (${group.store})` : ''}`,
        `Jumlah item: ${targets.length} item`,
        ...(cleanComment ? [`Comment sel: "${cleanComment}"`] : []),
      ],
      confirmLabel: `Simpan Confirm (${targets.length})`,
      tone: 'amber',
      onConfirm: executeConfirmGroup,
    });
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
          imgUrl: g.imgUrl,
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
    comment: string,
    arfiPayload: AdjustArfiPayload | null
  ) => {
    if (!token) return;
    const summaryLines = Object.entries(fields)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => `${k}: ${String(v)}`);
    summaryLines.push('Color Indicator → ADJUST BY CC (#ff9900)');
    if (comment) summaryLines.push(`Catatan: "${comment}"`);
    if (arfiPayload?.writeToArfi && findingFile?.id) {
      summaryLines.push(
        `Master Finding (${arfiPayload.targetRegion}): ${arfiPayload.targetStoreName} · ${arfiPayload.findingSheet} · ${arfiPayload.findingItem} · ${arfiPayload.klasifikasi} · ${arfiPayload.status} (${arfiPayload.followUp})`
      );
    }

    setConfirmation({
      title:
        arfiPayload?.writeToArfi && findingFile?.id
          ? 'Simpan Adjust & Kirim Master Finding'
          : 'Simpan Adjust & Set ADJUST BY CC',
      description:
        arfiPayload?.writeToArfi && findingFile?.id
          ? `Perbarui baris ${ctx.row} pada sheet '${ctx.sheetName}' dan catat temuan ke Master Daily Finding?`
          : `Perbarui baris ${ctx.row} pada sheet '${ctx.sheetName}'? Sel yang berubah akan ditandai oranye.`,
      details: summaryLines,
      confirmLabel:
        arfiPayload?.writeToArfi && findingFile?.id
          ? 'Simpan & Kirim'
          : 'Simpan Adjust',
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
            setConfirmation(null);
            showToast(res.error || 'Gagal menyimpan adjust.');
            return;
          }

          let arfiMsg = '';
          let arfiErrorMsg = '';
          if (arfiPayload?.writeToArfi && findingFile?.id) {
            const arfiRes = await appendArfiFindingRow(
              {
                findingFileId: findingFile.id,
                targetRegion: arfiPayload.targetRegion,
                year: Number(selectedYear) || new Date().getFullYear(),
                month: Number(selectedMonth) || new Date().getMonth() + 1,
                dataDate: arfiPayload.dataDate,
                dateConfirm: arfiPayload.dateConfirm,
                storeName: arfiPayload.targetStoreName,
                klasifikasi: arfiPayload.klasifikasi,
                findingSheet: arfiPayload.findingSheet,
                item: arfiPayload.findingItem,
                status: arfiPayload.status,
                followUp: arfiPayload.followUp,
                evidenceUrl: arfiPayload.evidenceUrl,
              },
              token
            );
            if (arfiRes.success) {
              arfiMsg = ` → Master Finding ${arfiRes.region} baris ${arfiRes.row}`;
            } else {
              arfiErrorMsg =
                arfiRes.error || 'Gagal menulis ke Master Daily Finding.';
            }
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
          if (arfiErrorMsg) {
            showToast(
              `Adjust sheet berhasil, namun ${arfiErrorMsg}`
            );
          } else {
            showToast(`Berhasil Adjust & Set ADJUST BY CC${arfiMsg}`);
          }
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
    const targetGroupId = group.groupId;
    setCompareState({
      isOpen: true,
      groupId: targetGroupId,
      opp,
      loading: Boolean(opp && !compareCache[opp.id]),
      error: null,
    });

    if (!opp || !token || compareCache[opp.id]) return;

    try {
      const res = await getCompareInTitoData(opp.id, token, opp.mimeType);
      if (!res.success || !res.data) {
        setCompareState((prev) =>
          prev.groupId !== targetGroupId
            ? prev
            : {
                ...prev,
                loading: false,
                error: res.error || 'Gagal membaca data store lawan.',
              }
        );
        return;
      }
      setCompareCache((prev) => ({ ...prev, [opp.id]: res.data! }));
      setCompareState((prev) =>
        prev.groupId !== targetGroupId ? prev : { ...prev, loading: false }
      );
    } catch (err) {
      if (!handleWorkspaceError(err)) {
        setCompareState((prev) =>
          prev.groupId !== targetGroupId
            ? prev
            : {
                ...prev,
                loading: false,
                error:
                  err instanceof Error
                    ? err.message
                    : 'Gagal membaca store lawan.',
              }
        );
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
      imgUrl: isOpp && match ? match.imgUrl : activeCompareGroup.imgUrl,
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

    const anomalyArea = dailySoAdjustCtx?.anomaly?.area;
    const anyChanged = payload.utuhChanged || payload.potongChanged;
    const updateUtuh = anyChanged
      ? payload.utuhChanged
      : anomalyArea === 'Utuh' ||
        anomalyArea === 'Utuh & Potong' ||
        !anomalyArea;
    const updatePotong = anyChanged
      ? payload.potongChanged
      : anomalyArea === 'Potong' || anomalyArea === 'Utuh & Potong';

    if (payload.updateStoreSheet) {
      const changedParts: string[] = [];
      if (updateUtuh) changedParts.push(`Utuh = ${payload.utuhVal}`);
      if (updatePotong) changedParts.push(`Potong = ${payload.potongVal}`);
      details.push(
        `Daily - SO: ${changedParts.join(', ')}${payload.markAdjusted ? ' (#ff9900 + Note ADJUST BY CC hanya pada sel diubah)' : ''}`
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
                utuhVal: updateUtuh ? payload.utuhVal : undefined,
                potongVal: updatePotong ? payload.potongVal : undefined,
                markAdjusted: payload.markAdjusted,
                markUtuhAdjusted: payload.markAdjusted && updateUtuh,
                markPotongAdjusted: payload.markAdjusted && updatePotong,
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
                const finalUtuh = updateUtuh ? nextUtuh : (oldCell?.utuh ?? 0);
                const finalPotong = updatePotong
                  ? nextPotong
                  : (oldCell?.potong ?? 0);
                const nextCell = {
                  day: payload.day,
                  utuh: finalUtuh,
                  potong: finalPotong,
                  total: finalUtuh + finalPotong,
                  utuhRaw: updateUtuh
                    ? String(payload.utuhVal)
                    : (oldCell?.utuhRaw ?? String(finalUtuh)),
                  potongRaw: updatePotong
                    ? String(payload.potongVal)
                    : (oldCell?.potongRaw ?? String(finalPotong)),
                  adjustedByCc:
                    payload.markAdjusted || Boolean(oldCell?.adjustedByCc),
                  utuhNote:
                    payload.markAdjusted && updateUtuh
                      ? `Cost Control [ADJUST BY CC]: ${payload.comment}`
                      : oldCell?.utuhNote,
                  potongNote:
                    payload.markAdjusted && updatePotong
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

  const requestMatrixAdjustSubmit = (payload: MatrixAdjustSubmitPayload) => {
    if (!token) return;

    const details: string[] = [
      `Store: ${currentStoreName}`,
      `Sheet: ${payload.sheetName} · ${payload.itemName} (Tgl ${payload.day})`,
    ];

    if (payload.updateStoreSheet) {
      details.push(
        `Sheet Store:${payload.editCellValue ? ` Nilai=${payload.primaryVal}` : ''}${payload.markAdjusted ? ' #ff9900 + Note ADJUST BY CC' : ''}`
      );
    }
    if (payload.writeToArfi && findingFile) {
      details.push(
        `Master Finding (${payload.targetRegion}): ${payload.findingItem} · ${payload.klasifikasi} · ${payload.status} (${payload.followUp})`
      );
    }

    setConfirmation({
      title: `Konfirmasi Adjust ${payload.sheetName}`,
      description:
        'Terapkan penyesuaian ini ke Google Sheets sesuai pilihan Anda?',
      details,
      confirmLabel: 'Simpan & Proses',
      tone: 'blue',
      onConfirm: async () => {
        try {
          if (payload.updateStoreSheet) {
            const storeRes = await markMatrixDayAdjusted(
              {
                spreadsheetId: ssId,
                sheetName: payload.sheetName,
                sheetId: payload.sheetId,
                row: payload.row,
                colIndices: payload.colIndices,
                markAdjusted: payload.markAdjusted,
                comment: payload.comment,
                primaryVal: payload.editCellValue
                  ? payload.primaryVal
                  : undefined,
                primaryCol: payload.editCellValue
                  ? payload.primaryCol
                  : undefined,
              },
              token
            );
            if (!storeRes.success) {
              setConfirmation(null);
              showToast(
                storeRes.error || `Gagal memperbarui ${payload.sheetName}.`
              );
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
            const setter =
              payload.kind === 'PENYUSUTAN'
                ? setPenyusutan
                : payload.kind === 'VARIANCE'
                  ? setVariance
                  : setSoldItem;

            setter((prev) => {
              let nextRedTotal = 0;
              const nextItems = prev.items.map((it) => {
                if (it.row !== payload.row) {
                  for (const c of Object.values(it.days)) {
                    if (c.isRedHighlight && !c.adjustedByCc) nextRedTotal++;
                  }
                  return it;
                }
                const oldCell = it.days[payload.day];
                const updatedCell = oldCell
                  ? {
                      ...oldCell,
                      valRaw: payload.editCellValue
                        ? payload.primaryVal
                        : oldCell.valRaw,
                      adjustedByCc:
                        payload.markAdjusted || oldCell.adjustedByCc,
                      note: payload.markAdjusted
                        ? `Cost Control [ADJUST BY CC]: ${payload.comment}`
                        : oldCell.note,
                    }
                  : oldCell;
                const nextDays = updatedCell
                  ? { ...it.days, [payload.day]: updatedCell }
                  : it.days;
                let itemRed = 0;
                for (const c of Object.values(nextDays)) {
                  if (c.isRedHighlight && !c.adjustedByCc) {
                    itemRed++;
                    nextRedTotal++;
                  }
                }
                const nextAnomalies = it.anomalies.filter(
                  (a) => a.date !== payload.day
                );
                return {
                  ...it,
                  days: nextDays,
                  anomalies: nextAnomalies,
                  hasAnomaly: nextAnomalies.length > 0,
                  redHighlightCount: itemRed,
                  hasRedHighlight: itemRed > 0,
                };
              });

              return {
                ...prev,
                items: nextItems,
                anomalies: prev.anomalies.filter(
                  (a) => !(a.row === payload.row && a.date === payload.day)
                ),
                redHighlightCount: nextRedTotal,
              };
            });
          }

          setConfirmation(null);
          setMatrixAdjustCtx(null);
          showToast(`Adjust ${payload.sheetName} berhasil${arfiMsg}`);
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
  const totalTbcTab = countTbc(curTabData);
  const totalNotClearTab = countNotClear(curTabData);
  const totalCarTab = countCar(curTabData);

  return (
    <div className="min-h-screen bg-[#f4f6f8] text-slate-900 pb-12">
      {/* TOP BAR CONTRACT: 1-line brand, 2 sub-apps switcher, settings & logout */}
      <header className="sticky top-0 z-30 bg-[#0b1220] text-white border-b border-slate-800 px-4 sm:px-6">
        <div className="max-w-6xl mx-auto h-14 flex items-center justify-between gap-3 sm:gap-6">
          <div className="flex items-center gap-3 sm:gap-5 min-w-0">
            <span className="text-sm sm:text-base font-bold tracking-tight whitespace-nowrap shrink-0">
              MCU
              <span className="hidden md:inline">
                {' '}
                · Mobile Checking Utility
              </span>
            </span>

            <div
              role="tablist"
              aria-label="Pilih Sub App MCU"
              className="inline-flex items-center p-1 rounded-xl bg-slate-900 border border-slate-700/80 overflow-x-auto max-w-full"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeSubApp === 'CHECK'}
                onClick={() => setActiveSubApp('CHECK')}
                className={`min-h-[32px] px-2.5 sm:px-3.5 py-1 rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                  activeSubApp === 'CHECK'
                    ? 'bg-white text-slate-950 shadow-xs'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Data Analyst Check
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeSubApp === 'ARFI'}
                onClick={() => setActiveSubApp('ARFI')}
                className={`min-h-[32px] px-2.5 sm:px-3.5 py-1 rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                  activeSubApp === 'ARFI'
                    ? 'bg-cyan-400 text-slate-950 shadow-xs'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                ARFI
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeSubApp === 'CRITICAL'}
                onClick={() => setActiveSubApp('CRITICAL')}
                className={`min-h-[32px] px-2.5 sm:px-3.5 py-1 rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                  activeSubApp === 'CRITICAL'
                    ? 'bg-rose-500 text-white shadow-xs'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Critical Finding
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="hidden sm:inline-flex min-h-[36px] px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200 items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <FolderCog className="w-3.5 h-3.5" />
              <span>Folder Drive</span>
            </button>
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

      <main
        className={
          activeSubApp === 'CHECK'
            ? 'max-w-6xl mx-auto px-4 sm:px-6 pt-4 space-y-4'
            : 'hidden'
        }
      >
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
                  resetAllTabs();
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
                    resetAllTabs();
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

        {/* BANNER STORE TERPILIH & TAUTAN BUKA SHEET */}
        {ssId && (
          <section className="bg-white border border-slate-200 rounded-2xl px-4 py-3 shadow-xs flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-slate-500 flex items-center gap-1.5">
                <span>Data Analysis Store</span>
                {currentStoreObj?.region && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold text-slate-600">
                      {currentStoreObj.region}
                    </span>
                  </>
                )}
                {!isGoogleSheet && (
                  <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold">
                    .xlsx
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-baseline gap-2.5 mt-0.5">
                <h2 className="text-base sm:text-lg font-bold text-slate-900 tracking-tight">
                  {currentStoreName}
                </h2>
                {activeSheetUrl && (
                  <a
                    href={activeSheetUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs sm:text-sm font-semibold text-blue-600 hover:text-blue-800 underline underline-offset-2"
                  >
                    <span>Buka Sheet</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowHealthDashboard((v) => !v)}
                className={`min-h-[36px] px-3 py-1.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  showHealthDashboard
                    ? 'bg-blue-600 border-blue-600 text-white hover:bg-blue-700'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Activity className="w-3.5 h-3.5" />
                <span>Peta Kesehatan</span>
              </button>
              <button
                type="button"
                disabled={storeLoading}
                onClick={() => {
                  setShowHealthDashboard(false);
                  loadStore(ssId);
                }}
                className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 shrink-0"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${storeLoading ? 'animate-spin' : ''}`}
                />
                <span>Muat Ulang</span>
              </button>
            </div>
          </section>
        )}

        {/* SEGMENTED SHEET TABS & FILTER BAR */}
        {ssId && !storeLoading && !storeError && !showHealthDashboard && (
          <>
            <div className="flex overflow-x-auto gap-1.5 bg-slate-200/80 p-1 rounded-xl">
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
                  [
                    'PENYUSUTAN',
                    'Penyusutan',
                    penyusutan.anomalies.length || penyusutan.redHighlightCount,
                    penyusutan.anomalies.length > 0 ||
                      penyusutan.redHighlightCount > 0,
                  ],
                  [
                    'VARIANCE',
                    'Variance',
                    variance.anomalies.length || variance.redHighlightCount,
                    variance.anomalies.length > 0 ||
                      variance.redHighlightCount > 0,
                  ],
                  [
                    'SOLD_ITEM',
                    'Sold Item',
                    soldItem.redHighlightCount,
                    soldItem.redHighlightCount > 0,
                  ],
                  ['ANALYST', 'Auto Store Analyst Problem', null, false],
                ] as const
              )
                .filter(([key]) => {
                  if (key === 'SOLD_ITEM' && !SHOW_SOLD_ITEM_MENU) return false;
                  if (key === 'ANALYST' && !SHOW_AUTO_ANALYST_MENU) return false;
                  return true;
                })
                .map(([key, label, cnt, isAlertBadge]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setActiveTab(key);
                    setDateFrom('ALL');
                    setDateTo('ALL');
                  }}
                  className={`min-h-[40px] flex-1 min-w-fit px-3 py-2 rounded-lg text-xs font-semibold transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 ${
                    activeTab === key
                      ? 'bg-[#0b1220] text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {key === 'ANALYST' && (
                    <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>{label}</span>
                  {cnt !== null && (
                    <span
                      className={`font-mono-tabular text-[11px] px-1.5 py-0.5 rounded-md ${
                        isAlertBadge
                          ? 'bg-red-600 text-white'
                          : activeTab === key
                            ? 'bg-white/20 text-white'
                            : 'bg-slate-300/70 text-slate-700'
                      }`}
                    >
                      {cnt}
                    </span>
                  )}
                </button>
              ))}
            </div>

            {(activeTab === 'INTITO' ||
              activeTab === 'WASTE' ||
              activeTab === 'PROCESS') && (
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
                      {totalPendingTab > 0 ? ` (${totalPendingTab})` : ''}
                    </button>
                    <button
                      type="button"
                      onClick={() => setFilterMode('TBC')}
                      className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                        filterMode === 'TBC'
                          ? 'bg-amber-600 border-amber-600 text-white'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-amber-50'
                      }`}
                    >
                      To Be Confirm
                      {totalTbcTab > 0 ? ` (${totalTbcTab})` : ''}
                    </button>
                    <button
                      type="button"
                      onClick={() => setFilterMode('NOT_CLEAR')}
                      className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                        filterMode === 'NOT_CLEAR'
                          ? 'bg-rose-600 border-rose-600 text-white'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-rose-50'
                      }`}
                    >
                      Not Clear
                      {totalNotClearTab > 0 ? ` (${totalNotClearTab})` : ''}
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

                  <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                    <div className="relative flex-1 sm:w-60">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={itemSearch}
                        onChange={(e) => setItemSearch(e.target.value)}
                        placeholder="Cari nama item / anomali..."
                        aria-label="Cari nama item"
                        className="w-full min-h-[38px] pl-8 pr-8 py-1.5 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm text-slate-800 outline-none focus:border-blue-500"
                      />
                      {itemSearch && (
                        <button
                          type="button"
                          onClick={() => setItemSearch('')}
                          aria-label="Hapus pencarian item"
                          className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-slate-400 hover:text-slate-700"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 w-full sm:w-auto">
                      <select
                        value={dateFrom}
                        onChange={(e) => {
                          const next = e.target.value;
                          setDateFrom(next);
                          if (
                            next !== 'ALL' &&
                            dateTo !== 'ALL' &&
                            Number(next) > Number(dateTo)
                          ) {
                            setDateTo(next);
                          }
                        }}
                        aria-label="Dari tanggal"
                        className="flex-1 sm:flex-none min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm font-semibold text-slate-800 outline-none focus:border-blue-500"
                      >
                        <option value="ALL">Dari: Semua</option>
                        {curTabData.dates.map((d) => (
                          <option key={d} value={d}>
                            Tgl {d}
                          </option>
                        ))}
                      </select>
                      <span className="text-xs font-semibold text-slate-400 shrink-0">
                        –
                      </span>
                      <select
                        value={dateTo}
                        onChange={(e) => {
                          const next = e.target.value;
                          setDateTo(next);
                          if (
                            next !== 'ALL' &&
                            dateFrom !== 'ALL' &&
                            Number(next) < Number(dateFrom)
                          ) {
                            setDateFrom(next);
                          }
                        }}
                        aria-label="Sampai tanggal"
                        className="flex-1 sm:flex-none min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm font-semibold text-slate-800 outline-none focus:border-blue-500"
                      >
                        <option value="ALL">Sampai: Semua</option>
                        {curTabData.dates
                          .filter(
                            (d) =>
                              dateFrom === 'ALL' ||
                              !Number.isFinite(Number(d)) ||
                              !Number.isFinite(Number(dateFrom)) ||
                              Number(d) >= Number(dateFrom)
                          )
                          .map((d) => (
                            <option key={d} value={d}>
                              Tgl {d}
                            </option>
                          ))}
                      </select>
                      {(dateFrom !== 'ALL' || dateTo !== 'ALL') && (
                        <button
                          type="button"
                          onClick={() => {
                            setDateFrom('ALL');
                            setDateTo('ALL');
                          }}
                          title="Reset rentang tanggal"
                          aria-label="Reset rentang tanggal"
                          className="min-h-[38px] px-2 rounded-lg border border-slate-300 bg-white text-slate-500 hover:text-slate-800 hover:bg-slate-50 transition-colors shrink-0"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {curTabData.found && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 font-medium">
                    <div className="font-mono-tabular">
                      Menampilkan <strong>{filteredGroups.length}</strong> grup ·{' '}
                      <strong>{totalPendingTab}</strong> item perlu dicek
                      {totalTbcTab > 0 ? (
                        <>
                          {' '}
                          · <strong className="text-amber-700">{totalTbcTab}</strong>{' '}
                          TBC
                        </>
                      ) : null}
                      {totalNotClearTab > 0 ? (
                        <>
                          {' '}
                          ·{' '}
                          <strong className="text-rose-700">
                            {totalNotClearTab}
                          </strong>{' '}
                          Not Clear
                        </>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {activeTab === 'WASTE' && hasWasteRetur && (
                        <>
                          <button
                            type="button"
                            onClick={() => fetchRta(true)}
                            disabled={rtaLoading}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 font-semibold disabled:opacity-60"
                          >
                            <RefreshCw
                              className={`w-3 h-3 ${
                                rtaLoading ? 'animate-spin' : ''
                              }`}
                            />
                            <span>Refresh RTA</span>
                          </button>
                          <a
                            href={RTA_SHEET_URL}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold"
                          >
                            <span>Sheet RTA</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        </>
                      )}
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
                  </div>
                )}

                {activeTab === 'WASTE' && hasWasteRetur && rtaError && (
                  <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      Gagal membaca Sheet RTA (pastikan akun Google memiliki
                      akses): <strong>{rtaError}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => fetchRta(true)}
                      className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-amber-900 font-semibold hover:bg-amber-100"
                    >
                      Coba Lagi
                    </button>
                  </div>
                )}
              </>
            )}
          </>
        )}

        {/* SOLD ITEM ESB VERIFICATION (PERSISTENT ACROSS TAB SWITCHES & RELOADS) */}
        {SHOW_SOLD_ITEM_MENU && ssId && (
          <div
            className={
              !showHealthDashboard && !storeLoading && !storeError && activeTab === 'SOLD_ITEM'
                ? ''
                : 'hidden'
            }
          >
            <SoldItemEsbPanel
              spreadsheetId={ssId}
              storeName={currentStoreName}
              year={selectedYear}
              month={selectedMonth}
              isGoogleSheet={isGoogleSheet}
              token={token}
              soldItem={soldItem}
              folderConfig={folderConfig}
              onAuthError={handleWorkspaceError}
              onApplied={(msg) => {
                showToast(msg);
                loadStore(ssId);
              }}
            />
          </div>
        )}

        {/* MAIN CONTENT AREA */}
        {(!ssId || showHealthDashboard) ? (
          <StoreHealthDashboard
            stores={stores}
            year={selectedYear}
            month={selectedMonth}
            monthName={selectedMonthName}
            token={token}
            cache={healthCache}
            onUpdateCache={(periodKey, rows) =>
              setHealthCache((prev) => ({ ...prev, [periodKey]: rows }))
            }
            onSelectStore={(storeId) => {
              setShowHealthDashboard(false);
              loadStore(storeId);
            }}
            onAuthError={handleWorkspaceError}
          />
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
            jumpRequest={dailySoJump}
            onOpenAdjust={(item, day, anomaly) =>
              setDailySoAdjustCtx({ item, day, anomaly })
            }
            onCheckInTito={handleCheckInTitoFromDailySo}
          />
        ) : activeTab === 'PENYUSUTAN' ? (
          <MatrixSheetView
            data={penyusutan}
            year={selectedYear}
            month={selectedMonth}
            isGoogleSheet={isGoogleSheet}
            onOpenAdjust={(item, day, anomaly) =>
              setMatrixAdjustCtx({
                kind: 'PENYUSUTAN',
                sheetName: penyusutan.sheetName,
                sheetId: penyusutan.sheetId,
                item,
                day,
                anomaly,
              })
            }
          />
        ) : activeTab === 'VARIANCE' ? (
          <MatrixSheetView
            data={variance}
            year={selectedYear}
            month={selectedMonth}
            isGoogleSheet={isGoogleSheet}
            spreadsheetId={ssId}
            accessToken={token}
            onAuthError={handleWorkspaceError}
            crossTabIndex={crossTabIndex}
            onJumpToTab={handleJumpFromVariance}
            onOpenAdjust={(item, day, anomaly) =>
              setMatrixAdjustCtx({
                kind: 'VARIANCE',
                sheetName: variance.sheetName,
                sheetId: variance.sheetId,
                item,
                day,
                anomaly,
              })
            }
          />
        ) : SHOW_SOLD_ITEM_MENU && activeTab === 'SOLD_ITEM' ? (
          <MatrixSheetView
            data={soldItem}
            year={selectedYear}
            month={selectedMonth}
            isGoogleSheet={isGoogleSheet}
            onOpenAdjust={(item, day, anomaly) =>
              setMatrixAdjustCtx({
                kind: 'SOLD_ITEM',
                sheetName: soldItem.sheetName,
                sheetId: soldItem.sheetId,
                item,
                day,
                anomaly,
              })
            }
          />
        ) : SHOW_AUTO_ANALYST_MENU && activeTab === 'ANALYST' ? null : !curTabData.found ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-3">
            <div className="text-sm text-slate-600">
              Sheet{' '}
              <strong className="text-slate-900">{curTabData.sheetName}</strong>{' '}
              tidak ditemukan di file store ini.
            </div>
            {currentStoreObj?.fileName && (
              <div className="text-xs text-slate-500">
                File dibuka:{' '}
                <strong className="text-slate-700">
                  {currentStoreObj.fileName}
                </strong>
              </div>
            )}
            {loadedSheetNames.length > 0 && (
              <div className="text-xs text-slate-500 max-w-xl mx-auto leading-relaxed">
                Tab tersedia: {loadedSheetNames.join(', ')}
              </div>
            )}
            <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => loadStore(ssId)}
                className="min-h-[38px] px-4 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Muat Ulang Store</span>
              </button>
              {activeSheetUrl && (
                <a
                  href={activeSheetUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[38px] px-4 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <span>Buka Sheet</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          </div>
        ) : filteredGroups.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm text-slate-500">
            Tidak ada transaksi pada filter ini.
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
            {filteredGroups.map((g) => {
              const q = itemSearch.trim().toLowerCase();
              const visibleItems = g.items.filter((it) => {
                if (it.status === 'ADJUST BY CC') return false;
                if (filterMode === 'PENDING' && !isUncheckedStatus(it.status)) {
                  return false;
                }
                if (
                  filterMode === 'TBC' &&
                  normStatus(it.status) !== 'TO BE CONFIRM'
                ) {
                  return false;
                }
                if (
                  filterMode === 'NOT_CLEAR' &&
                  normStatus(it.status) !== 'NOT CLEAR'
                ) {
                  return false;
                }
                if (filterMode === 'CAR') {
                  if (!it.hasCarAnomaly || it.status === 'CLEAR') return false;
                }
                if (q) {
                  const hit =
                    it.item.toLowerCase().includes(q) ||
                    it.kategori.toLowerCase().includes(q) ||
                    (it.store || g.store || '').toLowerCase().includes(q) ||
                    it.carIssues.some((issue) =>
                      issue.toLowerCase().includes(q)
                    );
                  if (!hit) return false;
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
                    <div className="flex flex-wrap items-center gap-2 text-xs min-w-0">
                      <div className="flex items-center gap-1.5">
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

                      {(activeTab === 'INTITO' || activeTab === 'WASTE') && (
                        <button
                          type="button"
                          onClick={() =>
                            setSjModalGroup({
                              tab: activeTab,
                              groupId: g.groupId,
                            })
                          }
                          className={`min-h-[28px] px-2.5 py-1 rounded-lg text-[11px] font-semibold border inline-flex items-center gap-1 whitespace-nowrap transition-colors ${
                            hasImg
                              ? 'bg-blue-50 border-blue-200 text-blue-700 hover:bg-blue-100'
                              : 'bg-red-50 border-red-200 text-red-700 hover:bg-red-100'
                          }`}
                        >
                          {hasImg ? (
                            <>
                              <ImageIcon className="w-3 h-3 shrink-0" />
                              <span>
                                {activeTab === 'WASTE'
                                  ? 'Foto Waste'
                                  : 'Surat Jalan'}
                              </span>
                            </>
                          ) : (
                            <>
                              <ImageOff className="w-3 h-3 shrink-0" />
                              <span>Tanpa Foto</span>
                            </>
                          )}
                        </button>
                      )}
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
                    {visibleItems.map((it, idx) => {
                      const isWasteRetur =
                        activeTab === 'WASTE' &&
                        (isReturCategory(it.kategori) ||
                          isReturCategory(g.kategori));
                      const itemRtaMatch = isWasteRetur
                        ? rtaMatchByRow[it.row] || null
                        : null;
                      return (
                        <ItemRowCard
                          key={it.row}
                          tab={activeTab}
                          item={it}
                          indexNumber={idx + 1}
                          checked={Boolean(
                            checkedRows[`${activeTab}:${it.row}`]
                          )}
                          onToggleCheck={toggleCheckRow}
                          rtaMatch={itemRtaMatch}
                          rtaLoading={isWasteRetur && rtaLoading}
                          onOpenRtaDetail={(match, targetItem) =>
                            setRtaModalCtx({ match, item: targetItem })
                          }
                          onRequestStatusChange={requestItemStatusChange}
                          onOpenAdjust={openDirectAdjust}
                        />
                      );
                    })}
                  </div>

                  {((activeTab === 'INTITO' && isTransfer && g.store) ||
                    !isAllClear) &&
                    (() => {
                      const gCheckedRows = visibleItems
                        .filter((it) => {
                          const st = String(it.status || '').toUpperCase();
                          return (
                            st !== 'CLEAR' &&
                            Boolean(checkedRows[`${activeTab}:${it.row}`])
                          );
                        })
                        .map((it) => it.row);
                      const gPendingSafe = visibleItems.filter((it) => {
                        const st = String(it.status || '').toUpperCase();
                        return (
                          st !== 'CLEAR' &&
                          st !== 'TO BE CONFIRM' &&
                          st !== 'NOT CLEAR'
                        );
                      }).length;
                      const gConfirmableCount = visibleItems.filter((it) => {
                        const st = String(it.status || '').toUpperCase();
                        return st !== 'CLEAR' && st !== 'TO BE CONFIRM';
                      }).length;
                      const gProtected = visibleItems.filter((it) => {
                        const st = String(it.status || '').toUpperCase();
                        return st === 'TO BE CONFIRM' || st === 'NOT CLEAR';
                      }).length;
                      const hasSel = gCheckedRows.length > 0;
                      const clearDisabled = !hasSel && gPendingSafe === 0;
                      const confirmDisabled =
                        !hasSel && gConfirmableCount === 0;
                      const isBulkConfirmOpen =
                        bulkConfirmGroupId === g.groupId;
                      const bulkQuickChips =
                        activeTab === 'PROCESS'
                          ? [
                              'Hasil QTY belum diisi',
                              'Salah UOM Input / Hasil',
                              'Bahan baku tidak sesuai SOP',
                            ]
                          : [
                              'Foto SJ tidak bisa dibuka',
                              'Foto SJ kurang jelas / buram',
                              'Store lawan belum input TITO',
                              'Salah UOM / QTY tidak sesuai',
                            ];

                      return (
                        <div className="pt-2 border-t border-slate-100 space-y-2">
                          {isBulkConfirmOpen && (
                            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-2">
                              <div className="flex flex-wrap gap-1.5">
                                {bulkQuickChips.map((txt) => (
                                  <button
                                    key={txt}
                                    type="button"
                                    onClick={() => {
                                      const cur = bulkConfirmComment.trim();
                                      if (!cur) setBulkConfirmComment(txt);
                                      else if (!cur.includes(txt))
                                        setBulkConfirmComment(`${cur}; ${txt}`);
                                    }}
                                    className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-amber-900 text-xs font-medium hover:bg-amber-100"
                                  >
                                    + {txt}
                                  </button>
                                ))}
                              </div>
                              <div className="flex flex-wrap sm:flex-nowrap gap-2">
                                <input
                                  type="text"
                                  value={bulkConfirmComment}
                                  onChange={(e) =>
                                    setBulkConfirmComment(e.target.value)
                                  }
                                  placeholder={`Catatan Confirm untuk ${hasSel ? `${gCheckedRows.length} item terpilih` : `${gConfirmableCount} item grup ini`}...`}
                                  className="flex-1 min-w-[180px] min-h-[38px] px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-xs sm:text-sm text-slate-900 outline-none focus:border-amber-500"
                                />
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setBulkConfirmGroupId(null);
                                      setBulkConfirmComment('');
                                    }}
                                    className="min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-50"
                                  >
                                    Batal
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      requestConfirmWholeGroup(
                                        activeTab,
                                        g,
                                        bulkConfirmComment,
                                        hasSel ? gCheckedRows : undefined
                                      )
                                    }
                                    className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold"
                                  >
                                    Simpan
                                  </button>
                                </div>
                              </div>
                            </div>
                          )}

                          <div className="flex flex-wrap gap-2">
                            {activeTab === 'INTITO' &&
                              isTransfer &&
                              g.store && (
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
                              <>
                                <button
                                  type="button"
                                  disabled={confirmDisabled}
                                  onClick={() => {
                                    if (isBulkConfirmOpen) {
                                      setBulkConfirmGroupId(null);
                                      setBulkConfirmComment('');
                                    } else {
                                      setBulkConfirmGroupId(g.groupId);
                                      setBulkConfirmComment('');
                                    }
                                  }}
                                  className={`min-h-[40px] px-3 py-2 rounded-xl text-xs font-semibold border inline-flex items-center justify-center gap-1.5 flex-1 whitespace-nowrap transition-colors disabled:bg-slate-100 disabled:border-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed ${
                                    isBulkConfirmOpen
                                      ? 'bg-amber-600 border-amber-600 text-white hover:bg-amber-700'
                                      : 'bg-amber-50 border-amber-300 text-amber-800 hover:bg-amber-100'
                                  }`}
                                >
                                  <AlertTriangle className="w-3.5 h-3.5" />
                                  <span>
                                    {hasSel
                                      ? `Confirm Terpilih (${gCheckedRows.length})`
                                      : gConfirmableCount > 0
                                        ? `Confirm Grup (${gConfirmableCount})`
                                        : 'Semua TBC'}
                                  </span>
                                </button>

                                <button
                                  type="button"
                                  disabled={clearDisabled}
                                  onClick={() =>
                                    requestClearWholeGroup(
                                      activeTab,
                                      g,
                                      hasSel ? gCheckedRows : undefined
                                    )
                                  }
                                  className="min-h-[40px] px-3 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-500 disabled:cursor-not-allowed text-white inline-flex items-center justify-center gap-1.5 flex-1 whitespace-nowrap transition-colors"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  <span>
                                    {hasSel
                                      ? `CLEAR Terpilih (${gCheckedRows.length})`
                                      : gPendingSafe > 0
                                        ? gProtected > 0
                                          ? `CLEAR Grup (${gPendingSafe})`
                                          : 'CLEAR Grup'
                                        : 'Tersisa TBC / Not Clear'}
                                  </span>
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })()}
                </article>
              );
            })}
          </div>
        )}

        {SHOW_AUTO_ANALYST_MENU && ssId && (
          <div
            className={
              !showHealthDashboard && !storeLoading && !storeError && activeTab === 'ANALYST'
                ? ''
                : 'hidden'
            }
          >
            <AutoAnalystView
              isActive={
                activeSubApp === 'CHECK' &&
                !showHealthDashboard &&
                !storeLoading &&
                !storeError &&
                activeTab === 'ANALYST'
              }
              spreadsheetId={ssId}
              storeName={currentStoreName}
              storeRegion={currentStoreObj?.region || ''}
              year={selectedYear}
              month={selectedMonth}
              isGoogleSheet={isGoogleSheet}
              token={token}
              intito={intito}
              waste={waste}
              processTab={processTab}
              dailySo={dailySo}
              penyusutan={penyusutan}
              variance={variance}
              onAuthError={handleWorkspaceError}
            />
          </div>
        )}
      </main>

      <div
        className={
          activeSubApp === 'ARFI'
            ? 'max-w-6xl mx-auto px-4 sm:px-6 pt-4'
            : 'hidden'
        }
      >
        <ArfiView
          isActive={activeSubApp === 'ARFI'}
          token={token}
          userEmail={user?.email || ''}
          folderConfig={folderConfig}
          onAuthError={handleWorkspaceError}
        />
      </div>

      <div
        className={
          activeSubApp === 'CRITICAL'
            ? 'max-w-6xl mx-auto px-4 sm:px-6 pt-4'
            : 'hidden'
        }
      >
        <CriticalFindingView
          isActive={activeSubApp === 'CRITICAL'}
          token={token}
          years={years}
          months={months}
          selectedYear={selectedYear}
          selectedMonth={selectedMonth}
          selectedMonthName={selectedMonthName}
          stores={stores}
          periodLoading={periodLoading}
          onChangePeriod={(y, m) => {
            setSsId('');
            resetAllTabs();
            if (token) void fetchPeriods(token, y, m);
          }}
          onRefreshPeriods={() => {
            if (token) void fetchPeriods(token, selectedYear, selectedMonth);
          }}
          onAuthError={handleWorkspaceError}
        />
      </div>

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
        checkedRows={checkedRows}
        onToggleCheckRow={toggleCheckRow}
        onClearGroupChecks={clearGroupChecks}
        onClearWholeGroup={requestClearWholeGroup}
        onConfirmWholeGroup={requestConfirmWholeGroup}
        navInfo={sjModalNavInfo}
        shortcutsPaused={Boolean(confirmation || adjustCtx || sessionExpired)}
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
        onClose={closeCompareModal}
        onOpenCompareAdjust={openCompareItemAdjust}
        onRequestCompareUpdate={requestCompareUpdate}
        navInfo={compareModalNavInfo}
        shortcutsPaused={Boolean(confirmation || adjustCtx || sessionExpired)}
      />

      <AdjustModal
        ctx={adjustCtx}
        storeName={currentStoreName}
        storeRegion={currentStoreObj?.region || ''}
        findingFile={findingFile}
        year={selectedYear}
        month={selectedMonth}
        token={token}
        fallbackOptions={adjustFallbackOptions}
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

      <MatrixAdjustModal
        ctx={matrixAdjustCtx}
        storeName={currentStoreName}
        storeRegion={currentStoreObj?.region || ''}
        isGoogleSheet={isGoogleSheet}
        findingFile={findingFile}
        year={selectedYear}
        month={selectedMonth}
        token={token}
        onClose={() => setMatrixAdjustCtx(null)}
        onRequestSubmit={requestMatrixAdjustSubmit}
      />

      <FolderSettingsModal
        isOpen={settingsOpen}
        config={folderConfig}
        onSave={handleSaveFolderConfig}
        onClose={() => setSettingsOpen(false)}
      />

      <RtaDetailModal
        isOpen={Boolean(rtaModalCtx)}
        item={rtaModalCtx?.item || null}
        storeName={currentStoreName}
        match={rtaModalCtx?.match || null}
        onClose={() => setRtaModalCtx(null)}
      />

      <ConfirmMutationModal
        confirmation={confirmation}
        onCancel={() => setConfirmation(null)}
      />

      {sessionExpired && (
        <div
          className="fixed inset-0 z-[400] bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="renew-session-title"
        >
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 shadow-xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
                <Clock className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h2
                  id="renew-session-title"
                  className="text-base font-bold text-slate-900"
                >
                  Sesi Google Workspace Berakhir
                </h2>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Token akses Google otomatis kedaluwarsa setiap ~1 jam. Store,
                  tab, filter, dan hasil scan yang sedang dibuka{' '}
                  <strong className="text-slate-900">tetap aman</strong>—perbarui
                  sesi untuk melanjutkan tanpa kehilangan progres.
                </p>
              </div>
            </div>

            {user?.email && (
              <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-700 flex items-center justify-between gap-2">
                <span className="text-slate-500">Akun aktif</span>
                <span className="font-semibold text-slate-900 truncate">
                  {user.email}
                </span>
              </div>
            )}

            {authNotice && (
              <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-800">
                {authNotice}
              </div>
            )}

            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isReauthing}
                onClick={handleLogout}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
              >
                Keluar
              </button>
              <button
                type="button"
                disabled={isReauthing}
                onClick={handleRenewSession}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0b1220] hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center justify-center gap-2"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${isReauthing ? 'animate-spin' : ''}`}
                />
                <span>
                  {isReauthing ? 'Memperbarui Sesi...' : 'Perbarui Sesi'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {toastMsg && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[320] bg-[#0b1220] text-white px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold shadow-lg whitespace-nowrap">
          {toastMsg}
        </div>
      )}
    </div>
  );
}
