import { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Check,
  Loader2,
  X,
  AlertTriangle,
  Compass,
} from 'lucide-react';
import { formatRupiah } from '../services/matrixSheetsService';
import type {
  MatrixAnomaly,
  VarianceFormulaDetailResult,
  VarianceFormulaTrace,
} from '../types/mcu';

interface VarianceFormulaModalProps {
  anomaly: MatrixAnomaly | null;
  detail: VarianceFormulaDetailResult | null;
  loading: boolean;
  error: string | null;
  canPrev: boolean;
  canNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
}

function fmtFactorLabel(factor: number): string {
  if (!Number.isFinite(factor) || Math.abs(factor - 1) < 1e-9) return '× 1';
  const inv = 1 / factor;
  if (inv > 1 && Math.abs(inv - Math.round(inv)) < 1e-6) {
    return `÷ ${Math.round(inv)}`;
  }
  return `× ${Number(factor.toFixed(4))}`;
}

function fmtSignedNum(n: number, dec = 2): string {
  if (Math.abs(n) < 1e-9) return '0.00';
  return `${n > 0 ? '+' : ''}${n.toFixed(dec)}`;
}

function FormulaSection({
  sec,
  title,
  uom,
  cellAddr,
}: {
  sec: VarianceFormulaTrace;
  title: string;
  uom: string;
  cellAddr: string;
}) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-3.5 py-2.5 bg-slate-100 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs sm:text-sm font-bold text-slate-900 flex flex-wrap items-center gap-2">
          <span>{title}</span>
          <span className="font-mono-tabular text-[11px] font-semibold px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
            {cellAddr}
          </span>
          {!sec.reconciled && (
            <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-amber-100 text-amber-900">
              Cek selisih hitung
            </span>
          )}
        </div>
        <div
          className={`font-mono-tabular text-xs font-bold px-2.5 py-0.5 rounded-full text-white ${
            sec.reconciled ? 'bg-emerald-600' : 'bg-amber-600'
          }`}
        >
          Total: {Number(sec.sheetValue || 0).toFixed(2)} {uom}
        </div>
      </div>

      {sec.items.length === 0 ? (
        <div className="px-3.5 py-3 text-xs text-slate-500">
          Tidak ada komponen rumus yang terurai.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-mono-tabular text-[10.5px]">
                <th className="py-2 px-3 text-left w-10">Op</th>
                <th className="py-2 px-3 text-left">Sumber &amp; Keterangan</th>
                <th className="py-2 px-3 text-right whitespace-nowrap">
                  Nilai / Qty
                </th>
                <th className="py-2 px-3 text-right whitespace-nowrap">
                  Faktor
                </th>
                <th className="py-2 px-3 text-right whitespace-nowrap">
                  Kontribusi
                </th>
              </tr>
            </thead>
            <tbody>
              {sec.items.map((it, idx) => {
                const isZero = Math.abs(it.contribution || 0) < 1e-9;
                const hasWarn = Boolean(it.typoWarning);
                return (
                  <tr
                    key={idx}
                    className={`border-b border-slate-100 last:border-b-0 align-top ${
                      hasWarn
                        ? 'bg-amber-50'
                        : isZero
                          ? 'text-slate-400'
                          : 'text-slate-800'
                    }`}
                  >
                    <td className="py-2 px-3">
                      <span
                        className={`inline-grid place-items-center w-5 h-5 rounded font-mono-tabular font-bold text-xs ${
                          it.sign < 0
                            ? 'bg-red-100 text-red-700'
                            : 'bg-emerald-100 text-emerald-700'
                        }`}
                      >
                        {it.sign < 0 ? '−' : '+'}
                      </span>
                    </td>
                    <td className="py-2 px-3 space-y-1">
                      {it.type === 'recipe_sold' ? (
                        <>
                          <div className="font-semibold text-slate-900">
                            {it.soldLabel || it.recipeLabel || '-'}
                          </div>
                          <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-1">
                            <span className="font-mono-tabular px-1 py-0.5 rounded bg-blue-50 text-blue-700">
                              {it.recipeSheet}!{it.recipeCell}
                            </span>
                            <strong>
                              {Number(it.recipeValue || 0).toFixed(2)}
                            </strong>
                            <span>×</span>
                            <span className="font-mono-tabular px-1 py-0.5 rounded bg-blue-50 text-blue-700">
                              {it.soldSheet}!{it.soldCell}
                            </span>
                            <strong>
                              {Number(it.soldValue || 0).toFixed(2)}
                            </strong>
                            {it.recipeLabel &&
                              it.soldLabel &&
                              it.recipeLabel !== it.soldLabel && (
                                <span className="italic text-slate-500">
                                  · {it.recipeLabel}
                                </span>
                              )}
                          </div>
                        </>
                      ) : it.type === 'sumifs' ? (
                        <>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono-tabular text-[11px] px-1.5 py-0.5 rounded bg-blue-50 text-blue-700">
                              {it.sheet}!{it.sumRange}
                            </span>
                            <strong className="text-slate-900">SUMIFS</strong>
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {(it.criteria || []).map((cr, cIdx) => (
                              <span
                                key={cIdx}
                                className={`text-[11px] px-1.5 py-0.5 rounded border ${
                                  cr.hasOuterSpace
                                    ? 'bg-red-100 border-red-300 text-red-900 font-semibold'
                                    : 'bg-slate-100 border-slate-200 text-slate-700'
                                }`}
                              >
                                {cr.col} = &quot;{cr.value}&quot;
                              </span>
                            ))}
                          </div>
                          {it.typoWarning && (
                            <div className="text-[11px] text-amber-900 bg-amber-100 border border-amber-300 rounded px-2 py-1 flex items-start gap-1.5">
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                              <span>{it.typoWarning}</span>
                            </div>
                          )}
                          {it.matches && it.matches.length > 0 ? (
                            <details className="border-l-2 border-slate-300 pl-2 text-[11px] text-slate-600">
                              <summary className="cursor-pointer font-semibold text-blue-700 hover:underline">
                                {it.matchCount} baris cocok
                              </summary>
                              <div className="mt-1 space-y-0.5">
                                {it.matches.map((m) => (
                                  <div
                                    key={m.rowNum}
                                    className="flex justify-between gap-2 border-b border-dashed border-slate-200 last:border-b-0 py-0.5"
                                  >
                                    <span>
                                      <strong>#{m.rowNum}</strong> {m.preview}
                                    </span>
                                    <strong className="font-mono-tabular shrink-0">
                                      {Number(m.qty || 0).toFixed(2)}
                                    </strong>
                                  </div>
                                ))}
                                {(it.matchCount || 0) > it.matches.length && (
                                  <div className="text-slate-400">
                                    … dan{' '}
                                    {(it.matchCount || 0) - it.matches.length}{' '}
                                    baris lainnya
                                  </div>
                                )}
                              </div>
                            </details>
                          ) : (
                            <div className="text-[11px] text-slate-400">
                              0 baris cocok di sheet ini
                            </div>
                          )}
                        </>
                      ) : it.type === 'cell' ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono-tabular text-[11px] px-1.5 py-0.5 rounded bg-blue-50 text-blue-700">
                            {it.sheet}!{it.cell}
                          </span>
                          <strong className="text-slate-900">{it.label}</strong>
                        </div>
                      ) : (
                        <div>
                          <strong className="text-slate-900">
                            {it.label || 'Nilai'}
                          </strong>
                          {it.note && (
                            <span className="text-[11px] text-slate-500">
                              {' '}
                              · {it.note}
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="py-2 px-3 text-right font-mono-tabular whitespace-nowrap">
                      {it.type === 'recipe_sold'
                        ? Number(it.rawProduct || 0).toFixed(2)
                        : it.type === 'sumifs'
                          ? Number(it.rawSum || 0).toFixed(2)
                          : Number(it.value || 0).toFixed(2)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono-tabular whitespace-nowrap">
                      {fmtFactorLabel(it.factor)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono-tabular font-bold whitespace-nowrap">
                      {fmtSignedNum(it.contribution)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {sec.formula && (
        <details className="border-t border-slate-200 bg-slate-50 px-3.5 py-2 text-[11px]">
          <summary className="cursor-pointer font-semibold text-slate-600 hover:text-slate-900">
            Lihat rumus asli sel {cellAddr}
          </summary>
          <pre className="mt-2 p-2.5 rounded-lg bg-[#0b1220] text-slate-200 font-mono-tabular text-[11px] whitespace-pre-wrap break-all max-h-36 overflow-auto">
            {sec.formula}
          </pre>
        </details>
      )}
    </div>
  );
}

export function VarianceFormulaModal({
  anomaly,
  detail,
  loading,
  error,
  canPrev,
  canNext,
  onPrev,
  onNext,
  onClose,
}: VarianceFormulaModalProps) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!anomaly) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft' && canPrev) onPrev();
      else if (e.key === 'ArrowRight' && canNext) onNext();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [anomaly, canPrev, canNext, onPrev, onNext, onClose]);

  if (!anomaly) return null;

  const refPair =
    anomaly.sysAddr && anomaly.actAddr
      ? `${anomaly.sysAddr} − ${anomaly.actAddr}`
      : '';

  const handleCopy = async () => {
    if (!detail?.meta) return;
    const m = detail.meta;
    const lines = [
      `*Detail Variance Usage — Tgl ${m.day} · ${m.item}*`,
      `${m.sysAddr} (System): ${m.sheetSys.toFixed(2)} ${m.uom}`,
      `${m.actAddr} (Actual): ${m.sheetAct.toFixed(2)} ${m.uom}`,
      `Selisih (${m.sysAddr} - ${m.actAddr}): ${fmtSignedNum(m.computedDiff)} ${m.uom} (${m.sheetPctStr})`,
      '',
    ];
    if (detail.insights && detail.insights.length > 0) {
      lines.push('*Temuan:*');
      detail.insights.forEach((ins) => lines.push(`- ${ins.text}`));
    }
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = lines.join('\n');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const m = detail?.meta;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-2 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="bg-white rounded-2xl border border-slate-300 shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="bg-[#0b1220] text-white px-4 py-3.5 sm:px-5 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="font-mono-tabular text-[11px] text-slate-400">
              Tgl {anomaly.date} · {anomaly.category || 'Variance Usage'}
              {anomaly.sku ? ` · ${anomaly.sku}` : ''}
              {refPair ? ` · ${refPair}` : ''}
            </div>
            <h3 className="text-base sm:text-lg font-bold mt-0.5 flex flex-wrap items-center gap-2">
              <span>{anomaly.item}</span>
              <span
                className={`font-mono-tabular text-[11px] font-bold px-2 py-0.5 rounded ${
                  anomaly.isOveruse
                    ? 'bg-red-500/20 text-red-200 border border-red-400/40'
                    : 'bg-amber-500/20 text-amber-200 border border-amber-400/40'
                }`}
              >
                {anomaly.isOveruse ? 'LEBIH PAKAI' : 'KURANG PAKAI'}
              </span>
            </h3>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={!canPrev}
              onClick={onPrev}
              title="Item sebelumnya (←)"
              className="min-h-[34px] px-2.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-xs font-semibold inline-flex items-center gap-1"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sebelumnya</span>
            </button>
            <button
              type="button"
              disabled={!canNext}
              onClick={onNext}
              title="Item berikutnya (→)"
              className="min-h-[34px] px-2.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-xs font-semibold inline-flex items-center gap-1"
            >
              <span className="hidden sm:inline">Berikutnya</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onClose}
              title="Tutup (Esc)"
              className="w-8 h-8 rounded-lg border border-slate-700 bg-slate-800 hover:bg-red-600 hover:border-red-600 grid place-items-center transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1 bg-slate-50 space-y-4">
          {loading ? (
            <div className="py-16 flex items-center justify-center gap-3 text-sm text-slate-600 font-medium">
              <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
              <span>
                Menelusuri rumus &amp; data lintas sheet ({refPair || 'Variance'})…
              </span>
            </div>
          ) : error ? (
            <div className="bg-red-50 border border-red-200 text-red-800 rounded-xl px-4 py-3 text-sm">
              Gagal memuat detail rumus: {error}
            </div>
          ) : detail && m && detail.actual && detail.system ? (
            <>
              {/* KPI cards */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                <div className="bg-white border border-slate-200 border-t-4 border-t-blue-600 rounded-xl p-3">
                  <div className="font-mono-tabular text-[10.5px] font-bold text-slate-500">
                    SYSTEM ({m.sysAddr})
                  </div>
                  <div className="font-mono-tabular text-lg font-bold text-slate-900 mt-0.5">
                    {m.sheetSys.toFixed(2)} {m.uom}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Pemakaian menurut resep terjual
                  </div>
                </div>

                <div
                  className={`bg-white border border-slate-200 border-t-4 rounded-xl p-3 ${
                    m.sheetAct < 0 ? 'border-t-red-600' : 'border-t-cyan-600'
                  }`}
                >
                  <div className="font-mono-tabular text-[10.5px] font-bold text-slate-500">
                    ACTUAL ({m.actAddr})
                  </div>
                  <div
                    className={`font-mono-tabular text-lg font-bold mt-0.5 ${
                      m.sheetAct < 0 ? 'text-red-700' : 'text-slate-900'
                    }`}
                  >
                    {m.sheetAct.toFixed(2)} {m.uom}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    SO Awal + In + Process − Waste − SO Akhir
                  </div>
                </div>

                <div
                  className={`bg-white border border-slate-200 border-t-4 rounded-xl p-3 ${
                    m.isOveruse ? 'border-t-red-600' : 'border-t-amber-500'
                  }`}
                >
                  <div className="font-mono-tabular text-[10.5px] font-bold text-slate-500">
                    SELISIH ({m.sysAddr} − {m.actAddr})
                  </div>
                  <div
                    className={`font-mono-tabular text-lg font-bold mt-0.5 ${
                      m.isOveruse ? 'text-red-700' : 'text-amber-700'
                    }`}
                  >
                    {fmtSignedNum(m.computedDiff)} {m.uom}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {m.isOveruse ? 'Lebih pakai' : 'Kurang pakai / Surplus'} ·{' '}
                    {m.sheetPctStr}
                    {m.equivNote}
                  </div>
                </div>

                <div
                  className={`bg-white border border-slate-200 border-t-4 rounded-xl p-3 ${
                    m.lossRp > 0 ? 'border-t-red-600' : 'border-t-slate-400'
                  }`}
                >
                  <div className="font-mono-tabular text-[10.5px] font-bold text-slate-500">
                    {m.isOveruse ? 'POTENSI RUGI' : 'NILAI SELISIH'}
                  </div>
                  <div
                    className={`font-mono-tabular text-lg font-bold mt-0.5 ${
                      m.lossRp > 0
                        ? m.isOveruse
                          ? 'text-red-700'
                          : 'text-amber-700'
                        : 'text-slate-600'
                    }`}
                  >
                    {m.lossRp > 0 ? formatRupiah(m.lossRp) : '—'}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {detail.system.reconciled && detail.actual.reconciled
                      ? 'Rekonsiliasi rumus ✓'
                      : 'Ada selisih hitung rumus'}
                  </div>
                </div>
              </div>

              {/* Kesimpulan Cepat */}
              {detail.insights && detail.insights.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-2">
                  <div className="flex items-center gap-1.5 font-mono-tabular text-[11px] font-bold uppercase tracking-wider text-slate-800">
                    <Compass className="w-3.5 h-3.5 text-blue-600" />
                    <span>Kesimpulan Cepat Penyebab</span>
                  </div>
                  <div className="space-y-1.5">
                    {detail.insights.map((ins, idx) => {
                      const cls =
                        ins.level === 'bad'
                          ? 'bg-red-50 border-l-red-600 text-red-900'
                          : ins.level === 'warn'
                            ? 'bg-amber-50 border-l-amber-500 text-amber-950'
                            : ins.level === 'ok'
                              ? 'bg-emerald-50 border-l-emerald-600 text-emerald-950'
                              : 'bg-blue-50 border-l-blue-600 text-blue-950';
                      return (
                        <div
                          key={idx}
                          className={`text-xs px-3 py-2 rounded-lg border-l-4 ${cls}`}
                        >
                          {ins.text}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <FormulaSection
                sec={detail.actual}
                title="1. Rincian ACTUAL (Pergerakan Stok)"
                uom={m.uom}
                cellAddr={m.actAddr}
              />
              <FormulaSection
                sec={detail.system}
                title="2. Rincian SYSTEM (Resep × Terjual)"
                uom={m.uom}
                cellAddr={m.sysAddr}
              />
            </>
          ) : null}
        </div>

        {/* Footer */}
        <div className="px-4 py-2.5 sm:px-5 bg-white border-t border-slate-200 flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={!detail?.meta}
            onClick={handleCopy}
            className="min-h-[34px] px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600" />
                <span className="text-emerald-700">Ringkasan Disalin</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Salin Ringkasan</span>
              </>
            )}
          </button>
          <span className="text-[11px] text-slate-500 flex-1 hidden sm:inline">
            Esc untuk tutup · ←/→ pindah item
          </span>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[34px] px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold ml-auto"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}
