import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  ImageOff,
  Maximize2,
  RotateCcw,
  RotateCw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { resolveImgurPreview } from '../services/evidenceService';
import type { CheckGroup, SheetTabKey } from '../types/mcu';
import { ItemRowCard } from './ItemRowCard';

const CONFIRM_QUICK_CHIPS = [
  'SJ tidak bisa dibuka',
  'Foto SJ kurang jelas',
  'QTY beda dengan SJ',
  'Konfirmasi ulang item',
];

interface SjModalNavInfo {
  index: number;
  total: number;
  canPrev: boolean;
  canNext: boolean;
  onPrev: () => void;
  onNext: () => void;
}

interface SjModalProps {
  activeModal: { tab: SheetTabKey; group: CheckGroup } | null;
  sheetName: string;
  imgCache: Record<string, string[]>;
  onCacheImages: (url: string, images: string[]) => void;
  onClose: () => void;
  onRequestStatusChange: (
    tab: SheetTabKey,
    row: number,
    newStatus: string,
    comment: string
  ) => void;
  onOpenAdjust: (tab: SheetTabKey, row: number) => void;
  checkedRows: Record<string, boolean>;
  onToggleCheckRow: (tab: SheetTabKey, row: number) => void;
  onClearGroupChecks: (tab: SheetTabKey, rows: number[]) => void;
  onClearWholeGroup: (
    tab: SheetTabKey,
    group: CheckGroup,
    onlyRows?: number[]
  ) => void;
  onConfirmWholeGroup?: (
    tab: SheetTabKey,
    group: CheckGroup,
    comment: string,
    onlyRows?: number[]
  ) => void;
  navInfo?: SjModalNavInfo | null;
  shortcutsPaused?: boolean;
}

