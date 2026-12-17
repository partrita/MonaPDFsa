import { invoke } from '@tauri-apps/api/core';
import type {
  AssetManifestEntry,
  CompressRule,
  DocumentSession,
  ExportPagePlan,
  ExportPdfRequest,
  ExportPlan,
  ExportSplitRequest,
  OperationReport,
  OverlayPlacement,
  SessionPage,
  SplitExportReport,
} from '../types/index';

export interface BinaryAssetInput {
  assetId: string;
  bytes: Uint8Array;
  format: 'jpeg' | 'png';
}

/**
 * Pack a JSON header and binary asset buffers into one framed payload:
 * `[u32 little-endian json_len][UTF-8 JSON header][concatenated asset bytes]`.
 */
export function packFramedBinaryPayload<T extends object>(
  buildHeader: (manifest: AssetManifestEntry[]) => T,
  assets: BinaryAssetInput[]
): { payload: Uint8Array; manifest: AssetManifestEntry[] } {
  const deduped: BinaryAssetInput[] = [];
  const seen = new Set<string>();
  let totalAssetBytes = 0;

  for (const asset of assets) {
    if (seen.has(asset.assetId)) continue;
    seen.add(asset.assetId);
    deduped.push(asset);
    totalAssetBytes += asset.bytes.byteLength;
  }

  const manifest: AssetManifestEntry[] = [];
  let offset = 0;
  for (const asset of deduped) {
    manifest.push({
      assetId: asset.assetId,
      byteOffset: offset,
      byteLength: asset.bytes.byteLength,
      format: asset.format,
    });
    offset += asset.bytes.byteLength;
  }

  const headerObj = buildHeader(manifest);
  const headerBytes = new TextEncoder().encode(JSON.stringify(headerObj));
  const payload = new Uint8Array(4 + headerBytes.byteLength + totalAssetBytes);
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  view.setUint32(0, headerBytes.byteLength, true);
  payload.set(headerBytes, 4);

  let writePos = 4 + headerBytes.byteLength;
  for (const asset of deduped) {
    payload.set(asset.bytes, writePos);
    writePos += asset.bytes.byteLength;
  }

  return { payload, manifest };
}

function pageHasEdits(page: SessionPage): boolean {
  return (
    page.rotation !== 0 ||
    page.cropBox !== undefined ||
    page.redactions.length > 0 ||
    page.signatures.length > 0
  );
}

function sessionHasEdits(session: DocumentSession, targetPages: SessionPage[]): boolean {
  if (session.dirty || session.watermark || session.pageNumbers) return true;
  const sourceIds = Object.keys(session.sources);
  if (sourceIds.length !== 1) return true;
  const sourceMeta = session.sources[sourceIds[0]];
  if (!sourceMeta || targetPages.length !== sourceMeta.pageCount) return true;
  for (let i = 0; i < targetPages.length; i++) {
    const p = targetPages[i];
    if (p.sourcePageIndex !== i + 1 || pageHasEdits(p)) {
      return true;
    }
  }
  return false;
}

