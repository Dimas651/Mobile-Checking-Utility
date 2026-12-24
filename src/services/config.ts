import type { RootFolderConfig } from '../types/mcu';

export const DEFAULT_ROOT_CONFIG: RootFolderConfig = {
  dataAnalysisRootId: '1d6SIwk4rwlt5YeaQO-AVJEeni0y6Z3YB',
  findingRootId: '1nSNdRVzE58lvDUgxU0iDFVWhW3DaUI-v',
  esbRootId: '1ZemH0r-lFMJlWocXXvBABLDnGjJWB5_4',
  rumusRootId: '1OzM5nfO5fkpwmFVnkGPV-p0486MC7fC7',
};

export const MONTHS = [
  { value: 1, name: 'Januari', aliases: ['JANUARI', 'JANUARY', 'JAN'] },
  { value: 2, name: 'Februari', aliases: ['FEBRUARI', 'FEBRUARY', 'FEB'] },
  { value: 3, name: 'Maret', aliases: ['MARET', 'MARCH', 'MAR'] },
  { value: 4, name: 'April', aliases: ['APRIL', 'APR'] },
  { value: 5, name: 'Mei', aliases: ['MEI', 'MAY'] },
  { value: 6, name: 'Juni', aliases: ['JUNI', 'JUNE', 'JUN'] },
  { value: 7, name: 'Juli', aliases: ['JULI', 'JULY', 'JUL'] },
  { value: 8, name: 'Agustus', aliases: ['AGUSTUS', 'AUGUST', 'AGU', 'AUG'] },
  { value: 9, name: 'September', aliases: ['SEPTEMBER', 'SEP', 'SEPT'] },
  { value: 10, name: 'Oktober', aliases: ['OKTOBER', 'OCTOBER', 'OKT', 'OCT'] },
  { value: 11, name: 'November', aliases: ['NOVEMBER', 'NOV'] },
  { value: 12, name: 'Desember', aliases: ['DESEMBER', 'DECEMBER', 'DES', 'DEC'] },
] as const;

export const MIME_GOOGLE_FOLDER = 'application/vnd.google-apps.folder';
export const MIME_GOOGLE_SHEETS = 'application/vnd.google-apps.spreadsheet';
export const MIME_GOOGLE_SHORTCUT = 'application/vnd.google-apps.shortcut';
export const MIME_XLSX =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const MIME_XLS = 'application/vnd.ms-excel';

export class WorkspaceAuthError extends Error {
  constructor(message = 'Sesi Google Workspace berakhir. Silakan masuk ulang.') {
    super(message);
    this.name = 'WorkspaceAuthError';
  }
}

export async function fetchWorkspaceJson<T>(
  url: string,
  token: string,
  init?: RequestInit,
  retries = 3
): Promise<T> {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const res = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(init?.headers || {}),
      },
    });

    if (res.status === 401) {
      throw new WorkspaceAuthError();
    }

    if (res.status === 429 && attempt < retries) {
      const retryAfter = Number(res.headers.get('Retry-After'));
      const delayMs =
        Number.isFinite(retryAfter) && retryAfter > 0
          ? retryAfter * 1000
          : 5000 * (attempt + 1);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      continue;
    }

    if (!res.ok) {
      let errText = `HTTP ${res.status}`;
      try {
        const errJson = (await res.json()) as { error?: { message?: string } };
        if (errJson?.error?.message) {
          errText = errJson.error.message;
        }
      } catch {
        // keep status text
      }
      throw new Error(errText);
    }

    return (await res.json()) as T;
  }

  throw new Error('Quota Google Sheets terlampaui. Coba lagi sebentar lagi.');
}
