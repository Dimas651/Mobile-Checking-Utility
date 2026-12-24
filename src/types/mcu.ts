export type SheetTabKey =
  | 'INTITO'
  | 'WASTE'
  | 'PROCESS'
  | 'DAILY_SO'
  | 'PENYUSUTAN'
  | 'VARIANCE'
  | 'SOLD_ITEM'
  | 'ANALYST';
export type FilterMode = 'PENDING' | 'CAR' | 'ALL' | 'CLEAR';

export interface RootFolderConfig {
  dataAnalysisRootId: string;
  findingRootId: string;
  esbRootId: string;
  rumusRootId: string;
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
  findingFile?: { id: string; name: string } | null;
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

export type DailySoArea = 'Utuh' | 'Potong' | 'Utuh & Potong';

export interface DailySoDayCell {
  day: number;
  utuh: number;
  potong: number;
  total: number;
  utuhRaw: string;
  potongRaw: string;
  adjustedByCc: boolean;
  utuhNote?: string;
  potongNote?: string;
}

export interface DailySoAnomaly {
  id: string;
  row: number;
  sku: string;
  category: string;
  item: string;
  uomUtuh: string;
  uomPotong: string;
  date: number;
  area: DailySoArea;
  issue: string;
  utuh: number;
  potong: number;
  recommendedKlasifikasi: string;
}

export interface DailySoItem {
  row: number;
  sku: string;
  category: string;
  item: string;
  uomUtuh: string;
  uomPotong: string;
  isTargetCategory: boolean;
  isRowAdjustedByCc: boolean;
  days: Record<number, DailySoDayCell>;
  anomalies: DailySoAnomaly[];
  hasAnomaly: boolean;
}

export interface DailySoTabData {
  found: boolean;
  sheetName: string;
  sheetId?: number;
  items: DailySoItem[];
  anomalies: DailySoAnomaly[];
  categories: string[];
  availableDays: number[];
}

export type MatrixSheetKind = 'PENYUSUTAN' | 'VARIANCE' | 'SOLD_ITEM';

export interface MatrixAnomaly {
  id: string;
  row: number;
  sku: string;
  category: string;
  item: string;
  uom: string;
  date: number;
  issue: string;
  summary?: string;
  causes: string[];
  sys?: number;
  act?: number;
  qty?: number;
  pct?: number | null;
  lossRp?: number;
  isOveruse?: boolean;
  equivNote?: string;
  priceNote?: string;
  isRedHighlight?: boolean;
  isCarAnomaly: boolean;
  recommendedKlasifikasi: string;
  recommendedFindingSheet: string;
}

export interface MatrixDayCell {
  day: number;
  /** 0-based column indices in the Google Sheet belonging to this day */
  colIndices: number[];
  sys?: number;
  act?: number;
  qty?: number;
  pct?: number | null;
  lamp?: string;
  valRaw: string;
  subRaw?: string;
  sysRaw?: string;
  actRaw?: string;
  bgHex?: string;
  redCols?: number[];
  isRedHighlight: boolean;
  adjustedByCc: boolean;
  note?: string;
}

export interface MatrixItem {
  row: number;
  sku: string;
  category: string;
  item: string;
  uom: string;
  isRowAdjustedByCc: boolean;
  days: Record<number, MatrixDayCell>;
  anomalies: MatrixAnomaly[];
  hasAnomaly: boolean;
  redHighlightCount: number;
  hasRedHighlight: boolean;
}

export interface MatrixTabData {
  kind: MatrixSheetKind;
  found: boolean;
  sheetName: string;
  sheetId?: number;
  items: MatrixItem[];
  anomalies: MatrixAnomaly[];
  categories: string[];
  availableDays: number[];
  redHighlightCount: number;
  newArrivals?: Array<{ item: string; dates: number[] }>;
  rupiahSummary?: {
    overuseRp: number;
    underuseRp: number;
  };
}

export interface MasterFindingDropdowns {
  klasifikasiList: string[];
  findingSheetList: string[];
  itemList: string[];
  statusList: string[];
  followUpList: string[];
  findingFileName?: string;
  detectedRegion?: 'REGION 1' | 'REGION 2' | '';
  error?: string;
}

export interface StoreCheckDataResult {
  success: boolean;
  isGoogleSheet: boolean;
  sheetNames?: string[];
  intito: ParsedSheetTab;
  waste: ParsedSheetTab;
  process: ParsedSheetTab;
  dailySo: DailySoTabData;
  penyusutan: MatrixTabData;
  variance: MatrixTabData;
  soldItem: MatrixTabData;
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

export interface AdjustFieldOptions {
  kategori: string[];
  store: string[];
  item: string[];
  uom: string[];
  uomIn?: string[];
  uomOut?: string[];
}

export type RtaStatus = 'Approved' | 'Menunggu Approval' | 'Belum Follow Up';

export type RtaMatchType =
  | 'APPROVED'
  | 'MENUNGGU_APPROVAL'
  | 'BELUM_FOLLOW_UP'
  | 'QTY_MISMATCH'
  | 'NOT_FOUND';

export interface RtaRow {
  row: number;
  timestamp: string;
  area: string;
  kategori: string;
  outlet: string;
  jenis: 'Retur' | 'Issue Kualitas' | 'Retur + Issue';
  pic: string;
  jabatan: string;
  tglPO: string;
  tglDatang: string;
  item: string;
  qtySebelumnya: string;
  qty: string;
  qtyNumeric: number | null;
  alasanDetail: string;
  alasanRetur: string;
  kategoriIssue: string;
  deskripsi: string;
  followUp: string;
  approved: boolean;
  status: RtaStatus;
  progress: string;
  images: string[];
  fotoIds: string[];
  buktiReturIds: string[];
  buktiIssueIds: string[];
}

export interface RtaMatchResult {
  matchType: RtaMatchType;
  wasteQty: number | null;
  wasteQtyRaw: string;
  matchedRow: RtaRow | null;
  candidates: RtaRow[];
  qtyDiff: number | null;
}

export interface FormulaCellSnapshot {
  label: string;
  colLetter: string;
  a1: string;
  formula: string;
  displayValue: string;
  isFormula: boolean;
  errorType?: string;
}

export interface FormulaAuditFinding {
  severity: 'error' | 'warning' | 'info';
  sheet: 'VARIANCE' | 'PENYUSUTAN';
  title: string;
  detail: string;
}

export interface AnalystTransactionRow {
  sheet: 'In, TITO' | 'Process - Management' | 'Waste - Management';
  row: number;
  date: string;
  kategori: string;
  store: string;
  item: string;
  uom: string;
  qty: number;
  qtyRaw: string;
  uomOut?: string;
  qtyOut?: string;
  status: string;
  remark: string;
  matchedByFormula: boolean;
  mismatchReason?: string;
}

export interface AnalystReconciliationSnapshot {
  storeName: string;
  itemName: string;
  cleanItemName: string;
  uom: string;
  day: number;
  prevDay: number;
  formulaLoaded: boolean;
  formulaError?: string;
  formulaCriteria: {
    hasParsedSumifs: boolean;
    exactItemNames: string[];
    exactUoms: string[];
    allowedWasteCategories: string[];
    allowedInCategories: string[];
    quotedDates: string[];
    dailySoRefs: string[];
  };
  dailySoPrev: {
    found: boolean;
    row?: number;
    utuh: number;
    potong: number;
    uomUtuh: string;
    uomPotong: string;
    utuhNote?: string;
    potongNote?: string;
  };
  dailySoCurr: {
    found: boolean;
    row?: number;
    utuh: number;
    potong: number;
    uomUtuh: string;
    uomPotong: string;
    utuhNote?: string;
    potongNote?: string;
  };
  varianceSummary: {
    found: boolean;
    row?: number;
    category?: string;
    uom?: string;
    sys: number;
    act: number;
    qty: number;
    pct: number | null;
    lamp?: string;
    note?: string;
    adjustedByCc?: boolean;
  };
  penyusutanSummary: {
    found: boolean;
    row?: number;
    category?: string;
    uom?: string;
    sys: number;
    act: number;
    qty: number;
    pct: number | null;
    lamp?: string;
    note?: string;
    adjustedByCc?: boolean;
  };
  totals: {
    inQty: number;
    transferInQty: number;
    transferOutQty: number;
    processQty: number;
    wasteSortirQty: number;
    wasteReturQty: number;
    wasteOtherQty: number;
    computedSys: number | null;
    sheetSysDiff: number | null;
    unmatchedCount: number;
  };
  transactions: AnalystTransactionRow[];
  varianceFormulas: FormulaCellSnapshot[];
  neighborVarianceFormulas: FormulaCellSnapshot[];
  neighborDayVariance?: number;
  penyusutanFormulas: FormulaCellSnapshot[];
  neighborPenyusutanFormulas: FormulaCellSnapshot[];
  neighborDayPenyusutan?: number;
  formulaFindings: FormulaAuditFinding[];
}

export interface AiAnalystFinding {
  severity: 'error' | 'warning' | 'ok';
  title: string;
  detail: string;
}

export interface AiAnalystResult {
  rootCauseTitle: string;
  confidence: 'Tinggi' | 'Sedang' | 'Perlu Verifikasi';
  summary: string;
  skCalculationComparison: string;
  formulaDiagnosis: string;
  keyFindings: AiAnalystFinding[];
  recommendedActions: string[];
  whatsappDraft: string;
  extractedFromScreenshot?: {
    storeMentioned?: string;
    itemMentioned?: string;
    dateMentioned?: string;
    complaint?: string;
    calculatorText?: string;
  };
}

export interface EsbMasterOption {
  id: string;
  name: string;
}

export type EsbAuditTipe = 'OFFLINE' | 'ONLINE';

export type EsbAuditSlotStatus =
  | 'MATCH'
  | 'DIFF'
  | 'MISSING_DA'
  | 'MISSING_ESB'
  | 'ERROR';

export interface EsbAuditItemDiff {
  row: number;
  itemName: string;
  daValue: number | null;
  esbValue: number | null;
  daRaw: string;
  esbRaw: string;
  diff: number | null;
  status: 'MATCH' | 'DIFF' | 'MISSING_DA' | 'ONLY_DA';
}

export interface EsbAuditSlotResult {
  key: string;
  day: number;
  dateStr: string;
  tipe: EsbAuditTipe;
  targetCol: number;
  colLetter: string;
  status: EsbAuditSlotStatus;
  esbFileName?: string;
  totalItems: number;
  matchCount: number;
  diffCount: number;
  missingDaCount: number;
  message: string;
  esbValues: Array<Array<string | number>>;
  diffs: EsbAuditItemDiff[];
  applied?: boolean;
  ignored?: boolean;
}
