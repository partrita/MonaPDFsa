export type ErrorCode =
  | 'passwordRequired'
  | 'invalidPassword'
  | 'unsupportedEncryption'
  | 'corruptedPdf'
  | 'unrecoverablePdf'
  | 'decompressionLimitExceeded'
  | 'memoryLimitExceeded'
  | 'sourceNotFound'
  | 'unsupportedFileType'
  | 'invalidPageSpec'
  | 'ioError';

export interface CoreError {
  code: ErrorCode;
  message: string;
  page?: number;
}

export interface SourceMeta {
  sourceId: string;
  displayName: string;
  fileSize: number;
  pageCount: number;
  wasEncrypted: boolean;
  ownerLockRemoved: boolean;
  hasDigitalSignature: boolean;
  filePath?: string;
}

export type OpenStatus =
  | { status: 'ready'; source: SourceMeta }
  | { status: 'passwordRequired'; filePath: string; displayName: string }
  | { status: 'unsupportedEncryption'; filePath: string; displayName: string; message: string }
  | { status: 'corrupted'; filePath: string; displayName: string; error: CoreError };

export interface RepairReport {
  recoveredPages: number;
  skippedObjects: number;
  warnings: string[];
}

export interface RepairOutcome {
  source: SourceMeta;
  report: RepairReport;
}

export interface OperationReport {
  inputBytes: number;
  outputBytes: number;
  reductionPercent: number;
  imageCount: number;
  outputPath: string;
  warnings: string[];
}

export interface SplitExportReport {
  files: OperationReport[];
}

export interface CompressRule {
  level: number;
}

export interface ProtectRule {
  userPassword: string;
  ownerPassword?: string;
}

export interface MediaBoxRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface VisibleBoxRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AssetManifestEntry {
  assetId: string;
  byteOffset: number;
  byteLength: number;
  format: 'jpeg' | 'png';
}

export interface OverlayPlacement {
  assetId: string;
  visibleRect: VisibleBoxRect;
  opacity: number;
}

export interface ExportPagePlan {
  sourceId: string;
  sourcePageIndex: number;
  rotationDelta: number;
  cropBox?: MediaBoxRect;
  flattenedAssetId?: string;
  overlays: OverlayPlacement[];
}

export interface ExportPlan {
  pages: ExportPagePlan[];
  assets: AssetManifestEntry[];
  compression?: CompressRule;
  protect?: ProtectRule;
  hasSessionEdits: boolean;
}

export interface ExportPdfRequest {
  plan: ExportPlan;
  outputPath: string;
}

export interface ExportSplitRequest {
  plans: ExportPlan[];
  assets: AssetManifestEntry[];
  outputDir: string;
  baseName: string;
}

export type PageNumberPosition =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right';

export interface WatermarkRule {
  kind: 'text' | 'image';
  text?: string;
  imageDataUrl?: string;
  opacity: number;
  angleDeg: number;
  scale: number;
}

export interface PageNumberRule {
  template: string;
  position: PageNumberPosition;
  startNumber: number;
  fontSizePt: number;
  marginPt: number;
  pageRange: string;
}

export type RedactionMode = 'hand' | 'mosaic' | 'blackout' | 'whiteout' | 'crop' | 'sign';

export interface RedactionItem {
  id: string;
  rect: MediaBoxRect;
  style: 'mosaic' | 'blackout' | 'whiteout';
  blockSize: number;
  imageData?: string;
}

export interface SignatureAsset {
  assetId: string;
  label: string;
  pngDataUrl: string;
}

export interface SignaturePlacement {
  id: string;
  assetId: string;
  rect: MediaBoxRect;
}

export interface SessionPage {
  pageId: string;
  sourceId: string;
  sourcePageIndex: number;
  rotation: 0 | 90 | 180 | 270;
  cropBox?: MediaBoxRect;
  redactions: RedactionItem[];
  signatures: SignaturePlacement[];
  selected: boolean;
  isSplitBreak: boolean;
  thumbnailUrl?: string;
}

export interface ViewerUndoSnapshot {
  pageId: string;
  redactions: RedactionItem[];
  cropBox?: MediaBoxRect;
  signatures: SignaturePlacement[];
}

export interface DocumentSession {
  sources: Record<string, SourceMeta>;
  pages: SessionPage[];
  activePageId?: string;
  watermark?: WatermarkRule;
  pageNumbers?: PageNumberRule;
  signatureAssets: Record<string, SignatureAsset>;
  protect?: ProtectRule;
  compression?: CompressRule;
  dirty: boolean;
  hasSavedChangesSinceLoad: boolean;
}
