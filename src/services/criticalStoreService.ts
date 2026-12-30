import {
  MIME_GOOGLE_SHEETS,
  WorkspaceAuthError,
  fetchWorkspaceJson,
} from './config';
import { loadStoreWorkbook } from './sheetReader';
import type { StoreEntry } from '../types/mcu';

export interface CriticalStoreCheckResult {
  success: boolean;
  missing: string[];
  error?: string;
}

export interface CriticalStoreRow {
  store: StoreEntry;
  result: CriticalStoreCheckResult;
  checkedAt: number;
}

type SheetRows = Array<Array<string | number>>;

function parseLooseNumber(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const s = String(v ?? '').trim();
  if (!s) return 0;
  const normalized =
    s.includes(',') && !s.includes('.')
      ? s.replace(',', '.')
      : s.replace(/,/g, '');
  const n = parseFloat(normalized);
  return Number.isFinite(n) ? n : 0;
}

function excelSerialToDay(serial: number): number | null {
  if (!Number.isFinite(serial) || serial < 30000 || serial > 80000) return null;
  const utcMs = Date.UTC(1899, 11, 30) + Math.round(serial) * 86400000;
  const d = new Date(utcMs);
  return Number.isNaN(d.getTime()) ? null : d.getUTCDate();
}

/**
 * Matches a cell value against a target day-of-month (1..31),
 * supporting plain integers, Excel serial numbers, and formatted date strings.
 */
function isDateMatchCritical(val: unknown, targetDate: number): boolean {
  if (val === null || val === undefined || val === '') return false;

  if (typeof val === 'number') {
    if (Number.isInteger(val) && val >= 1 && val <= 31) {
      return val === targetDate;
    }
    const dayFromSerial = excelSerialToDay(val);
    if (dayFromSerial !== null) return dayFromSerial === targetDate;
    return Math.round(val) === targetDate;
  }

  const s = String(val).trim();
  if (!s) return false;

  // Plain day number string (e.g. "28" or "05")
  if (/^\d{1,2}$/.test(s)) {
    return parseInt(s, 10) === targetDate;
  }

  // ISO date: YYYY-MM-DD
  const isoMatch = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    return parseInt(isoMatch[3], 10) === targetDate;
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
  if (dmyMatch) {
    const p1 = parseInt(dmyMatch[1], 10);
    const p2 = parseInt(dmyMatch[2], 10);
    if (p2 >= 1 && p2 <= 12) return p1 === targetDate;
    if (p1 >= 1 && p1 <= 12) return p2 === targetDate;
  }

  // Leading day with month word (e.g. "28 Des", "28 Dec 2026")
  const textDateMatch = s.match(/^(\d{1,2})\s+[A-Za-z]+/);
  if (textDateMatch) {
    return parseInt(textDateMatch[1], 10) === targetDate;
  }

  return s === String(targetDate);
}

function isHeaderDateMatch(val: unknown, targetDate: number): boolean {
  if (val === null || val === undefined || val === '') return false;
  if (isDateMatchCritical(val, targetDate)) return true;

  const s = String(val).trim();
  // Match CAR's header extraction while ignoring 4-digit years like "2026"
  const numMatch = s.match(/\d+/);
  if (numMatch && numMatch[0].length <= 2) {
    return parseInt(numMatch[0], 10) === targetDate;
  }
  return false;
}

function findSheetKey(
  sheetMap: Map<string, SheetRows>,
  candidates: string[]
): string | null {
  const keys = Array.from(sheetMap.keys());
  for (const cand of candidates) {
    const target = cand.trim().toUpperCase();
    const found = keys.find((k) => k.trim().toUpperCase() === target);
    if (found) return found;
  }
  return null;
}

