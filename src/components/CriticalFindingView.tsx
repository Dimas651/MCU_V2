import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardCheck,
  ClipboardCopy,
  FlaskConical,
  Loader2,
  MessageCircle,
  Package,
  Play,
  RefreshCw,
  Square,
  Trash2,
  Truck,
  UserCheck,
  UtensilsCrossed,
} from 'lucide-react';
import {
  checkCriticalStore,
  type CriticalStoreRow,
} from '../services/criticalStoreService';
import type { MonthOption, StoreEntry } from '../types/mcu';
import {
  loadActivePicName,
  loadPicProfiles,
  normalizeStoreHandleKey,
} from './PicHandleModal';

interface CriticalFindingViewProps {
  isActive: boolean;
  token: string | null;
  years: string[];
  months: MonthOption[];
  selectedYear: string;
  selectedMonth: number;
  selectedMonthName: string;
  stores: StoreEntry[];
  periodLoading: boolean;
  onChangePeriod: (year: string, month: number) => void;
  onRefreshPeriods: () => void;
  onAuthError: (err: unknown) => boolean;
}

interface CriticalRunSnapshot {
  targetDate: number;
  year: string;
  month: number;
  monthName: string;
  completedTimeWib: string;
  rows: CriticalStoreRow[];
}

const CONCURRENCY = 3;
const WA_TARGET_NUMBER = '6289656676683';
const MY_HANDLES_KEY = 'MY_HANDLES';

function formatWibTimeNow(): string {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date());
    const hh = parts.find((p) => p.type === 'hour')?.value || '00';
    const mm = parts.find((p) => p.type === 'minute')?.value || '00';
    return `${hh}:${mm} WIB`;
  } catch {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    return `${hh}:${mm} WIB`;
  }
}

function normalizeRegion(raw?: string): string {
  const r = String(raw || '').trim().toUpperCase();
  return r || 'LAINNYA';
}

