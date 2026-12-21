import { useEffect, useRef, useState } from 'react';
import {
  Check,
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
  onClearWholeGroup: (tab: SheetTabKey, group: CheckGroup) => void;
}

export function SjModal({
  activeModal,
  sheetName,
  imgCache,
  onCacheImages,
  onClose,
  onRequestStatusChange,
  onOpenAdjust,
  onClearWholeGroup,
}: SjModalProps) {
  const [images, setImages] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [deg, setDeg] = useState(0);
  const [zoomed, setZoomed] = useState(false);
  const [tallTop, setTallTop] = useState(false);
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
    setZoomed(false);
    setTallTop(false);
    setErrorMsg(null);
  }, [modalGroupId]);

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
  const isQuarterTurn = deg % 180 !== 0;

  return (
    <div className="fixed inset-0 z-[150] bg-slate-950 flex flex-col h-dvh">
      <div className="flex items-center justify-between gap-2 px-3 sm:px-4 py-2.5 bg-[#0b1220] text-white border-b border-slate-800 shrink-0">
        <div className="text-xs sm:text-sm font-bold truncate">
          Tgl {group.date || '-'} · {group.kategori}
          {group.store ? ` (${group.store})` : ''}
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
          <button
            type="button"
            onClick={() => setZoomed((z) => !z)}
            className={`min-h-[36px] px-2.5 py-1 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 ${
              zoomed
                ? 'bg-blue-600 border-blue-500 text-white'
                : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-100'
            }`}
          >
            {zoomed ? (
              <ZoomOut className="w-3.5 h-3.5" />
            ) : (
              <ZoomIn className="w-3.5 h-3.5" />
            )}
            <span>{zoomed ? 'Pas Layar' : 'Zoom'}</span>
          </button>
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
              const scale = zoomed
                ? Math.max(fitScale * 1.9, (containerSize.w * 1.15) / visNatW)
                : fitScale;
              const renderW = Math.max(Math.round(nat.w * scale), 60);
              const renderH = Math.max(Math.round(nat.h * scale), 60);

              return (
                <div
                  key={u}
                  onClick={() => setZoomed((z) => !z)}
                  style={{
                    width: `${isQuarterTurn ? renderH : renderW}px`,
                    height: `${isQuarterTurn ? renderW : renderH}px`,
                  }}
                  className={`relative shrink-0 overflow-hidden rounded-lg bg-white shadow-lg mx-auto transition-all ${
                    zoomed ? 'cursor-zoom-out' : 'cursor-zoom-in'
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
          <div className="hidden lg:flex items-center justify-between pb-2.5 mb-2 border-b border-slate-100 text-xs font-semibold text-slate-500">
            <span>
              {sheetName} · {visibleItems.length} item aktif
            </span>
            <span>Ketuk foto di kiri untuk zoom</span>
          </div>
          {visibleItems.map((it, idx) => (
            <ItemRowCard
              key={it.row}
              tab={tab}
              item={it}
              indexNumber={idx + 1}
              onRequestStatusChange={onRequestStatusChange}
              onOpenAdjust={onOpenAdjust}
            />
          ))}
        </div>
      </div>

      <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center gap-2.5 shrink-0">
        {hasImg && (
          <a
            href={group.imgUrl}
            target="_blank"
            rel="noreferrer"
            className="min-h-[42px] px-4 py-2 rounded-xl bg-blue-50 border border-blue-200 text-blue-700 text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 flex-1"
          >
            <ExternalLink className="w-4 h-4" />
            <span>Buka Imgur</span>
          </a>
        )}
        <button
          type="button"
          onClick={() => onClearWholeGroup(tab, group)}
          className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 flex-[1.5]"
        >
          <Check className="w-4 h-4" />
          <span>CLEAR Semua</span>
        </button>
      </div>
    </div>
  );
}
