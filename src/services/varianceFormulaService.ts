import type {
  VarianceFormulaCriteria,
  VarianceFormulaDetailResult,
  VarianceFormulaItem,
  VarianceFormulaMatchRow,
  VarianceFormulaTrace,
  VarianceInsight,
} from '../types/mcu';
import { fetchWorkspaceJson } from './config';

type CellValue = string | number | boolean | null | undefined;

interface SheetValuesEntry {
  name: string;
  values: CellValue[][];
}

interface FormulaToken {
  type:
    | 'STRING'
    | 'OP'
    | 'LPAREN'
    | 'RPAREN'
    | 'COMMA'
    | 'CMP'
    | 'NUMBER'
    | 'REF'
    | 'FUNC'
    | 'BOOL';
  value?: string | number | boolean;
  sheet?: string;
  ref?: string;
}

type AstNode =
  | { type: 'NUM'; value: number }
  | { type: 'STR'; value: string }
  | { type: 'REF'; sheet: string; ref: string }
  | { type: 'UNARY'; op: string; expr: AstNode }
  | { type: 'BIN'; op: string; left: AstNode; right: AstNode }
  | { type: 'FUNC'; name: string; args: AstNode[] };

interface FlatTerm {
  node: AstNode;
  sign: number;
  scale: number;
}

interface FormulaContext {
  defaultSheet: string;
  getSheetData: (name: string) => SheetValuesEntry | null;
}

interface ParsedRef {
  start: { colLetters: string; col: number; row: number | null } | null;
  end: { colLetters: string; col: number; row: number | null } | null;
  isRange: boolean;
}

interface SumifsResult {
  sheet: string;
  sumRange: string;
  criteria: VarianceFormulaCriteria[];
  rawSum: number;
  matches: VarianceFormulaMatchRow[];
  matchCount: number;
  typoWarning: string | null;
  trimmedMatchesCount: number;
  trimmedSum: number;
}

function escapeSheetName(name: string): string {
  return `'${String(name).replace(/'/g, "''")}'`;
}

function colLetterToIndex(letters: string): number {
  const s = String(letters || '')
    .toUpperCase()
    .replace(/\$/g, '');
  let idx = 0;
  for (let i = 0; i < s.length; i++) {
    idx = idx * 26 + (s.charCodeAt(i) - 64);
  }
  return idx; // 1-based
}

function colIndexToLetter(index: number): string {
  let n = Math.floor(index);
  if (!Number.isFinite(n) || n <= 0) return '';
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function toA1Address(row1: number, col1: number): string {
  return `${colIndexToLetter(col1)}${row1}`;
}

function roundVarNum(n: unknown): number {
  const num = Number(n);
  if (!Number.isFinite(num)) return 0;
  const r = Math.round(num * 10000) / 10000;
  return Math.abs(r) < 1e-9 ? 0 : r;
}

function parseCellFloat(val: CellValue): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : NaN;
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (val === null || val === undefined || val === '') return NaN;
  const s = String(val).replace(/[\u00A0\s]/g, '');
  if (!s) return NaN;
  const num = parseFloat(s);
  return Number.isFinite(num) ? num : NaN;
}

function extractDayFromDateCell(val: CellValue): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number' && val >= 1 && val <= 31 && Math.floor(val) === val) {
    return val;
  }
  const s = String(val).trim();
  const slash = s.match(/^(\d{1,2})[/\-]\d{1,2}/);
  if (slash) {
    const d = parseInt(slash[1], 10);
    if (d >= 1 && d <= 31) return d;
  }
  const pure = s.match(/^0?(\d{1,2})$/);
  if (pure) {
    const d = parseInt(pure[1], 10);
    if (d >= 1 && d <= 31) return d;
  }
  return null;
}