function checkCriticalRowBased(
  rows: SheetRows | undefined,
  sheetLabel: string,
  targetDate: number,
  missing: string[]
): void {
  if (!rows) {
    missing.push(`${sheetLabel} (Sheet Tidak Ada)`);
    return;
  }
  let hasData = false;
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row) continue;
    if (isDateMatchCritical(row[0], targetDate)) {
      let isRowEmpty = true;
      for (let c = 1; c < Math.min(row.length, 6); c++) {
        if (String(row[c] ?? '').trim() !== '') {
          isRowEmpty = false;
          break;
        }
      }
      if (!isRowEmpty) {
        hasData = true;
        break;
      }
    }
  }
  if (!hasData) missing.push(sheetLabel);
}

function evaluateCriticalSheets(
  sheetMap: Map<string, SheetRows>,
  targetDate: number
): string[] {
  const missing: string[] = [];

  // 1. Cek Daily - SO
  const soKey = findSheetKey(sheetMap, ['Daily - SO', 'Daily SO']);
  if (soKey) {
    const dataSO = sheetMap.get(soKey) || [];
    let hasDataSO = false;
    const baseCol = 10 + (targetDate - 1) * 3;
    for (let i = 2; i < dataSO.length; i++) {
      const row = dataSO[i];
      if (!row || baseCol >= row.length) continue;
      const utuh = parseLooseNumber(row[baseCol]);
      const potong = parseLooseNumber(row[baseCol + 1]);
      if (utuh > 0 || potong > 0) {
        hasDataSO = true;
        break;
      }
    }
    if (!hasDataSO) missing.push('Daily SO');
  } else {
    missing.push('Daily SO (Sheet Tidak Ada)');
  }

  // 2. Cek Kitchen Supplies - SO
  const ksKey = findSheetKey(sheetMap, ['Kitchen Supplies - SO']);
  if (ksKey) {
    const dataKS = sheetMap.get(ksKey) || [];
    let hasDataKS = false;
    const dateColIndexes: number[] = [];

    for (let r = 0; r < Math.min(dataKS.length, 3); r++) {
      const row = dataKS[r] || [];
      for (let c = 0; c < row.length; c++) {
        if (isHeaderDateMatch(row[c], targetDate)) {
          dateColIndexes.push(c);
          dateColIndexes.push(c + 1);
        }
      }
    }

    if (dateColIndexes.length > 0) {
      for (let i = 4; i < dataKS.length; i++) {
        const row = dataKS[i];
        if (!row) continue;
        for (const cCol of dateColIndexes) {
          if (cCol < row.length) {
            const val = parseLooseNumber(row[cCol]);
            if (val > 0) {
              hasDataKS = true;
              break;
            }
          }
        }
        if (hasDataKS) break;
      }
    } else {
      for (let r = 1; r < dataKS.length; r++) {
        const row = dataKS[r];
        if (!row) continue;
        if (isDateMatchCritical(row[0], targetDate)) {
          for (let c = 1; c < Math.min(row.length, 6); c++) {
            if (String(row[c] ?? '').trim() !== '') {
              hasDataKS = true;
              break;
            }
          }
        }
        if (hasDataKS) break;
      }
    }

    if (!hasDataKS) missing.push('Kitchen Supplies - SO');
  } else {
    missing.push('Kitchen Supplies - SO (Sheet Tidak Ada)');
  }

  // 3. Cek In, TITO
  const inKey = findSheetKey(sheetMap, ['In, TITO']);
  checkCriticalRowBased(
    inKey ? sheetMap.get(inKey) : undefined,
    'In, TITO',
    targetDate,
    missing
  );

  // 4. Cek Waste Management / Waste - Management (fallback Penyusutan)
  const wmKey = findSheetKey(sheetMap, [
    'Waste Management',
    'Waste - Management',
  ]);
  if (wmKey) {
    checkCriticalRowBased(sheetMap.get(wmKey), wmKey, targetDate, missing);
  } else {
    const penKey = findSheetKey(sheetMap, ['Penyusutan']);
    if (penKey) {
      const dataPen = sheetMap.get(penKey) || [];
      let hasPen = false;
      const penBaseCol = 4 + (targetDate - 1) * 5;
      for (let i = 2; i < dataPen.length; i++) {
        const row = dataPen[i];
        if (!row || penBaseCol >= row.length) continue;
        const qtySys = parseLooseNumber(row[penBaseCol]);
        const qtyAct = parseLooseNumber(row[penBaseCol + 1]);
        if (qtySys > 0 || qtyAct > 0) {
          hasPen = true;
          break;
        }
      }
      if (!hasPen) missing.push('Waste Management / Penyusutan');
    } else {
      missing.push('Waste Management (Sheet Tidak Ada)');
    }
  }

  // 5. Cek Process - Management
  const pmKey = findSheetKey(sheetMap, ['Process - Management']);
  checkCriticalRowBased(
    pmKey ? sheetMap.get(pmKey) : undefined,
    'Process - Management',
    targetDate,
    missing
  );

  return missing;
}

