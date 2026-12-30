import { useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  ArrowUpDown,
  CheckCircle2,
  Loader2,
  Play,
  RefreshCw,
  Search,
  Square,
  UserCheck,
  UserCog,
} from 'lucide-react';
import { getStoreCheckData } from '../services/evidenceService';
import { formatRupiah } from '../services/matrixSheetsService';
import type { ParsedSheetTab, StoreEntry } from '../types/mcu';
import {
  loadActivePicName,
  loadPicProfiles,
  normalizeStoreHandleKey,
  PicHandleModal,
  saveActivePicName,
  savePicProfiles,
  type PicHandleProfile,
} from './PicHandleModal';

export type HealthLevel = 'CRITICAL' | 'WARNING' | 'HEALTHY';

export interface StoreHealthRow {
  store: StoreEntry;
  status: 'ok' | 'error';
  errorMsg?: string;
  pending: number;
  tbc: number;
  notClear: number;
  carTotal: number;
  overuseRp: number;
  actualNegCount: number;
  level: HealthLevel;
  scannedAt: number;
}

interface StoreHealthDashboardProps {
  stores: StoreEntry[];
  year: string;
  month: number;
  monthName: string;
  token: string | null;
  cache: Record<string, StoreHealthRow[]>;
  onUpdateCache: (periodKey: string, rows: StoreHealthRow[]) => void;
  onSelectStore: (storeId: string) => void;
  onAuthError: (err: unknown) => boolean;
}

const CONCURRENCY = 3;

function normSt(s?: string): string {
  return String(s || '').trim().toUpperCase();
}

function isPendingStatus(s?: string): boolean {
  const n = normSt(s);
  return (
    n !== 'CLEAR' &&
    n !== 'TO BE CONFIRM' &&
    n !== 'ADJUST BY CC' &&
    n !== 'NOT CLEAR'
  );
}

function countTabStats(tab: ParsedSheetTab) {
  let pending = 0;
  let tbc = 0;
  let notClear = 0;
  let car = 0;
  for (const g of tab.groups) {
    for (const it of g.items) {
      const n = normSt(it.status);
      if (isPendingStatus(n)) pending++;
      else if (n === 'TO BE CONFIRM') tbc++;
      else if (n === 'NOT CLEAR') notClear++;
      if (it.hasCarAnomaly && n !== 'CLEAR') car++;
    }
  }
  return { pending, tbc, notClear, car };
}

function classifyLevel(row: {
  notClear: number;
  actualNegCount: number;
  overuseRp: number;
  carTotal: number;
  pending: number;
  tbc: number;
}): HealthLevel {
  if (
    row.notClear > 0 ||
    row.actualNegCount > 0 ||
    row.overuseRp >= 200000 ||
    row.carTotal >= 15
  ) {
    return 'CRITICAL';
  }
  if (row.pending > 0 || row.tbc > 0 || row.carTotal > 0 || row.overuseRp > 0) {
    return 'WARNING';
  }
  return 'HEALTHY';
}

const LEVEL_RANK: Record<HealthLevel, number> = {
  CRITICAL: 0,
  WARNING: 1,
  HEALTHY: 2,
};

type HealthSortMode = 'PRIORITY' | 'PENDING_DESC' | 'NAME_ASC' | 'OVERUSE_DESC';