export function SjModal({
  activeModal,
  sheetName,
  imgCache,
  onCacheImages,
  onClose,
  onRequestStatusChange,
  onOpenAdjust,
  checkedRows,
  onToggleCheckRow,
  onClearGroupChecks,
  onClearWholeGroup,
  onConfirmWholeGroup,
  navInfo,
  shortcutsPaused = false,
}: SjModalProps) {
  const [images, setImages] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [deg, setDeg] = useState(0);
  const [zoomLevel, setZoomLevel] = useState(100);
  const [tallTop, setTallTop] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmComment, setConfirmComment] = useState('');
  const [activeItemIdx, setActiveItemIdx] = useState(0);
  const [confirmTrigger, setConfirmTrigger] = useState<{
    row: number;
    seq: number;
  } | null>(null);
  const [naturalSizes, setNaturalSizes] = useState<
    Record<string, { w: number; h: number }>
  >({});
  const [containerSize, setContainerSize] = useState({ w: 600, h: 320 });
  const containerRef = useRef<HTMLDivElement | null>(null);

  const modalGroupId = activeModal
    ? `${activeModal.tab}:${activeModal.group.groupId}`
    : '';
  const modalImgUrl = activeModal?.group.imgUrl || '';

  useEffect(() => {
    if (!modalGroupId) return;
    setDeg(0);
    setZoomLevel(100);
    setTallTop(false);
    setErrorMsg(null);
    setConfirmOpen(false);
    setConfirmComment('');
    setConfirmTrigger(null);
    const items = (activeModal?.group.items || []).filter(
      (it) => it.status !== 'ADJUST BY CC'
    );
    const firstOpenIdx = items.findIndex(
      (it) => String(it.status || '').toUpperCase() !== 'CLEAR'
    );
    setActiveItemIdx(firstOpenIdx >= 0 ? firstOpenIdx : 0);
  }, [modalGroupId]);

  const modalVisibleItems = activeModal
    ? activeModal.group.items.filter((it) => it.status !== 'ADJUST BY CC')
    : [];
  const safeActiveIdx =
    modalVisibleItems.length > 0
      ? Math.min(Math.max(activeItemIdx, 0), modalVisibleItems.length - 1)
      : 0;

  useEffect(() => {
    if (!activeModal || shortcutsPaused) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toUpperCase();
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target?.isContentEditable
      ) {
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowLeft' && navInfo?.canPrev) {
        e.preventDefault();
        navInfo.onPrev();
      } else if (e.key === 'ArrowRight' && navInfo?.canNext) {
        e.preventDefault();
        navInfo.onNext();
      } else if (e.key === 'ArrowDown' && modalVisibleItems.length > 1) {
        e.preventDefault();
        setActiveItemIdx((i) => Math.min(modalVisibleItems.length - 1, i + 1));
      } else if (e.key === 'ArrowUp' && modalVisibleItems.length > 1) {
        e.preventDefault();
        setActiveItemIdx((i) => Math.max(0, i - 1));
      } else if (!e.shiftKey && modalVisibleItems.length > 0) {
        const currentItem = modalVisibleItems[safeActiveIdx];
        if (!currentItem) return;
        if (e.key === '1') {
          e.preventDefault();
          onRequestStatusChange(
            activeModal.tab,
            currentItem.row,
            'CLEAR',
            ''
          );
        } else if (e.key === '2') {
          e.preventDefault();
          setConfirmTrigger((prev) => ({
            row: currentItem.row,
            seq: (prev?.seq || 0) + 1,
          }));
        } else if (e.key === '3') {
          e.preventDefault();
          onRequestStatusChange(
            activeModal.tab,
            currentItem.row,
            'NOT CLEAR',
            ''
          );
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeModal,
    shortcutsPaused,
    navInfo,
    onClose,
    modalVisibleItems,
    safeActiveIdx,
    onRequestStatusChange,
  ]);

  useEffect(() => {
    if (!modalGroupId) return;
    setErrorMsg(null);

    if (!modalImgUrl || !modalImgUrl.startsWith('http')) {
      setImages([]);
      setLoading(false);
      return;
    }

    const cached = imgCache[modalImgUrl];
    if (cached) {
      const validCached = cached.filter(
        (u) => typeof u === 'string' && u.trim().length > 0
      );
      setImages((prev) =>
        prev.length === validCached.length &&
        prev.every((u, i) => u === validCached[i])
          ? prev
          : validCached
      );
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    resolveImgurPreview(modalImgUrl)
      .then((res) => {
        if (cancelled) return;
        const validImages = (res.images || []).filter(
          (u) => typeof u === 'string' && u.trim().length > 0
        );
        if (!res.success || !validImages.length) {
          setErrorMsg(res.error || 'Gagal memuat gambar.');
          setImages([]);
        } else {
          onCacheImages(modalImgUrl, validImages);
          setImages(validImages);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setErrorMsg(
          err instanceof Error ? err.message : 'Gagal memuat gambar.'
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [modalGroupId, modalImgUrl, imgCache, onCacheImages]);

  useEffect(() => {
    const updateSize = () => {
      if (containerRef.current) {
        setContainerSize({
          w: Math.max(containerRef.current.clientWidth - 20, 140),
          h: Math.max(containerRef.current.clientHeight - 20, 140),
        });
      }
    };
    const timer = setTimeout(updateSize, 50);
    window.addEventListener('resize', updateSize);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('resize', updateSize);
    };
  }, [modalGroupId, tallTop, images.length]);

  if (!activeModal) return null;

  const { tab, group } = activeModal;
  const hasImg = Boolean(group.imgUrl && group.imgUrl.startsWith('http'));
  const visibleItems = group.items.filter(
    (it) => it.status !== 'ADJUST BY CC'
  );
  const checkedItemRows = visibleItems
    .filter((it) => {
      const st = String(it.status || '').toUpperCase();
      return st !== 'CLEAR' && Boolean(checkedRows[`${tab}:${it.row}`]);
    })
    .map((it) => it.row);
  const pendingSafeCount = visibleItems.filter((it) => {
    const st = String(it.status || '').toUpperCase();
    return st !== 'CLEAR' && st !== 'TO BE CONFIRM' && st !== 'NOT CLEAR';
  }).length;
  const protectedCount = visibleItems.filter((it) => {
    const st = String(it.status || '').toUpperCase();
    return st === 'TO BE CONFIRM' || st === 'NOT CLEAR';
  }).length;
  const confirmableCount = visibleItems.filter((it) => {
    const st = String(it.status || '').toUpperCase();
    return st !== 'CLEAR' && st !== 'TO BE CONFIRM';
  }).length;
  const hasSelected = checkedItemRows.length > 0;
  const canClearBulk = hasSelected ? true : pendingSafeCount > 0;
  const canConfirmBulk =
    Boolean(onConfirmWholeGroup) &&
    (hasSelected ? true : confirmableCount > 0);
  const isQuarterTurn = deg % 180 !== 0;

  return (
    <div className="fixed inset-0 z-[150] bg-slate-950 flex flex-col h-dvh">
      <div className="flex items-center justify-between gap-2 px-3 sm:px-4 py-2.5 bg-[#0b1220] text-white border-b border-slate-800 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          {navInfo && navInfo.total > 1 && (
            <div className="inline-flex items-center gap-0.5 rounded-lg bg-slate-800 border border-slate-700 p-0.5 shrink-0">
              <button
                type="button"
                disabled={!navInfo.canPrev}
                onClick={navInfo.onPrev}
                title="Grup SJ Sebelumnya (←)"
                aria-label="Grup SJ Sebelumnya"
                className="min-h-[30px] w-7 rounded-md hover:bg-slate-700 disabled:opacity-35 disabled:cursor-not-allowed inline-flex items-center justify-center"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="font-mono-tabular text-[11px] font-bold px-1.5 text-slate-200 whitespace-nowrap">
                {navInfo.index + 1}/{navInfo.total}
              </span>
              <button
                type="button"
                disabled={!navInfo.canNext}
                onClick={navInfo.onNext}
                title="Grup SJ Berikutnya (→)"
                aria-label="Grup SJ Berikutnya"
                className="min-h-[30px] w-7 rounded-md hover:bg-slate-700 disabled:opacity-35 disabled:cursor-not-allowed inline-flex items-center justify-center"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
          <div className="text-xs sm:text-sm font-bold truncate">
            Tgl {group.date || '-'} · {group.kategori}
            {group.store ? ` (${group.store})` : ''}
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setDeg((d) => (d - 90 + 360) % 360)}
            className="min-h-[36px] px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold inline-flex items-center gap-1"
            title="Putar kiri 90°"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">90°</span>
          </button>
          <button
            type="button"
            onClick={() => setDeg((d) => (d + 90) % 360)}
            className="min-h-[36px] px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold inline-flex items-center gap-1"
            title="Putar kanan 90°"
          >
            <RotateCw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">90°</span>
          </button>
          <div className="hidden sm:inline-flex items-center gap-1.5 px-2 py-1 min-h-[36px] rounded-lg bg-slate-800 border border-slate-700">
            <button
              type="button"
              onClick={() => setZoomLevel((z) => Math.max(50, z - 25))}
              disabled={zoomLevel <= 50}
              className="p-0.5 rounded hover:bg-slate-700 disabled:opacity-40 text-slate-200"
              title="Perkecil foto"
              aria-label="Perkecil foto"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <input
              type="range"
              min={50}
              max={300}
              step={5}
              value={zoomLevel}
              onChange={(e) => setZoomLevel(Number(e.target.value))}
              aria-label="Atur ukuran zoom foto"
              className="w-24 md:w-28 h-1.5 accent-blue-500 cursor-pointer"
            />
            <button
              type="button"
              onClick={() => setZoomLevel((z) => Math.min(300, z + 25))}
              disabled={zoomLevel >= 300}
              className="p-0.5 rounded hover:bg-slate-700 disabled:opacity-40 text-slate-200"
              title="Perbesar foto"
              aria-label="Perbesar foto"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setZoomLevel(100)}
              title="Klik untuk reset ke Pas Layar (100%)"
              className={`font-mono-tabular text-[11px] font-semibold min-w-[40px] text-center px-1 py-0.5 rounded transition-colors ${
                zoomLevel !== 100
                  ? 'bg-blue-600/90 text-white hover:bg-blue-500'
                  : 'text-slate-300 hover:bg-slate-700'
              }`}
            >
              {zoomLevel}%
            </button>
          </div>
          <button
            type="button"
            onClick={() => setTallTop((t) => !t)}
            className="lg:hidden min-h-[36px] px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold inline-flex items-center gap-1"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            <span>Tinggi</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[36px] px-3 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold inline-flex items-center gap-1"
          >
            <X className="w-3.5 h-3.5" />
            <span>Tutup</span>
          </button>
        </div>
      </div>

      {/* Slider zoom khusus layar kecil (HP) */}
      <div className="sm:hidden flex items-center gap-2 px-3 py-1.5 bg-slate-900 border-b border-slate-800 shrink-0">
        <button
          type="button"
          onClick={() => setZoomLevel((z) => Math.max(50, z - 25))}
          disabled={zoomLevel <= 50}
          className="p-1 rounded bg-slate-800 text-slate-200 disabled:opacity-40"
          aria-label="Perkecil foto"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <input
          type="range"
          min={50}
          max={300}
          step={5}
          value={zoomLevel}
          onChange={(e) => setZoomLevel(Number(e.target.value))}
          aria-label="Atur ukuran zoom foto"
          className="flex-1 h-1.5 accent-blue-500 cursor-pointer"
        />
        <button
          type="button"
          onClick={() => setZoomLevel((z) => Math.min(300, z + 25))}
          disabled={zoomLevel >= 300}
          className="p-1 rounded bg-slate-800 text-slate-200 disabled:opacity-40"
          aria-label="Perbesar foto"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => setZoomLevel(100)}
          className={`font-mono-tabular text-[11px] font-semibold px-2 py-0.5 rounded min-w-[44px] text-center ${
            zoomLevel !== 100
              ? 'bg-blue-600 text-white'
              : 'bg-slate-800 text-slate-300'
          }`}
        >
          {zoomLevel}%
        </button>
      </div>

      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
        <div
          ref={containerRef}
          className={`overflow-auto bg-slate-950 p-3 flex flex-col items-center gap-3 transition-all shrink-0 lg:shrink lg:w-1/2 lg:h-full lg:border-r lg:border-slate-800 ${
            tallTop ? 'h-[64%]' : 'h-[44%]'
          }`}
        >
          {!hasImg ? (
            <div className="m-auto text-center text-red-300 text-sm font-semibold px-4 py-8 flex flex-col items-center gap-2">
              <ImageOff className="w-8 h-8 text-red-400" />
              <span>Store belum mengupload link foto evidence / Surat Jalan.</span>
            </div>
          ) : loading ? (
            <div className="m-auto text-slate-300 text-sm py-10">
              Memuat foto dari Imgur...
            </div>
          ) : errorMsg ? (
            <div className="m-auto text-center text-red-300 text-sm px-4 py-8 space-y-2">
              <div>{errorMsg}</div>
              <a
                href={group.imgUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 text-blue-300 text-xs font-semibold"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Buka Imgur Langsung</span>
              </a>
            </div>
          ) : (
            images
              .filter((u) => typeof u === 'string' && u.trim().length > 0)
              .map((u) => {
              const nat = naturalSizes[u] || { w: 800, h: 600 };
              const visNatW = isQuarterTurn ? nat.h : nat.w;
              const visNatH = isQuarterTurn ? nat.w : nat.h;
              const fitScale = Math.min(
                containerSize.w / visNatW,
                containerSize.h / visNatH
              );
              const scale = fitScale * (zoomLevel / 100);
              const renderW = Math.max(Math.round(nat.w * scale), 60);
              const renderH = Math.max(Math.round(nat.h * scale), 60);

              return (
                <div
                  key={u}
                  onClick={() =>
                    setZoomLevel((z) => (z === 100 ? 175 : 100))
                  }
                  style={{
                    width: `${isQuarterTurn ? renderH : renderW}px`,
                    height: `${isQuarterTurn ? renderW : renderH}px`,
                  }}
                  className={`relative shrink-0 overflow-hidden rounded-lg bg-white shadow-lg mx-auto my-auto ${
                    zoomLevel > 100 ? 'cursor-zoom-out' : 'cursor-zoom-in'
                  }`}
                >
                  <img
                    src={u}
                    alt="Foto Evidence"
                    referrerPolicy="no-referrer"
                    onLoad={(e) => {
                      const imgEl = e.currentTarget;
                      if (imgEl.naturalWidth && imgEl.naturalHeight) {
                        setNaturalSizes((prev) => ({
                          ...prev,
                          [u]: {
                            w: imgEl.naturalWidth,
                            h: imgEl.naturalHeight,
                          },
                        }));
                      }
                    }}
                    style={{
                      width: `${renderW}px`,
                      height: `${renderH}px`,
                      transform: `translate(-50%, -50%) rotate(${deg}deg)`,
                    }}
                    className="absolute top-1/2 left-1/2 max-w-none select-none transition-transform duration-200"
                  />
                </div>
              );
            })
          )}
        </div>

        <div className="lg:hidden flex items-center justify-between px-3 py-1.5 bg-slate-800 text-slate-200 text-xs font-semibold shrink-0">
          <span>
            {sheetName} ({group.items.length} item)
          </span>
          <span className="text-slate-400">Ketuk foto untuk zoom</span>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto bg-white px-4 py-3 lg:w-1/2">
          <div className="hidden lg:flex items-center justify-between gap-2 pb-2.5 mb-2 border-b border-slate-100 text-xs font-semibold text-slate-500">
            <div className="flex items-center gap-2 min-w-0">
              <span>
                {sheetName} · {visibleItems.length} item aktif
              </span>
              {hasSelected && (
                <button
                  type="button"
                  onClick={() => onClearGroupChecks(tab, checkedItemRows)}
                  className="text-emerald-700 hover:underline font-semibold"
                >
                  ({checkedItemRows.length} dicentang · Batal)
                </button>
              )}
              {!hasSelected && protectedCount > 0 && (
                <span className="text-amber-700">
                  ({protectedCount} TBC/Not Clear dilewati)
                </span>
              )}
            </div>
            <span className="shrink-0 text-[11px] font-medium text-slate-400">
              1 Clear · 2 Confirm · 3 Not Clear · ↑↓ Item
            </span>
          </div>
          {tab === 'WASTE' && (group.kategori || group.remark || group.info) && (
            <div className="mb-2.5 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 space-y-1">
              {group.kategori && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="font-semibold text-slate-500">Kategori:</span>
                  <span className="font-bold text-slate-900">{group.kategori}</span>
                </div>
              )}
              {(group.remark || group.info) && (
                <div>
                  <span className="font-semibold text-slate-500">Keterangan: </span>
                  <span className="text-slate-800">
                    {[group.remark, group.info].filter(Boolean).join(' · ')}
                  </span>
                </div>
              )}
            </div>
          )}
          {visibleItems.map((it, idx) => {
            const groupNoteText = [group.remark, group.info]
              .filter(Boolean)
              .join(' · ');
            const itemNoteText = [it.remark, it.info]
              .filter(Boolean)
              .join(' · ');
            const hasDistinctNote =
              tab === 'WASTE' &&
              Boolean(itemNoteText) &&
              itemNoteText !== groupNoteText;
            return (
              <ItemRowCard
                key={it.row}
                tab={tab}
                item={it}
                indexNumber={idx + 1}
                checked={Boolean(checkedRows[`${tab}:${it.row}`])}
                isKeyboardFocused={idx === safeActiveIdx}
                onFocusRow={() => setActiveItemIdx(idx)}
                openConfirmSeq={
                  confirmTrigger?.row === it.row ? confirmTrigger.seq : 0
                }
                showWasteNote={hasDistinctNote}
                onToggleCheck={onToggleCheckRow}
                onRequestStatusChange={onRequestStatusChange}
                onOpenAdjust={onOpenAdjust}
              />
            );
          })}
        </div>
      </div>

      {confirmOpen && onConfirmWholeGroup && (
        <div className="px-4 py-2.5 bg-amber-50 border-t border-amber-200 space-y-2 shrink-0">
          <div className="flex flex-wrap gap-1.5">
            {CONFIRM_QUICK_CHIPS.map((txt) => (
              <button
                key={txt}
                type="button"
                onClick={() =>
                  setConfirmComment((prev) =>
                    prev.trim()
                      ? prev.includes(txt)
                        ? prev
                        : `${prev.trim()}; ${txt}`
                      : txt
                  )
                }
                className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-amber-900 text-xs font-medium hover:bg-amber-100"
              >
                + {txt}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap sm:flex-nowrap gap-2">
            <input
              type="text"
              value={confirmComment}
              onChange={(e) => setConfirmComment(e.target.value)}
              placeholder={`Catatan Confirm untuk ${hasSelected ? `${checkedItemRows.length} item terpilih` : `${confirmableCount} item grup ini`}...`}
              className="flex-1 min-w-[180px] min-h-[38px] px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-xs sm:text-sm text-slate-900 outline-none focus:border-amber-500"
            />
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setConfirmOpen(false);
                  setConfirmComment('');
                }}
                className="min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  onConfirmWholeGroup(
                    tab,
                    group,
                    confirmComment,
                    hasSelected ? checkedItemRows : undefined
                  );
                  setConfirmOpen(false);
                  setConfirmComment('');
                }}
                className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold"
              >
                Simpan Confirm
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="px-3 sm:px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center gap-2 shrink-0">
        {hasImg && (
          <a
            href={group.imgUrl}
            target="_blank"
            rel="noreferrer"
            className="min-h-[40px] px-3 py-2 rounded-xl bg-blue-50 border border-blue-200 text-blue-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0"
          >
            <ExternalLink className="w-4 h-4" />
            <span className="hidden sm:inline">Buka Imgur</span>
            <span className="sm:hidden">Imgur</span>
          </a>
        )}
        {onConfirmWholeGroup && (
          <button
            type="button"
            disabled={!canConfirmBulk}
            onClick={() => setConfirmOpen((v) => !v)}
            className={`min-h-[40px] px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold border inline-flex items-center justify-center gap-1.5 flex-1 whitespace-nowrap transition-colors disabled:bg-slate-100 disabled:border-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed ${
              confirmOpen
                ? 'bg-amber-600 border-amber-600 text-white hover:bg-amber-700'
                : 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100'
            }`}
          >
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              {hasSelected
                ? `Confirm (${checkedItemRows.length})`
                : confirmableCount > 0
                  ? `Confirm Semua (${confirmableCount})`
                  : 'Semua TBC'}
            </span>
          </button>
        )}
        <button
          type="button"
          disabled={!canClearBulk}
          onClick={() =>
            onClearWholeGroup(
              tab,
              group,
              hasSelected ? checkedItemRows : undefined
            )
          }
          className="min-h-[40px] px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 flex-[1.3] whitespace-nowrap transition-colors"
        >
          <Check className="w-4 h-4 shrink-0" />
          <span>
            {hasSelected
              ? `CLEAR (${checkedItemRows.length})`
              : pendingSafeCount > 0
                ? protectedCount > 0
                  ? `CLEAR (${pendingSafeCount} · kec. TBC/NC)`
                  : `CLEAR Semua (${pendingSafeCount})`
                : protectedCount > 0
                  ? 'Sisa TBC / NC'
                  : 'Sudah CLEAR'}
          </span>
        </button>
      </div>
    </div>
  );
}