function quoteSheetRange(title: string): string {
  const escaped = title.replace(/'/g, "''");
  return `'${escaped}'`;
}

/**
 * Exact port of CAR's CriticalStore_ac5c914a.gs checkCriticalStore(),
 * using Sheets API values:batchGet for speed on Google Sheets and
 * falling back to loadStoreWorkbook for Excel files.
 */
export async function checkCriticalStore(
  store: StoreEntry,
  targetDate: number,
  token: string
): Promise<CriticalStoreCheckResult> {
  try {
    const mimeType = store.mimeType || '';
    if (mimeType === MIME_GOOGLE_SHEETS || !mimeType) {
      // 1. Fetch sheet titles only (very lightweight)
      const meta = await fetchWorkspaceJson<{
        sheets?: Array<{ properties?: { title?: string } }>;
      }>(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(store.id)}?fields=sheets.properties.title`,
        token
      );
      const allTitles = (meta.sheets || [])
        .map((s) => String(s.properties?.title || '').trim())
        .filter(Boolean);

      const wantedUpper = new Set([
        'DAILY - SO',
        'DAILY SO',
        'KITCHEN SUPPLIES - SO',
        'IN, TITO',
        'WASTE MANAGEMENT',
        'WASTE - MANAGEMENT',
        'PENYUSUTAN',
        'PROCESS - MANAGEMENT',
      ]);
      const matchedTitles = allTitles.filter((t) =>
        wantedUpper.has(t.toUpperCase())
      );

      const sheetMap = new Map<string, SheetRows>();
      if (matchedTitles.length > 0) {
        const rangeParams = matchedTitles
          .map((t) => `ranges=${encodeURIComponent(quoteSheetRange(t))}`)
          .join('&');
        const batch = await fetchWorkspaceJson<{
          valueRanges?: Array<{
            range?: string;
            values?: Array<Array<string | number>>;
          }>;
        }>(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(store.id)}/values:batchGet?${rangeParams}&valueRenderOption=FORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`,
          token
        );

        const vr = batch.valueRanges || [];
        for (let i = 0; i < matchedTitles.length; i++) {
          sheetMap.set(matchedTitles[i], vr[i]?.values || []);
        }
      }

      return {
        success: true,
        missing: evaluateCriticalSheets(sheetMap, targetDate),
      };
    }

    // Excel (.xlsx / .xls) fallback
    const wb = await loadStoreWorkbook(store.id, token, mimeType);
    const sheetMap = new Map<string, SheetRows>();
    for (const sh of wb.sheets) {
      sheetMap.set(sh.name, sh.values);
    }
    return {
      success: true,
      missing: evaluateCriticalSheets(sheetMap, targetDate),
    };
  } catch (err: unknown) {
    if (err instanceof WorkspaceAuthError) throw err;
    const message =
      err instanceof Error ? err.message : 'Gagal membaca file store.';
    return { success: false, missing: [], error: message };
  }
}