export function StoreHealthDashboard({
  stores,
  year,
  month,
  monthName,
  token,
  cache,
  onUpdateCache,
  onSelectStore,
  onAuthError,
}: StoreHealthDashboardProps) {
  const periodKey = `${year}:${month}`;
  const cachedRows = cache[periodKey] || [];

  const [picProfiles, setPicProfiles] = useState<PicHandleProfile[]>(() =>
    loadPicProfiles()
  );
  const [activePicName, setActivePicName] = useState<string>(() =>
    loadActivePicName()
  );
  const [picModalOpen, setPicModalOpen] = useState(false);

  const activeProfile = useMemo(
    () =>
      picProfiles.find(
        (p) => p.name.toLowerCase() === activePicName.toLowerCase()
      ) || null,
    [picProfiles, activePicName]
  );

  const activeHandleKeySet = useMemo(
    () => new Set(activeProfile?.storeNames || []),
    [activeProfile]
  );

  const [scanning, setScanning] = useState(false);
  const [scanningLabel, setScanningLabel] = useState('');
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [search, setSearch] = useState('');
  const [regionFilter, setRegionFilter] = useState<string>(() => {
    const savedName = loadActivePicName();
    const savedProfiles = loadPicProfiles();
    const matched = savedProfiles.find(
      (p) => p.name.toLowerCase() === savedName.toLowerCase()
    );
    return matched && matched.storeNames.length > 0 ? 'MY_HANDLES' : 'ALL';
  });
  const [levelFilter, setLevelFilter] = useState<'ALL' | HealthLevel>('ALL');
  const [sortBy, setSortBy] = useState<HealthSortMode>('PRIORITY');
  const cancelRef = useRef(false);

  const MY_HANDLES_KEY = 'MY_HANDLES';

  const normalizeRegion = (raw?: string) => {
    const r = String(raw || '').trim().toUpperCase();
    return r || 'LAINNYA';
  };

  const formatRegionLabel = (key: string) => {
    if (key === 'ALL') return 'Semua Region';
    if (key === MY_HANDLES_KEY) {
      return activeProfile ? `Handle ${activeProfile.name}` : 'Store Handle';
    }
    if (key === 'LAINNYA') return 'Tanpa Region';
    return key
      .toLowerCase()
      .replace(/\b\w/g, (ch) => ch.toUpperCase());
  };

  const handleSavePicProfile = (profile: PicHandleProfile) => {
    setPicProfiles((prev) => {
      const idx = prev.findIndex(
        (p) => p.name.toLowerCase() === profile.name.toLowerCase()
      );
      const next = [...prev];
      if (idx >= 0) next[idx] = profile;
      else next.push(profile);
      next.sort((a, b) => a.name.localeCompare(b.name));
      savePicProfiles(next);
      return next;
    });
    setActivePicName(profile.name);
    saveActivePicName(profile.name);
    setRegionFilter(MY_HANDLES_KEY);
  };

  const handleDeletePicProfile = (picName: string) => {
    setPicProfiles((prev) => {
      const next = prev.filter(
        (p) => p.name.toLowerCase() !== picName.toLowerCase()
      );
      savePicProfiles(next);
      return next;
    });
    if (activePicName.toLowerCase() === picName.toLowerCase()) {
      setActivePicName('');
      saveActivePicName('');
      setRegionFilter('ALL');
    }
  };

  const handleSwitchPic = (picName: string) => {
    setActivePicName(picName);
    saveActivePicName(picName);
    setRegionFilter(picName ? MY_HANDLES_KEY : 'ALL');
  };

  const regionGroups = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of stores) {
      const k = normalizeRegion(s.region);
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    const keys = Array.from(counts.keys()).sort((a, b) => {
      if (a === 'LAINNYA') return 1;
      if (b === 'LAINNYA') return -1;
      return a.localeCompare(b, undefined, { numeric: true });
    });
    return keys.map((key) => ({
      key,
      label: formatRegionLabel(key),
      total: counts.get(key) || 0,
    }));
  }, [stores]);

  const myHandleStores = useMemo(
    () =>
      activeProfile
        ? stores.filter((s) =>
            activeHandleKeySet.has(normalizeStoreHandleKey(s.name))
          )
        : [],
    [stores, activeProfile, activeHandleKeySet]
  );

  const isStoreInScope = (store: StoreEntry, scopeKey: string) => {
    if (scopeKey === 'ALL') return true;
    if (scopeKey === MY_HANDLES_KEY) {
      return activeHandleKeySet.has(normalizeStoreHandleKey(store.name));
    }
    return normalizeRegion(store.region) === scopeKey;
  };

  const activeRegionKey =
    regionFilter === MY_HANDLES_KEY && activeProfile
      ? MY_HANDLES_KEY
      : regionFilter !== 'ALL' &&
          regionGroups.some((g) => g.key === regionFilter)
        ? regionFilter
        : 'ALL';

  const regionStores = useMemo(
    () => stores.filter((s) => isStoreInScope(s, activeRegionKey)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stores, activeRegionKey, activeHandleKeySet]
  );

  const regionRows = useMemo(
    () => cachedRows.filter((r) => isStoreInScope(r.store, activeRegionKey)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cachedRows, activeRegionKey, activeHandleKeySet]
  );

  const runScan = async (
    onlyMissing = false,
    targetRegion: string = activeRegionKey
  ) => {
    if (!token || stores.length === 0 || scanning) return;
    cancelRef.current = false;

    const scopedStores = stores.filter((s) => isStoreInScope(s, targetRegion));

    // Always preserve results from outside target scope (and ok rows when retrying errors)
    const resultsMap = new Map<string, StoreHealthRow>();
    for (const r of cachedRows) {
      const inTarget = isStoreInScope(r.store, targetRegion);
      if (!inTarget) {
        resultsMap.set(r.store.id, r);
      } else if (onlyMissing && r.status === 'ok') {
        resultsMap.set(r.store.id, r);
      }
    }

    const targets = onlyMissing
      ? scopedStores.filter((s) => !resultsMap.has(s.id))
      : [...scopedStores];

    if (targets.length === 0) return;

    if (targetRegion !== activeRegionKey) {
      setRegionFilter(targetRegion);
    }

    setScanning(true);
    setScanningLabel(
      targetRegion === 'ALL' ? 'semua store' : formatRegionLabel(targetRegion)
    );
    setProgress({ done: 0, total: targets.length });

    let cursor = 0;
    let doneCount = 0;

    const worker = async () => {
      while (!cancelRef.current) {
        const idx = cursor++;
        if (idx >= targets.length) break;
        const st = targets[idx];
        try {
          const res = await getStoreCheckData(
            st.id,
            token,
            st.mimeType,
            year,
            month
          );
          if (!res.success) {
            resultsMap.set(st.id, {
              store: st,
              status: 'error',
              errorMsg: res.error || 'Gagal membaca file store.',
              pending: 0,
              tbc: 0,
              notClear: 0,
              carTotal: 0,
              overuseRp: 0,
              actualNegCount: 0,
              level: 'WARNING',
              scannedAt: Date.now(),
            });
          } else {
            const s1 = countTabStats(res.intito);
            const s2 = countTabStats(res.waste);
            const s3 = countTabStats(res.process);
            const pending = s1.pending + s2.pending + s3.pending;
            const tbc = s1.tbc + s2.tbc + s3.tbc;
            const notClear = s1.notClear + s2.notClear + s3.notClear;
            const dailySoCar = res.dailySo.anomalies.length;
            const varCar = res.variance.anomalies.length;
            const carTotal = s1.car + s2.car + s3.car + dailySoCar + varCar;

            let overuseRp = 0;
            let actualNegCount = 0;
            for (const a of res.variance.anomalies) {
              if (a.isOveruse && a.lossRp) overuseRp += a.lossRp;
              if (a.act !== null && a.act !== undefined && a.act < 0) {
                actualNegCount++;
              }
            }

            resultsMap.set(st.id, {
              store: st,
              status: 'ok',
              pending,
              tbc,
              notClear,
              carTotal,
              overuseRp,
              actualNegCount,
              level: classifyLevel({
                notClear,
                actualNegCount,
                overuseRp,
                carTotal,
                pending,
                tbc,
              }),
              scannedAt: Date.now(),
            });
          }
        } catch (err) {
          if (onAuthError(err)) {
            cancelRef.current = true;
            break;
          }
          resultsMap.set(st.id, {
            store: st,
            status: 'error',
            errorMsg:
              err instanceof Error ? err.message : 'Gagal membaca file store.',
            pending: 0,
            tbc: 0,
            notClear: 0,
            carTotal: 0,
            overuseRp: 0,
            actualNegCount: 0,
            level: 'WARNING',
            scannedAt: Date.now(),
          });
        } finally {
          doneCount++;
          setProgress({ done: doneCount, total: targets.length });
          onUpdateCache(periodKey, Array.from(resultsMap.values()));
        }
      }
    };

    try {
      await Promise.all(
        Array.from({ length: Math.min(CONCURRENCY, targets.length) }, worker)
      );
    } finally {
      setScanning(false);
    }
  };

  const sortedRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...regionRows]
      .filter((r) => {
        if (levelFilter !== 'ALL' && r.level !== levelFilter) return false;
        if (
          q &&
          !r.store.name.toLowerCase().includes(q) &&
          !(r.store.region || '').toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === 'ok' ? -1 : 1;
        if (sortBy === 'PENDING_DESC') {
          return (
            b.pending - a.pending ||
            b.notClear - a.notClear ||
            b.overuseRp - a.overuseRp ||
            a.store.name.localeCompare(b.store.name)
          );
        }
        if (sortBy === 'NAME_ASC') {
          return a.store.name.localeCompare(b.store.name);
        }
        if (sortBy === 'OVERUSE_DESC') {
          return (
            b.overuseRp - a.overuseRp ||
            b.actualNegCount - a.actualNegCount ||
            b.pending - a.pending ||
            a.store.name.localeCompare(b.store.name)
          );
        }
        return (
          LEVEL_RANK[a.level] - LEVEL_RANK[b.level] ||
          b.notClear - a.notClear ||
          b.actualNegCount - a.actualNegCount ||
          b.overuseRp - a.overuseRp ||
          b.carTotal - a.carTotal ||
          b.pending - a.pending ||
          a.store.name.localeCompare(b.store.name)
        );
      });
  }, [regionRows, search, levelFilter, sortBy]);

  const summary = useMemo(() => {
    let critical = 0;
    let warning = 0;
    let healthy = 0;
    let totalOveruseRp = 0;
    let totalPending = 0;
    let totalNotClear = 0;
    for (const r of regionRows) {
      if (r.status !== 'ok') continue;
      if (r.level === 'CRITICAL') critical++;
      else if (r.level === 'WARNING') warning++;
      else healthy++;
      totalOveruseRp += r.overuseRp;
      totalPending += r.pending;
      totalNotClear += r.notClear;
    }
    return { critical, warning, healthy, totalOveruseRp, totalPending, totalNotClear };
  }, [regionRows]);

  const hasErrorRows = regionRows.some((r) => r.status === 'error');
  const pct =
    progress.total > 0
      ? Math.round((progress.done / progress.total) * 100)
      : 0;

  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-xs space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2">
            <Activity className="w-4 h-4 text-blue-600" />
            <h2 className="text-sm sm:text-base font-bold text-slate-900">
              Peta Kesehatan Store · {monthName} {year}
            </h2>
          </div>
          <p className="text-xs text-slate-500">
            Ringkasan prioritas lintas store agar tim CC langsung tahu store mana yang perlu dicek duluan.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {scanning ? (
            <button
              type="button"
              onClick={() => {
                cancelRef.current = true;
              }}
              className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>
                Hentikan ({progress.done}/{progress.total})
              </span>
            </button>
          ) : (
            <>
              {hasErrorRows && (
                <button
                  type="button"
                  onClick={() => runScan(true)}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Coba Lagi Gagal</span>
                </button>
              )}
              <button
                type="button"
                disabled={regionStores.length === 0 || !token}
                onClick={() => runScan(false, activeRegionKey)}
                className="min-h-[38px] px-4 py-1.5 rounded-xl bg-[#0b1220] hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                {regionRows.length > 0 ? (
                  <RefreshCw className="w-3.5 h-3.5" />
                ) : (
                  <Play className="w-3.5 h-3.5 fill-current" />
                )}
                <span>
                  {activeRegionKey === 'ALL'
                    ? regionRows.length > 0
                      ? `Scan Ulang Semua (${regionStores.length})`
                      : `Scan Semua (${regionStores.length} Store)`
                    : regionRows.length > 0
                      ? `Scan Ulang ${formatRegionLabel(activeRegionKey)} (${regionStores.length})`
                      : `Scan ${formatRegionLabel(activeRegionKey)} (${regionStores.length})`}
                </span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* PIC & Store Handle Banner */}
      <div
        className={`rounded-xl border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 ${
          activeProfile
            ? 'bg-blue-50/70 border-blue-200'
            : 'bg-slate-50 border-slate-200'
        }`}
      >
        {activeProfile ? (
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <UserCheck className="w-4 h-4 text-blue-700 shrink-0" />
            <div className="text-xs text-slate-800">
              Halo, <strong>{activeProfile.name}</strong> ·{' '}
              <span className="font-semibold text-blue-800">
                {myHandleStores.length} store handle
              </span>{' '}
              aktif di bulan ini
            </div>
            {picProfiles.length > 1 && (
              <div className="flex flex-wrap items-center gap-1">
                {picProfiles
                  .filter(
                    (p) =>
                      p.name.toLowerCase() !== activeProfile.name.toLowerCase()
                  )
                  .map((p) => (
                    <button
                      key={p.name}
                      type="button"
                      disabled={scanning}
                      onClick={() => handleSwitchPic(p.name)}
                      className="px-2 py-0.5 rounded-md bg-white border border-blue-200 hover:bg-blue-100 text-[11px] font-semibold text-blue-800"
                    >
                      Ganti ke {p.name}
                    </button>
                  ))}
              </div>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-2 text-xs text-slate-700 min-w-0">
            <UserCog className="w-4 h-4 text-slate-500 shrink-0" />
            <span>
              Sebutkan <strong>nama</strong> &amp; pilih{' '}
              <strong>store handle</strong> agar Peta Kesehatan fokus ke store
              peganganmu saja.
            </span>
          </div>
        )}

        <button
          type="button"
          disabled={stores.length === 0 || scanning}
          onClick={() => setPicModalOpen(true)}
          className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold border inline-flex items-center gap-1.5 shrink-0 transition-colors disabled:opacity-50 ${
            activeProfile
              ? 'bg-white border-blue-300 text-blue-800 hover:bg-blue-100'
              : 'bg-[#0b1220] border-[#0b1220] text-white hover:bg-slate-800'
          }`}
        >
          <UserCog className="w-3.5 h-3.5" />
          <span>
            {activeProfile ? 'Ubah Store Handle' : 'Atur Nama & Store Handle'}
          </span>
        </button>
      </div>

      {/* Scope Tabs: Store Handle + Region 1/2 + Semua */}
      {(activeProfile || regionGroups.length > 1) && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          {activeProfile && (
            <button
              type="button"
              disabled={scanning}
              onClick={() => setRegionFilter(MY_HANDLES_KEY)}
              className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold border transition-colors disabled:opacity-60 inline-flex items-center gap-1.5 ${
                activeRegionKey === MY_HANDLES_KEY
                  ? 'bg-blue-600 border-blue-600 text-white'
                  : 'bg-blue-50 border-blue-200 text-blue-800 hover:bg-blue-100'
              }`}
            >
              <UserCheck className="w-3.5 h-3.5" />
              <span>
                Handle {activeProfile.name} (
                {
                  cachedRows.filter((r) =>
                    activeHandleKeySet.has(
                      normalizeStoreHandleKey(r.store.name)
                    )
                  ).length
                }
                /{myHandleStores.length})
              </span>
            </button>
          )}
          <button
            type="button"
            disabled={scanning}
            onClick={() => setRegionFilter('ALL')}
            className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold border transition-colors disabled:opacity-60 ${
              activeRegionKey === 'ALL'
                ? 'bg-blue-600 border-blue-600 text-white'
                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
            }`}
          >
            Semua ({cachedRows.length}/{stores.length})
          </button>
          {regionGroups.map((rg) => {
            const scannedInRg = cachedRows.filter(
              (r) => normalizeRegion(r.store.region) === rg.key
            ).length;
            const isSelected = activeRegionKey === rg.key;
            return (
              <button
                key={rg.key}
                type="button"
                disabled={scanning}
                onClick={() => setRegionFilter(rg.key)}
                className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold border transition-colors disabled:opacity-60 ${
                  isSelected
                    ? 'bg-blue-600 border-blue-600 text-white'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {rg.label} ({scannedInRg}/{rg.total})
              </button>
            );
          })}
        </div>
      )}

      {/* Progress bar */}
      {scanning && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-slate-600">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
              Memindai {scanningLabel} ({progress.done}/{progress.total})...
            </span>
            <span className="font-mono-tabular font-bold">{pct}%</span>
          </div>
          <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
            <div
              className="h-full bg-blue-600 transition-all duration-300"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>
      )}

      {/* KPI Strip */}
      {regionRows.length > 0 && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
            <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2.5">
              <div className="text-[11px] font-semibold text-red-800">
                Prioritas Tinggi
              </div>
              <div className="text-lg font-bold font-mono-tabular text-red-950">
                {summary.critical}
              </div>
            </div>
            <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2.5">
              <div className="text-[11px] font-semibold text-amber-800">
                Perlu Dicek
              </div>
              <div className="text-lg font-bold font-mono-tabular text-amber-950">
                {summary.warning}
              </div>
            </div>
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2.5">
              <div className="text-[11px] font-semibold text-emerald-800">
                Aman
              </div>
              <div className="text-lg font-bold font-mono-tabular text-emerald-950">
                {summary.healthy}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5">
              <div className="text-[11px] font-semibold text-slate-600">
                Total Pending / NC
              </div>
              <div className="text-lg font-bold font-mono-tabular text-slate-900">
                {summary.totalPending} /{' '}
                <span className="text-rose-700">{summary.totalNotClear}</span>
              </div>
            </div>
            <div className="col-span-2 sm:col-span-1 rounded-xl bg-rose-50/70 border border-rose-200 px-3 py-2.5">
              <div className="text-[11px] font-semibold text-rose-800">
                Total Overuse (Rp)
              </div>
              <div className="text-base sm:text-lg font-bold font-mono-tabular text-rose-950 truncate">
                {formatRupiah(summary.totalOveruseRp)}
              </div>
            </div>
          </div>

          {/* Filters */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'ALL', label: `Semua (${regionRows.length})` },
                  { id: 'CRITICAL', label: `Prioritas Tinggi (${summary.critical})` },
                  { id: 'WARNING', label: `Perlu Dicek (${summary.warning})` },
                  { id: 'HEALTHY', label: `Aman (${summary.healthy})` },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setLevelFilter(f.id)}
                  className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                    levelFilter === f.id
                      ? 'bg-[#0b1220] border-[#0b1220] text-white'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 w-full sm:w-auto">
              <div className="relative flex items-center shrink-0">
                <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
                <select
                  aria-label="Urutkan store"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as HealthSortMode)}
                  className="min-h-[36px] pl-8 pr-7 py-1 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 outline-none focus:border-blue-500 cursor-pointer"
                >
                  <option value="PRIORITY">Urut: Prioritas</option>
                  <option value="PENDING_DESC">Pending Tertinggi</option>
                  <option value="OVERUSE_DESC">Overuse Tertinggi</option>
                  <option value="NAME_ASC">Nama A–Z</option>
                </select>
              </div>

              <div className="relative flex-1 sm:w-52">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari store / region..."
                  className="w-full min-h-[36px] pl-8 pr-3 py-1 rounded-lg border border-slate-300 text-xs outline-none focus:border-blue-500"
                />
              </div>
            </div>
          </div>

          {/* Table */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {sortedRows.map((r) => {
              const tone =
                r.status === 'error'
                  ? 'border-slate-300 bg-slate-50'
                  : r.level === 'CRITICAL'
                    ? 'border-red-300 bg-red-50/30'
                    : r.level === 'WARNING'
                      ? 'border-amber-300 bg-amber-50/20'
                      : 'border-emerald-200 bg-emerald-50/20';

              const badgeTone =
                r.status === 'error'
                  ? 'bg-slate-200 text-slate-700'
                  : r.level === 'CRITICAL'
                    ? 'bg-red-600 text-white'
                    : r.level === 'WARNING'
                      ? 'bg-amber-500 text-white'
                      : 'bg-emerald-600 text-white';

              const badgeText =
                r.status === 'error'
                  ? 'Gagal Baca'
                  : r.level === 'CRITICAL'
                    ? 'Prioritas Tinggi'
                    : r.level === 'WARNING'
                      ? 'Perlu Dicek'
                      : 'Aman';

              return (
                <article
                  key={r.store.id}
                  className={`rounded-xl border p-3.5 flex flex-col gap-2.5 ${tone}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded ${badgeTone}`}
                        >
                          {badgeText}
                        </span>
                        {r.store.region && (
                          <span className="text-[10px] font-semibold text-slate-500">
                            {r.store.region}
                          </span>
                        )}
                      </div>
                      <h3 className="text-sm font-bold text-slate-900 truncate mt-1">
                        {r.store.name}
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => onSelectStore(r.store.id)}
                      className="min-h-[32px] px-2.5 py-1 rounded-lg bg-[#0b1220] hover:bg-slate-800 text-white text-[11px] font-bold inline-flex items-center gap-1 shrink-0"
                    >
                      <span>Buka</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  </div>

                  {r.status === 'error' ? (
                    <div className="text-[11px] text-rose-700 flex items-start gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{r.errorMsg}</span>
                    </div>
                  ) : (
                    <>
                      <div className="grid grid-cols-4 gap-1.5 text-center font-mono-tabular">
                        <div className="rounded-lg bg-white border border-slate-200 py-1 px-1">
                          <div className="text-[9.5px] font-sans text-slate-500 font-semibold">
                            Pending
                          </div>
                          <div className="text-xs font-bold text-slate-900">
                            {r.pending}
                          </div>
                        </div>
                        <div className="rounded-lg bg-white border border-amber-200 py-1 px-1">
                          <div className="text-[9.5px] font-sans text-amber-800 font-semibold">
                            TBC
                          </div>
                          <div className="text-xs font-bold text-amber-900">
                            {r.tbc}
                          </div>
                        </div>
                        <div className="rounded-lg bg-white border border-rose-200 py-1 px-1">
                          <div className="text-[9.5px] font-sans text-rose-800 font-semibold">
                            NC
                          </div>
                          <div className="text-xs font-bold text-rose-900">
                            {r.notClear}
                          </div>
                        </div>
                        <div className="rounded-lg bg-white border border-red-200 py-1 px-1">
                          <div className="text-[9.5px] font-sans text-red-800 font-semibold">
                            CAR
                          </div>
                          <div className="text-xs font-bold text-red-900">
                            {r.carTotal}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] pt-0.5">
                        <span className="font-mono-tabular font-semibold text-red-800">
                          {r.overuseRp > 0
                            ? `Overuse: ${formatRupiah(r.overuseRp)}`
                            : 'Overuse: Rp 0'}
                        </span>
                        {r.actualNegCount > 0 ? (
                          <span className="px-1.5 py-0.5 rounded bg-red-100 text-red-900 font-bold">
                            {r.actualNegCount} Actual (−)
                          </span>
                        ) : (
                          r.level === 'HEALTHY' && (
                            <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Bersih
                            </span>
                          )
                        )}
                      </div>
                    </>
                  )}
                </article>
              );
            })}
          </div>
        </>
      )}

      {!scanning && regionRows.length === 0 && (
        <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-6 sm:p-8 text-center space-y-3">
          <p className="text-xs sm:text-sm font-semibold text-slate-700">
            {activeRegionKey === 'ALL' ? (
              <>
                Pilih region untuk scan lebih cepat, atau scan seluruh store periode{' '}
                <strong>
                  {monthName} {year}
                </strong>
                .
              </>
            ) : (
              <>
                Belum ada hasil scan untuk{' '}
                <strong>{formatRegionLabel(activeRegionKey)}</strong> periode{' '}
                <strong>
                  {monthName} {year}
                </strong>
                .
              </>
            )}
          </p>
          {activeRegionKey === 'ALL' && regionGroups.length > 1 && (
            <div className="flex flex-wrap items-center justify-center gap-2">
              {regionGroups.map((rg) => (
                <button
                  key={rg.key}
                  type="button"
                  disabled={!token || rg.total === 0}
                  onClick={() => runScan(false, rg.key)}
                  className="min-h-[38px] px-4 py-1.5 rounded-xl bg-white border border-slate-300 hover:bg-blue-50 hover:border-blue-300 hover:text-blue-800 disabled:opacity-50 text-xs font-bold text-slate-800 inline-flex items-center gap-1.5 transition-colors"
                >
                  <Play className="w-3.5 h-3.5 fill-current text-blue-600" />
                  <span>
                    Scan {rg.label} ({rg.total} Store)
                  </span>
                </button>
              ))}
            </div>
          )}
          {activeRegionKey === MY_HANDLES_KEY && (
            <div className="flex flex-wrap items-center justify-center gap-2">
              {myHandleStores.length > 0 ? (
                <button
                  type="button"
                  disabled={!token}
                  onClick={() => runScan(false, MY_HANDLES_KEY)}
                  className="min-h-[38px] px-4 py-1.5 rounded-xl bg-[#0b1220] hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>
                    Scan {formatRegionLabel(MY_HANDLES_KEY)} (
                    {myHandleStores.length} Store)
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setPicModalOpen(true)}
                  className="min-h-[38px] px-4 py-1.5 rounded-xl bg-[#0b1220] hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <UserCog className="w-3.5 h-3.5" />
                  <span>Pilih Store Handle Bulan Ini</span>
                </button>
              )}
            </div>
          )}
          <p className="text-[11px] text-slate-500">
            Atau langsung pilih satu store dari dropdown di atas untuk pengecekan manual.
          </p>
        </div>
      )}

      <PicHandleModal
        isOpen={picModalOpen}
        stores={stores}
        profiles={picProfiles}
        activePicName={activePicName}
        onSaveProfile={handleSavePicProfile}
        onDeleteProfile={handleDeletePicProfile}
        onClose={() => setPicModalOpen(false)}
      />
    </section>
  );
}
