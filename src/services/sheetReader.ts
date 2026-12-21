import * as XLSX from 'xlsx';
import {
  MIME_GOOGLE_SHEETS,
  WorkspaceAuthError,
  fetchWorkspaceJson,
} from './config';

export interface MergeRange1Based {
  startRow: number; // 1-based inclusive
  endRow: number; // 1-based inclusive
  startCol: number; // 1-based inclusive
  endCol: number; // 1-based inclusive
}

export interface CellCommentInfo {
  text: string;
  openThreadIds: string[];
}

export interface SheetDataModel {
  sheetId: number;
  name: string;
  lastRow: number;
  lastCol: number;
  /** 0-indexed row, 0-indexed col; raw values (number | string) */
  values: Array<Array<string | number>>;
  /** 0-indexed row, 0-indexed col; display strings */
  displayValues: string[][];
  /** 0-indexed row, 0-indexed col; legacy cell notes */
  notes: string[][];
  /** keyed by `${row0}:${col0}` */
  cellComments?: Record<string, CellCommentInfo>;
  /** keyed by `${row0}:${col0}` -> '#rrggbb' for non-white cells */
  cellBgColors?: Record<string, string>;
  merges: MergeRange1Based[];
}

export function isRedHighlightHex(hex?: string): boolean {
  if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) return false;
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  return r >= 0.5 && r - g >= 0.14 && r - b >= 0.14 && Math.abs(g - b) <= 0.25;
}

export interface WorkbookModel {
  spreadsheetId: string;
  isGoogleSheet: boolean;
  sheets: SheetDataModel[];
}

interface GoogleSheetCellData {
  formattedValue?: string;
  effectiveValue?: {
    numberValue?: number;
    stringValue?: string;
    boolValue?: boolean;
  };
  userEnteredValue?: {
    numberValue?: number;
    stringValue?: string;
    boolValue?: boolean;
  };
  note?: string;
  effectiveFormat?: {
    backgroundColor?: {
      red?: number;
      green?: number;
      blue?: number;
    };
  };
}

interface GoogleSheetGridRange {
  sheetId?: number;
  startRowIndex?: number;
  endRowIndex?: number;
  startColumnIndex?: number;
  endColumnIndex?: number;
}

interface GoogleSheetCommentPost {
  content?: string;
  createTime?: string;
  author?: {
    displayName?: string;
  };
}

interface GoogleSheetCommentThread {
  commentId?: string;
  anchorId?: string;
  status?: string;
  headPost?: GoogleSheetCommentPost;
  replies?: GoogleSheetCommentPost[];
}

interface GoogleSheetCommentAnchor {
  anchorId?: string;
  range?: GoogleSheetGridRange;
}

interface GoogleSheetResponse {
  spreadsheetId?: string;
  comments?: GoogleSheetCommentThread[];
  sheets?: Array<{
    properties?: {
      sheetId?: number;
      title?: string;
    };
    commentAnchors?: GoogleSheetCommentAnchor[];
    merges?: GoogleSheetGridRange[];
    data?: Array<{
      rowData?: Array<{
        values?: GoogleSheetCellData[];
      }>;
    }>;
  }>;
}

