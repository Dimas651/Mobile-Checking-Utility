export type McuSubApp = 'CHECK' | 'ARFI';

export type ArfiTabKey = 'RECAP' | 'FINDING' | 'STATUS' | 'LOCK' | 'ADJUST';

export type ArfiTargetMode =
  | 'ALL'
  | 'BOTH'
  | 'PENYUSUTAN'
  | 'VARIANCE'
  | 'KITCHEN';

export type ArfiTargetSheet = 'AUTO' | 'REGION 1' | 'REGION 2';

export type ArfiLockAction = 'LOCK' | 'UNLOCK';

export interface ArfiMonthOption {
  value: number;
  name: string;
  hasData: boolean;
  hasFinding: boolean;
}

export interface ArfiStoreOption {
  id: string;
  name: string;
  region: 'REGION 1' | 'REGION 2' | '';
  fileName: string;
  mimeType: string;
  matched: boolean;
  isGoogleSheet: boolean;
}

export interface ArfiAppOptions {
  years: string[];
  months: ArfiMonthOption[];
  selectedYear: string;
  selectedMonth: number;
  stores: ArfiStoreOption[];
  unmatchedHandle: string[];
  availableSheets: string[];
  findingFileName: string;
  findingFileId: string;
  warning: string;
  findingWarning: string;
  dataWarning: string;
}

export interface ArfiRecapResult {
  mode: 'RECAP';
  year: string;
  month: string;
  findingFileId: string;
  findingFileName: string;
  targetSheet: ArfiTargetSheet;
  processedCount: number;
  selectedCount: number;
  startDay: number;
  endDay: number;
  region1Added: number;
  region2Added: number;
  missingFiles: string[];
  newArrivalNotes: string[];
}

export interface ArfiHighlightResult {
  mode: 'FINDING';
  year: string;
  month: string;
  processedCount: number;
  selectedCount: number;
  startDay: number;
  endDay: number;
  varianceCells: number;
  penyusutanCells: number;
  kitchenCells: number;
  totalCells: number;
  varianceFindings: number;
  penyusutanFindings: number;
  kitchenFindings: number;
  storeDetails: string[];
  missingFiles: string[];
  newArrivalNotes: string[];
}

export interface ArfiUpdateStatusResult {
  mode: 'STATUS';
  year: string;
  month: string;
  findingFileId: string;
  findingFileName: string;
  processedCount: number;
  selectedCount: number;
  startDay: number;
  endDay: number;
  checkedRows: number;
  toNotClear: number;
  toClearOnTime: number;
  toClearOverdue: number;
  unchanged: number;
  totalChanged: number;
  storeDetails: string[];
  missingFiles: string[];
}

export interface ArfiLockResult {
  mode: 'LOCK';
  year: string;
  month: string;
  lockAction: ArfiLockAction;
  processedCount: number;
  selectedCount: number;
  startDay: number;
  endDay: number;
  sheetsAffected: number;
  rangesAffected: number;
  storeDetails: string[];
  missingFiles: string[];
}

export interface ArfiQuickAdjustResult {
  mode: 'ADJUST';
  findingFileId: string;
  findingFileName: string;
  region: 'REGION 1' | 'REGION 2';
  row: number;
  store: string;
  item: string;
  evidenceUrl: string;
  storeMarkNote: string;
}

export type ArfiRunResult =
  | ArfiRecapResult
  | ArfiHighlightResult
  | ArfiUpdateStatusResult
  | ArfiLockResult
  | ArfiQuickAdjustResult;
