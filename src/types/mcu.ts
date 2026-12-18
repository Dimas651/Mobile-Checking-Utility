export type SheetTabKey = 'INTITO' | 'WASTE' | 'PROCESS';
export type FilterMode = 'PENDING' | 'CAR' | 'ALL' | 'CLEAR';

export interface RootFolderConfig {
  dataAnalysisRootId: string;
  findingRootId: string;
}

export interface MonthOption {
  value: number;
  name: string;
  hasData: boolean;
}

export interface StoreEntry {
  id: string;
  name: string;
  region: string;
  fileName: string;
  isGoogleSheet: boolean;
  mimeType: string;
}

export interface PeriodAndStoresResult {
  success: boolean;
  years: string[];
  months: MonthOption[];
  selectedYear: string;
  selectedMonth: number;
  stores: StoreEntry[];
  warning?: string;
  error?: string;
}

export interface QuickFix {
  field: string;
  label: string;
  value: string;
}

export interface CheckItem {
  row: number;
  date: string;
  kategori: string;
  store?: string;
  item: string;
  uom?: string;
  qty?: string | number;
  uomIn?: string;
  qtyIn?: string | number;
  uomOut?: string;
  qtyOut?: string | number;
  remark?: string;
  info?: string;
  status: string;
  comment: string;
  openCommentThreadIds?: string[];
  carIssues: string[];
  hasCarAnomaly: boolean;
  quickFixes: QuickFix[];
  comboKey?: string;
}

export interface CheckGroup {
  groupId: string;
  date: string;
  kategori: string;
  store: string;
  remark: string;
  info: string;
  imgUrl: string;
  items: CheckItem[];
  isAllClear: boolean;
  hasCarAnomaly: boolean;
}

export interface SheetColsMap {
  date?: number;
  kat?: number;
  store?: number;
  item?: number;
  uom?: number;
  qty?: number;
  link?: number;
  ind?: number;
  remark?: number;
  info?: number;
  uomIn?: number;
  qtyIn?: number;
  uomOut?: number;
  qtyOut?: number;
}

export interface ParsedSheetTab {
  found: boolean;
  sheetName: string;
  sheetId?: number;
  cols: SheetColsMap;
  groups: CheckGroup[];
  dates: string[];
}

export interface StoreCheckDataResult {
  success: boolean;
  isGoogleSheet: boolean;
  intito: ParsedSheetTab;
  waste: ParsedSheetTab;
  process: ParsedSheetTab;
  error?: string;
}

export interface CompareRow {
  row: number;
  date: string;
  kategori: string;
  store: string;
  item: string;
  uom: string;
  qty: string;
  imgUrl: string;
  status: string;
  comment: string;
  openCommentThreadIds?: string[];
  carIssues?: string[];
  quickFixes?: QuickFix[];
}

export interface CompareSheetData {
  indCol: number;
  sheetId?: number;
  sheetName?: string;
  isGoogleSheet?: boolean;
  rows: CompareRow[];
}

export interface PendingMutationConfirmation {
  title: string;
  description: string;
  details: string[];
  confirmLabel: string;
  tone: 'green' | 'amber' | 'red' | 'blue';
  onConfirm: () => Promise<void>;
}