export async function loadStoreWorkbook(
  fileId: string,
  token: string,
  mimeTypeHint?: string
): Promise<WorkbookModel> {
  let mimeType = mimeTypeHint || '';
  if (!mimeType) {
    const meta = await fetchWorkspaceJson<{ mimeType?: string }>(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=mimeType&supportsAllDrives=true`,
      token
    );
    mimeType = meta.mimeType || MIME_GOOGLE_SHEETS;
  }

  if (mimeType === MIME_GOOGLE_SHEETS) {
    let data: GoogleSheetResponse;
    const fieldsWithComments = encodeURIComponent(
      'spreadsheetId,comments(commentId,anchorId,status,headPost(content)),sheets(properties(sheetId,title),commentAnchors(anchorId,range),merges,data.rowData.values(formattedValue,effectiveValue,note,effectiveFormat.backgroundColor))'
    );
    const urlWithComments = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(fileId)}?includeGridData=true&commentsViewMode=COMMENTS_VIEW_MODE_DEFAULT_FOR_CURRENT_ACCESS&fields=${fieldsWithComments}`;

    try {
      data = await fetchWorkspaceJson<GoogleSheetResponse>(
        urlWithComments,
        token
      );
      if (!Array.isArray(data.sheets) || data.sheets.length === 0) {
        throw new Error('Empty sheets in comments response');
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) throw err;
      const fallbackFields = encodeURIComponent(
        'spreadsheetId,sheets(properties(sheetId,title),merges,data.rowData.values(formattedValue,effectiveValue,note,effectiveFormat.backgroundColor))'
      );
      const fallbackUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(fileId)}?includeGridData=true&fields=${fallbackFields}`;
      data = await fetchWorkspaceJson<GoogleSheetResponse>(fallbackUrl, token);
    }

    const threadByAnchorId = new Map<string, GoogleSheetCommentThread[]>();
    for (const thread of data.comments || []) {
      if (!thread.anchorId) continue;
      const list = threadByAnchorId.get(thread.anchorId) || [];
      list.push(thread);
      threadByAnchorId.set(thread.anchorId, list);
    }

    const sheets: SheetDataModel[] = (data.sheets || []).map((s) => {
      const sheetId = s.properties?.sheetId ?? 0;
      const name = s.properties?.title || 'Sheet';
      const rowData = s.data?.[0]?.rowData || [];

      let maxCol = 0;
      for (const r of rowData) {
        const len = r.values?.length || 0;
        if (len > maxCol) maxCol = len;
      }

      const values: Array<Array<string | number>> = [];
      const displayValues: string[][] = [];
      const notes: string[][] = [];
      const cellBgColors: Record<string, string> = {};

      const toHexByte = (n: number) =>
        Math.max(0, Math.min(255, Math.round(n * 255)))
          .toString(16)
          .padStart(2, '0');

      for (let rIdx = 0; rIdx < rowData.length; rIdx++) {
        const cells = rowData[rIdx]?.values || [];
        const vRow: Array<string | number> = [];
        const dRow: string[] = [];
        const nRow: string[] = [];

        for (let cIdx = 0; cIdx < maxCol; cIdx++) {
          const cell = cells[cIdx];
          const disp = cell?.formattedValue ?? '';
          let raw: string | number = disp;
          if (cell?.effectiveValue?.numberValue !== undefined) {
            raw = cell.effectiveValue.numberValue;
          } else if (cell?.effectiveValue?.stringValue !== undefined) {
            raw = cell.effectiveValue.stringValue;
          } else if (cell?.effectiveValue?.boolValue !== undefined) {
            raw = String(cell.effectiveValue.boolValue);
          }
          vRow.push(raw);
          dRow.push(disp);
          nRow.push(cell?.note || '');

          const bg = cell?.effectiveFormat?.backgroundColor;
          if (
            bg &&
            (bg.red !== undefined ||
              bg.green !== undefined ||
              bg.blue !== undefined)
          ) {
            const r = bg.red ?? 0;
            const g = bg.green ?? 0;
            const b = bg.blue ?? 0;
            if (!(r > 0.98 && g > 0.98 && b > 0.98)) {
              cellBgColors[`${rIdx}:${cIdx}`] =
                `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`;
            }
          }
        }
        values.push(vRow);
        displayValues.push(dRow);
        notes.push(nRow);
      }

      const cellComments: Record<string, CellCommentInfo> = {};
      for (const anchor of s.commentAnchors || []) {
        if (!anchor.anchorId || !anchor.range) continue;
        const threads = threadByAnchorId.get(anchor.anchorId) || [];
        if (threads.length === 0) continue;

        const r0 = anchor.range.startRowIndex ?? 0;
        const c0 = anchor.range.startColumnIndex ?? 0;
        const key = `${r0}:${c0}`;
        const openThreads = threads.filter(
          (t) => String(t.status || '').toUpperCase() !== 'RESOLVED'
        );
        const preferred = openThreads.length > 0 ? openThreads : threads;
        const latest = preferred[preferred.length - 1];
        const text = String(latest?.headPost?.content || '').trim();
        const openThreadIds = openThreads
          .map((t) => t.commentId)
          .filter((id): id is string => Boolean(id));

        if (text || openThreadIds.length > 0) {
          cellComments[key] = { text, openThreadIds };
        }
      }

      // Trim trailing completely empty rows
      let lastRow = values.length;
      while (
        lastRow > 0 &&
        displayValues[lastRow - 1].every((c) => !String(c || '').trim())
      ) {
        lastRow--;
      }

      const merges: MergeRange1Based[] = (s.merges || []).map((m) => ({
        startRow: (m.startRowIndex ?? 0) + 1,
        endRow: m.endRowIndex ?? (m.startRowIndex ?? 0) + 1,
        startCol: (m.startColumnIndex ?? 0) + 1,
        endCol: m.endColumnIndex ?? (m.startColumnIndex ?? 0) + 1,
      }));

      return {
        sheetId,
        name,
        lastRow,
        lastCol: maxCol,
        values: values.slice(0, lastRow),
        displayValues: displayValues.slice(0, lastRow),
        notes: notes.slice(0, lastRow),
        cellComments,
        cellBgColors,
        merges,
      };
    });

    return {
      spreadsheetId: fileId,
      isGoogleSheet: true,
      sheets,
    };
  }

  // Fallback for Excel (.xlsx / .xls) files in read-only mode
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (res.status === 401) {
    throw new WorkspaceAuthError();
  }
  if (!res.ok) {
    throw new Error(`Gagal mengunduh file Excel (HTTP ${res.status})`);
  }

  const buffer = await res.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array', cellDates: false });

  const sheets: SheetDataModel[] = wb.SheetNames.map((name, idx) => {
    const ws = wb.Sheets[name];
    const ref = ws['!ref'] || 'A1';
    const range = XLSX.utils.decode_range(ref);
    const numRows = range.e.r + 1;
    const numCols = range.e.c + 1;

    const values: Array<Array<string | number>> = [];
    const displayValues: string[][] = [];
    const notes: string[][] = [];

    for (let r = 0; r < numRows; r++) {
      const vRow: Array<string | number> = [];
      const dRow: string[] = [];
      const nRow: string[] = [];
      for (let c = 0; c < numCols; c++) {
        const addr = XLSX.utils.encode_cell({ r, c });
        const cell = ws[addr];
        if (!cell) {
          vRow.push('');
          dRow.push('');
          nRow.push('');
        } else {
          const disp = cell.w !== undefined ? String(cell.w) : String(cell.v ?? '');
          const raw =
            typeof cell.v === 'number'
              ? cell.v
              : cell.v !== undefined
                ? String(cell.v)
                : disp;
          const noteText = Array.isArray(cell.c)
            ? cell.c.map((cm: { t?: string }) => cm.t || '').join('\n')
            : '';
          vRow.push(raw);
          dRow.push(disp);
          nRow.push(noteText);
        }
      }
      values.push(vRow);
      displayValues.push(dRow);
      notes.push(nRow);
    }

    const merges: MergeRange1Based[] = (ws['!merges'] || []).map((m) => ({
      startRow: m.s.r + 1,
      endRow: m.e.r + 1,
      startCol: m.s.c + 1,
      endCol: m.e.c + 1,
    }));

    return {
      sheetId: idx,
      name,
      lastRow: numRows,
      lastCol: numCols,
      values,
      displayValues,
      notes,
      merges,
    };
  });

  return {
    spreadsheetId: fileId,
    isGoogleSheet: false,
    sheets,
  };
}
