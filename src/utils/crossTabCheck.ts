import { cleanItemNameCAR } from '../services/evidenceService';
import type {
  CheckItem,
  DailySoAnomaly,
  DailySoItem,
  DailySoTabData,
  ParsedSheetTab,
  SheetTabKey,
} from '../types/mcu';

export type CrossCheckTargetTab = Extract<
  SheetTabKey,
  'INTITO' | 'WASTE' | 'PROCESS' | 'DAILY_SO'
>;

export interface CrossTabClue {
  id: string;
  tab: CrossCheckTargetTab;
  tabLabel: string;
  day: number;
  severity: 'alert' | 'info';
  headline: string;
  detail: string;
  searchHint: string;
}

export interface CrossTabIndex {
  dailySoByClean: Map<string, DailySoItem[]>;
  dailySoAnomByCleanDay: Map<string, DailySoAnomaly[]>;
  intitoByCleanDay: Map<string, CheckItem[]>;
  wasteByCleanDay: Map<string, CheckItem[]>;
  processByCleanDay: Map<string, CheckItem[]>;
}

function parseDayNumber(rawDate: string | number): number | null {
  const s = String(rawDate ?? '').trim();
  if (!s) return null;
  const first = s.includes('/') ? s.split('/')[0] : s;
  const n = Number(first.replace(/^0+/, '') || '0');
  return Number.isFinite(n) && n >= 1 && n <= 31 ? Math.floor(n) : null;
}

function pushMap<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

function indexParsedTab(tab: ParsedSheetTab): Map<string, CheckItem[]> {
  const map = new Map<string, CheckItem[]>();
  if (!tab.found) return map;
  for (const g of tab.groups) {
    for (const it of g.items) {
      const clean = cleanItemNameCAR(it.item);
      const day = parseDayNumber(it.date || g.date);
      if (!clean || day === null) continue;
      pushMap(map, `${clean}:${day}`, it);
    }
  }
  return map;
}

export function buildCrossTabIndex(params: {
  intito: ParsedSheetTab;
  waste: ParsedSheetTab;
  processTab: ParsedSheetTab;
  dailySo: DailySoTabData;
}): CrossTabIndex {
  const dailySoByClean = new Map<string, DailySoItem[]>();
  const dailySoAnomByCleanDay = new Map<string, DailySoAnomaly[]>();

  if (params.dailySo.found) {
    for (const it of params.dailySo.items) {
      const clean = cleanItemNameCAR(it.item);
      if (!clean) continue;
      pushMap(dailySoByClean, clean, it);
    }
    for (const a of params.dailySo.anomalies) {
      const clean = cleanItemNameCAR(a.item);
      if (!clean) continue;
      pushMap(dailySoAnomByCleanDay, `${clean}:${a.date}`, a);
    }
  }

  return {
    dailySoByClean,
    dailySoAnomByCleanDay,
    intitoByCleanDay: indexParsedTab(params.intito),
    wasteByCleanDay: indexParsedTab(params.waste),
    processByCleanDay: indexParsedTab(params.processTab),
  };
}

function summarizeCheckRows(
  tab: CrossCheckTargetTab,
  tabLabel: string,
  day: number,
  rows: CheckItem[],
  itemName: string
): CrossTabClue[] {
  const clues: CrossTabClue[] = [];
  for (const it of rows) {
    const hasAlert = it.hasCarAnomaly || it.carIssues.length > 0;
    const statusLabel = String(it.status || '').trim() || 'Belum Cek';
    const qtyLabel = `${it.qty ?? '-'} ${it.uom || ''}`.trim();
    const issueNote = it.carIssues.length > 0 ? ` · ${it.carIssues[0]}` : '';
    clues.push({
      id: `${tab}:${it.row}:${day}`,
      tab,
      tabLabel,
      day,
      severity: hasAlert ? 'alert' : 'info',
      headline: hasAlert
        ? `${tabLabel} Tgl ${day}: Anomali CAR (${it.kategori || 'Transaksi'})`
        : `${tabLabel} Tgl ${day}: ${it.kategori || 'Transaksi'} ${qtyLabel}`,
      detail: hasAlert
        ? `${it.item} (${qtyLabel}, ${statusLabel})${issueNote}`
        : `Brs ${it.row} · Status: ${statusLabel}`,
      searchHint: it.item || itemName,
    });
  }
  return clues;
}

