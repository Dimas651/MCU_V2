import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  MessageSquare,
  SlidersHorizontal,
  XCircle,
} from 'lucide-react';
import type { CheckItem, RtaMatchResult, SheetTabKey } from '../types/mcu';

interface ItemRowCardProps {
  tab: SheetTabKey;
  item: CheckItem;
  indexNumber: number;
  rtaMatch?: RtaMatchResult | null;
  rtaLoading?: boolean;
  onOpenRtaDetail?: (match: RtaMatchResult, item: CheckItem) => void;
  onRequestStatusChange: (
    tab: SheetTabKey,
    row: number,
    newStatus: string,
    comment: string
  ) => void;
  onOpenAdjust: (tab: SheetTabKey, row: number) => void;
  checked?: boolean;
  onToggleCheck?: (tab: SheetTabKey, row: number) => void;
  isKeyboardFocused?: boolean;
  onFocusRow?: () => void;
  openConfirmSeq?: number;
  showWasteNote?: boolean;
}

export function ItemRowCard({
  tab,
  item,
  indexNumber,
  rtaMatch,
  rtaLoading,
  onOpenRtaDetail,
  onRequestStatusChange,
  onOpenAdjust,
  checked = false,
  onToggleCheck,
  isKeyboardFocused = false,
  onFocusRow,
  openConfirmSeq = 0,
  showWasteNote = false,
}: ItemRowCardProps) {
  const [tbcOpen, setTbcOpen] = useState(false);
  const [tbcComment, setTbcComment] = useState(item.comment || '');
  const tbcInputRef = useRef<HTMLInputElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (openConfirmSeq > 0) {
      setTbcComment(item.comment || '');
      setTbcOpen(true);
      setTimeout(() => {
        tbcInputRef.current?.focus();
      }, 20);
    }
  }, [openConfirmSeq, item.comment]);

  useEffect(() => {
    if (isKeyboardFocused) {
      cardRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [isKeyboardFocused]);

  const st = String(item.status || '').toUpperCase();
  const isAlreadyClear = st === 'CLEAR';
  const isProtectedStatus = st === 'TO BE CONFIRM' || st === 'NOT CLEAR';

  let rendTag: string | null = null;
  const qIn = parseFloat(String(item.qtyIn ?? 0)) || 0;
  const qOut = parseFloat(String(item.qtyOut ?? 0)) || 0;
  if (tab === 'PROCESS' && qIn > 0 && qOut > 0) {
    const uIn = String(item.uomIn || '').toLowerCase();
    const uOut = String(item.uomOut || '').toLowerCase();
    let ratio: number | null = null;
    if (uIn === uOut) ratio = (qOut / qIn) * 100;
    else if (
      (uIn === 'gram' || uIn === 'ml') &&
      (uOut === 'kg' || uOut === 'liter')
    ) {
      ratio = ((qOut * 1000) / qIn) * 100;
    } else if (
      (uIn === 'kg' || uIn === 'liter') &&
      (uOut === 'gram' || uOut === 'ml')
    ) {
      ratio = (qOut / (qIn * 1000)) * 100;
    }
    if (ratio !== null && isFinite(ratio)) {
      rendTag = `Rendemen ${ratio.toFixed(0)}%`;
    }
  }

  const quickChips =
    tab === 'PROCESS'
      ? [
          'Hasil QTY belum diisi',
          'Salah UOM Input / Hasil',
          'Bahan baku tidak sesuai SOP',
        ]
      : [
          'Foto SJ kurang jelas / buram',
          'Store lawan belum input TITO',
          'Salah UOM / QTY tidak sesuai',
        ];

  const handlePickChip = (txt: string) => {
    const cur = tbcComment.trim();
    if (!cur) setTbcComment(txt);
    else if (cur.indexOf(txt) === -1) setTbcComment(`${cur}; ${txt}`);
  };

  return (
    <div
      ref={cardRef}
      onClick={() => onFocusRow?.()}
      className={`py-3 border-b border-slate-100 last:border-b-0 last:pb-0 transition-colors ${
        isKeyboardFocused
          ? 'lg:ring-1 lg:ring-blue-300 lg:bg-blue-50/40 lg:-mx-2 lg:px-2 lg:rounded-lg'
          : checked && !isAlreadyClear
            ? 'bg-emerald-50/50 -mx-2 px-2 rounded-lg'
            : ''
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            {onToggleCheck && (
              <input
                type="checkbox"
                checked={isAlreadyClear || checked}
                disabled={isAlreadyClear}
                onChange={() => {
                  if (!isAlreadyClear) onToggleCheck(tab, item.row);
                }}
                aria-label={`Tandai ${item.item} untuk di-CLEAR`}
                title={
                  isAlreadyClear
                    ? 'Item sudah CLEAR'
                    : isProtectedStatus
                      ? 'Item berstatus To Be Confirm / Not Clear (dilewati saat CLEAR Semua kecuali dicentang)'
                      : 'Centang untuk menandai siap di-CLEAR'
                }
                className={`w-4 h-4 rounded shrink-0 border-slate-300 ${
                  isAlreadyClear
                    ? 'accent-emerald-600 opacity-70 cursor-default'
                    : isProtectedStatus
                      ? 'accent-emerald-600 ring-1 ring-amber-400/70 cursor-pointer'
                      : 'accent-emerald-600 cursor-pointer'
                }`}
              />
            )}
            <span className="font-mono-tabular text-xs font-semibold text-slate-400 shrink-0">
              {String(indexNumber).padStart(2, '0')}.
            </span>
            <span className="text-sm font-semibold text-slate-900 break-words">
              {item.item}
            </span>
            <span className="font-mono-tabular text-[11px] text-slate-400 shrink-0">
              Brs {item.row}
            </span>
          </div>

          {tab === 'PROCESS' ? (
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 font-mono-tabular text-xs">
              <span className="bg-slate-100 text-slate-700 px-2 py-0.5 rounded-md font-semibold">
                In: {item.qtyIn || '0'} {item.uomIn || '-'}
              </span>
              <span className="text-slate-400">→</span>
              <span
                className={`px-2 py-0.5 rounded-md font-semibold ${
                  qOut <= 0
                    ? 'bg-red-50 text-red-700 border border-red-200'
                    : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                }`}
              >
                Hasil: {item.qtyOut || '0'} {item.uomOut || '-'}
              </span>
              {rendTag && (
                <span className="bg-blue-50 text-blue-700 px-2 py-0.5 rounded-md font-semibold">
                  {rendTag}
                </span>
              )}
            </div>
          ) : (
            <div className="mt-1 font-mono-tabular text-sm font-semibold text-blue-700">
              {item.qty} {item.uom}
            </div>
          )}

          {showWasteNote && tab === 'WASTE' && (item.remark || item.info) && (
            <div className="mt-1.5 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5">
              <span className="font-semibold text-slate-900">Keterangan: </span>
              <span>{[item.remark, item.info].filter(Boolean).join(' · ')}</span>
            </div>
          )}

          {item.carIssues.length > 0 && (
            <div className="mt-2 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-800 space-y-0.5">
              <div className="font-semibold flex items-center gap-1.5 text-red-900">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>Deteksi CAR</span>
              </div>
              {item.carIssues.map((msg, i) => (
                <div key={i} className="leading-snug">
                  • {msg}
                </div>
              ))}
            </div>
          )}

          {item.comment && (
            <div className="mt-2 inline-flex items-start gap-1.5 rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1 text-xs text-amber-900">
              <MessageSquare className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{item.comment}</span>
            </div>
          )}

          {(rtaLoading || rtaMatch) && (
            <div className="mt-2">
              {rtaLoading ? (
                <div className="inline-flex items-center gap-1.5 rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-1.5 text-xs text-slate-600">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600 shrink-0" />
                  <span>Mengecek status approval RTA...</span>
                </div>
              ) : rtaMatch ? (
                <div
                  className={`rounded-lg border px-2.5 py-2 text-xs flex flex-wrap items-center justify-between gap-2 ${
                    rtaMatch.matchType === 'APPROVED'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : rtaMatch.matchType === 'MENUNGGU_APPROVAL' ||
                          rtaMatch.matchType === 'QTY_MISMATCH'
                        ? 'bg-amber-50 border-amber-200 text-amber-900'
                        : 'bg-red-50 border-red-200 text-red-900'
                  }`}
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5 font-semibold">
                      {rtaMatch.matchType === 'APPROVED' ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          <span>
                            Retur Approved (Ceklis ✓)
                            {rtaMatch.matchedRow
                              ? ` · Brs #${rtaMatch.matchedRow.row}`
                              : ''}
                          </span>
                        </>
                      ) : rtaMatch.matchType === 'MENUNGGU_APPROVAL' ? (
                        <>
                          <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                          <span>
                            Menunggu Approval RTA
                            {rtaMatch.matchedRow
                              ? ` · Brs #${rtaMatch.matchedRow.row}`
                              : ''}
                          </span>
                        </>
                      ) : rtaMatch.matchType === 'QTY_MISMATCH' ? (
                        <>
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                          <span>
                            QTY RTA Berbeda (RTA:{' '}
                            <span className="font-mono-tabular">
                              {rtaMatch.matchedRow?.qty || '-'}
                            </span>
                            )
                          </span>
                        </>
                      ) : rtaMatch.matchType === 'BELUM_FOLLOW_UP' ? (
                        <>
                          <XCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                          <span>
                            Belum Follow Up di RTA
                            {rtaMatch.matchedRow
                              ? ` · Brs #${rtaMatch.matchedRow.row}`
                              : ''}
                          </span>
                        </>
                      ) : (
                        <>
                          <XCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                          <span>Belum Ada Pengajuan di RTA</span>
                        </>
                      )}
                    </div>

                    {rtaMatch.matchType === 'MENUNGGU_APPROVAL' &&
                      rtaMatch.matchedRow?.followUp && (
                        <div className="text-[11px] text-amber-800 line-clamp-1">
                          FU: {rtaMatch.matchedRow.followUp}
                        </div>
                      )}

                    {rtaMatch.matchType === 'QTY_MISMATCH' &&
                      rtaMatch.matchedRow && (
                        <div className="text-[11px] text-amber-800">
                          Status RTA:{' '}
                          <strong>
                            {rtaMatch.matchedRow.approved
                              ? 'Approved (Ceklis ✓)'
                              : rtaMatch.matchedRow.status}
                          </strong>
                          {` · Brs #${rtaMatch.matchedRow.row}`}
                        </div>
                      )}

                    {rtaMatch.matchType === 'APPROVED' &&
                      rtaMatch.matchedRow?.progress && (
                        <div className="text-[11px] text-emerald-800">
                          {rtaMatch.matchedRow.progress}
                        </div>
                      )}
                  </div>

                  {rtaMatch.matchedRow && onOpenRtaDetail && (
                    <button
                      type="button"
                      onClick={() => onOpenRtaDetail(rtaMatch, item)}
                      className="shrink-0 px-2 py-1 rounded-md bg-white/90 hover:bg-white border border-current/20 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors"
                    >
                      <span>Lihat RTA</span>
                      <ExternalLink className="w-3 h-3" />
                    </button>
                  )}
                </div>
              ) : null}
            </div>
          )}
        </div>

        <div className="grid grid-cols-4 sm:grid-cols-2 gap-1.5 shrink-0 sm:w-44">
          <button
            type="button"
            onClick={() => onRequestStatusChange(tab, item.row, 'CLEAR', '')}
            className={`min-h-[40px] px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors inline-flex items-center justify-center gap-1 whitespace-nowrap ${
              st === 'CLEAR'
                ? 'bg-emerald-600 border-emerald-600 text-white'
                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-emerald-50 hover:border-emerald-300'
            }`}
          >
            <Check className="w-3.5 h-3.5 shrink-0" />
            <span>Clear</span>
            {isKeyboardFocused && (
              <kbd className="hidden lg:inline-block ml-0.5 px-1 py-0 text-[9.5px] font-mono-tabular rounded bg-black/10 border border-current/20 leading-tight">
                1
              </kbd>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setTbcComment(item.comment || '');
              setTbcOpen((prev) => !prev);
            }}
            className={`min-h-[40px] px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors inline-flex items-center justify-center gap-1 whitespace-nowrap ${
              st === 'TO BE CONFIRM'
                ? 'bg-amber-600 border-amber-600 text-white'
                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-amber-50 hover:border-amber-300'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>Confirm</span>
            {isKeyboardFocused && (
              <kbd className="hidden lg:inline-block ml-0.5 px-1 py-0 text-[9.5px] font-mono-tabular rounded bg-black/10 border border-current/20 leading-tight">
                2
              </kbd>
            )}
          </button>

          <button
            type="button"
            onClick={() =>
              onRequestStatusChange(tab, item.row, 'NOT CLEAR', '')
            }
            className={`min-h-[40px] px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors inline-flex items-center justify-center gap-1 whitespace-nowrap ${
              st === 'NOT CLEAR'
                ? 'bg-red-600 border-red-600 text-white'
                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-red-50 hover:border-red-300'
            }`}
          >
            <XCircle className="w-3.5 h-3.5 shrink-0" />
            <span>Not Clear</span>
            {isKeyboardFocused && (
              <kbd className="hidden lg:inline-block ml-0.5 px-1 py-0 text-[9.5px] font-mono-tabular rounded bg-black/10 border border-current/20 leading-tight">
                3
              </kbd>
            )}
          </button>

          <button
            type="button"
            onClick={() => onOpenAdjust(tab, item.row)}
            className="min-h-[40px] px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 transition-colors inline-flex items-center justify-center gap-1 whitespace-nowrap"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
            <span>Adjust</span>
          </button>
        </div>
      </div>

      {tbcOpen && (
        <div className="mt-3 p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-2">
          <div className="flex flex-wrap gap-1.5">
            {quickChips.map((txt) => (
              <button
                key={txt}
                type="button"
                onClick={() => handlePickChip(txt)}
                className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-amber-900 text-xs font-medium hover:bg-amber-100"
              >
                + {txt}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <input
              ref={tbcInputRef}
              type="text"
              value={tbcComment}
              onChange={(e) => setTbcComment(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  onRequestStatusChange(
                    tab,
                    item.row,
                    'TO BE CONFIRM',
                    tbcComment.trim()
                  );
                  setTbcOpen(false);
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  setTbcOpen(false);
                }
              }}
              placeholder="Tulis keterangan To Be Confirm..."
              className="flex-1 min-h-[40px] px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-sm text-slate-900 outline-none focus:border-amber-500"
            />
            <button
              type="button"
              onClick={() => {
                onRequestStatusChange(
                  tab,
                  item.row,
                  'TO BE CONFIRM',
                  tbcComment.trim()
                );
                setTbcOpen(false);
              }}
              className="min-h-[40px] px-4 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shrink-0"
            >
              Simpan
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
