import 'dotenv/config';
import { GoogleGenAI } from '@google/genai';
import express from 'express';
import type { Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const ALLOWED_IMGUR_HOSTS = new Set([
  'imgur.com',
  'www.imgur.com',
  'i.imgur.com',
  'm.imgur.com',
]);
const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const ANALYST_MODEL = 'gemini-helium';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

function formatGeminiErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Unknown error');
  if (/403|PERMISSION_DENIED|API_KEY_INVALID|API key not valid/i.test(raw)) {
    return 'API key Gemini belum aktif atau tidak valid. Silakan periksa di Settings > Secrets.';
  }
  if (/429|RESOURCE_EXHAUSTED/i.test(raw)) {
    return 'Kuota Gemini API sedang penuh (429). Tunggu sebentar lalu coba lagi atau cek tier API key di Settings > Secrets.';
  }
  return `Gagal menjalankan Analisa AI: ${raw}`;
}

function sanitizeBase64(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  const commaIdx = trimmed.indexOf('base64,');
  return commaIdx > -1 ? trimmed.slice(commaIdx + 7).trim() : trimmed;
}

async function resolveImgurPreviewServer(rawUrl: string): Promise<{
  success: boolean;
  images?: string[];
  error?: string;
}> {
  try {
    const cleanUrl = String(rawUrl || '').trim();
    if (!cleanUrl) {
      return { success: false, error: 'Link kosong.' };
    }

    let parsed: URL;
    try {
      parsed = new URL(cleanUrl);
    } catch {
      return { success: false, error: 'Format URL Imgur tidak valid.' };
    }

    if (
      (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
      !ALLOWED_IMGUR_HOSTS.has(parsed.hostname.toLowerCase())
    ) {
      return { success: false, error: 'Hanya link domain Imgur yang didukung.' };
    }

    if (parsed.hostname.toLowerCase() === 'i.imgur.com') {
      return { success: true, images: [cleanUrl.replace(/^http:/i, 'https:')] };
    }

    const images: string[] = [];
    const seen = new Set<string>();
    const addImg = (u?: string) => {
      const cleaned = String(u || '').trim();
      if (!cleaned) return;
      const normalized = cleaned.split('?')[0].trim().replace(/^http:/i, 'https:');
      if (!/^https?:\/\//i.test(normalized)) return;
      if (!seen.has(normalized)) {
        seen.add(normalized);
        images.push(normalized);
      }
    };

    const albumMatch = cleanUrl.match(/imgur\.com\/(?:a|gallery)\/([a-zA-Z0-9]+)/i);
    if (albumMatch?.[1]) {
      const albumId = albumMatch[1];
      const apiEndpoints = [
        `https://api.imgur.com/post/v1/albums/${albumId}?client_id=546c25a59c58ad7&include=media`,
        `https://imgur.com/ajaxalbums/getimages/${albumId}/hit.json?all=true`,
      ];

      for (const endpoint of apiEndpoints) {
        if (images.length > 0) break;
        try {
          const apiRes = await fetch(endpoint, {
            headers: { 'User-Agent': 'Mozilla/5.0' },
          });
          if (apiRes.ok) {
            const json = (await apiRes.json()) as {
              media?: Array<{ url?: string }>;
              data?: {
                image?: {
                  images?: Array<{ hash?: string; ext?: string }>;
                };
              };
            };
            if (Array.isArray(json?.media)) {
              for (const m of json.media) {
                if (m?.url) addImg(m.url);
              }
            } else if (Array.isArray(json?.data?.image?.images)) {
              for (const im of json.data.image.images) {
                if (im?.hash && im?.ext) {
                  addImg(`https://i.imgur.com/${im.hash}${im.ext}`);
                }
              }
            }
          }
        } catch {
          // Try next endpoint
        }
      }
    }

    if (images.length === 0) {
      const htmlRes = await fetch(cleanUrl, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
      });
      const html = await htmlRes.text();

      const regex = /"hash"\s*:\s*"([a-zA-Z0-9]{5,10})"[^}]*?"ext"\s*:\s*"(\.(?:jpg|jpeg|png|webp))"/gi;
      let match: RegExpExecArray | null;
      while ((match = regex.exec(html)) !== null) {
        addImg(`https://i.imgur.com/${match[1]}${match[2]}`);
      }

      if (images.length === 0) {
        const ogMatch = html.match(
          /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i
        );
        if (ogMatch?.[1]) addImg(ogMatch[1]);
      }
    }

    if (images.length === 0) {
      return {
        success: false,
        error: "Gambar tidak dapat diekstrak otomatis. Gunakan tombol 'Buka Imgur'.",
      };
    }

    return { success: true, images };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return { success: false, error: `Gagal memuat preview Imgur: ${message}` };
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '12mb' }));

  app.post('/api/imgur/resolve', async (req: Request, res: Response) => {
    const url = typeof req.body?.url === 'string' ? req.body.url : '';
    const result = await resolveImgurPreviewServer(url);
    res.json(result);
  });

  app.post(
    '/api/analyst/extract-screenshot',
    async (req: Request, res: Response) => {
      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({
          success: false,
          error:
            'GEMINI_API_KEY belum tersedia di server. Silakan periksa konfigurasi di Settings > Secrets.',
        });
        return;
      }

      const mimeRaw =
        typeof req.body?.screenshotMimeType === 'string'
          ? req.body.screenshotMimeType.trim().toLowerCase()
          : '';
      const base64Data = sanitizeBase64(req.body?.screenshotBase64);
      const availableItems = Array.isArray(req.body?.availableItems)
        ? req.body.availableItems
            .filter((x: unknown): x is string => typeof x === 'string')
            .slice(0, 250)
        : [];

      if (!base64Data || !ALLOWED_IMAGE_MIMES.has(mimeRaw)) {
        res.status(400).json({
          success: false,
          error: 'Gambar screenshot harus berformat PNG, JPEG, atau WEBP.',
        });
        return;
      }

      try {
        const prompt = [
          'Ekstrak informasi penting dari screenshot chat WhatsApp Store Keeper Jus Antara berikut.',
          'Fokus pada: nama store, item yang ditanyakan, tanggal yang dibahas (angka 1-31), ringkasan keluhan, dan angka di kalkulator (jika ada).',
          availableItems.length > 0
            ? `Jika item cocok dengan salah satu daftar resmi berikut, tulis persis sama di matchedItem: ${availableItems.join(' | ')}`
            : '',
          'Jika suatu field tidak terlihat jelas, isi string kosong (atau null untuk day).',
        ]
          .filter(Boolean)
          .join('\n');

        const interaction = await ai.interactions.create({
          model: ANALYST_MODEL,
          system_instruction:
            'Kamu adalah asisten Cost Control Jus Antara. Ekstrak teks dan angka dari screenshot WhatsApp secara akurat dalam Bahasa Indonesia tanpa mengarang angka.',
          input: [
            {
              type: 'image',
              mime_type: mimeRaw,
              data: base64Data,
            },
            { type: 'text', text: prompt },
          ],
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                storeMentioned: { type: 'string' },
                itemMentioned: { type: 'string' },
                matchedItem: { type: 'string' },
                day: { type: 'integer' },
                complaintSummary: { type: 'string' },
                calculatorText: { type: 'string' },
              },
              required: [
                'storeMentioned',
                'itemMentioned',
                'matchedItem',
                'complaintSummary',
                'calculatorText',
              ],
            },
          },
        });

        const rawJson = interaction.output_text?.trim() || '{}';
        const hints = JSON.parse(rawJson) as {
          storeMentioned?: string;
          itemMentioned?: string;
          matchedItem?: string;
          day?: number;
          complaintSummary?: string;
          calculatorText?: string;
        };

        res.json({
          success: true,
          hints: {
            ...hints,
            day:
              typeof hints.day === 'number' && hints.day >= 1 && hints.day <= 31
                ? hints.day
                : null,
          },
        });
      } catch (err: unknown) {
        res.status(502).json({
          success: false,
          error: formatGeminiErrorMessage(err),
        });
      }
    }
  );

  app.post('/api/analyst/analyze', async (req: Request, res: Response) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        success: false,
        error:
          'GEMINI_API_KEY belum tersedia di server. Silakan periksa konfigurasi di Settings > Secrets.',
      });
      return;
    }

    const storeName =
      typeof req.body?.storeName === 'string' ? req.body.storeName.trim() : '';
    const itemName =
      typeof req.body?.itemName === 'string' ? req.body.itemName.trim() : '';
    const day = Number(req.body?.day || 0);
    const year = typeof req.body?.year === 'string' ? req.body.year : '';
    const month = Number(req.body?.month || 0);
    const question =
      typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    const reconciliation = req.body?.reconciliation;

    if (!storeName || !itemName || !day || !reconciliation) {
      res.status(400).json({
        success: false,
        error: 'Store, item, tanggal, dan data rekonsiliasi wajib lengkap.',
      });
      return;
    }

    const mimeRaw =
      typeof req.body?.screenshotMimeType === 'string'
        ? req.body.screenshotMimeType.trim().toLowerCase()
        : '';
    const base64Data = sanitizeBase64(req.body?.screenshotBase64);
    const hasImage = Boolean(base64Data && ALLOWED_IMAGE_MIMES.has(mimeRaw));

    const systemInstruction = [
      'Kamu adalah Senior Cost Control Analyst di Jus Antara yang membantu tim Cost Control (CC) mendiagnosa pertanyaan Store Keeper (SK) terkait selisih angka di spreadsheet Data Analysis.',
      'PRINSIP UTAMA:',
      '1. Gunakan HANYA angka pasti, rumus live, dan baris transaksi yang ada di data JSON rekonsiliasi (dan teks/angka yang benar-benar terlihat di screenshot WA jika dilampirkan). JANGAN PERNAH mengarang angka.',
      '2. Pahami rumus standar Variance - Usage Jus Antara:',
      "   System = Stok Awal H-1 ('Daily - SO'!) + SUMIFS('In, TITO' kategori 'IN') + SUMIFS('In, TITO' kategori 'Transfer IN') - (SUMIFS('In, TITO' kategori 'Transfer OUT') + SUMIFS('Process - Management' qty input) + SUMIFS('Waste - Management' kategori 'Waste Buah - Sortir') + SUMIFS('Waste - Management' kategori 'Retur')).",
      '   Selisih negatif (-) = LEBIH PAKAI, positif (+) = KURANG PAKAI.',
      '3. Periksa dengan teliti kemungkinan akar masalah:',
      '   - Baris transaksi tidak tertangkap SUMIFS karena exact match tanggal (teks "14" vs format lain/spasi), nama item beda spasi/typo/kurung, UOM beda, atau kategori Waste/In di luar syarat rumus.',
      '   - Rumus tertimpa nilai manual, error (#REF!/#VALUE!/#DIV/0!/#N/A), salah tanggal di dalam string SUMIFS, salah baris/kolom referensi Daily - SO, atau struktur berbeda dibanding tanggal sebelahnya.',
      '   - Perbedaan hitungan manual Store Keeper (misal lupa kurangi Waste/TO, pakai stok H-1 berbeda, atau angka di screenshot kalkulator) dibanding hitungan sheet.',
      '   - Cek juga tab Penyusutan (bila relevan dengan item buah/bahan baku).',
      '4. Tulis Bahasa Indonesia yang jelas, ringkas, profesional, dan langsung ke inti.',
      '5. Buatkan juga whatsappDraft yang sopan, ramah, singkat, menyertakan angka akurat, dan siap langsung di-copy-paste CC ke WA Store Keeper.',
    ].join('\n');

    const contextText = [
      `Periode: Bulan ${month} Tahun ${year}`,
      `Store: ${storeName}`,
      `Item: ${itemName}`,
      `Tanggal yang dicek: ${day}`,
      `Pertanyaan / Catatan CC/SK: ${question || '(Tidak ada catatan teks tambahan; periksa screenshot jika ada dan lakukan audit penuh angka + rumus.)'}`,
      '',
      'DATA REKONSILIASI & AUDIT RUMUS LIVE (SUMBER KEBENARAN):',
      JSON.stringify(reconciliation, null, 2),
      '',
      'Tugasmu: Berikan diagnosis akar masalah lengkap sesuai schema JSON. Bandingkan angka manual SK (bila ada di teks/screenshot) dengan hitung ulang & nilai sheet. Pastikan semua angka di whatsappDraft akurat sesuai data JSON.',
    ].join('\n');

    const inputContent = hasImage
      ? [
          {
            type: 'image' as const,
            mime_type: mimeRaw,
            data: base64Data,
          },
          { type: 'text' as const, text: contextText },
        ]
      : contextText;

    try {
      const interaction = await ai.interactions.create({
        model: ANALYST_MODEL,
        system_instruction: systemInstruction,
        input: inputContent,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              rootCauseTitle: {
                type: 'string',
                description: 'Judul singkat akar masalah utama (maks 12 kata).',
              },
              confidence: {
                type: 'string',
                enum: ['Tinggi', 'Sedang', 'Perlu Verifikasi'],
              },
              summary: {
                type: 'string',
                description:
                  'Penjelasan ringkas dan jelas (2-4 kalimat) mengapa angka tidak sesuai atau apakah data belum ketarik.',
              },
              skCalculationComparison: {
                type: 'string',
                description:
                  'Perbandingan hitungan manual Store Keeper (dari teks/kalkulator WA) dengan hitung ulang & angka di sheet.',
              },
              formulaDiagnosis: {
                type: 'string',
                description:
                  'Hasil audit rumus Variance - Usage dan Penyusutan (normal, tertimpa angka manual, tanggal/baris salah, atau ada baris tidak ketarik SUMIFS).',
              },
              keyFindings: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    severity: {
                      type: 'string',
                      enum: ['error', 'warning', 'ok'],
                    },
                    title: { type: 'string' },
                    detail: { type: 'string' },
                  },
                  required: ['severity', 'title', 'detail'],
                },
              },
              recommendedActions: {
                type: 'array',
                items: { type: 'string' },
              },
              whatsappDraft: {
                type: 'string',
                description:
                  'Draf balasan WhatsApp singkat, sopan, dan akurat siap copy-paste untuk Store Keeper.',
              },
              extractedFromScreenshot: {
                type: 'object',
                properties: {
                  storeMentioned: { type: 'string' },
                  itemMentioned: { type: 'string' },
                  dateMentioned: { type: 'string' },
                  complaint: { type: 'string' },
                  calculatorText: { type: 'string' },
                },
              },
            },
            required: [
              'rootCauseTitle',
              'confidence',
              'summary',
              'skCalculationComparison',
              'formulaDiagnosis',
              'keyFindings',
              'recommendedActions',
              'whatsappDraft',
            ],
          },
        },
      });

      const rawJson = interaction.output_text?.trim() || '';
      if (!rawJson) {
        res.status(502).json({
          success: false,
          error: 'Gemini tidak mengembalikan hasil analisa. Silakan coba lagi.',
        });
        return;
      }

      const result = JSON.parse(rawJson);
      res.json({ success: true, result });
    } catch (err: unknown) {
      res.status(502).json({
        success: false,
        error: formatGeminiErrorMessage(err),
      });
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MCU server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