export function getVarianceCrossTabClues(
  index: CrossTabIndex,
  itemName: string,
  day: number,
  actVal?: number | null
): CrossTabClue[] {
  const clean = cleanItemNameCAR(itemName);
  if (!clean || !day) return [];

  const clues: CrossTabClue[] = [];

  // 1. Check Daily SO anomalies on H and H-1
  const daysToCheck = day > 1 ? [day, day - 1] : [day];
  for (const d of daysToCheck) {
    const soAnoms = index.dailySoAnomByCleanDay.get(`${clean}:${d}`) || [];
    for (const a of soAnoms) {
      clues.push({
        id: `DAILY_SO_ANOM:${d}:${a.row}:${a.id}`,
        tab: 'DAILY_SO',
        tabLabel: 'Daily SO',
        day: d,
        severity: 'alert',
        headline: `Daily SO Tgl ${d}${d === day - 1 ? ' (H-1)' : ''}: ${a.area || a.recommendedKlasifikasi || 'Anomali'}`,
        detail: a.issue,
        searchHint: a.item || itemName,
      });
    }
  }

  // 2. If Actual < 0 and no Daily SO anomaly yet, still surface H & H-1 SO snapshot
  const hasSoAlert = clues.some((c) => c.tab === 'DAILY_SO');
  if (!hasSoAlert && actVal !== null && actVal !== undefined && actVal < 0) {
    const soItems = index.dailySoByClean.get(clean) || [];
    const firstSo = soItems[0];
    if (firstSo) {
      const hCell = firstSo.days[day];
      const prevCell = day > 1 ? firstSo.days[day - 1] : undefined;
      if (hCell || prevCell) {
        clues.push({
          id: `DAILY_SO_SNAP:${day}:${firstSo.row}`,
          tab: 'DAILY_SO',
          tabLabel: 'Daily SO',
          day,
          severity: 'alert',
          headline: `Cek Stok Daily SO (Actual Negatif)`,
          detail:
            day > 1
              ? `H-1 (Tgl ${day - 1}): Utuh ${prevCell?.utuhRaw || prevCell?.utuh || 0} / Potong ${prevCell?.potongRaw || prevCell?.potong || 0} → H (Tgl ${day}): Utuh ${hCell?.utuhRaw || hCell?.utuh || 0} / Potong ${hCell?.potongRaw || hCell?.potong || 0}`
              : `H (Tgl ${day}): Utuh ${hCell?.utuhRaw || hCell?.utuh || 0} / Potong ${hCell?.potongRaw || hCell?.potong || 0}`,
          searchHint: firstSo.item || itemName,
        });
      }
    }
  }

  // 3. Check In, TITO on day H
  const intitoRows = index.intitoByCleanDay.get(`${clean}:${day}`) || [];
  clues.push(...summarizeCheckRows('INTITO', 'In, TITO', day, intitoRows, itemName));

  // 4. Check Waste on day H
  const wasteRows = index.wasteByCleanDay.get(`${clean}:${day}`) || [];
  clues.push(...summarizeCheckRows('WASTE', 'Waste', day, wasteRows, itemName));

  // 5. Check Process on day H
  const procRows = index.processByCleanDay.get(`${clean}:${day}`) || [];
  clues.push(...summarizeCheckRows('PROCESS', 'Process', day, procRows, itemName));

  // Sort alerts first, then info
  clues.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'alert' ? -1 : 1));
  return clues;
}
