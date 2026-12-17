import type {
  PageNumberRule,
  SessionPage,
  SignatureAsset,
  WatermarkRule,
} from '../types/index';
import {
  mediaBoxRectToViewportRect,
  projectMediaBoxRectToVisibleBox,
} from './coordMath';
import { applyMosaicToCanvas } from './mosaicFilter';
import {
  computePageNumberVisibleRect,
  computeWatermarkVisibleRect,
  renderPageNumberPng,
  renderWatermarkPng,
} from './overlayRenderer';
import { parsePageRanges } from './pageRanges';
import type { PdfDocManager } from './pdfRenderer';

export interface ComposePageOptions {
  includeRedactions?: boolean;
  includeCrop?: boolean;
  includeOverlays?: boolean;
  watermark?: WatermarkRule;
  pageNumbers?: PageNumberRule;
  pageNumberIndex?: number;
  totalPages?: number;
  signatureAssets?: Record<string, SignatureAsset>;
}

async function drawDataUrlInVisibleBox(
  ctx: CanvasRenderingContext2D,
  src: string | Uint8Array,
  x: number,
  y: number,
  w: number,
  h: number,
  opacity: number
) {
  const url =
    typeof src === 'string'
      ? src
      : URL.createObjectURL(new Blob([src.buffer as ArrayBuffer], { type: 'image/png' }));
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('오버레이 이미지를 불러오지 못했습니다.'));
      img.src = url;
    });
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, opacity));
    ctx.drawImage(img, x, y, w, h);
    ctx.restore();
  } finally {
    if (typeof src !== 'string') {
      URL.revokeObjectURL(url);
    }
  }
}

/**
 * Render a `SessionPage` onto an offscreen canvas in canonical pipeline order:
 * `rotation -> redactions -> crop -> overlays`.
 */
export async function composeSessionPageToCanvas(
  manager: PdfDocManager,
  page: SessionPage,
  scale: number = 1.5,
  options: ComposePageOptions = {}
): Promise<HTMLCanvasElement> {
  const {
    includeRedactions = true,
    includeCrop = true,
    includeOverlays = true,
    watermark,
    pageNumbers,
    pageNumberIndex = 1,
    totalPages = 1,
    signatureAssets = {},
  } = options;

  const pdfPage = await manager.getPage(page.sourcePageIndex);
  const pageRotation = (pdfPage.rotate + page.rotation) % 360;
  const viewport = pdfPage.getViewport({ scale, rotation: pageRotation });
  const unscaledViewport = pdfPage.getViewport({ scale: 1.0, rotation: pageRotation });
  const mediaBox = (pdfPage.view as [number, number, number, number]) ?? [
    0,
    0,
    unscaledViewport.width,
    unscaledViewport.height,
  ];

  const baseCanvas = document.createElement('canvas');
  baseCanvas.width = Math.max(1, Math.floor(viewport.width));
  baseCanvas.height = Math.max(1, Math.floor(viewport.height));
  const baseCtx = baseCanvas.getContext('2d', { willReadFrequently: true });
  if (!baseCtx) throw new Error('캔버스 2D 컨텍스트를 생성할 수 없습니다.');

  await pdfPage.render({ canvasContext: baseCtx, viewport }).promise;

  if (includeRedactions && page.redactions.length > 0) {
    for (const r of page.redactions) {
      const box = mediaBoxRectToViewportRect(
        r.rect,
        mediaBox,
        (x, y) => viewport.convertToViewportPoint(x, y) as [number, number]
      );
      if (r.style === 'blackout') {
        baseCtx.fillStyle = '#000000';
        baseCtx.fillRect(box.left, box.top, box.width, box.height);
      } else if (r.style === 'whiteout') {
        baseCtx.fillStyle = '#ffffff';
        baseCtx.fillRect(box.left, box.top, box.width, box.height);
      } else if (r.style === 'mosaic') {
        applyMosaicToCanvas(
          baseCtx,
          box.left,
          box.top,
          box.width,
          box.height,
          (r.blockSize || 14) * scale
        );
      }
    }
  }

  let outCanvas = baseCanvas;
  let visibleWidthPt = unscaledViewport.width;
  let visibleHeightPt = unscaledViewport.height;

  if (includeCrop && page.cropBox) {
    const visibleCrop = projectMediaBoxRectToVisibleBox(
      page.cropBox,
      undefined,
      page.rotation
    );
    if (visibleCrop) {
      const sx = Math.max(0, Math.floor(visibleCrop.x * baseCanvas.width));
      const sy = Math.max(0, Math.floor(visibleCrop.y * baseCanvas.height));
      const sw = Math.max(1, Math.floor(visibleCrop.width * baseCanvas.width));
      const sh = Math.max(1, Math.floor(visibleCrop.height * baseCanvas.height));

      const cropped = document.createElement('canvas');
      cropped.width = sw;
      cropped.height = sh;
      const cctx = cropped.getContext('2d', { willReadFrequently: true });
      if (cctx) {
        cctx.drawImage(baseCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
        baseCanvas.width = 0;
        baseCanvas.height = 0;
        outCanvas = cropped;
        visibleWidthPt = unscaledViewport.width * visibleCrop.width;
        visibleHeightPt = unscaledViewport.height * visibleCrop.height;
      }
    }
  }

  if (includeOverlays) {
    const ctx = outCanvas.getContext('2d');
    if (ctx) {
      for (const sig of page.signatures) {
        const asset = signatureAssets[sig.assetId];
        if (!asset) continue;
        const vis = projectMediaBoxRectToVisibleBox(sig.rect, page.cropBox, page.rotation);
        if (!vis) continue;
        await drawDataUrlInVisibleBox(
          ctx,
          asset.pngDataUrl,
          vis.x * outCanvas.width,
          vis.y * outCanvas.height,
          vis.width * outCanvas.width,
          vis.height * outCanvas.height,
          1.0
        );
      }

      if (watermark) {
        const wmAsset = await renderWatermarkPng(watermark);
        const vis = computeWatermarkVisibleRect(
          wmAsset.width,
          wmAsset.height,
          visibleWidthPt,
          visibleHeightPt,
          watermark.scale
        );
        await drawDataUrlInVisibleBox(
          ctx,
          wmAsset.bytes,
          vis.x * outCanvas.width,
          vis.y * outCanvas.height,
          vis.width * outCanvas.width,
          vis.height * outCanvas.height,
          watermark.opacity
        );
      }

      if (pageNumbers) {
        const parsed = parsePageRanges(pageNumbers.pageRange, totalPages);
        if (parsed.pages.includes(pageNumberIndex)) {
          const displayNum = pageNumbers.startNumber + (pageNumberIndex - 1);
          const label = pageNumbers.template
            .replace(/\{page\}/g, String(displayNum))
            .replace(/\{total\}/g, String(totalPages));
          const pnAsset = await renderPageNumberPng(label, pageNumbers.fontSizePt);
          const vis = computePageNumberVisibleRect(
            pnAsset.width,
            pnAsset.height,
            visibleWidthPt,
            visibleHeightPt,
            pageNumbers.position,
            pageNumbers.marginPt
          );
          await drawDataUrlInVisibleBox(
            ctx,
            pnAsset.bytes,
            vis.x * outCanvas.width,
            vis.y * outCanvas.height,
            vis.width * outCanvas.width,
            vis.height * outCanvas.height,
            1.0
          );
        }
      }
    }
  }

  pdfPage.cleanup();
  return outCanvas;
}