function tokenizeFormula(expr: string): FormulaToken[] {
  const tokens: FormulaToken[] = [];
  let i = 0;
  const len = expr.length;

  while (i < len) {
    const ch = expr.charAt(i);
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i++;
      continue;
    }

    // String literal "..."
    if (ch === '"') {
      let s = '';
      i++;
      while (i < len) {
        if (expr.charAt(i) === '"') {
          if (i + 1 < len && expr.charAt(i + 1) === '"') {
            s += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        s += expr.charAt(i);
        i++;
      }
      tokens.push({ type: 'STRING', value: s });
      continue;
    }

    if ('+-*/(),;:'.includes(ch)) {
      if (ch === ':') tokens.push({ type: 'OP', value: ':' });
      else if (ch === '(') tokens.push({ type: 'LPAREN', value: '(' });
      else if (ch === ')') tokens.push({ type: 'RPAREN', value: ')' });
      else if (ch === ',' || ch === ';') tokens.push({ type: 'COMMA', value: ch });
      else tokens.push({ type: 'OP', value: ch });
      i++;
      continue;
    }

    if (ch === '=' || ch === '<' || ch === '>') {
      const two = expr.slice(i, i + 2);
      if (two === '<=' || two === '>=' || two === '<>') {
        tokens.push({ type: 'CMP', value: two });
        i += 2;
      } else {
        tokens.push({ type: 'CMP', value: ch });
        i++;
      }
      continue;
    }

    // Number literal
    if (
      (ch >= '0' && ch <= '9') ||
      (ch === '.' &&
        i + 1 < len &&
        expr.charAt(i + 1) >= '0' &&
        expr.charAt(i + 1) <= '9')
    ) {
      let numStr = '';
      while (
        i < len &&
        ((expr.charAt(i) >= '0' && expr.charAt(i) <= '9') ||
          expr.charAt(i) === '.')
      ) {
        numStr += expr.charAt(i);
        i++;
      }
      if (i < len && expr.charAt(i) === '%') {
        i++;
        tokens.push({ type: 'NUMBER', value: parseFloat(numStr) / 100 });
      } else {
        tokens.push({ type: 'NUMBER', value: parseFloat(numStr) });
      }
      continue;
    }

    // Quoted sheet reference
    if (ch === "'") {
      let sheetName = '';
      i++;
      while (i < len) {
        if (expr.charAt(i) === "'") {
          if (i + 1 < len && expr.charAt(i + 1) === "'") {
            sheetName += "'";
            i += 2;
            continue;
          }
          i++;
          break;
        }
        sheetName += expr.charAt(i);
        i++;
      }
      if (i < len && expr.charAt(i) === '!') {
        i++;
        const refPart = readRefToken(expr, i);
        i = refPart.nextIdx;
        tokens.push({ type: 'REF', sheet: sheetName, ref: refPart.ref });
      } else {
        tokens.push({ type: 'STRING', value: sheetName });
      }
      continue;
    }

    // Identifier, unquoted Sheet!Ref, or local ref
    if (/[A-Za-z_$]/.test(ch)) {
      const start = i;
      while (i < len && /[A-Za-z0-9_.$]/.test(expr.charAt(i))) i++;
      const word = expr.slice(start, i);

      if (i < len && expr.charAt(i) === '!') {
        i++;
        const uRef = readRefToken(expr, i);
        i = uRef.nextIdx;
        tokens.push({ type: 'REF', sheet: word, ref: uRef.ref });
        continue;
      }

      if (i < len && expr.charAt(i) === ':') {
        i++;
        let endPart = '';
        while (i < len && /[A-Za-z0-9$]/.test(expr.charAt(i))) {
          endPart += expr.charAt(i);
          i++;
        }
        tokens.push({ type: 'REF', sheet: '', ref: `${word}:${endPart}` });
        continue;
      }

      let peek = i;
      while (peek < len && expr.charAt(peek) === ' ') peek++;
      if (peek < len && expr.charAt(peek) === '(') {
        tokens.push({ type: 'FUNC', value: word.toUpperCase() });
        continue;
      }

      if (word.toUpperCase() === 'TRUE' || word.toUpperCase() === 'FALSE') {
        tokens.push({ type: 'BOOL', value: word.toUpperCase() === 'TRUE' });
        continue;
      }

      tokens.push({ type: 'REF', sheet: '', ref: word });
      continue;
    }

    i++;
  }
  return tokens;
}

function readRefToken(expr: string, startIdx: number): { ref: string; nextIdx: number } {
  let i = startIdx;
  let ref = '';
  while (i < expr.length && /[A-Za-z0-9$:]/.test(expr.charAt(i))) {
    ref += expr.charAt(i);
    i++;
  }
  return { ref, nextIdx: i };
}

function parseFormulaExpr(p: { tokens: FormulaToken[]; pos: number }): AstNode {
  let left = parseFormulaTerm(p);
  while (p.pos < p.tokens.length) {
    const tok = p.tokens[p.pos];
    if (tok.type === 'OP' && (tok.value === '+' || tok.value === '-')) {
      p.pos++;
      const right = parseFormulaTerm(p);
      left = { type: 'BIN', op: String(tok.value), left, right };
    } else if (tok.type === 'CMP') {
      p.pos++;
      const cRight = parseFormulaTerm(p);
      left = { type: 'BIN', op: String(tok.value), left, right: cRight };
    } else {
      break;
    }
  }
  return left;
}

function parseFormulaTerm(p: { tokens: FormulaToken[]; pos: number }): AstNode {
  let left = parseFormulaUnary(p);
  while (p.pos < p.tokens.length) {
    const tok = p.tokens[p.pos];
    if (tok.type === 'OP' && (tok.value === '*' || tok.value === '/')) {
      p.pos++;
      const right = parseFormulaUnary(p);
      left = { type: 'BIN', op: String(tok.value), left, right };
    } else {
      break;
    }
  }
  return left;
}

function parseFormulaUnary(p: { tokens: FormulaToken[]; pos: number }): AstNode {
  if (p.pos < p.tokens.length && p.tokens[p.pos].type === 'OP') {
    const op = String(p.tokens[p.pos].value);
    if (op === '+' || op === '-') {
      p.pos++;
      return { type: 'UNARY', op, expr: parseFormulaUnary(p) };
    }
  }
  return parseFormulaPrimary(p);
}

function parseFormulaPrimary(p: { tokens: FormulaToken[]; pos: number }): AstNode {
  if (p.pos >= p.tokens.length) return { type: 'NUM', value: 0 };
  const tok = p.tokens[p.pos++];

  if (tok.type === 'NUMBER') return { type: 'NUM', value: Number(tok.value) || 0 };
  if (tok.type === 'STRING') return { type: 'STR', value: String(tok.value ?? '') };
  if (tok.type === 'BOOL') return { type: 'NUM', value: tok.value ? 1 : 0 };
  if (tok.type === 'REF') {
    return { type: 'REF', sheet: tok.sheet || '', ref: tok.ref || '' };
  }

  if (tok.type === 'FUNC') {
    const args: AstNode[] = [];
    if (p.pos < p.tokens.length && p.tokens[p.pos].type === 'LPAREN') {
      p.pos++;
      if (p.pos < p.tokens.length && p.tokens[p.pos].type === 'RPAREN') {
        p.pos++;
      } else {
        while (p.pos < p.tokens.length) {
          args.push(parseFormulaExpr(p));
          if (p.pos < p.tokens.length && p.tokens[p.pos].type === 'COMMA') {
            p.pos++;
          } else {
            break;
          }
        }
        if (p.pos < p.tokens.length && p.tokens[p.pos].type === 'RPAREN') {
          p.pos++;
        }
      }
    }
    return { type: 'FUNC', name: String(tok.value || ''), args };
  }

  if (tok.type === 'LPAREN') {
    const inner = parseFormulaExpr(p);
    if (p.pos < p.tokens.length && p.tokens[p.pos].type === 'RPAREN') {
      p.pos++;
    }
    return inner;
  }

  return { type: 'NUM', value: 0 };
}

function flattenFormulaTerms(
  node: AstNode,
  sign: number,
  scale: number,
  out: FlatTerm[]
): void {
  if (!node) return;
  if (node.type === 'UNARY') {
    flattenFormulaTerms(node.expr, node.op === '-' ? -sign : sign, scale, out);
    return;
  }
  if (node.type === 'BIN' && node.op === '+') {
    flattenFormulaTerms(node.left, sign, scale, out);
    flattenFormulaTerms(node.right, sign, scale, out);
    return;
  }
  if (node.type === 'BIN' && node.op === '-') {
    flattenFormulaTerms(node.left, sign, scale, out);
    flattenFormulaTerms(node.right, -sign, scale, out);
    return;
  }
  if (node.type === 'BIN' && node.op === '/') {
    if (node.right.type === 'NUM' && node.right.value !== 0) {
      flattenFormulaTerms(node.left, sign, scale / node.right.value, out);
      return;
    }
  }
  if (node.type === 'BIN' && node.op === '*') {
    if (node.right.type === 'NUM') {
      flattenFormulaTerms(node.left, sign, scale * node.right.value, out);
      return;
    }
    if (node.left.type === 'NUM') {
      flattenFormulaTerms(node.right, sign, scale * node.left.value, out);
      return;
    }
  }
  if (node.type === 'FUNC' && node.name === 'SUM' && node.args.length > 1) {
    for (const arg of node.args) {
      flattenFormulaTerms(arg, sign, scale, out);
    }
    return;
  }
  out.push({ node, sign, scale });
}

function parseCellOrRange(refStr: string): ParsedRef {
  const s = String(refStr || '').trim().replace(/\$/g, '');
  const parts = s.split(':');
  const parseOne = (p: string) => {
    const m = p.match(/^([A-Za-z]+)(\d+)?$/);
    if (!m) return null;
    return {
      colLetters: m[1].toUpperCase(),
      col: colLetterToIndex(m[1]),
      row: m[2] ? parseInt(m[2], 10) : null,
    };
  };
  const start = parseOne(parts[0]);
  const end = parts.length > 1 ? parseOne(parts[1]) : start;
  return { start, end, isRange: parts.length > 1 };
}

function readSingleCellValue(
  sheetName: string,
  refStr: string,
  ctx: FormulaContext
): number {
  const info = ctx.getSheetData(sheetName);
  if (!info || !info.values.length) return 0;
  const pr = parseCellOrRange(refStr);
  if (!pr.start || !pr.start.row || !pr.start.col) return 0;
  const rIdx = pr.start.row - 1;
  const cIdx = pr.start.col - 1;
  if (rIdx < 0 || rIdx >= info.values.length) return 0;
  const num = parseCellFloat(info.values[rIdx]?.[cIdx]);
  return Number.isNaN(num) ? 0 : num;
}

function evalSimpleNode(node: AstNode | undefined, ctx: FormulaContext): number | string {
  if (!node) return 0;
  if (node.type === 'NUM') return node.value;
  if (node.type === 'STR') return node.value;
  if (node.type === 'UNARY') {
    return node.op === '-' ? -evalNum(node.expr, ctx) : evalNum(node.expr, ctx);
  }
  if (node.type === 'REF') {
    return readSingleCellValue(node.sheet || ctx.defaultSheet, node.ref, ctx);
  }
  if (node.type === 'BIN') {
    const l = evalNum(node.left, ctx);
    const r = evalNum(node.right, ctx);
    if (node.op === '+') return l + r;
    if (node.op === '-') return l - r;
    if (node.op === '*') return l * r;
    if (node.op === '/') return r === 0 ? 0 : l / r;
    if (node.op === '=') return l === r ? 1 : 0;
    if (node.op === '<>') return l !== r ? 1 : 0;
    if (node.op === '>') return l > r ? 1 : 0;
    if (node.op === '<') return l < r ? 1 : 0;
    if (node.op === '>=') return l >= r ? 1 : 0;
    if (node.op === '<=') return l <= r ? 1 : 0;
  }
  if (node.type === 'FUNC') {
    if (node.name === 'SUMIFS') return evalSumifs(node.args, ctx).rawSum;
    if (node.name === 'SUMIF') return evalSumif(node.args, ctx).rawSum;
    if (node.name === 'SUM') return evalSumRange(node.args, ctx);
    if (node.name === 'IFERROR') {
      try {
        const v = evalNum(node.args[0], ctx);
        return Number.isFinite(v) ? v : evalNum(node.args[1], ctx);
      } catch {
        return evalNum(node.args[1], ctx);
      }
    }
    if (node.name === 'ROUND') {
      const valR = evalNum(node.args[0], ctx);
      const decR = node.args[1] ? evalNum(node.args[1], ctx) : 0;
      const mult = Math.pow(10, decR);
      return Math.round(valR * mult) / mult;
    }
    if (node.name === 'ABS') return Math.abs(evalNum(node.args[0], ctx));
    if (node.name === 'MAX') {
      return Math.max(evalNum(node.args[0], ctx), evalNum(node.args[1], ctx));
    }
    if (node.name === 'MIN') {
      return Math.min(evalNum(node.args[0], ctx), evalNum(node.args[1], ctx));
    }
    if (node.name === 'IF') {
      const cond = evalSimpleNode(node.args[0], ctx);
      return cond ? evalNum(node.args[1], ctx) : evalNum(node.args[2], ctx);
    }
  }
  return 0;
}

function evalNum(node: AstNode | undefined, ctx: FormulaContext): number {
  const v = evalSimpleNode(node, ctx);
  const n = parseFloat(String(v));
  return Number.isNaN(n) ? 0 : n;
}

function findDayHeaderLeft(
  values: CellValue[][],
  maxHeaderRows: number,
  col0: number
): number | null {
  for (let r = 0; r < Math.min(maxHeaderRows, values.length); r++) {
    for (let c = col0; c >= 0 && c >= col0 - 6; c--) {
      const d = extractDayFromDateCell(values[r]?.[c]);
      if (d !== null) return d;
    }
  }
  return null;
}

function findBestRowLabel(
  values: CellValue[][],
  row0: number,
  maxColSearch: number
): string {
  if (!values || row0 < 0 || row0 >= values.length) return '';
  const row = values[row0] || [];
  const limit = Math.min(maxColSearch, row.length);
  const best: string[] = [];
  for (let c = 0; c < limit; c++) {
    const v = row[c];
    if (v === null || v === undefined) continue;
    const s = String(v).trim();
    if (!s) continue;
    if (/^[\d.,\-%]+$/.test(s)) continue;
    if (s.length <= 2) continue;
    best.push(s);
    if (best.length >= 2) break;
  }
  return best.join(' · ');
}

function describeCellRef(
  sheetName: string,
  refStr: string,
  ctx: FormulaContext
): { sheet: string; cell: string; label: string; meta: Record<string, unknown> } {
  const info = ctx.getSheetData(sheetName);
  const pr = parseCellOrRange(refStr);
  const cleanRef = String(refStr || '').replace(/\$/g, '');
  const out = {
    sheet: sheetName,
    cell: cleanRef,
    label: '',
    meta: {} as Record<string, unknown>,
  };
  if (
    !info ||
    !info.values.length ||
    !pr.start ||
    !pr.start.row ||
    !pr.start.col
  ) {
    out.label = `${sheetName}!${cleanRef}`;
    return out;
  }

  const vals = info.values;
  const r0 = pr.start.row - 1;
  const c0 = pr.start.col - 1;
  const shUp = sheetName.toUpperCase();

  if (shUp.includes('DAILY') && shUp.includes('SO')) {
    const sku = String(vals[r0]?.[1] ?? '').trim();
    const item = String(vals[r0]?.[2] ?? '').trim();
    let area = String(vals[2]?.[c0] ?? '').trim();
    if (!area && vals[1]?.[c0]) area = String(vals[1][c0]).trim();
    const dayHdr = findDayHeaderLeft(vals, 3, c0);
    out.meta = { item, sku, area, day: dayHdr };
    const parts: string[] = [];
    if (dayHdr !== null) parts.push(`Tgl ${dayHdr}`);
    if (area) parts.push(area);
    if (item) parts.push(item);
    out.label = parts.join(' · ') || `${sheetName}!${cleanRef}`;
    return out;
  }

  if (shUp.includes('SOLD')) {
    const menuLabel = findBestRowLabel(vals, r0, Math.min(c0, 6));
    const soldDay = findDayHeaderLeft(vals, 4, c0);
    out.meta = { menu: menuLabel, day: soldDay };
    out.label = menuLabel || `Baris ${pr.start.row}`;
    return out;
  }

  if (shUp.includes('RECIPE')) {
    let recRowLabel = findBestRowLabel(vals, r0, Math.min(c0 + 2, 8));
    let colHdr = '';
    for (let hr = 0; hr < Math.min(4, vals.length); hr++) {
      const hs = String(vals[hr]?.[c0] ?? '').trim();
      if (hs && !/^[\d.,]+$/.test(hs)) colHdr = hs;
    }
    if (!recRowLabel) {
      recRowLabel = findBestRowLabel(vals, r0, 10);
    }
    out.meta = { rowLabel: recRowLabel, colHeader: colHdr };
    out.label = recRowLabel || colHdr || `Resep ${cleanRef}`;
    return out;
  }

  const genericLabel = findBestRowLabel(vals, r0, Math.min(c0, 6));
  out.label = genericLabel || `${sheetName}!${cleanRef}`;
  return out;
}

function criteriaMatch(
  cellVal: CellValue,
  critRaw: string | number,
  trimStrings: boolean
): boolean {
  let critStr = critRaw === null || critRaw === undefined ? '' : String(critRaw);
  if (trimStrings) critStr = critStr.trim();

  const opMatch = critStr.match(/^(>=|<=|<>|>|<|=)(.*)$/);
  if (opMatch) {
    const op = opMatch[1];
    const targetStr = trimStrings ? opMatch[2].trim() : opMatch[2];
    const tNum = parseFloat(targetStr);
    const cDay = extractDayFromDateCell(cellVal);
    const cNum = !Number.isNaN(parseCellFloat(cellVal))
      ? parseCellFloat(cellVal)
      : cDay ?? NaN;
    if (!Number.isNaN(tNum) && !Number.isNaN(cNum)) {
      if (op === '>=') return cNum >= tNum;
      if (op === '<=') return cNum <= tNum;
      if (op === '>') return cNum > tNum;
      if (op === '<') return cNum < tNum;
      if (op === '<>') return cNum !== tNum;
      if (op === '=') return cNum === tNum;
    }
    let cs = cellVal === null || cellVal === undefined ? '' : String(cellVal);
    if (trimStrings) cs = cs.trim();
    if (op === '<>') return cs.toLowerCase() !== targetStr.toLowerCase();
    if (op === '=') return cs.toLowerCase() === targetStr.toLowerCase();
    return false;
  }

  if (critStr !== '' && /^-?\d+(\.\d+)?$/.test(critStr.trim())) {
    const cTarget = parseFloat(critStr.trim());
    if (typeof cellVal === 'number' && !Number.isNaN(cellVal)) {
      return Math.abs(cellVal - cTarget) < 1e-9;
    }
    const dayFromStr = extractDayFromDateCell(cellVal);
    if (
      dayFromStr !== null &&
      String(cellVal ?? '').includes('/') &&
      Math.abs(dayFromStr - cTarget) < 1e-9
    ) {
      return true;
    }
    if (cellVal !== null && cellVal !== undefined && String(cellVal).trim() !== '') {
      const parsedCell = parseCellFloat(cellVal);
      if (!Number.isNaN(parsedCell) && Math.abs(parsedCell - cTarget) < 1e-9) {
        return true;
      }
    }
  }

  let rawCellStr =
    cellVal === null || cellVal === undefined ? '' : String(cellVal);
  if (trimStrings) rawCellStr = rawCellStr.trim();

  if (critStr.includes('*') || critStr.includes('?')) {
    const reStr = `^${critStr
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*')
      .replace(/\?/g, '.')}$`;
    return new RegExp(reStr, 'i').test(rawCellStr);
  }
  return rawCellStr.toLowerCase() === critStr.toLowerCase();
}

function buildRowPreview(row: CellValue[], sumC0: number): string {
  const parts: string[] = [];
  if (row[0] !== undefined && row[0] !== null && row[0] !== '') {
    const day = extractDayFromDateCell(row[0]);
    parts.push(day !== null ? `Tgl ${day}` : `Tgl ${String(row[0]).trim()}`);
  }
  for (let c = 1; c < Math.min(row.length, 8); c++) {
    if (c === sumC0) continue;
    const val = row[c];
    if (val === null || val === undefined || val === '') continue;
    const s = String(val).trim();
    if (!s || /^https?:\/\//i.test(s)) continue;
    parts.push(s);
    if (parts.length >= 4) break;
  }
  return parts.join(' · ');
}

function evalSumifs(args: AstNode[], ctx: FormulaContext): SumifsResult {
  if (!args || args.length < 3 || args[0].type !== 'REF') {
    return {
      sheet: '',
      sumRange: '',
      criteria: [],
      rawSum: 0,
      matches: [],
      matchCount: 0,
      typoWarning: null,
      trimmedMatchesCount: 0,
      trimmedSum: 0,
    };
  }
  const sumSheet = args[0].sheet || ctx.defaultSheet;
  const sumRef = args[0].ref;
  const sumPR = parseCellOrRange(sumRef);
  const info = ctx.getSheetData(sumSheet);

  const criteria: Array<{
    sheet: string;
    ref: string;
    pr: ParsedRef | null;
    rawValue: string | number;
    displayValue: string;
    hasOuterSpace: boolean;
  }> = [];

  for (let i = 1; i + 1 < args.length; i += 2) {
    const cNode = args[i];
    const vNode = args[i + 1];
    const cVal =
      vNode.type === 'STR' || vNode.type === 'NUM'
        ? vNode.value
        : evalSimpleNode(vNode, ctx);
    criteria.push({
      sheet: cNode.type === 'REF' ? cNode.sheet || sumSheet : sumSheet,
      ref: cNode.type === 'REF' ? cNode.ref : '',
      pr: cNode.type === 'REF' ? parseCellOrRange(cNode.ref) : null,
      rawValue: cVal,
      displayValue: String(cVal),
      hasOuterSpace: typeof cVal === 'string' && cVal !== cVal.trim(),
    });
  }

  const result: SumifsResult = {
    sheet: info ? info.name : sumSheet,
    sumRange: sumRef.replace(/\$/g, ''),
    criteria: criteria.map((c) => ({
      col: c.ref.replace(/\$/g, ''),
      value: c.displayValue,
      hasOuterSpace: c.hasOuterSpace,
    })),
    rawSum: 0,
    matches: [],
    matchCount: 0,
    typoWarning: null,
    trimmedMatchesCount: 0,
    trimmedSum: 0,
  };

  if (!info || !info.values.length || !sumPR.start || !sumPR.start.col) {
    result.typoWarning = `Sheet '${sumSheet}' tidak ditemukan atau kosong.`;
    return result;
  }

  const vals = info.values;
  const startR0 = sumPR.start.row ? Math.max(0, sumPR.start.row - 1) : 1;
  const endR0 =
    sumPR.end && sumPR.end.row
      ? Math.min(vals.length - 1, sumPR.end.row - 1)
      : vals.length - 1;
  const sumC0 = sumPR.start.col - 1;
  const hasAnyOuterSpace = criteria.some((c) => c.hasOuterSpace);

  for (let r = startR0; r <= endR0; r++) {
    const row = vals[r];
    if (!row) continue;

    let okExact = true;
    let okTrim = true;
    for (const cr of criteria) {
      if (!cr.pr || !cr.pr.start || !cr.pr.start.col) {
        okExact = false;
        okTrim = false;
        break;
      }
      const cInfo = ctx.getSheetData(cr.sheet);
      const cVals = cInfo && cInfo.values ? cInfo.values : vals;
      const cRowOffset = cr.pr.start.row
        ? r - startR0 + (cr.pr.start.row - 1)
        : r;
      const cCell =
        cVals[cRowOffset] && cr.pr.start.col - 1 < cVals[cRowOffset].length
          ? cVals[cRowOffset][cr.pr.start.col - 1]
          : '';

      if (okExact && !criteriaMatch(cCell, cr.rawValue, false)) okExact = false;
      if (
        hasAnyOuterSpace &&
        okTrim &&
        !criteriaMatch(cCell, cr.rawValue, true)
      ) {
        okTrim = false;
      }
      if (!okExact && (!hasAnyOuterSpace || !okTrim)) break;
    }

    if (okExact) {
      const qtyNum = parseCellFloat(row[sumC0]);
      const safeQty = Number.isNaN(qtyNum) ? 0 : qtyNum;
      result.rawSum += safeQty;
      result.matchCount++;
      if (result.matches.length < 40) {
        result.matches.push({
          rowNum: r + 1,
          qty: roundVarNum(safeQty),
          preview: buildRowPreview(row, sumC0),
        });
      }
    } else if (hasAnyOuterSpace && okTrim) {
      const tQty = parseCellFloat(row[sumC0]);
      result.trimmedSum += Number.isNaN(tQty) ? 0 : tQty;
      result.trimmedMatchesCount++;
    }
  }

  if (hasAnyOuterSpace) {
    const badCrits = criteria
      .filter((c) => c.hasOuterSpace)
      .map((c) => `"${c.displayValue}"`);
    if (result.trimmedMatchesCount > 0) {
      result.typoWarning = `Spasi berlebih pada kriteria rumus: ${badCrits.join(', ')}. Ditemukan ${result.trimmedMatchesCount} baris (total qty ${roundVarNum(result.trimmedSum)}) yang TERLEWAT karena spasi di awal/akhir!`;
    } else {
      result.typoWarning = `Perhatian spasi berlebih pada kriteria rumus: ${badCrits.join(', ')} — pastikan ejaan sesuai dengan data di sheet "${result.sheet}".`;
    }
  }

  result.rawSum = roundVarNum(result.rawSum);
  result.trimmedSum = roundVarNum(result.trimmedSum);
  return result;
}

function evalSumif(args: AstNode[], ctx: FormulaContext): SumifsResult {
  if (!args || args.length < 2) {
    return {
      sheet: '',
      sumRange: '',
      criteria: [],
      rawSum: 0,
      matches: [],
      matchCount: 0,
      typoWarning: null,
      trimmedMatchesCount: 0,
      trimmedSum: 0,
    };
  }
  const sumRangeArg = args.length >= 3 ? args[2] : args[0];
  return evalSumifs([sumRangeArg, args[0], args[1]], ctx);
}

function evalSumRange(args: AstNode[], ctx: FormulaContext): number {
  let total = 0;
  for (const a of args) {
    if (a.type === 'REF') {
      const pr = parseCellOrRange(a.ref);
      const info = ctx.getSheetData(a.sheet || ctx.defaultSheet);
      if (info && info.values.length && pr.start && pr.end) {
        const r1 = pr.start.row ? Math.max(0, pr.start.row - 1) : 0;
        const r2 = pr.end.row
          ? Math.min(info.values.length - 1, pr.end.row - 1)
          : info.values.length - 1;
        const c1 = pr.start.col - 1;
        const c2 = pr.end.col - 1;
        for (let r = r1; r <= r2; r++) {
          for (let c = c1; c <= c2; c++) {
            const n = parseCellFloat(info.values[r]?.[c]);
            if (!Number.isNaN(n)) total += n;
          }
        }
      }
    } else {
      total += evalNum(a, ctx);
    }
  }
  return total;
}

function resolveFormulaTerm(term: FlatTerm, ctx: FormulaContext): VarianceFormulaItem {
  const { node, sign, scale } = term;
  const effFactor = sign * scale;

  // 1. Recipe * Sold
  if (
    node.type === 'BIN' &&
    node.op === '*' &&
    node.left.type === 'REF' &&
    node.right.type === 'REF'
  ) {
    const refA = node.left;
    const refB = node.right;
    const shA = refA.sheet || ctx.defaultSheet;
    const shB = refB.sheet || ctx.defaultSheet;

    const descA = describeCellRef(shA, refA.ref, ctx);
    const descB = describeCellRef(shB, refB.ref, ctx);
    const valA = evalNum(refA, ctx);
    const valB = evalNum(refB, ctx);

    const isBRecipe = shB.toUpperCase().includes('RECIPE');
    const isASold = shA.toUpperCase().includes('SOLD');
    let recDesc = descA;
    let recVal = valA;
    let soldDesc = descB;
    let soldVal = valB;
    if (isBRecipe || isASold) {
      recDesc = descB;
      recVal = valB;
      soldDesc = descA;
      soldVal = valA;
    }

    const rawProduct = valA * valB;
    return {
      type: 'recipe_sold',
      sign,
      factor: roundVarNum(scale),
      recipeSheet: recDesc.sheet,
      recipeCell: recDesc.cell,
      recipeLabel: recDesc.label,
      recipeValue: roundVarNum(recVal),
      soldSheet: soldDesc.sheet,
      soldCell: soldDesc.cell,
      soldLabel: soldDesc.label,
      soldValue: roundVarNum(soldVal),
      rawProduct: roundVarNum(rawProduct),
      contribution: roundVarNum(rawProduct * effFactor),
    };
  }

  // 2. SUMIFS / SUMIF
  if (
    node.type === 'FUNC' &&
    (node.name === 'SUMIFS' || node.name === 'SUMIF')
  ) {
    const res =
      node.name === 'SUMIFS'
        ? evalSumifs(node.args, ctx)
        : evalSumif(node.args, ctx);
    return {
      type: 'sumifs',
      sign,
      factor: roundVarNum(scale),
      sheet: res.sheet,
      sumRange: res.sumRange,
      criteria: res.criteria,
      rawSum: res.rawSum,
      matchCount: res.matchCount,
      matches: res.matches,
      contribution: roundVarNum(res.rawSum * effFactor),
      typoWarning: res.typoWarning,
      trimmedMatchesCount: res.trimmedMatchesCount,
      trimmedSum: res.trimmedSum,
    };
  }

  // 3. Single cell ref
  if (node.type === 'REF' && !node.ref.includes(':')) {
    const sh = node.sheet || ctx.defaultSheet;
    const desc = describeCellRef(sh, node.ref, ctx);
    const val = evalNum(node, ctx);
    return {
      type: 'cell',
      sign,
      factor: roundVarNum(scale),
      sheet: desc.sheet,
      cell: desc.cell,
      label: desc.label,
      meta: desc.meta,
      value: roundVarNum(val),
      contribution: roundVarNum(val * effFactor),
    };
  }

  // 4. Fallback
  const genericVal = evalNum(node, ctx);
  return {
    type: 'other',
    sign,
    factor: roundVarNum(scale),
    sheet: ctx.defaultSheet,
    label:
      node.type === 'NUM'
        ? 'Angka tetap'
        : node.type === 'FUNC'
          ? `${node.name}(...)`
          : 'Ekspresi lain',
    value: roundVarNum(genericVal),
    contribution: roundVarNum(genericVal * effFactor),
  };
}

function collectSheetNamesFromAst(node: AstNode, set: Set<string>): void {
  if (!node) return;
  if (node.type === 'REF') {
    if (node.sheet) set.add(node.sheet);
    return;
  }
  if (node.type === 'UNARY') {
    collectSheetNamesFromAst(node.expr, set);
    return;
  }
  if (node.type === 'BIN') {
    collectSheetNamesFromAst(node.left, set);
    collectSheetNamesFromAst(node.right, set);
    return;
  }
  if (node.type === 'FUNC') {
    for (const a of node.args) collectSheetNamesFromAst(a, set);
  }
}

function traceFormulaCell(
  formula: string,
  sheetValue: number,
  role: 'SYSTEM' | 'ACTUAL',
  ctx: FormulaContext
): VarianceFormulaTrace {
  const raw = String(formula || '').trim();
  if (!raw || !raw.startsWith('=')) {
    return {
      role,
      formula: raw,
      sheetValue: roundVarNum(sheetValue),
      computedTotal: roundVarNum(sheetValue),
      reconciled: true,
      diffFromSheet: 0,
      items: [
        {
          type: 'literal',
          sign: sheetValue < 0 ? -1 : 1,
          label: raw
            ? `Nilai langsung: ${raw}`
            : 'Nilai statis (tanpa rumus)',
          sheet: ctx.defaultSheet,
          value: roundVarNum(sheetValue),
          factor: 1,
          contribution: roundVarNum(sheetValue),
          note: 'Sel ini tidak memiliki rumus =',
        },
      ],
      warnings: [],
    };
  }

  const warnings: string[] = [];
  const items: VarianceFormulaItem[] = [];
  let computed = 0;

  try {
    const tokens = tokenizeFormula(raw.slice(1));
    const ast = parseFormulaExpr({ tokens, pos: 0 });
    const terms: FlatTerm[] = [];
    flattenFormulaTerms(ast, 1, 1, terms);

    for (const term of terms) {
      const resolved = resolveFormulaTerm(term, ctx);
      items.push(resolved);
      computed += resolved.contribution;
      if (resolved.typoWarning) warnings.push(resolved.typoWarning);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    warnings.push(`Sebagian rumus tidak dapat diurai otomatis: ${msg}`);
    return {
      role,
      formula: raw,
      sheetValue: roundVarNum(sheetValue),
      computedTotal: roundVarNum(sheetValue),
      reconciled: false,
      diffFromSheet: 0,
      items: [],
      warnings,
    };
  }

  const delta = computed - sheetValue;
  return {
    role,
    formula: raw,
    sheetValue: roundVarNum(sheetValue),
    computedTotal: roundVarNum(computed),
    reconciled: Math.abs(delta) <= 0.02,
    diffFromSheet: roundVarNum(delta),
    items,
    warnings,
  };
}

function buildVarianceInsights(
  sysTrace: VarianceFormulaTrace,
  actTrace: VarianceFormulaTrace,
  info: {
    sysAddr: string;
    actAddr: string;
    sheetSys: number;
    sheetAct: number;
    sheetDiff: number;
    uom: string;
    day: number;
    prevDayInfo: VarianceFormulaDetailResult['prevDayInfo'];
  }
): VarianceInsight[] {
  const insights: VarianceInsight[] = [];
  const uom = info.uom || '';
  const diff = info.sheetDiff;

  if (info.sheetAct < 0) {
    insights.push({
      level: 'bad',
      text: `ACTUAL (${info.actAddr}) bernilai negatif (${info.sheetAct.toFixed(2)} ${uom}). Artinya pengurang stok (Stok Akhir Daily SO / Waste) lebih besar dari stok awal + barang masuk.`,
    });
  }

  let soOpen: VarianceFormulaItem | null = null;
  let soClose: VarianceFormulaItem | null = null;
  let procTotal = 0;
  let procFound = false;
  let tiTotal = 0;
  let toTotal = 0;
  let wasteDirect = 0;
  let wasteProduct = 0;

  for (const it of actTrace.items) {
    if (it.type === 'cell' && (it.sheet || '').toUpperCase().includes('DAILY')) {
      if (it.sign > 0) soOpen = it;
      else soClose = it;
    } else if (it.type === 'sumifs') {
      const shUp = (it.sheet || '').toUpperCase();
      if (shUp.includes('PROCESS')) {
        procFound = true;
        procTotal += it.rawSum || 0;
      } else if (shUp.includes('IN, TITO') || shUp.includes('TITO')) {
        const isOut = (it.criteria || []).some((c) =>
          c.value.toUpperCase().includes('OUT')
        );
        if (isOut) toTotal += it.rawSum || 0;
        else tiTotal += it.rawSum || 0;
      } else if (shUp.includes('WASTE')) {
        if (Math.abs(it.factor - 1) > 1e-6) {
          wasteProduct += Math.abs(it.contribution);
        } else {
          wasteDirect += Math.abs(it.contribution);
        }
      }
    }
  }

  if (soOpen && soClose) {
    const oVal = soOpen.value ?? 0;
    const cVal = soClose.value ?? 0;
    const deltaSO = cVal - oVal;
    if (Math.abs(deltaSO) > 0.01) {
      const dirSO =
        deltaSO > 0
          ? `naik +${deltaSO.toFixed(2)}`
          : `turun ${deltaSO.toFixed(2)}`;
      const openDay = soOpen.meta?.day ?? '?';
      const closeDay = soClose.meta?.day ?? '?';
      insights.push({
        level:
          (deltaSO > 0 && diff > 0) || (deltaSO < 0 && diff < 0)
            ? 'bad'
            : 'info',
        text: `Daily SO (${soOpen.cell} → ${soClose.cell}) ${dirSO} ${uom} (Tgl ${openDay}: ${oVal.toFixed(2)} → Tgl ${closeDay}: ${cVal.toFixed(2)}). ${
          deltaSO > 0
            ? 'Kenaikan stok akhir tanpa Process/TI yang sepadan membuat pemakaian Actual turun/minus.'
            : 'Penurunan stok akhir besar membuat pemakaian Actual melonjak.'
        }`,
      });
    }
  }

  if (procFound) {
    if (procTotal === 0) {
      insights.push({
        level: 'warn',
        text: `Process - Management = 0 ${uom} pada Tgl ${info.day}. Cek apakah hasil proses sudah diinput atau salah nama item.`,
      });
    } else {
      insights.push({
        level: 'ok',
        text: `Process - Management masuk sebesar +${procTotal.toFixed(2)} ${uom} pada Tgl ${info.day}.`,
      });
    }
  }

  if (tiTotal > 0 || toTotal > 0) {
    insights.push({
      level: 'info',
      text: `Mutasi In, TITO pada Tgl ${info.day}: Transfer IN +${tiTotal.toFixed(2)} ${uom} | Transfer OUT -${toTotal.toFixed(2)} ${uom}.`,
    });
  }

  if (wasteDirect > 0 || wasteProduct > 0) {
    insights.push({
      level: 'info',
      text: `Pengurang Waste - Management: bahan baku -${wasteDirect.toFixed(2)} ${uom}${
        wasteProduct > 0
          ? `, waste produk jadi -${wasteProduct.toFixed(2)} ${uom}`
          : ''
      }.`,
    });
  }

  if (
    info.prevDayInfo &&
    info.prevDayInfo.sel * diff < 0 &&
    Math.abs(info.prevDayInfo.sel) > 0.01
  ) {
    insights.push({
      level: 'warn',
      text: `Efek Carryover H-1: Tgl ${info.prevDayInfo.day} selisih ${
        info.prevDayInfo.sel > 0 ? '+' : ''
      }${info.prevDayInfo.sel.toFixed(2)} ${uom} (arah berlawanan dengan hari ini). Cek kembali stok akhir Tgl ${info.prevDayInfo.day}.`,
    });
  }

  const allWarnings = [...sysTrace.warnings, ...actTrace.warnings];
  for (const w of allWarnings) {
    insights.push({ level: 'warn', text: w });
  }

  if (sysTrace.reconciled && actTrace.reconciled) {
    insights.push({
      level: 'ok',
      text: `Rekonsiliasi rumus cocok 100% dengan nilai di sheet (Sys: ${sysTrace.computedTotal.toFixed(2)}, Act: ${actTrace.computedTotal.toFixed(2)}).`,
    });
  } else {
    insights.push({
      level: 'warn',
      text: `Perhatikan selisih rekonsiliasi rumus vs nilai sheet (Sys: ${sysTrace.computedTotal.toFixed(2)} vs ${info.sheetSys.toFixed(2)} | Act: ${actTrace.computedTotal.toFixed(2)} vs ${info.sheetAct.toFixed(2)}). Cek rumus asli di bawah.`,
    });
  }

  return insights;
}

/**
 * Mengambil rumus live sel SYSTEM & ACTUAL dari sheet 'Variance - Usage'
 * lalu menelusuri setiap referensi lintas-sheet secara dinamis.
 */
export async function getVarianceFormulaDetail(
  spreadsheetId: string,
  token: string,
  sheetName: string,
  row1: number,
  day: number,
  sysCol1: number,
  actCol1: number,
  extra?: {
    sku?: string;
    item?: string;
    uom?: string;
    category?: string;
    lossRp?: number;
    equivNote?: string;
  }
): Promise<VarianceFormulaDetailResult> {
  try {
    const r = Math.round(row1);
    const sc = Math.round(sysCol1);
    const ac = Math.round(actCol1);
    const dayNum = Math.round(day) || 0;
    const shName = sheetName || 'Variance - Usage';
    const escSh = escapeSheetName(shName);

    const sysAddr = toA1Address(r, sc);
    const actAddr = toA1Address(r, ac);
    const diffAddr = toA1Address(r, ac + 1);

    const baseRanges = [
      `${escSh}!A${r}:C${r}`,
      `${escSh}!${colIndexToLetter(sc)}${r}:${colIndexToLetter(ac + 2)}${r}`,
    ];
    const hasPrev = dayNum > 1 && sc >= 9;
    if (hasPrev) {
      baseRanges.push(
        `${escSh}!${colIndexToLetter(sc - 5)}${r}:${colIndexToLetter(sc - 3)}${r}`
      );
    }

    const qBase = baseRanges
      .map((rg) => `ranges=${encodeURIComponent(rg)}`)
      .join('&');
    const qForm = `ranges=${encodeURIComponent(`${escSh}!${colIndexToLetter(sc)}${r}:${colIndexToLetter(ac)}${r}`)}`;

    const [valRes, formRes] = await Promise.all([
      fetchWorkspaceJson<{
        valueRanges?: Array<{ values?: CellValue[][] }>;
      }>(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchGet?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING&${qBase}`,
        token
      ),
      fetchWorkspaceJson<{
        valueRanges?: Array<{ values?: CellValue[][] }>;
      }>(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchGet?valueRenderOption=FORMULA&${qForm}`,
        token
      ),
    ]);

    const rowMetaVals = valRes.valueRanges?.[0]?.values?.[0] || [];
    const pairValues = valRes.valueRanges?.[1]?.values?.[0] || [];
    const prevVals = hasPrev
      ? valRes.valueRanges?.[2]?.values?.[0] || []
      : null;
    const pairFormulas = formRes.valueRanges?.[0]?.values?.[0] || [];

    const sku = String(rowMetaVals[0] ?? '').trim() || extra?.sku || '';
    const itemName = String(rowMetaVals[1] ?? '').trim() || extra?.item || '';
    const uom = String(rowMetaVals[2] ?? '').trim() || extra?.uom || '';

    const rawSys = parseCellFloat(pairValues[0]);
    const sheetSys = Number.isNaN(rawSys) ? 0 : rawSys;
    const rawAct = parseCellFloat(pairValues[1]);
    const sheetAct = Number.isNaN(rawAct) ? 0 : rawAct;
    const rawDiff = parseCellFloat(pairValues[2]);
    const sheetDiff = Number.isNaN(rawDiff) ? sheetSys - sheetAct : rawDiff;
    const rawPct = parseCellFloat(pairValues[3]);
    const sheetPctStr = !Number.isNaN(rawPct)
      ? `${(rawPct * 100).toFixed(2)}%`
      : '-';

    const sysFormula = String(pairFormulas[0] ?? '').trim();
    const actFormula = String(pairFormulas[1] ?? '').trim();

    let prevDayInfo: VarianceFormulaDetailResult['prevDayInfo'] = null;
    if (prevVals) {
      const pSysNum = parseCellFloat(prevVals[0]);
      const pActNum = parseCellFloat(prevVals[1]);
      const pSys = Number.isNaN(pSysNum) ? 0 : pSysNum;
      const pAct = Number.isNaN(pActNum) ? 0 : pActNum;
      prevDayInfo = {
        day: dayNum - 1,
        sysAddr: toA1Address(r, sc - 5),
        actAddr: toA1Address(r, sc - 4),
        sys: roundVarNum(pSys),
        act: roundVarNum(pAct),
        sel: roundVarNum(pSys - pAct),
      };
    }

    // Pre-scan semua nama sheet yang direferensikan rumus untuk diambil dalam 1 batchGet
    const refSheetNames = new Set<string>();
    for (const f of [sysFormula, actFormula]) {
      if (!f.startsWith('=')) continue;
      try {
        const toks = tokenizeFormula(f.slice(1));
        const ast = parseFormulaExpr({ tokens: toks, pos: 0 });
        collectSheetNamesFromAst(ast, refSheetNames);
      } catch {
        // Abaikan jika rumus gagal di-parse saat pre-scan
      }
    }

    // Tambahkan nama sheet yang mungkin dibutuhkan fallback Waste Management
    if (refSheetNames.has('Waste - Management')) {
      refSheetNames.add('Waste Management');
    } else if (refSheetNames.has('Waste Management')) {
      refSheetNames.add('Waste - Management');
    }

    const sheetCache = new Map<string, SheetValuesEntry | null>();
    if (refSheetNames.size > 0) {
      const requested = Array.from(refSheetNames);
      // Ambil daftar nama sheet asli supaya batchGet tidak 400 jika ada nama fallback tidak ada
      const meta = await fetchWorkspaceJson<{
        sheets?: Array<{ properties?: { title?: string } }>;
      }>(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties.title`,
        token
      );
      const existingTitles = new Set(
        (meta.sheets || [])
          .map((s) => s.properties?.title || '')
          .filter(Boolean)
      );
      const toFetch = requested.filter((n) => existingTitles.has(n));

      if (toFetch.length > 0) {
        const qSheets = toFetch
          .map((n) => `ranges=${encodeURIComponent(escapeSheetName(n))}`)
          .join('&');
        const sheetsData = await fetchWorkspaceJson<{
          valueRanges?: Array<{ values?: CellValue[][] }>;
        }>(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchGet?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING&${qSheets}`,
          token
        );
        toFetch.forEach((n, idx) => {
          sheetCache.set(n, {
            name: n,
            values: sheetsData.valueRanges?.[idx]?.values || [],
          });
        });
      }
    }

    const ctx: FormulaContext = {
      defaultSheet: shName,
      getSheetData: (name: string) => {
        if (sheetCache.has(name)) return sheetCache.get(name) || null;
        if (name === 'Waste - Management' && sheetCache.has('Waste Management')) {
          return sheetCache.get('Waste Management') || null;
        }
        if (name === 'Waste Management' && sheetCache.has('Waste - Management')) {
          return sheetCache.get('Waste - Management') || null;
        }
        return null;
      },
    };

    const sysTrace = traceFormulaCell(sysFormula, sheetSys, 'SYSTEM', ctx);
    const actTrace = traceFormulaCell(actFormula, sheetAct, 'ACTUAL', ctx);
    const insights = buildVarianceInsights(sysTrace, actTrace, {
      sysAddr,
      actAddr,
      sheetSys,
      sheetAct,
      sheetDiff,
      uom,
      day: dayNum,
      prevDayInfo,
    });

    return {
      success: true,
      meta: {
        sku,
        item: itemName,
        uom,
        category: extra?.category || '',
        day: dayNum,
        row: r,
        sysAddr,
        actAddr,
        diffAddr,
        sheetSys: roundVarNum(sheetSys),
        sheetAct: roundVarNum(sheetAct),
        sheetDiff: roundVarNum(sheetDiff),
        computedDiff: roundVarNum(sheetSys - sheetAct),
        sheetPctStr,
        isOveruse: sheetSys - sheetAct < 0,
        lossRp: extra?.lossRp || 0,
        equivNote: extra?.equivNote || '',
      },
      prevDayInfo,
      system: sysTrace,
      actual: actTrace,
      insights,
    };
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'WorkspaceAuthError') {
      throw err;
    }
    const message = err instanceof Error ? err.message : 'Unknown error';
    return { success: false, error: message };
  }
}