async function buildPagePlansWithOverlays(
  session: DocumentSession,
  targetPages: SessionPage[],
  assets: BinaryAssetInput[],
  renderFlattenedPage: (page: SessionPage) => Promise<Uint8Array>,
  getPageSizePt?: (page: SessionPage) => Promise<{ width: number; height: number }>
): Promise<ExportPagePlan[]> {
  const { projectMediaBoxRectToVisibleBox } = await import('./coordMath');
  const { parsePageRanges } = await import('./pageRanges');
  const {
    computePageNumberVisibleRect,
    computeWatermarkVisibleRect,
    dataUrlToPngBytes,
    renderPageNumberPng,
    renderWatermarkPng,
  } = await import('./overlayRenderer');

  let wmAsset: { assetId: string; width: number; height: number } | null = null;
  if (session.watermark) {
    const rendered = await renderWatermarkPng(session.watermark);
    const assetId = 'watermark_shared';
    assets.push({ assetId, bytes: rendered.bytes, format: 'png' });
    wmAsset = { assetId, width: rendered.width, height: rendered.height };
  }

  const sigAssetCache = new Set<string>();
  const pnPages = session.pageNumbers
    ? new Set(parsePageRanges(session.pageNumbers.pageRange, targetPages.length).pages)
    : null;

  const pagePlans: ExportPagePlan[] = [];
  for (let i = 0; i < targetPages.length; i++) {
    const page = targetPages[i];
    const pageNum1Based = i + 1;

    let flattenedAssetId: string | undefined;
    if (page.redactions.length > 0) {
      flattenedAssetId = `flat_${page.pageId}`;
      const jpegBytes = await renderFlattenedPage(page);
      assets.push({ assetId: flattenedAssetId, bytes: jpegBytes, format: 'jpeg' });
    }

    const overlays: OverlayPlacement[] = [];

    for (const sig of page.signatures) {
      const sigAsset = session.signatureAssets[sig.assetId];
      if (!sigAsset) continue;
      const vis = projectMediaBoxRectToVisibleBox(sig.rect, page.cropBox, page.rotation);
      if (!vis) continue;
      if (!sigAssetCache.has(sig.assetId)) {
        const rendered = await dataUrlToPngBytes(sigAsset.pngDataUrl);
        assets.push({ assetId: sig.assetId, bytes: rendered.bytes, format: 'png' });
        sigAssetCache.add(sig.assetId);
      }
      overlays.push({ assetId: sig.assetId, visibleRect: vis, opacity: 1.0 });
    }

    if (wmAsset && session.watermark) {
      const sz = getPageSizePt
        ? await getPageSizePt(page)
        : { width: 595, height: 842 };
      const vis = computeWatermarkVisibleRect(
        wmAsset.width,
        wmAsset.height,
        sz.width,
        sz.height,
        session.watermark.scale
      );
      overlays.push({
        assetId: wmAsset.assetId,
        visibleRect: vis,
        opacity: session.watermark.opacity,
      });
    }

    if (session.pageNumbers && pnPages && pnPages.has(pageNum1Based)) {
      const displayNum = session.pageNumbers.startNumber + (pageNum1Based - 1);
      const label = session.pageNumbers.template
        .replace(/\{page\}/g, String(displayNum))
        .replace(/\{total\}/g, String(targetPages.length));
      const rendered = await renderPageNumberPng(label, session.pageNumbers.fontSizePt);
      const assetId = `pn_${pageNum1Based}_${label}`;
      assets.push({ assetId, bytes: rendered.bytes, format: 'png' });
      const sz = getPageSizePt
        ? await getPageSizePt(page)
        : { width: 595, height: 842 };
      const vis = computePageNumberVisibleRect(
        rendered.width,
        rendered.height,
        sz.width,
        sz.height,
        session.pageNumbers.position,
        session.pageNumbers.marginPt
      );
      overlays.push({ assetId, visibleRect: vis, opacity: 1.0 });
    }

    pagePlans.push({
      sourceId: page.sourceId,
      sourcePageIndex: page.sourcePageIndex,
      rotationDelta: page.rotation,
      cropBox: page.cropBox,
      flattenedAssetId,
      overlays,
    });
  }

  return pagePlans;
}

export async function buildAndExportPdf(
  session: DocumentSession,
  options: {
    pages?: SessionPage[];
    compression?: CompressRule;
    outputPath: string;
    renderFlattenedPage: (page: SessionPage) => Promise<Uint8Array>;
    getPageSizePt?: (page: SessionPage) => Promise<{ width: number; height: number }>;
  }
): Promise<OperationReport> {
  const targetPages = options.pages ?? session.pages;
  const assets: BinaryAssetInput[] = [];
  const pagePlans = await buildPagePlansWithOverlays(
    session,
    targetPages,
    assets,
    options.renderFlattenedPage,
    options.getPageSizePt
  );

  const compression = options.compression ?? session.compression;
  const hasSessionEdits = sessionHasEdits(session, targetPages);

  const { payload } = packFramedBinaryPayload<ExportPdfRequest>(
    (manifest) => {
      const plan: ExportPlan = {
        pages: pagePlans,
        assets: manifest,
        compression,
        protect: session.protect,
        hasSessionEdits,
      };
      return {
        plan,
        outputPath: options.outputPath,
      };
    },
    assets
  );

  return await invoke<OperationReport>('export_pdf', payload);
}

export async function buildAndExportSplitPdfs(
  session: DocumentSession,
  groups: SessionPage[][],
  options: {
    outputDir: string;
    baseName: string;
    renderFlattenedPage: (page: SessionPage) => Promise<Uint8Array>;
    getPageSizePt?: (page: SessionPage) => Promise<{ width: number; height: number }>;
  }
): Promise<SplitExportReport> {
  const assets: BinaryAssetInput[] = [];
  const plans: ExportPlan[] = [];

  for (const group of groups) {
    const pagePlans = await buildPagePlansWithOverlays(
      session,
      group,
      assets,
      options.renderFlattenedPage,
      options.getPageSizePt
    );

    plans.push({
      pages: pagePlans,
      assets: [],
      compression: session.compression,
      protect: session.protect,
      hasSessionEdits: true,
    });
  }

  const { payload } = packFramedBinaryPayload<ExportSplitRequest>(
    (manifest) => ({
      plans,
      assets: manifest,
      outputDir: options.outputDir,
      baseName: options.baseName,
    }),
    assets
  );

  return await invoke<SplitExportReport>('export_split_pdfs', payload);
}
