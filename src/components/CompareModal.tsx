import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ExternalLink,
  ImageOff,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  resolveImgurPreview,
  simplifyUOMCAR,
} from '../services/evidenceService';
import type {
  CheckGroup,
  CompareRow,
  CompareSheetData,
  StoreEntry,
} from '../types/mcu';
import { isMatchingCurrentStore } from '../utils/storeMatch';

interface CompareModalProps {
  isOpen: boolean;
  group: CheckGroup | null;
  currentStoreName: string;
  currentSsId: string;
  stores: StoreEntry[];
  opp: StoreEntry | null;
  oppData: CompareSheetData | null;
  loadingOpp: boolean;
  oppError: string | null;
  imgCache: Record<string, string[]>;
  onCacheImages: (url: string, images: string[]) => void;
  onClose: () => void;
  onOpenCompareAdjust: (
    itemIdx: number,
    targetSide: 'CURRENT' | 'OPPONENT',
    match: CompareRow | null,
    diffSummary: string,
    oppIndCol: number
  ) => void;
  onRequestCompareUpdate: (params: {
    title: string;
    description: string;
    newStatus: string;
    commentVal: string;
    currentRows: number[];
    oppRows: number[];
    oppIndCol: number;
    targetLabel: string;
  }) => void;
}

const normItemFull = (s: string) =>
  String(s || '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();

const normItemBase = (s: string) =>
  String(s || '')
    .toUpperCase()
    .replace(/\(.*?\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();

function CompareSjBox({
  label,
  storeName,
  url,
  imgCache,
  onCacheImages,
}: {
  label: string;
  storeName: string;
  url: string;
  imgCache: Record<string, string[]>;
  onCacheImages: (url: string, images: string[]) => void;
}) {
  const [imgs, setImgs] = useState<string[]>(imgCache[url] || []);
  const [loading, setLoading] = useState(
    Boolean(url && url.startsWith('http') && !imgCache[url])
  );
  const [err, setErr] = useState<string | null>(null);
  const [deg, setDeg] = useState(0);
  const [zoomed, setZoomed] = useState(false);
  const [naturalSizes, setNaturalSizes] = useState<
    Record<string, { w: number; h: number }>
  >({});
  const [containerSize, setContainerSize] = useState({ w: 420, h: 420 });
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setDeg(0);
    setZoomed(false);
    setErr(null);
  }, [url]);

  useEffect(() => {
    if (!url || !url.startsWith('http')) {
      setImgs([]);
      setLoading(false);
      return;
    }
    if (imgCache[url]) {
      const validCached = imgCache[url].filter(
        (u) => typeof u === 'string' && u.trim().length > 0
      );
      setImgs(validCached);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    resolveImgurPreview(url)
      .then((res) => {
        if (cancelled) return;
        const validImages = (res.images || []).filter(
          (u) => typeof u === 'string' && u.trim().length > 0
        );
        if (!res.success || !validImages.length) {
          setErr(res.error || 'Gagal memuat foto.');
          setImgs([]);
        } else {
          onCacheImages(url, validImages);
          setImgs(validImages);
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setErr(e instanceof Error ? e.message : 'Gagal memuat foto.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [url, imgCache, onCacheImages]);

  useEffect(() => {
    const updateSize = () => {
      if (containerRef.current) {
        setContainerSize({
          w: Math.max(containerRef.current.clientWidth - 24, 160),
          h: Math.max(containerRef.current.clientHeight - 24, 160),
        });
      }
    };
    const timer = setTimeout(updateSize, 50);
    window.addEventListener('resize', updateSize);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('resize', updateSize);
    };
  }, [url, imgs.length]);

  const hasUrl = Boolean(url && url.startsWith('http'));
  const validImgs = imgs.filter(
    (u) => typeof u === 'string' && u.trim().length > 0
  );
  const canTransform = hasUrl && !loading && !err && validImgs.length > 0;
  const isQuarterTurn = deg % 180 !== 0;

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
      <div className="px-3.5 py-2.5 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[10px] uppercase tracking-wide text-slate-300 font-semibold truncate">
            {label}
          </div>
          <div className="text-sm font-bold truncate">{storeName}</div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {canTransform && (
            <>
              <button
                type="button"
                onClick={() => setDeg((d) => (d - 90 + 360) % 360)}
                className="min-h-[32px] px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold inline-flex items-center gap-1"
                title="Putar kiri 90°"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">90°</span>
              </button>
              <button
                type="button"
                onClick={() => setDeg((d) => (d + 90) % 360)}
                className="min-h-[32px] px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold inline-flex items-center gap-1"
                title="Putar kanan 90°"
              >
                <RotateCw className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">90°</span>
              </button>
              <button
                type="button"
                onClick={() => setZoomed((z) => !z)}
                className={`min-h-[32px] px-2 py-1 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 ${
                  zoomed
                    ? 'bg-blue-600 border-blue-500 text-white'
                    : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-100'
                }`}
                title={zoomed ? 'Pas Layar' : 'Zoom'}
              >
                {zoomed ? (
                  <ZoomOut className="w-3.5 h-3.5" />
                ) : (
                  <ZoomIn className="w-3.5 h-3.5" />
                )}
              </button>
            </>
          )}
          {hasUrl && (
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              className="min-h-[32px] px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs text-blue-300 inline-flex items-center gap-1 font-semibold"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Imgur</span>
            </a>
          )}
        </div>
      </div>

      {!hasUrl ? (
        <div className="py-10 px-4 bg-red-50 text-red-700 text-xs font-semibold text-center flex flex-col items-center gap-1.5">
          <ImageOff className="w-5 h-5 text-red-500" />
          <span>Belum input surat jalan</span>
        </div>
      ) : loading ? (
        <div className="bg-slate-950 text-slate-300 text-xs p-10 text-center min-h-[260px] flex items-center justify-center">
          Memuat foto surat jalan...
        </div>
      ) : err ? (
        <div className="bg-slate-950 text-red-300 text-xs p-8 text-center min-h-[260px] flex items-center justify-center">
          {err}
        </div>
      ) : validImgs.length === 0 ? (
        <div className="bg-slate-950 text-red-300 text-xs p-8 text-center min-h-[260px] flex items-center justify-center">
          Gagal memuat foto surat jalan.
        </div>
      ) : (
        <div
          ref={containerRef}
          className="bg-slate-950 p-3 flex flex-col items-center gap-3 overflow-auto h-[420px] lg:h-[480px]"
        >
          {validImgs.map((u) => {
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
                className={`relative shrink-0 overflow-hidden rounded-lg bg-white shadow-lg mx-auto my-auto transition-all ${
                  zoomed ? 'cursor-zoom-out' : 'cursor-zoom-in'
                }`}
              >
                <img
                  src={u}
                  alt="Surat Jalan"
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
          })}
        </div>
      )}
    </div>
  );
}

export function CompareModal({
  isOpen,
  group,
  currentStoreName,
  currentSsId,
  stores,
  opp,
  oppData,
  loadingOpp,
  oppError,
  imgCache,
  onCacheImages,
  onClose,
  onOpenCompareAdjust,
  onRequestCompareUpdate,
}: CompareModalProps) {
  const [pageIdx, setPageIdx] = useState<1 | 2>(1);
  const [openItemTbc, setOpenItemTbc] = useState<Record<number, boolean>>({});
  const [itemTbcInputs, setItemTbcInputs] = useState<Record<number, string>>(
    {}
  );
  const [itemTbcScopes, setItemTbcScopes] = useState<
    Record<number, 'BOTH' | 'CURRENT' | 'OPPONENT'>
  >({});
  const [bulkTbcOpen, setBulkTbcOpen] = useState(false);
  const [bulkComment, setBulkComment] = useState('');
  const [bulkScope, setBulkScope] = useState<'BOTH' | 'CURRENT' | 'OPPONENT'>(
    'BOTH'
  );

  useEffect(() => {
    if (isOpen) {
      setPageIdx(1);
      setOpenItemTbc({});
      setItemTbcInputs({});
      setItemTbcScopes({});
      setBulkTbcOpen(false);
      setBulkScope('BOTH');
    }
  }, [isOpen, group?.groupId]);

  if (!isOpen || !group) return null;

  const oppRows = oppData?.rows || [];
  const oppIndCol = oppData?.indCol || 8;
  const dNum = Number(group.date);

  const isCurrentSender =
    /OUT|TO/i.test(group.kategori) && !/IN/i.test(group.kategori);
  const senderName = isCurrentSender
    ? currentStoreName
    : opp?.name || group.store;
  const receiverName = isCurrentSender
    ? opp?.name || group.store
    : currentStoreName;

  const expectedOppKat = isCurrentSender ? 'Transfer IN' : 'Transfer OUT';

  const oppSameStoreAndDate = oppRows.filter((r) => {
    const storeMatch = isMatchingCurrentStore(
      r.store,
      currentStoreName,
      stores,
      currentSsId
    );
    const dateMatch =
      Number(r.date) === dNum ||
      (!isNaN(dNum) && Math.abs(Number(r.date) - dNum) <= 1);
    return storeMatch && dateMatch;
  });

  const isRowSender = (kat: string) =>
    /OUT|TO/i.test(kat) && !/IN/i.test(kat);

  const oppRelevant = oppSameStoreAndDate.filter(
    (r) => isCurrentSender !== isRowSender(r.kategori)
  );
  const oppSameDir = oppSameStoreAndDate.filter(
    (r) => isCurrentSender === isRowSender(r.kategori)
  );

  const usedOppRows = new Set<number>();
  const matchedOppRowNums: number[] = [];
  const matchedOppRowObjs: CompareRow[] = [];
  const currentRowNums: number[] = [];
  let hasMissingOpponentItem = false;
  let hasDiffQty = false;
  let hasDirectionMismatch = false;
  let sampleMismatchKat = '';

  const findMatchInPool = (
    pool: CompareRow[],
    itFull: string,
    itBase: string,
    itUom: string
  ): CompareRow | null =>
    pool.find(
      (r) =>
        Number(r.date) === dNum &&
        normItemFull(r.item) === itFull &&
        simplifyUOMCAR(String(r.uom || '')) === itUom
    ) ||
    pool.find(
      (r) =>
        Number(r.date) === dNum &&
        normItemBase(r.item) === itBase &&
        simplifyUOMCAR(String(r.uom || '')) === itUom
    ) ||
    pool.find((r) => {
      const rb = normItemBase(r.item);
      return (
        Number(r.date) === dNum &&
        (rb === itBase || rb.includes(itBase) || itBase.includes(rb))
      );
    }) ||
    pool.find((r) => {
      const rb = normItemBase(r.item);
      return rb === itBase || rb.includes(itBase) || itBase.includes(rb);
    }) ||
    null;

  const computedPairs = group.items.map((it, idx) => {
    currentRowNums.push(it.row);

    const itFull = normItemFull(it.item);
    const itBase = normItemBase(it.item);
    const itUom = simplifyUOMCAR(String(it.uom || ''));

    const availableOpposite = oppRelevant.filter(
      (r) => !usedOppRows.has(r.row)
    );
    const availableSameDir = oppSameDir.filter((r) => !usedOppRows.has(r.row));

    const match =
      findMatchInPool(availableOpposite, itFull, itBase, itUom) ||
      findMatchInPool(availableSameDir, itFull, itBase, itUom);

    const isSameDirMismatch = Boolean(
      match && isCurrentSender === isRowSender(match.kategori)
    );

    if (match) {
      usedOppRows.add(match.row);
      if (!matchedOppRowNums.includes(match.row)) {
        matchedOppRowNums.push(match.row);
        matchedOppRowObjs.push(match);
      }
    } else {
      hasMissingOpponentItem = true;
    }

    if (isSameDirMismatch && match) {
      hasDirectionMismatch = true;
      if (!sampleMismatchKat) sampleMismatchKat = match.kategori;
    }

    if (match && Number(match.qty) !== Number(it.qty)) {
      hasDiffQty = true;
    }

    const oppKatTag =
      isSameDirMismatch && match ? ` · ${match.kategori}` : '';

    const senderQtyText = isCurrentSender
      ? `${it.qty} ${it.uom}`
      : match
        ? `${match.qty} ${match.uom} (Tgl ${match.date}${oppKatTag})`
        : 'Belum diinput';
    const receiverQtyText = isCurrentSender
      ? match
        ? `${match.qty} ${match.uom} (Tgl ${match.date}${oppKatTag})`
        : 'Belum diinput'
      : `${it.qty} ${it.uom}`;

    const isSameQty = Boolean(match && Number(match.qty) === Number(it.qty));
    const isMatchedOk = isSameQty && !isSameDirMismatch;

    const diffSummary = !match
      ? `${opp?.name || group.store} belum input ${it.item}`
      : isSameDirMismatch
        ? !isSameQty
          ? `Salah kategori (${opp?.name || group.store} input '${match.kategori}', seharusnya '${expectedOppKat}') & QTY ${it.item} selisih: ${it.qty} vs ${match.qty}`
          : `Salah kategori: ${opp?.name || group.store} input '${match.kategori}' (seharusnya '${expectedOppKat}') pada ${it.item}`
        : !isSameQty
          ? `QTY ${it.item} selisih: Pengirim ${senderQtyText} vs Penerima ${receiverQtyText}`
          : '';

    return {
      idx,
      it,
      match,
      senderQtyText,
      receiverQtyText,
      isSameQty,
      isSameDirMismatch,
      isMatchedOk,
      diffSummary,
    };
  });

  const oppUrls: string[] = [];
  const urlSourceRows =
    matchedOppRowObjs.length > 0
      ? matchedOppRowObjs
      : oppSameStoreAndDate.filter((r) => Number(r.date) === dNum);
  for (const r of urlSourceRows) {
    if (r.imgUrl && r.imgUrl.startsWith('http') && !oppUrls.includes(r.imgUrl)) {
      oppUrls.push(r.imgUrl);
    }
  }
  const senderImgUrl = isCurrentSender ? group.imgUrl || '' : oppUrls[0] || '';
  const receiverImgUrl = isCurrentSender ? oppUrls[0] || '' : group.imgUrl || '';

  let defaultAutoComment = '';
  if (hasMissingOpponentItem) {
    defaultAutoComment = `${opp?.name || group.store} belum input Transfer di Data Analysis (Tgl ${group.date})`;
  } else if (hasDirectionMismatch && hasDiffQty) {
    defaultAutoComment = `${opp?.name || group.store} salah input '${sampleMismatchKat}' (seharusnya '${expectedOppKat}') & QTY Transfer selisih`;
  } else if (hasDirectionMismatch) {
    defaultAutoComment = `${opp?.name || group.store} salah input kategori '${sampleMismatchKat}' (seharusnya '${expectedOppKat}') pada Transfer Tgl ${group.date}`;
  } else if (hasDiffQty) {
    defaultAutoComment = `QTY Transfer antara ${senderName} dan ${receiverName} selisih`;
  } else if (!senderImgUrl || !receiverImgUrl) {
    const missingSjStore =
      !senderImgUrl && !receiverImgUrl
        ? `${senderName} & ${receiverName}`
        : !senderImgUrl
          ? senderName
          : receiverName;
    defaultAutoComment = `${missingSjStore} belum upload foto Surat Jalan`;
  }

  const effectiveBulkComment = bulkComment || defaultAutoComment;
  const hasOpp = matchedOppRowNums.length > 0;
  const autoChips = [
    `${opp?.name || group.store} belum input TITO`,
    'QTY Transfer Pengirim & Penerima selisih',
    'Foto Surat Jalan belum diupload',
    'Foto Surat Jalan buram / tidak jelas',
    'Tanggal input TITO berbeda',
  ];

  const triggerBulkUpdate = (
    status: string,
    scope: 'BOTH' | 'CURRENT' | 'OPPONENT'
  ) => {
    const commentVal =
      status === 'TO BE CONFIRM' ? effectiveBulkComment.trim() : '';
    if (status === 'TO BE CONFIRM' && !commentVal) return;

    const includeCur = scope === 'BOTH' || scope === 'CURRENT';
    const includeOpp =
      (scope === 'BOTH' || scope === 'OPPONENT') && matchedOppRowNums.length > 0;

    const targetLabel =
      includeCur && includeOpp
        ? `${currentStoreName} & ${opp?.name}`
        : includeCur
          ? currentStoreName
          : opp?.name || '';

    onRequestCompareUpdate({
      title: `Update Semua Item Transfer (${status})`,
      description: `Terapkan status ${status} pada semua item grup ini untuk ${targetLabel}?`,
      newStatus: status,
      commentVal,
      currentRows: includeCur ? currentRowNums : [],
      oppRows: includeOpp ? matchedOppRowNums : [],
      oppIndCol,
      targetLabel,
    });
  };

  return (
    <div className="fixed inset-0 z-[180] bg-[#f4f6f8] flex flex-col h-dvh">
      <div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-[#0b1220] text-white border-b border-slate-800 shrink-0">
        <div className="text-xs sm:text-sm font-bold truncate">
          {currentStoreName} ↔ {group.store} (Tgl {group.date})
        </div>
        <button
          type="button"
          onClick={onClose}
          className="min-h-[36px] px-3 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold inline-flex items-center gap-1 shrink-0"
        >
          <X className="w-3.5 h-3.5" />
          <span>Tutup</span>
        </button>
      </div>

      {!opp ? (
        <div className="flex-1 flex items-center justify-center p-6 text-center text-red-600 text-sm font-medium">
          File store lawan <b>{group.store}</b> tidak ditemukan di folder bulan
          ini.
        </div>
      ) : loadingOpp ? (
        <div className="flex-1 flex items-center justify-center p-6 text-center text-slate-600 text-sm">
          Membuka data &amp; Surat Jalan milik <b>{opp.name}</b>...
        </div>
      ) : oppError ? (
        <div className="flex-1 flex items-center justify-center p-6 text-center text-red-600 text-sm">
          {oppError}
        </div>
      ) : (
        <>
          <div className="bg-slate-200 p-1 grid grid-cols-2 gap-1 shrink-0 max-w-5xl w-full mx-auto sm:mt-2 sm:rounded-xl">
            <button
              type="button"
              onClick={() => setPageIdx(1)}
              className={`min-h-[40px] rounded-lg text-xs sm:text-sm font-semibold transition-colors ${
                pageIdx === 1
                  ? 'bg-[#0b1220] text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              1. Data Analysis
            </button>
            <button
              type="button"
              onClick={() => setPageIdx(2)}
              className={`min-h-[40px] rounded-lg text-xs sm:text-sm font-semibold transition-colors ${
                pageIdx === 2
                  ? 'bg-[#0b1220] text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              2. Surat Jalan (2 Store)
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-3 sm:px-5 py-4 max-w-5xl w-full mx-auto space-y-4">
            <div className="bg-white border border-slate-200 rounded-xl p-3 grid grid-cols-[1fr_auto_1fr] items-center gap-3">
              <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                <div className="text-[11px] font-semibold text-amber-700">
                  Store Pengirim
                </div>
                <div className="text-xs sm:text-sm font-bold text-slate-900 mt-0.5 truncate">
                  {senderName}
                </div>
              </div>
              <ArrowRight className="w-5 h-5 text-blue-600 shrink-0" />
              <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                <div className="text-[11px] font-semibold text-emerald-700">
                  Store Penerima
                </div>
                <div className="text-xs sm:text-sm font-bold text-slate-900 mt-0.5 truncate">
                  {receiverName}
                </div>
              </div>
            </div>

            {pageIdx === 1 ? (
              <div className="space-y-3">
                {computedPairs.map(
                  ({
                    idx,
                    it,
                    match,
                    senderQtyText,
                    receiverQtyText,
                    isSameQty,
                    isSameDirMismatch,
                    isMatchedOk,
                    diffSummary,
                  }) => {
                    const curSt = String(it.status || '').toUpperCase();
                    const oppSt = match
                      ? String(match.status || '').toUpperCase()
                      : '';
                    const isBothCleared =
                      (curSt === 'CLEAR' || curSt === 'ADJUST BY CC') &&
                      (!match ||
                        oppSt === 'CLEAR' ||
                        oppSt === 'ADJUST BY CC');
                    const existingNote =
                      it.comment || (match && match.comment) || '';
                    const itemNoteVal =
                      itemTbcInputs[idx] ?? (existingNote || diffSummary);
                    const itemScope =
                      itemTbcScopes[idx] || (match ? 'BOTH' : 'CURRENT');

                    const itemChips = Array.from(
                      new Set(
                        [
                          diffSummary || `QTY ${it.item} selisih`,
                          `${opp.name} belum input ${it.item}`,
                          'Foto Surat Jalan belum diupload',
                          `UOM ${it.item} tidak sesuai`,
                        ].filter(Boolean)
                      )
                    );

                    return (
                      <div
                        key={it.row}
                        className={`bg-white rounded-xl border p-4 space-y-3 ${
                          isMatchedOk
                            ? 'border-emerald-200'
                            : 'border-amber-200'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="text-sm font-bold text-slate-900">
                            {idx + 1}. {it.item}
                          </div>
                          <span
                            className={`text-xs font-semibold shrink-0 ${
                              curSt === 'ADJUST BY CC' ||
                              oppSt === 'ADJUST BY CC'
                                ? 'text-blue-700'
                                : !match
                                  ? 'text-red-700'
                                  : isSameDirMismatch
                                    ? 'text-red-700'
                                    : isSameQty
                                      ? 'text-emerald-700'
                                      : 'text-amber-700'
                            }`}
                          >
                            {curSt === 'ADJUST BY CC' ||
                            oppSt === 'ADJUST BY CC'
                              ? 'Adjust by CC'
                              : !match
                                ? 'Lawan Belum Input'
                                : isSameDirMismatch
                                  ? !isSameQty
                                    ? `Arah Salah (${match.kategori}) · QTY Selisih`
                                    : `Arah Salah (${match.kategori})`
                                  : isSameQty
                                    ? 'QTY Sesuai'
                                    : 'QTY Selisih'}
                          </span>
                        </div>

                        {isSameDirMismatch && match && (
                          <div className="rounded-lg bg-red-50 border border-red-200 px-2.5 py-1.5 text-xs font-medium text-red-800">
                            {opp.name} menginput{' '}
                            <strong>{match.kategori}</strong>, seharusnya{' '}
                            <strong>{expectedOppKat}</strong>.
                          </div>
                        )}

                        <div className="grid grid-cols-2 gap-2.5">
                          <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5">
                            <div className="text-[11px] font-medium text-slate-500">
                              Pengirim ({senderName})
                            </div>
                            <div
                              className={`font-mono-tabular text-xs sm:text-sm font-bold mt-0.5 ${
                                !isCurrentSender && !match
                                  ? 'text-red-600'
                                  : 'text-slate-900'
                              }`}
                            >
                              {senderQtyText}
                            </div>
                          </div>
                          <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5">
                            <div className="text-[11px] font-medium text-slate-500">
                              Penerima ({receiverName})
                            </div>
                            <div
                              className={`font-mono-tabular text-xs sm:text-sm font-bold mt-0.5 ${
                                isCurrentSender && !match
                                  ? 'text-red-600'
                                  : 'text-slate-900'
                              }`}
                            >
                              {receiverQtyText}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap justify-between gap-2 text-[11px] text-slate-500 pt-2 border-t border-slate-100">
                          <span>
                            {currentStoreName} (Brs {it.row}):{' '}
                            <strong className="text-slate-800">
                              {curSt || 'BELUM'}
                            </strong>
                          </span>
                          <span>
                            {opp.name}
                            {match ? ` (Brs ${match.row})` : ''}:{' '}
                            <strong className="text-slate-800">
                              {match ? oppSt || 'BELUM' : '-'}
                            </strong>
                          </span>
                        </div>

                        {existingNote && (
                          <div className="rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-xs text-amber-900">
                            Catatan Sheet: {existingNote}
                          </div>
                        )}

                        <div className="grid grid-cols-3 gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              onRequestCompareUpdate({
                                title: `Clear Item: ${it.item}`,
                                description: match
                                  ? `Tandai CLEAR pada ${it.item} di kedua store (${currentStoreName} & ${opp.name})?`
                                  : `Tandai CLEAR pada ${it.item} di ${currentStoreName}?`,
                                newStatus: 'CLEAR',
                                commentVal: '',
                                currentRows: [it.row],
                                oppRows: match ? [match.row] : [],
                                oppIndCol,
                                targetLabel: match
                                  ? `${currentStoreName} & ${opp.name}`
                                  : currentStoreName,
                              })
                            }
                            className={`min-h-[40px] px-2 py-1.5 rounded-lg text-xs font-semibold border inline-flex items-center justify-center gap-1 ${
                              (match ? isBothCleared : curSt === 'CLEAR')
                                ? 'bg-emerald-600 border-emerald-600 text-white'
                                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-emerald-50'
                            }`}
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>
                              {match ? 'Clear 2 Store' : `Clear ${currentStoreName}`}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setOpenItemTbc((prev) => ({
                                ...prev,
                                [idx]: !prev[idx],
                              }))
                            }
                            className={`min-h-[40px] px-2 py-1.5 rounded-lg text-xs font-semibold border inline-flex items-center justify-center gap-1 ${
                              curSt === 'TO BE CONFIRM' ||
                              oppSt === 'TO BE CONFIRM'
                                ? 'bg-amber-600 border-amber-600 text-white'
                                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-amber-50'
                            }`}
                          >
                            <AlertTriangle className="w-3.5 h-3.5" />
                            <span>Confirm</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onOpenCompareAdjust(
                                idx,
                                'CURRENT',
                                match,
                                diffSummary,
                                oppIndCol
                              )
                            }
                            className="min-h-[40px] px-2 py-1.5 rounded-lg text-xs font-semibold border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 inline-flex items-center justify-center gap-1"
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5" />
                            <span>Adjust</span>
                          </button>
                        </div>

                        {match && (
                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                onRequestCompareUpdate({
                                  title: `Clear ${currentStoreName}: ${it.item}`,
                                  description: `Tandai CLEAR item ${it.item} hanya pada ${currentStoreName}?`,
                                  newStatus: 'CLEAR',
                                  commentVal: '',
                                  currentRows: [it.row],
                                  oppRows: [],
                                  oppIndCol,
                                  targetLabel: currentStoreName,
                                })
                              }
                              className={`min-h-[34px] px-2 py-1 rounded-lg text-[11px] font-semibold border ${
                                curSt === 'CLEAR'
                                  ? 'bg-emerald-600 border-emerald-600 text-white'
                                  : 'bg-slate-50 border-slate-200 text-slate-700'
                              }`}
                            >
                              Clear {currentStoreName} saja
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onRequestCompareUpdate({
                                  title: `Clear ${opp.name}: ${it.item}`,
                                  description: `Tandai CLEAR item ${it.item} hanya pada ${opp.name}?`,
                                  newStatus: 'CLEAR',
                                  commentVal: '',
                                  currentRows: [],
                                  oppRows: [match.row],
                                  oppIndCol,
                                  targetLabel: opp.name,
                                })
                              }
                              className={`min-h-[34px] px-2 py-1 rounded-lg text-[11px] font-semibold border ${
                                oppSt === 'CLEAR'
                                  ? 'bg-emerald-600 border-emerald-600 text-white'
                                  : 'bg-slate-50 border-slate-200 text-slate-700'
                              }`}
                            >
                              Clear {opp.name} saja
                            </button>
                          </div>
                        )}

                        {openItemTbc[idx] && (
                          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-semibold text-amber-900">
                                To Be Confirm: {it.item}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setOpenItemTbc((p) => ({
                                    ...p,
                                    [idx]: false,
                                  }))
                                }
                                className="text-xs font-bold text-amber-900"
                              >
                                Tutup
                              </button>
                            </div>
                            <div className="flex flex-wrap gap-1">
                              {itemChips.map((c) => (
                                <button
                                  key={c}
                                  type="button"
                                  onClick={() =>
                                    setItemTbcInputs((prev) => {
                                      const cur = (
                                        prev[idx] ??
                                        (existingNote || diffSummary)
                                      ).trim();
                                      return {
                                        ...prev,
                                        [idx]: !cur
                                          ? c
                                          : cur.includes(c)
                                            ? cur
                                            : `${cur}; ${c}`,
                                      };
                                    })
                                  }
                                  className="px-2 py-1 rounded-lg bg-white border border-amber-300 text-amber-900 text-[11px] font-medium"
                                >
                                  + {c}
                                </button>
                              ))}
                            </div>
                            <div className="flex gap-2">
                              <input
                                type="text"
                                value={itemNoteVal}
                                onChange={(e) =>
                                  setItemTbcInputs((p) => ({
                                    ...p,
                                    [idx]: e.target.value,
                                  }))
                                }
                                placeholder="Tulis alasan To Be Confirm..."
                                className="flex-1 min-h-[38px] px-2.5 py-1.5 rounded-lg border border-amber-300 bg-white text-xs text-slate-900"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const note = itemNoteVal.trim();
                                  if (!note) return;
                                  const incCur =
                                    itemScope === 'BOTH' ||
                                    itemScope === 'CURRENT';
                                  const incOpp =
                                    (itemScope === 'BOTH' ||
                                      itemScope === 'OPPONENT') &&
                                    !!match;
                                  onRequestCompareUpdate({
                                    title: `To Be Confirm: ${it.item}`,
                                    description: `Simpan status TO BE CONFIRM dengan catatan "${note}"?`,
                                    newStatus: 'TO BE CONFIRM',
                                    commentVal: note,
                                    currentRows: incCur ? [it.row] : [],
                                    oppRows: incOpp && match ? [match.row] : [],
                                    oppIndCol,
                                    targetLabel:
                                      incCur && incOpp
                                        ? `${currentStoreName} & ${opp.name}`
                                        : incCur
                                          ? currentStoreName
                                          : opp.name,
                                  });
                                }}
                                className="min-h-[38px] px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-semibold"
                              >
                                Simpan
                              </button>
                            </div>
                            {match && (
                              <div className="flex flex-wrap gap-3 text-xs text-amber-900 font-medium pt-1">
                                {(
                                  [
                                    ['BOTH', 'Kedua Store'],
                                    ['CURRENT', `Hanya ${currentStoreName}`],
                                    ['OPPONENT', `Hanya ${opp.name}`],
                                  ] as const
                                ).map(([val, label]) => (
                                  <label
                                    key={val}
                                    className="inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <input
                                      type="radio"
                                      name={`scope_${idx}`}
                                      checked={itemScope === val}
                                      onChange={() =>
                                        setItemTbcScopes((p) => ({
                                          ...p,
                                          [idx]: val,
                                        }))
                                      }
                                    />
                                    <span>{label}</span>
                                  </label>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  }
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <CompareSjBox
                  label="Surat Jalan Pengirim (Transfer OUT)"
                  storeName={senderName}
                  url={senderImgUrl}
                  imgCache={imgCache}
                  onCacheImages={onCacheImages}
                />

                <CompareSjBox
                  label="Surat Jalan Penerima (Transfer IN)"
                  storeName={receiverName}
                  url={receiverImgUrl}
                  imgCache={imgCache}
                  onCacheImages={onCacheImages}
                />
              </div>
            )}
          </div>

          <div className="bg-white border-t border-slate-200 px-3 sm:px-5 py-3 shrink-0">
            <div className="max-w-5xl mx-auto space-y-2">
              {bulkTbcOpen && (
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-amber-900">
                      To Be Confirm Semua Item
                    </span>
                    <button
                      type="button"
                      onClick={() => setBulkTbcOpen(false)}
                      className="text-xs font-bold text-amber-900"
                    >
                      Tutup
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {autoChips.map((txt) => (
                      <button
                        key={txt}
                        type="button"
                        onClick={() => {
                          const cur = effectiveBulkComment.trim();
                          setBulkComment(
                            !cur ? txt : cur.includes(txt) ? cur : `${cur}; ${txt}`
                          );
                        }}
                        className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-amber-900 text-xs font-medium"
                      >
                        + {txt}
                      </button>
                    ))}
                  </div>
                  <textarea
                    rows={2}
                    value={effectiveBulkComment}
                    onChange={(e) => setBulkComment(e.target.value)}
                    placeholder="Pilih auto-comment atau ketik alasan..."
                    className="w-full px-3 py-2 rounded-lg border border-amber-300 bg-white text-xs sm:text-sm"
                  />
                  {hasOpp && (
                    <div className="flex flex-wrap gap-3 text-xs text-amber-900 font-medium">
                      {(
                        [
                          ['CURRENT', `Hanya ${currentStoreName}`],
                          ['OPPONENT', `Hanya ${opp.name}`],
                          ['BOTH', 'Kedua Store'],
                        ] as const
                      ).map(([val, label]) => (
                        <label
                          key={val}
                          className="inline-flex items-center gap-1 cursor-pointer"
                        >
                          <input
                            type="radio"
                            name="bulkScope"
                            checked={bulkScope === val}
                            onChange={() => setBulkScope(val)}
                          />
                          <span>{label}</span>
                        </label>
                      ))}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => triggerBulkUpdate('TO BE CONFIRM', bulkScope)}
                    className="w-full min-h-[40px] rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs sm:text-sm font-semibold"
                  >
                    Simpan TO BE CONFIRM Semua
                  </button>
                </div>
              )}

              {hasOpp && (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => triggerBulkUpdate('CLEAR', 'CURRENT')}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-500 text-emerald-800 text-xs font-semibold truncate"
                  >
                    CLEAR Semua ({currentStoreName})
                  </button>
                  <button
                    type="button"
                    onClick={() => triggerBulkUpdate('CLEAR', 'OPPONENT')}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-500 text-emerald-800 text-xs font-semibold truncate"
                  >
                    CLEAR Semua ({opp.name})
                  </button>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setBulkTbcOpen((b) => !b)}
                  className="min-h-[44px] px-3 py-2 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs sm:text-sm font-semibold"
                >
                  Confirm Semua
                </button>
                <button
                  type="button"
                  onClick={() =>
                    triggerBulkUpdate('CLEAR', hasOpp ? 'BOTH' : 'CURRENT')
                  }
                  className="min-h-[44px] px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold"
                >
                  {hasOpp
                    ? 'CLEAR (Semua Item · 2 Store)'
                    : `CLEAR (${currentStoreName})`}
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
