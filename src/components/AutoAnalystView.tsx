import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardCopy,
  FileSearch,
  ImagePlus,
  Loader2,
  MessageCircle,
  ScanText,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  buildAnalystReconciliation,
  collectAnalystItemOptions,
  extractScreenshotHints,
  runAutoStoreAnalysis,
} from '../services/analystService';
import type {
  AiAnalystResult,
  AnalystReconciliationSnapshot,
  DailySoTabData,
  MatrixTabData,
  ParsedSheetTab,
} from '../types/mcu';
import { SearchableCombobox } from './SearchableCombobox';

interface AutoAnalystViewProps {
  isActive: boolean;
  spreadsheetId: string;
  storeName: string;
  storeRegion: string;
  year: string;
  month: number;
  isGoogleSheet: boolean;
  token: string | null;
  intito: ParsedSheetTab;
  waste: ParsedSheetTab;
  processTab: ParsedSheetTab;
  dailySo: DailySoTabData;
  penyusutan: MatrixTabData;
  variance: MatrixTabData;
  onAuthError: (err: unknown) => boolean;
}

const MAX_IMAGE_DIM = 1600;

async function compressImageFile(file: File): Promise<{
  base64: string;
  mimeType: string;
  previewUrl: string;
}> {
  const mimeType =
    file.type === 'image/png' || file.type === 'image/webp'
      ? file.type
      : 'image/jpeg';

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const img = new Image();
      img.onerror = () => {
        // Fallback directly if image decode fails
        const commaIdx = dataUrl.indexOf('base64,');
        resolve({
          base64: commaIdx > -1 ? dataUrl.slice(commaIdx + 7) : '',
          mimeType,
          previewUrl: dataUrl,
        });
      };
      img.onload = () => {
        let w = img.width;
        let h = img.height;
        if (w > MAX_IMAGE_DIM || h > MAX_IMAGE_DIM) {
          const scale = Math.min(MAX_IMAGE_DIM / w, MAX_IMAGE_DIM / h);
          w = Math.round(w * scale);
          h = Math.round(h * scale);
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          const commaIdx = dataUrl.indexOf('base64,');
          resolve({
            base64: commaIdx > -1 ? dataUrl.slice(commaIdx + 7) : '',
            mimeType,
            previewUrl: dataUrl,
          });
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const outMime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
        const outUrl = canvas.toDataURL(
          outMime,
          outMime === 'image/jpeg' ? 0.85 : undefined
        );
        const commaIdx = outUrl.indexOf('base64,');
        resolve({
          base64: commaIdx > -1 ? outUrl.slice(commaIdx + 7) : '',
          mimeType: outMime,
          previewUrl: outUrl,
        });
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

function fmtNum(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '-';
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, '');
}

export function AutoAnalystView({
  isActive,
  spreadsheetId,
  storeName,
  storeRegion,
  year,
  month,
  isGoogleSheet,
  token,
  intito,
  waste,
  processTab,
  dailySo,
  penyusutan,
  variance,
  onAuthError,
}: AutoAnalystViewProps) {
  const daysInMonth = useMemo(() => {
    const y = Number(year) || new Date().getFullYear();
    const m = Number(month) || new Date().getMonth() + 1;
    return new Date(y, m, 0).getDate();
  }, [year, month]);

  const itemOptions = useMemo(
    () => collectAnalystItemOptions(variance, penyusutan, dailySo),
    [variance, penyusutan, dailySo]
  );

  const defaultDay = useMemo(() => {
    const anomDays = variance.anomalies.map((a) => a.date);
    if (anomDays.length > 0) return Math.max(...anomDays);
    if (variance.availableDays.length > 0) {
      return variance.availableDays[variance.availableDays.length - 1];
    }
    return Math.min(new Date().getDate(), daysInMonth);
  }, [variance.anomalies, variance.availableDays, daysInMonth]);

  const [selectedItem, setSelectedItem] = useState('');
  const [selectedDay, setSelectedDay] = useState<number>(defaultDay);
  const [question, setQuestion] = useState('');

  const [ssPreviewUrl, setSsPreviewUrl] = useState<string | null>(null);
  const [ssBase64, setSsBase64] = useState('');
  const [ssMimeType, setSsMimeType] = useState('');
  const [ssName, setSsName] = useState('');
  const [extractingSs, setExtractingSs] = useState(false);
  const [ssHintNote, setSsHintNote] = useState<string | null>(null);

  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeStage, setAnalyzeStage] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reconciliation, setReconciliation] =
    useState<AnalystReconciliationSnapshot | null>(null);
  const [aiResult, setAiResult] = useState<AiAnalystResult | null>(null);
  const [waDraft, setWaDraft] = useState('');
  const [copiedWa, setCopiedWa] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const lastSpreadsheetIdRef = useRef(spreadsheetId);
  const defaultDayRef = useRef(defaultDay);
  defaultDayRef.current = defaultDay;

  // Reset only when switching to a different store spreadsheet
  useEffect(() => {
    if (lastSpreadsheetIdRef.current === spreadsheetId) return;
    lastSpreadsheetIdRef.current = spreadsheetId;
    setSelectedDay(defaultDayRef.current);
    setSelectedItem('');
    setQuestion('');
    setSsPreviewUrl(null);
    setSsBase64('');
    setSsMimeType('');
    setSsName('');
    if (fileInputRef.current) fileInputRef.current.value = '';
    setReconciliation(null);
    setAiResult(null);
    setWaDraft('');
    setErrorMsg(null);
    setSsHintNote(null);
  }, [spreadsheetId]);

  const handleImageFile = useCallback(async (file: File) => {
    if (!/^image\/(png|jpeg|webp)$/i.test(file.type)) {
      setErrorMsg('Format screenshot harus PNG, JPG, atau WEBP.');
      return;
    }
    setErrorMsg(null);
    setSsHintNote(null);
    try {
      const compressed = await compressImageFile(file);
      if (!compressed.base64) {
        setErrorMsg('Gagal memproses gambar screenshot.');
        return;
      }
      setSsBase64(compressed.base64);
      setSsMimeType(compressed.mimeType);
      setSsPreviewUrl(compressed.previewUrl);
      setSsName(file.name || 'screenshot-wa.png');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal membaca screenshot.'
      );
    }
  }, []);

  // Support Ctrl+V paste screenshot anywhere inside this tab when active
  useEffect(() => {
    if (!isActive) return;
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) {
            e.preventDefault();
            handleImageFile(f);
            break;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [isActive, handleImageFile]);

  const clearScreenshot = () => {
    setSsPreviewUrl(null);
    setSsBase64('');
    setSsMimeType('');
    setSsName('');
    setSsHintNote(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleExtractScreenshot = async () => {
    if (!ssBase64 || !ssMimeType) return;
    setExtractingSs(true);
    setErrorMsg(null);
    setSsHintNote(null);
    try {
      const res = await extractScreenshotHints({
        screenshotBase64: ssBase64,
        screenshotMimeType: ssMimeType,
        availableItems: itemOptions,
      });
      if (!res.success || !res.hints) {
        setErrorMsg(res.error || 'Gagal membaca screenshot.');
        return;
      }
      const h = res.hints;
      const notes: string[] = [];
      if (h.matchedItem && itemOptions.includes(h.matchedItem)) {
        setSelectedItem(h.matchedItem);
        notes.push(`Item: ${h.matchedItem}`);
      } else if (h.itemMentioned) {
        const fuzzy = itemOptions.find((opt) =>
          opt.toLowerCase().includes(h.itemMentioned!.toLowerCase())
        );
        if (fuzzy) {
          setSelectedItem(fuzzy);
          notes.push(`Item: ${fuzzy}`);
        } else {
          notes.push(`Item terbaca: ${h.itemMentioned} (silakan pilih manual)`);
        }
      }
      if (h.day && h.day >= 1 && h.day <= daysInMonth) {
        setSelectedDay(h.day);
        notes.push(`Tgl: ${h.day}`);
      }
      const qParts = [
        h.complaintSummary?.trim(),
        h.calculatorText ? `Hitungan kalkulator SK: ${h.calculatorText}` : '',
      ].filter(Boolean);
      if (qParts.length > 0) {
        setQuestion(qParts.join('\n'));
      }
      if (h.storeMentioned) {
        notes.push(`Store di WA: ${h.storeMentioned}`);
      }
      setSsHintNote(
        notes.length > 0
          ? `Terbaca dari screenshot — ${notes.join(' · ')}`
          : 'Screenshot terbaca, silakan periksa kembali Item & Tanggal.'
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal membaca screenshot.'
      );
    } finally {
      setExtractingSs(false);
    }
  };

  const handleAnalyze = async () => {
    if (!selectedItem.trim()) {
      setErrorMsg('Pilih item terlebih dahulu sebelum menjalankan analisa.');
      return;
    }
    if (!token) {
      setErrorMsg('Sesi Google Workspace belum siap. Silakan masuk ulang.');
      return;
    }

    setAnalyzing(true);
    setErrorMsg(null);
    setAiResult(null);
    setWaDraft('');
    setAnalyzeStage('Membaca rumus live & merekonsiliasi data sheet...');

    try {
      const recon = await buildAnalystReconciliation({
        spreadsheetId,
        isGoogleSheet,
        token,
        storeName,
        itemName: selectedItem.trim(),
        day: selectedDay,
        intito,
        waste,
        processTab,
        dailySo,
        penyusutan,
        variance,
      });
      setReconciliation(recon);

      setAnalyzeStage('Menganalisa akar masalah & menyusun draf balasan WA...');
      const aiRes = await runAutoStoreAnalysis({
        storeName,
        itemName: recon.itemName,
        day: selectedDay,
        year,
        month,
        question: question.trim(),
        screenshotBase64: ssBase64 || undefined,
        screenshotMimeType: ssMimeType || undefined,
        reconciliation: recon,
      });

      if (!aiRes.success || !aiRes.result) {
        setErrorMsg(aiRes.error || 'Gagal menjalankan analisa AI.');
        return;
      }

      setAiResult(aiRes.result);
      setWaDraft(aiRes.result.whatsappDraft || '');
    } catch (err) {
      if (!onAuthError(err)) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Terjadi kesalahan saat menganalisa data.'
        );
      }
    } finally {
      setAnalyzing(false);
      setAnalyzeStage('');
    }
  };

  const handleCopyWa = async () => {
    if (!waDraft.trim()) return;
    try {
      await navigator.clipboard.writeText(waDraft);
      setCopiedWa(true);
      setTimeout(() => setCopiedWa(false), 2000);
    } catch {
      setErrorMsg('Tidak bisa menyalin otomatis. Silakan blok teks & copy.');
    }
  };

  return (
    <div className="space-y-4">
      {/* INPUT PANEL */}
      <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-slate-100">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-700">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Auto Store Analyst Problem</span>
            </div>
            <h3 className="text-sm sm:text-base font-bold text-slate-900 mt-0.5">
              Diagnosa Selisih &amp; Cek Rumus Store Keeper
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Mencocokkan angka lintas tab (Daily SO, In/TITO, Process, Waste),
              membaca rumus asli <strong>Variance - Usage</strong> &amp;{' '}
              <strong>Penyusutan</strong>, lalu menyiapkan draf balasan WA.
            </p>
          </div>
          <div className="text-[11px] font-semibold text-slate-600 bg-slate-100 px-2.5 py-1 rounded-lg shrink-0">
            {storeName}
            {storeRegion ? ` · ${storeRegion}` : ''}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left column: Item, Day, Question */}
          <div className="lg:col-span-7 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-8">
                <label
                  htmlFor="analystItem"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Pilih Item
                </label>
                <SearchableCombobox
                  id="analystItem"
                  value={selectedItem}
                  onChange={setSelectedItem}
                  options={itemOptions}
                  placeholder="Ketik nama item (mis. Jambu, Alpukat)..."
                  ariaLabel="Pilih item untuk analisa"
                />
              </div>
              <div className="sm:col-span-4">
                <label
                  htmlFor="analystDay"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Tanggal
                </label>
                <select
                  id="analystDay"
                  value={selectedDay}
                  onChange={(e) => setSelectedDay(Number(e.target.value))}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-900 outline-none focus:border-blue-500"
                >
                  {Array.from({ length: daysInMonth }, (_, idx) => idx + 1).map(
                    (d) => (
                      <option key={d} value={d}>
                        Tgl {d}
                      </option>
                    )
                  )}
                </select>
              </div>
            </div>

            <div>
              <label
                htmlFor="analystQuestion"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                Keluhan / Hitungan Store Keeper (Opsional)
              </label>
              <textarea
                id="analystQuestion"
                rows={4}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Contoh: SK bilang Jambu tgl 21 masih minus 8 kg padahal stok kemarin + stok baru - proses = 159,3..."
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm text-slate-800 outline-none focus:border-blue-500 resize-y"
              />
            </div>
          </div>

          {/* Right column: Upload Screenshot WA */}
          <div className="lg:col-span-5 flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-700">
                Screenshot WA Store Keeper (Opsional)
              </label>
              <span className="text-[11px] text-slate-400">
                Bisa tempel Ctrl+V
              </span>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleImageFile(f);
              }}
            />

            {ssPreviewUrl ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 space-y-2">
                <div className="flex items-start gap-2.5">
                  <img
                    src={ssPreviewUrl}
                    alt="Preview screenshot WA"
                    className="w-20 h-24 object-cover rounded-lg border border-slate-200 bg-white shrink-0"
                  />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="text-xs font-semibold text-slate-800 truncate">
                      {ssName}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={handleExtractScreenshot}
                        disabled={extractingSs || analyzing}
                        className="min-h-[34px] px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-700 text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-60"
                      >
                        {extractingSs ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <ScanText className="w-3.5 h-3.5" />
                        )}
                        <span>Baca Otomatis</span>
                      </button>
                      <button
                        type="button"
                        onClick={clearScreenshot}
                        disabled={extractingSs || analyzing}
                        className="min-h-[34px] px-2.5 py-1 rounded-lg bg-white hover:bg-red-50 border border-slate-200 hover:border-red-200 text-slate-600 hover:text-red-700 text-xs font-semibold inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Hapus</span>
                      </button>
                    </div>
                    {ssHintNote && (
                      <div className="text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md px-2 py-1 leading-snug">
                        {ssHintNote}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex-1 min-h-[126px] rounded-xl border-2 border-dashed border-slate-300 hover:border-blue-400 bg-slate-50 hover:bg-blue-50/40 transition-colors p-4 flex flex-col items-center justify-center gap-1.5 text-center"
              >
                <ImagePlus className="w-6 h-6 text-slate-400" />
                <span className="text-xs font-semibold text-slate-700">
                  Klik untuk unggah screenshot WA
                </span>
                <span className="text-[11px] text-slate-500">
                  PNG, JPG, atau WEBP (bisa langsung Ctrl+V)
                </span>
              </button>
            )}
          </div>
        </div>

        {errorMsg && (
          <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-800 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="text-xs text-slate-500">
            {analyzing ? (
              <span className="inline-flex items-center gap-1.5 text-blue-700 font-medium">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                {analyzeStage || 'Memproses analisa...'}
              </span>
            ) : (
              <span>
                Tip: Klik <strong>Baca Otomatis</strong> setelah unggah SS WA
                untuk mengisi Item &amp; Tanggal.
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={handleAnalyze}
            disabled={analyzing || extractingSs}
            className="min-h-[42px] px-5 py-2 rounded-xl bg-[#0b1220] hover:bg-slate-800 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 shrink-0"
          >
            {analyzing ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Sparkles className="w-4 h-4" />
            )}
            <span>Analisa Masalah &amp; Cek Rumus</span>
          </button>
        </div>
      </section>

      {/* AI ANALYSIS RESULT */}
      {aiResult && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <section className="lg:col-span-7 bg-white border border-blue-200 rounded-2xl p-4 sm:p-5 shadow-xs space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-slate-100">
              <div className="space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-blue-700">
                  Hasil Analisa AI
                </div>
                <h4 className="text-sm sm:text-base font-bold text-slate-900">
                  {aiResult.rootCauseTitle}
                </h4>
              </div>
              <span
                className={`text-[11px] font-bold px-2.5 py-1 rounded-lg border shrink-0 ${
                  aiResult.confidence === 'Tinggi'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : aiResult.confidence === 'Sedang'
                      ? 'bg-amber-50 border-amber-200 text-amber-800'
                      : 'bg-slate-100 border-slate-200 text-slate-700'
                }`}
              >
                Keyakinan: {aiResult.confidence}
              </span>
            </div>

            <p className="text-xs sm:text-sm text-slate-700 leading-relaxed">
              {aiResult.summary}
            </p>

            {aiResult.skCalculationComparison && (
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-1">
                <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Perbandingan Hitungan SK vs Data Analysis
                </div>
                <p className="text-xs text-slate-800 leading-relaxed whitespace-pre-wrap">
                  {aiResult.skCalculationComparison}
                </p>
              </div>
            )}

            {aiResult.formulaDiagnosis && (
              <div className="rounded-xl bg-blue-50/60 border border-blue-200 p-3 space-y-1">
                <div className="text-[11px] font-bold uppercase tracking-wide text-blue-800">
                  Diagnosis Rumus Sheet
                </div>
                <p className="text-xs text-slate-800 leading-relaxed whitespace-pre-wrap">
                  {aiResult.formulaDiagnosis}
                </p>
              </div>
            )}

            {aiResult.keyFindings.length > 0 && (
              <div className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Temuan Kunci
                </div>
                <div className="space-y-1.5">
                  {aiResult.keyFindings.map((f, idx) => (
                    <div
                      key={idx}
                      className={`rounded-xl border px-3 py-2 text-xs flex items-start gap-2 ${
                        f.severity === 'error'
                          ? 'bg-red-50 border-red-200 text-red-900'
                          : f.severity === 'warning'
                            ? 'bg-amber-50 border-amber-200 text-amber-900'
                            : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      }`}
                    >
                      {f.severity === 'error' ? (
                        <XCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                      ) : f.severity === 'warning' ? (
                        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      ) : (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <div className="font-bold">{f.title}</div>
                        <div className="leading-snug mt-0.5">{f.detail}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {aiResult.recommendedActions.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Langkah Tindak Lanjut CC
                </div>
                <ul className="space-y-1 text-xs text-slate-700 list-disc pl-5">
                  {aiResult.recommendedActions.map((act, idx) => (
                    <li key={idx} className="leading-snug">
                      {act}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          {/* Draft WhatsApp Reply */}
          <section className="lg:col-span-5 bg-white border border-emerald-200 rounded-2xl p-4 sm:p-5 shadow-xs space-y-3">
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
              <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-800">
                <MessageCircle className="w-4 h-4 text-emerald-600" />
                <span>Draf Balasan WhatsApp</span>
              </div>
              <button
                type="button"
                onClick={handleCopyWa}
                className="min-h-[34px] px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                {copiedWa ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>Tersalin</span>
                  </>
                ) : (
                  <>
                    <ClipboardCopy className="w-3.5 h-3.5" />
                    <span>Salin Draf WA</span>
                  </>
                )}
              </button>
            </div>
            <textarea
              rows={9}
              value={waDraft}
              onChange={(e) => setWaDraft(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl border border-emerald-200 bg-emerald-50/40 text-xs sm:text-sm text-slate-800 leading-relaxed outline-none focus:border-emerald-500 resize-y"
            />
            <div className="text-[11px] text-slate-500">
              Kamu bisa mengedit teks di atas sebelum menyalin &amp; mengirim ke
              Store Keeper.
            </div>
          </section>
        </div>
      )}

      {/* DETERMINISTIC RECONCILIATION & LIVE FORMULA AUDIT */}
      {reconciliation && (
        <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <FileSearch className="w-4 h-4 text-slate-600" />
              <span>
                Rekonsiliasi Pasti &amp; Audit Rumus Live ·{' '}
                {reconciliation.itemName} (Tgl {reconciliation.day})
              </span>
            </div>
            {reconciliation.formulaLoaded ? (
              <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
                Rumus Google Sheets Terbaca
              </span>
            ) : (
              <span className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md">
                {reconciliation.formulaError || 'Rumus belum terbaca'}
              </span>
            )}
          </div>

          {/* Equation Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 font-mono-tabular">
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5">
              <div className="text-[10px] font-semibold text-slate-500">
                Stok H-1 (Tgl {reconciliation.prevDay || '-'})
              </div>
              <div className="text-sm font-bold text-slate-900 mt-0.5">
                {reconciliation.dailySoPrev.found
                  ? fmtNum(reconciliation.dailySoPrev.utuh)
                  : '-'}
              </div>
              <div className="text-[10px] text-slate-400">
                Ptg: {fmtNum(reconciliation.dailySoPrev.potong)}
              </div>
            </div>
            <div className="rounded-xl bg-emerald-50/60 border border-emerald-200 p-2.5">
              <div className="text-[10px] font-semibold text-emerald-700">
                + IN
              </div>
              <div className="text-sm font-bold text-emerald-900 mt-0.5">
                {fmtNum(reconciliation.totals.inQty)}
              </div>
            </div>
            <div className="rounded-xl bg-emerald-50/60 border border-emerald-200 p-2.5">
              <div className="text-[10px] font-semibold text-emerald-700">
                + Transfer IN
              </div>
              <div className="text-sm font-bold text-emerald-900 mt-0.5">
                {fmtNum(reconciliation.totals.transferInQty)}
              </div>
            </div>
            <div className="rounded-xl bg-red-50/50 border border-red-200 p-2.5">
              <div className="text-[10px] font-semibold text-red-700">
                − Transfer OUT
              </div>
              <div className="text-sm font-bold text-red-900 mt-0.5">
                {fmtNum(reconciliation.totals.transferOutQty)}
              </div>
            </div>
            <div className="rounded-xl bg-red-50/50 border border-red-200 p-2.5">
              <div className="text-[10px] font-semibold text-red-700">
                − Process
              </div>
              <div className="text-sm font-bold text-red-900 mt-0.5">
                {fmtNum(reconciliation.totals.processQty)}
              </div>
            </div>
            <div className="rounded-xl bg-red-50/50 border border-red-200 p-2.5">
              <div className="text-[10px] font-semibold text-red-700">
                − Waste/Retur
              </div>
              <div className="text-sm font-bold text-red-900 mt-0.5">
                {fmtNum(
                  reconciliation.totals.wasteSortirQty +
                    reconciliation.totals.wasteReturQty
                )}
              </div>
              {reconciliation.totals.wasteOtherQty > 0 && (
                <div className="text-[10px] text-amber-700 font-semibold">
                  +{fmtNum(reconciliation.totals.wasteOtherQty)} luar rumus
                </div>
              )}
            </div>
            <div className="rounded-xl bg-blue-50 border border-blue-200 p-2.5">
              <div className="text-[10px] font-semibold text-blue-700">
                Sys Hitung / Sheet
              </div>
              <div className="text-sm font-bold text-blue-900 mt-0.5">
                {fmtNum(reconciliation.totals.computedSys)} /{' '}
                {reconciliation.varianceSummary.found
                  ? fmtNum(reconciliation.varianceSummary.sys)
                  : '-'}
              </div>
            </div>
            <div
              className={`rounded-xl border p-2.5 ${
                reconciliation.varianceSummary.qty < 0
                  ? 'bg-red-50 border-red-300 text-red-900'
                  : 'bg-slate-50 border-slate-200 text-slate-900'
              }`}
            >
              <div className="text-[10px] font-semibold">
                Act / Selisih
              </div>
              <div className="text-sm font-bold mt-0.5">
                {reconciliation.varianceSummary.found
                  ? `${fmtNum(reconciliation.varianceSummary.act)} (${fmtNum(reconciliation.varianceSummary.qty)})`
                  : '-'}
              </div>
              {reconciliation.varianceSummary.pct !== null && (
                <div className="text-[10px]">
                  {reconciliation.varianceSummary.pct.toFixed(2)}%
                </div>
              )}
            </div>
          </div>

          {/* Penyusutan Summary Strip */}
          {reconciliation.penyusutanSummary.found && (
            <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="font-semibold text-slate-800">
                Tab Penyusutan (Brs {reconciliation.penyusutanSummary.row}):
              </div>
              <div className="font-mono-tabular text-slate-700 flex flex-wrap gap-3">
                <span>
                  Sys: <strong>{fmtNum(reconciliation.penyusutanSummary.sys)}</strong>
                </span>
                <span>
                  Act: <strong>{fmtNum(reconciliation.penyusutanSummary.act)}</strong>
                </span>
                <span>
                  Selisih:{' '}
                  <strong>{fmtNum(reconciliation.penyusutanSummary.qty)}</strong>
                </span>
                <span>
                  %:{' '}
                  <strong>
                    {reconciliation.penyusutanSummary.pct !== null
                      ? `${reconciliation.penyusutanSummary.pct.toFixed(2)}%`
                      : '-'}
                  </strong>
                </span>
              </div>
            </div>
          )}

          {/* Automated Formula Findings */}
          {reconciliation.formulaFindings.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                Hasil Audit Rumus Otomatis
              </div>
              {reconciliation.formulaFindings.map((ff, idx) => (
                <div
                  key={idx}
                  className={`rounded-xl border px-3 py-2 text-xs flex items-start gap-2 ${
                    ff.severity === 'error'
                      ? 'bg-red-50 border-red-200 text-red-900'
                      : 'bg-amber-50 border-amber-200 text-amber-900'
                  }`}
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold">
                      [{ff.sheet}] {ff.title}
                    </div>
                    <div className="mt-0.5 leading-snug">{ff.detail}</div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Live Formulas Viewer */}
          {(reconciliation.varianceFormulas.length > 0 ||
            reconciliation.penyusutanFormulas.length > 0) && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {reconciliation.varianceFormulas.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                  <div className="text-xs font-bold text-slate-800">
                    Rumus Live — Variance - Usage (Tgl {reconciliation.day})
                  </div>
                  <div className="space-y-1.5">
                    {reconciliation.varianceFormulas.slice(0, 4).map((sn) => (
                      <div
                        key={sn.a1}
                        className="rounded-lg bg-white border border-slate-200 px-2.5 py-2 text-[11px]"
                      >
                        <div className="flex items-center justify-between gap-2 font-semibold text-slate-700">
                          <span>
                            {sn.label} ({sn.a1})
                          </span>
                          <span className="font-mono-tabular text-blue-700">
                            Hasil: {sn.displayValue || '-'}
                          </span>
                        </div>
                        <div className="mt-1 font-mono text-[10px] text-slate-600 break-all leading-relaxed">
                          {sn.formula || '(kosong)'}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {reconciliation.penyusutanFormulas.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                  <div className="text-xs font-bold text-slate-800">
                    Rumus Live — Penyusutan (Tgl {reconciliation.day})
                  </div>
                  <div className="space-y-1.5">
                    {reconciliation.penyusutanFormulas.slice(0, 4).map((sn) => (
                      <div
                        key={sn.a1}
                        className="rounded-lg bg-white border border-slate-200 px-2.5 py-2 text-[11px]"
                      >
                        <div className="flex items-center justify-between gap-2 font-semibold text-slate-700">
                          <span>
                            {sn.label} ({sn.a1})
                          </span>
                          <span className="font-mono-tabular text-blue-700">
                            Hasil: {sn.displayValue || '-'}
                          </span>
                        </div>
                        <div className="mt-1 font-mono text-[10px] text-slate-600 break-all leading-relaxed">
                          {sn.formula || '(kosong)'}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Transactions Table */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-slate-800">
                Baris Transaksi Terkait (Tgl {reconciliation.day})
              </span>
              <span className="text-slate-500 font-mono-tabular">
                {reconciliation.transactions.length} baris ·{' '}
                {reconciliation.totals.unmatchedCount} tidak ketarik SUMIFS
              </span>
            </div>

            {reconciliation.transactions.length === 0 ? (
              <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-3 text-xs text-slate-500">
                Tidak ada input transaksi untuk{' '}
                <strong>{reconciliation.itemName}</strong> pada Tgl{' '}
                {reconciliation.day} di In/TITO, Process, maupun Waste.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Sheet</th>
                      <th className="px-3 py-2 font-semibold">Brs</th>
                      <th className="px-3 py-2 font-semibold">Kategori</th>
                      <th className="px-3 py-2 font-semibold">Item</th>
                      <th className="px-3 py-2 font-semibold text-right">Qty</th>
                      <th className="px-3 py-2 font-semibold">Status Rumus</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reconciliation.transactions.map((tr) => (
                      <tr
                        key={`${tr.sheet}-${tr.row}`}
                        className={
                          tr.matchedByFormula ? 'bg-white' : 'bg-amber-50/50'
                        }
                      >
                        <td className="px-3 py-2 whitespace-nowrap font-medium text-slate-700">
                          {tr.sheet}
                        </td>
                        <td className="px-3 py-2 font-mono-tabular text-slate-500">
                          {tr.row}
                        </td>
                        <td className="px-3 py-2 text-slate-700">
                          {tr.kategori}
                        </td>
                        <td className="px-3 py-2 font-medium text-slate-900">
                          {tr.item}
                        </td>
                        <td className="px-3 py-2 font-mono-tabular text-right font-semibold text-slate-900 whitespace-nowrap">
                          {tr.qtyRaw} {tr.uom}
                        </td>
                        <td className="px-3 py-2">
                          {tr.matchedByFormula ? (
                            <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                              <span>Ketarik</span>
                            </span>
                          ) : (
                            <div className="space-y-0.5">
                              <span className="inline-flex items-center gap-1 text-red-700 font-semibold">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                <span>Tidak Ketarik</span>
                              </span>
                              {tr.mismatchReason && (
                                <div className="text-[11px] text-amber-900 leading-snug">
                                  {tr.mismatchReason}
                                </div>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