function formatRegionLabel(key: string): string {
  if (key === 'ALL') return 'Semua Store';
  if (key === 'LAINNYA') return 'Tanpa Region';
  return key.toLowerCase().replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function renderSheetIcon(label: string) {
  if (label.startsWith('Daily SO')) return <Package className="w-3 h-3 shrink-0" />;
  if (label.startsWith('Kitchen Supplies'))
    return <UtensilsCrossed className="w-3 h-3 shrink-0" />;
  if (label.startsWith('In, TITO')) return <Truck className="w-3 h-3 shrink-0" />;
  if (label.startsWith('Waste')) return <Trash2 className="w-3 h-3 shrink-0" />;
  if (label.startsWith('Process'))
    return <FlaskConical className="w-3 h-3 shrink-0" />;
  return <AlertTriangle className="w-3 h-3 shrink-0" />;
}

export function CriticalFindingView({
  isActive,
  token,
  years,
  months,
  selectedYear,
  selectedMonth,
  selectedMonthName,
  stores,
  periodLoading,
  onChangePeriod,
  onRefreshPeriods,
  onAuthError,
}: CriticalFindingViewProps) {
  const [targetDateInput, setTargetDateInput] = useState<string>(() => {
    const d = new Date().getDate();
    return String(d > 1 ? d - 1 : 1);
  });
  const [scopeFilter, setScopeFilter] = useState<string>('ALL');
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedNotice, setCopiedNotice] = useState(false);
  const [snapshots, setSnapshots] = useState<Record<string, CriticalRunSnapshot>>({});
  const [uncheckedStoreIds, setUncheckedStoreIds] = useState<Record<string, boolean>>({});
  const [picTick, setPicTick] = useState(0);

  const cancelRef = useRef(false);
  const waAllRef = useRef<HTMLInputElement | null>(null);

  // Refresh saved PIC handles whenever user switches into the Critical Finding tab
  useEffect(() => {
    if (isActive) setPicTick((t) => t + 1);
  }, [isActive]);

  const activePicProfile = useMemo(() => {
    void picTick;
    const activeName = loadActivePicName();
    if (!activeName) return null;
    const profiles = loadPicProfiles();
    return (
      profiles.find(
        (p) => p.name.toLowerCase() === activeName.toLowerCase()
      ) || null
    );
  }, [picTick]);

  const activeHandleKeySet = useMemo(
    () => new Set(activePicProfile?.storeNames || []),
    [activePicProfile]
  );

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
      activePicProfile
        ? stores.filter((s) =>
            activeHandleKeySet.has(normalizeStoreHandleKey(s.name))
          )
        : [],
    [stores, activePicProfile, activeHandleKeySet]
  );

  const activeScopeKey =
    scopeFilter === MY_HANDLES_KEY && activePicProfile
      ? MY_HANDLES_KEY
      : scopeFilter !== 'ALL' && regionGroups.some((g) => g.key === scopeFilter)
        ? scopeFilter
        : 'ALL';

  const scopedStores = useMemo(() => {
    if (activeScopeKey === 'ALL') return stores;
    if (activeScopeKey === MY_HANDLES_KEY) return myHandleStores;
    return stores.filter((s) => normalizeRegion(s.region) === activeScopeKey);
  }, [stores, activeScopeKey, myHandleStores]);

  const parsedTargetDate = parseInt(targetDateInput, 10);
  const isValidDate =
    Number.isInteger(parsedTargetDate) &&
    parsedTargetDate >= 1 &&
    parsedTargetDate <= 31;

  const currentSnapshotKey =
    selectedYear && selectedMonth && isValidDate
      ? `${selectedYear}:${selectedMonth}:${parsedTargetDate}`
      : '';
  const snapshot = currentSnapshotKey ? snapshots[currentSnapshotKey] : undefined;

  const isStoreInScope = (store: StoreEntry) => {
    if (activeScopeKey === 'ALL') return true;
    if (activeScopeKey === MY_HANDLES_KEY) {
      return activeHandleKeySet.has(normalizeStoreHandleKey(store.name));
    }
    return normalizeRegion(store.region) === activeScopeKey;
  };

  const visibleRows = useMemo(
    () => (snapshot ? snapshot.rows.filter((r) => isStoreInScope(r.store)) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [snapshot, activeScopeKey, activeHandleKeySet]
  );

  const { badRows, okRows, errRows } = useMemo(() => {
    const bad: CriticalStoreRow[] = [];
    const ok: CriticalStoreRow[] = [];
    const err: CriticalStoreRow[] = [];
    for (const r of visibleRows) {
      if (!r.result.success) err.push(r);
      else if (r.result.missing.length > 0) bad.push(r);
      else ok.push(r);
    }
    const byName = (a: CriticalStoreRow, b: CriticalStoreRow) =>
      a.store.name.localeCompare(b.store.name);
    bad.sort(byName);
    ok.sort(byName);
    err.sort(byName);
    return { badRows: bad, okRows: ok, errRows: err };
  }, [visibleRows]);

  const pickedBadRows = useMemo(
    () => badRows.filter((r) => !uncheckedStoreIds[r.store.id]),
    [badRows, uncheckedStoreIds]
  );

  useEffect(() => {
    if (!waAllRef.current) return;
    const total = badRows.length;
    const n = pickedBadRows.length;
    waAllRef.current.checked = total > 0 && n === total;
    waAllRef.current.indeterminate = n > 0 && n < total;
  }, [badRows.length, pickedBadRows.length]);

  const runCriticalCheck = async (onlyErrors = false) => {
    setErrorMsg(null);
    if (!isValidDate) {
      setErrorMsg('Masukkan tanggal 1–31.');
      return;
    }
    if (!token) {
      setErrorMsg('Sesi Google Workspace belum siap.');
      return;
    }
    if (scopedStores.length === 0) {
      setErrorMsg('Tidak ada store yang cocok pada filter saat ini.');
      return;
    }

    const runDate = parsedTargetDate;
    const runYear = selectedYear;
    const runMonth = selectedMonth;
    const runMonthName = selectedMonthName;
    const key = `${runYear}:${runMonth}:${runDate}`;

    const existingRows = snapshots[key]?.rows || [];
    const resultsMap = new Map<string, CriticalStoreRow>();

    for (const r of existingRows) {
      const inTarget = isStoreInScope(r.store);
      if (!inTarget) {
        resultsMap.set(r.store.id, r);
      } else if (onlyErrors && r.result.success) {
        resultsMap.set(r.store.id, r);
      }
    }

    const targets = onlyErrors
      ? scopedStores.filter((s) => !resultsMap.has(s.id))
      : [...scopedStores];

    if (targets.length === 0) return;

    if (!onlyErrors) {
      setUncheckedStoreIds({});
    }

    cancelRef.current = false;
    setRunning(true);
    setProgress({ done: 0, total: targets.length });

    let cursor = 0;
    let doneCount = 0;

    const worker = async () => {
      while (!cancelRef.current) {
        const idx = cursor++;
        if (idx >= targets.length) break;
        const st = targets[idx];
        try {
          const res = await checkCriticalStore(st, runDate, token);
          resultsMap.set(st.id, {
            store: st,
            result: res,
            checkedAt: Date.now(),
          });
        } catch (err) {
          if (onAuthError(err)) {
            cancelRef.current = true;
            break;
          }
          resultsMap.set(st.id, {
            store: st,
            result: {
              success: false,
              missing: [],
              error:
                err instanceof Error ? err.message : 'Gagal membaca file store.',
            },
            checkedAt: Date.now(),
          });
        } finally {
          doneCount++;
          setProgress({ done: doneCount, total: targets.length });
          setSnapshots((prev) => ({
            ...prev,
            [key]: {
              targetDate: runDate,
              year: runYear,
              month: runMonth,
              monthName: runMonthName,
              completedTimeWib: formatWibTimeNow(),
              rows: Array.from(resultsMap.values()),
            },
          }));
        }
      }
    };

    try {
      await Promise.all(
        Array.from({ length: Math.min(CONCURRENCY, targets.length) }, worker)
      );
    } finally {
      setRunning(false);
    }
  };

  const reportText = useMemo(() => {
    if (!snapshot) return '';
    const periodLabel = `${snapshot.monthName} ${snapshot.year}`;
    const lines = [`*Critical Finding — Tgl ${snapshot.targetDate} ${periodLabel}*`, ''];
    for (const r of badRows) {
      lines.push(`❌ ${r.store.name}: ${r.result.missing.join(', ')}`);
    }
    if (errRows.length > 0) {
      lines.push('');
      for (const r of errRows) {
        lines.push(`⚠️ ${r.store.name}: gagal dibaca`);
      }
    }
    lines.push('');
    lines.push(
      `✅ Lengkap (${okRows.length}): ${okRows.map((r) => r.store.name).join(', ') || '-'}`
    );
    return lines.join('\n');
  }, [snapshot, badRows, okRows, errRows]);

  const waHref = useMemo(() => {
    if (!snapshot) return '#';
    const waLines = [
      'Selamat Siang kak, berikut store yang belum input aspek data analyst ya:',
      `terupdate pukul : ${snapshot.completedTimeWib}`,
      'Berikut item nya',
      '',
    ];
    if (pickedBadRows.length > 0) {
      pickedBadRows.forEach((r, idx) => {
        waLines.push(
          `${idx + 1}. ${r.store.name} : ${r.result.missing.length} : ${r.result.missing.join(', ')}`
        );
      });
    } else if (badRows.length === 0) {
      waLines.push('Semua store sudah input lengkap.');
    }
    return `https://wa.me/${WA_TARGET_NUMBER}?text=${encodeURIComponent(waLines.join('\n'))}`;
  }, [snapshot, pickedBadRows, badRows.length]);

  const handleCopyReport = async () => {
    if (!reportText) return;
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(reportText);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      const ta = document.createElement('textarea');
      ta.value = reportText;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
      document.body.removeChild(ta);
    }
    if (ok) {
      setCopiedNotice(true);
      setTimeout(() => setCopiedNotice(false), 2200);
    }
  };

  const pct =
    progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;

  return (
    <div className="space-y-4 pb-20">
      {/* Header Banner */}
      <section className="rounded-2xl bg-[#0b1220] text-white border border-slate-800 p-4 sm:p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg sm:text-xl font-bold tracking-tight flex items-center gap-2">
              <AlertOctagon className="w-5 h-5 text-rose-400 shrink-0" />
              <span>Critical Finding</span>
            </h1>
            <p className="text-xs text-slate-300 mt-0.5">
              Cek kelengkapan input harian lintas store: Daily SO, Kitchen Supplies, In/TITO, Waste, dan Process.
            </p>
          </div>
          <button
            type="button"
            disabled={periodLoading || running}
            onClick={onRefreshPeriods}
            className="min-h-[34px] px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs text-slate-100 font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${periodLoading ? 'animate-spin' : ''}`}
            />
            <span>Muat Ulang</span>
          </button>
        </div>
      </section>

      {/* Controls Card */}
      <section className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3">
        <div className="grid grid-cols-2 sm:grid-cols-12 gap-3 items-end">
          <div className="sm:col-span-2">
            <label
              htmlFor="cfYear"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              Tahun
            </label>
            <select
              id="cfYear"
              value={selectedYear}
              disabled={periodLoading || running}
              onChange={(e) => onChangePeriod(e.target.value, selectedMonth)}
              className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-900 outline-none focus:border-blue-500 disabled:opacity-60"
            >
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-3">
            <label
              htmlFor="cfMonth"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              Bulan
            </label>
            <select
              id="cfMonth"
              value={selectedMonth}
              disabled={periodLoading || running}
              onChange={(e) => onChangePeriod(selectedYear, Number(e.target.value))}
              className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-900 outline-none focus:border-blue-500 disabled:opacity-60"
            >
              {months.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2">
            <label
              htmlFor="cfDate"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              Tanggal (1–31)
            </label>
            <input
              id="cfDate"
              type="number"
              min={1}
              max={31}
              value={targetDateInput}
              disabled={running}
              onChange={(e) => setTargetDateInput(e.target.value)}
              placeholder="Contoh: 28"
              className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-sm font-mono-tabular font-semibold text-slate-900 outline-none focus:border-blue-500 disabled:opacity-60"
            />
          </div>

          <div className="col-span-2 sm:col-span-5 flex flex-wrap items-center justify-end gap-2">
            <span className="text-xs font-mono-tabular font-semibold text-blue-700 bg-blue-50 border border-blue-200 px-2.5 py-1.5 rounded-lg">
              {scopedStores.length} store · {selectedMonthName} {selectedYear}
            </span>

            {running ? (
              <button
                type="button"
                onClick={() => {
                  cancelRef.current = true;
                }}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>
                  Hentikan ({progress.done}/{progress.total})
                </span>
              </button>
            ) : (
              <button
                type="button"
                disabled={periodLoading || scopedStores.length === 0 || !token}
                onClick={() => void runCriticalCheck(false)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Mulai Pengecekan</span>
              </button>
            )}
          </div>
        </div>

        {/* Optional Scope Filter (All, PIC Handle, Region 1/2) */}
        {(activePicProfile || regionGroups.length > 1) && (
          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
            <span className="text-[11px] font-semibold text-slate-500 mr-1">
              Cakupan:
            </span>
            <button
              type="button"
              disabled={running}
              onClick={() => setScopeFilter('ALL')}
              className={`min-h-[30px] px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                activeScopeKey === 'ALL'
                  ? 'bg-[#0b1220] border-[#0b1220] text-white'
                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              Semua ({stores.length})
            </button>
            {activePicProfile && (
              <button
                type="button"
                disabled={running}
                onClick={() => setScopeFilter(MY_HANDLES_KEY)}
                className={`min-h-[30px] px-2.5 py-1 rounded-lg text-xs font-semibold border inline-flex items-center gap-1 transition-colors ${
                  activeScopeKey === MY_HANDLES_KEY
                    ? 'bg-blue-600 border-blue-600 text-white'
                    : 'bg-blue-50 border-blue-200 text-blue-800 hover:bg-blue-100'
                }`}
              >
                <UserCheck className="w-3 h-3" />
                <span>
                  Handle {activePicProfile.name} ({myHandleStores.length})
                </span>
              </button>
            )}
            {regionGroups.map((rg) => (
              <button
                key={rg.key}
                type="button"
                disabled={running}
                onClick={() => setScopeFilter(rg.key)}
                className={`min-h-[30px] px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                  activeScopeKey === rg.key
                    ? 'bg-blue-600 border-blue-600 text-white'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {rg.label} ({rg.total})
              </button>
            ))}
          </div>
        )}

        {errorMsg && (
          <div className="rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium px-3.5 py-2.5">
            {errorMsg}
          </div>
        )}

        {running && (
          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                Mengecek{' '}
                <strong>
                  {progress.done} / {progress.total}
                </strong>{' '}
                store...
              </span>
              <span className="font-mono-tabular font-bold">{pct}%</span>
            </div>
            <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
              <div
                className="h-full bg-blue-600 transition-all duration-200"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        )}
      </section>

      {/* Results */}
      {snapshot && visibleRows.length > 0 && (
        <div className="space-y-5">
          {/* KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white border border-slate-200 border-l-4 border-l-blue-600 rounded-xl px-4 py-3 shadow-xs">
              <div className="text-[11px] font-semibold text-slate-500">
                Tanggal dicek
              </div>
              <div className="text-base sm:text-lg font-bold font-mono-tabular text-slate-900 mt-0.5 truncate">
                Tgl {snapshot.targetDate} · {snapshot.monthName} {snapshot.year}
              </div>
            </div>
            <div className="bg-white border border-slate-200 border-l-4 border-l-red-600 rounded-xl px-4 py-3 shadow-xs">
              <div className="text-[11px] font-semibold text-slate-500">
                Ada yang bolong
              </div>
              <div
                className={`text-base sm:text-lg font-bold font-mono-tabular mt-0.5 ${
                  badRows.length > 0 ? 'text-red-600' : 'text-emerald-600'
                }`}
              >
                {badRows.length} store
              </div>
            </div>
            <div className="bg-white border border-slate-200 border-l-4 border-l-emerald-600 rounded-xl px-4 py-3 shadow-xs">
              <div className="text-[11px] font-semibold text-slate-500">
                Input lengkap
              </div>
              <div className="text-base sm:text-lg font-bold font-mono-tabular text-emerald-600 mt-0.5">
                {okRows.length} store
              </div>
            </div>
            {errRows.length > 0 && (
              <div className="bg-white border border-slate-200 border-l-4 border-l-amber-500 rounded-xl px-4 py-3 shadow-xs">
                <div className="text-[11px] font-semibold text-slate-500">
                  Gagal dibaca
                </div>
                <div className="text-base sm:text-lg font-bold font-mono-tabular text-amber-600 mt-0.5">
                  {errRows.length} store
                </div>
              </div>
            )}
          </div>

          {/* Perlu ditindaklanjuti */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs sm:text-sm font-bold font-mono-tabular text-slate-900 inline-flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-xs bg-red-600" />
                <span>Perlu ditindaklanjuti</span>
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyReport()}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  {copiedNotice ? (
                    <>
                      <ClipboardCheck className="w-3.5 h-3.5 text-emerald-600" />
                      <span className="text-emerald-700">Laporan disalin</span>
                    </>
                  ) : (
                    <>
                      <ClipboardCopy className="w-3.5 h-3.5" />
                      <span>Salin Laporan</span>
                    </>
                  )}
                </button>
                {badRows.length > 0 && pickedBadRows.length === 0 ? (
                  <button
                    type="button"
                    disabled
                    className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-emerald-700/50 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-not-allowed"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>Teruskan ke WhatsApp (0)</span>
                  </button>
                ) : (
                  <a
                    href={waHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#128c7e] hover:bg-[#0f766a] text-white text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>
                      {badRows.length > 0
                        ? `Teruskan ke WhatsApp (${pickedBadRows.length})`
                        : 'Teruskan ke WhatsApp'}
                    </span>
                  </a>
                )}
              </div>
            </div>

            {badRows.length > 0 ? (
              <>
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <label className="inline-flex items-center gap-2 font-semibold text-slate-800 cursor-pointer select-none">
                    <input
                      ref={waAllRef}
                      type="checkbox"
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setUncheckedStoreIds((prev) => {
                          const next = { ...prev };
                          for (const r of badRows) {
                            if (checked) delete next[r.store.id];
                            else next[r.store.id] = true;
                          }
                          return next;
                        });
                      }}
                      className="w-4 h-4 accent-blue-600 rounded"
                    />
                    <span>Pilih semua store</span>
                  </label>
                  <span className="text-slate-500 font-mono-tabular">
                    {pickedBadRows.length} dari {badRows.length} store dipilih
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {badRows.map((r) => {
                    const isChecked = !uncheckedStoreIds[r.store.id];
                    return (
                      <article
                        key={r.store.id}
                        className={`bg-white border border-slate-200 border-l-4 border-l-red-600 rounded-xl p-3.5 shadow-xs space-y-2.5 transition-opacity ${
                          isChecked ? '' : 'opacity-50'
                        }`}
                      >
                        <label className="flex items-start justify-between gap-2 cursor-pointer">
                          <span className="flex items-start gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setUncheckedStoreIds((prev) => {
                                  const next = { ...prev };
                                  if (checked) delete next[r.store.id];
                                  else next[r.store.id] = true;
                                  return next;
                                });
                              }}
                              className="w-4 h-4 mt-0.5 accent-blue-600 rounded shrink-0"
                            />
                            <span className="min-w-0">
                              <span className="block text-sm font-bold text-slate-900 truncate">
                                {r.store.name}
                              </span>
                              {r.store.region && (
                                <span className="block text-[10px] font-semibold text-slate-400">
                                  {r.store.region}
                                </span>
                              )}
                            </span>
                          </span>
                          <span className="shrink-0 font-mono-tabular text-[11px] font-bold px-2 py-0.5 rounded-md bg-red-50 text-red-700 border border-red-200">
                            {r.result.missing.length} bolong
                          </span>
                        </label>
                        <div className="flex flex-wrap gap-1.5">
                          {r.result.missing.map((m) => (
                            <span
                              key={m}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-1 rounded-md bg-red-50 text-red-700"
                            >
                              {renderSheetIcon(m)}
                              <span>{m}</span>
                            </span>
                          ))}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </>
            ) : (
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-6 text-center space-y-1">
                <div className="inline-flex items-center gap-1.5 text-sm font-bold text-emerald-800">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Semua store sudah input lengkap</span>
                </div>
                <p className="text-xs text-emerald-700">
                  Tanggal {snapshot.targetDate} {snapshot.monthName}{' '}
                  {snapshot.year}
                </p>
              </div>
            )}
          </div>

          {/* Gagal dibaca */}
          {errRows.length > 0 && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xs sm:text-sm font-bold font-mono-tabular text-slate-900 inline-flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-xs bg-amber-500" />
                  <span>Gagal dibaca ({errRows.length})</span>
                </h2>
                <button
                  type="button"
                  disabled={running || !token}
                  onClick={() => void runCriticalCheck(true)}
                  className="min-h-[34px] px-3 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Coba Lagi Gagal</span>
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {errRows.map((r) => (
                  <article
                    key={r.store.id}
                    className="bg-white border border-slate-200 border-l-4 border-l-amber-500 rounded-xl p-3.5 shadow-xs space-y-1"
                  >
                    <div className="text-sm font-bold text-slate-900">
                      {r.store.name}
                    </div>
                    <div className="text-xs text-slate-600">
                      {r.result.error || 'Gagal membaca file store.'}
                    </div>
                  </article>
                ))}
              </div>
            </div>
          )}

          {/* Lengkap */}
          {okRows.length > 0 && (
            <div className="space-y-2.5">
              <h2 className="text-xs sm:text-sm font-bold font-mono-tabular text-slate-900 inline-flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600" />
                <span>Lengkap ({okRows.length})</span>
              </h2>
              <div className="flex flex-wrap gap-1.5">
                {okRows.map((r) => (
                  <span
                    key={r.store.id}
                    className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800"
                  >
                    <Check className="w-3.5 h-3.5 shrink-0" />
                    <span>{r.store.name}</span>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {!running && !snapshot && (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white/80 p-8 text-center space-y-1.5">
          <p className="text-sm font-semibold text-slate-700">
            Pilih tanggal lalu klik <strong>Mulai Pengecekan</strong>
          </p>
          <p className="text-xs text-slate-500">
            Otomatis memeriksa kelengkapan Daily SO, Kitchen Supplies - SO, In/TITO, Waste Management (atau Penyusutan), dan Process - Management.
          </p>
        </div>
      )}
    </div>
  );
}
