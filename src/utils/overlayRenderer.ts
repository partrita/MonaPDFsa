import type { PageNumberPosition, VisibleBoxRect, WatermarkRule } from '../types/index';

export interface RasterOverlayAsset {
  bytes: Uint8Array;
  width: number;
  height: number;
}

async function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/png')
  );
  if (!blob) {
    throw new Error('PNG 이미지 생성에 실패했습니다.');
  }
  return new Uint8Array(await blob.arrayBuffer());
}

export async function dataUrlToPngBytes(
  dataUrl: string
): Promise<RasterOverlayAsset> {
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('이미지를 불러오지 못했습니다.'));
    img.src = dataUrl;
  });
  const width = Math.max(1, img.naturalWidth);
  const height = Math.max(1, img.naturalHeight);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('캔버스 2D 컨텍스트를 생성할 수 없습니다.');
  ctx.drawImage(img, 0, 0, width, height);
  const bytes = await canvasToPngBytes(canvas);
  canvas.width = 0;
  canvas.height = 0;
  return { bytes, width, height };
}

/**
 * Render a tightly cropped transparent RGBA PNG at 1.0 opacity for a WatermarkRule (300 DPI scale).
 */
export async function renderWatermarkPng(
  rule: WatermarkRule
): Promise<RasterOverlayAsset> {
  const rad = (rule.angleDeg * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));

  if (rule.kind === 'image' && rule.imageDataUrl) {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('워터마크 이미지를 불러오지 못했습니다.'));
      img.src = rule.imageDataUrl!;
    });
    const srcW = Math.max(1, img.naturalWidth);
    const srcH = Math.max(1, img.naturalHeight);
    const maxDim = 900;
    const fit = Math.min(1, maxDim / Math.max(srcW, srcH));
    const dw = srcW * fit;
    const dh = srcH * fit;
    const bw = Math.max(16, Math.ceil(dw * cos + dh * sin));
    const bh = Math.max(16, Math.ceil(dw * sin + dh * cos));

    const canvas = document.createElement('canvas');
    canvas.width = bw;
    canvas.height = bh;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('캔버스 2D 컨텍스트를 생성할 수 없습니다.');
    ctx.translate(bw / 2, bh / 2);
    ctx.rotate(rad);
    ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
    const bytes = await canvasToPngBytes(canvas);
    canvas.width = 0;
    canvas.height = 0;
    return { bytes, width: bw, height: bh };
  }

  const text = (rule.text ?? '').trim() || 'CONFIDENTIAL';
  const fontPx = 180;
  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d');
  if (!mctx) throw new Error('캔버스 2D 컨텍스트를 생성할 수 없습니다.');
  mctx.font = `700 ${fontPx}px sans-serif`;
  const metrics = mctx.measureText(text);
  const textW = Math.max(40, Math.ceil(metrics.width + 48));
  const textH = Math.ceil(fontPx * 1.35);

  const bw = Math.max(16, Math.ceil(textW * cos + textH * sin));
  const bh = Math.max(16, Math.ceil(textW * sin + textH * cos));

  const canvas = document.createElement('canvas');
  canvas.width = bw;
  canvas.height = bh;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('캔버스 2D 컨텍스트를 생성할 수 없습니다.');
  ctx.translate(bw / 2, bh / 2);
  ctx.rotate(rad);
  ctx.font = `700 ${fontPx}px sans-serif`;
  ctx.fillStyle = '#374151';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 0, 0);

  const bytes = await canvasToPngBytes(canvas);
  canvas.width = 0;
  canvas.height = 0;
  return { bytes, width: bw, height: bh };
}

/**
 * Render a tightly cropped transparent RGBA PNG at 150 DPI for a page number badge.
 */
export async function renderPageNumberPng(
  label: string,
  fontSizePt: number
): Promise<RasterOverlayAsset> {
  const dpiScale = 150 / 72;
  const fontPx = Math.max(12, Math.round(fontSizePt * dpiScale));
  const padX = Math.round(fontPx * 0.4);
  const padY = Math.round(fontPx * 0.25);

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('캔버스 2D 컨텍스트를 생성할 수 없습니다.');
  ctx.font = `600 ${fontPx}px sans-serif`;
  const metrics = ctx.measureText(label);
  const width = Math.max(16, Math.ceil(metrics.width + padX * 2));
  const height = Math.max(16, Math.ceil(fontPx * 1.25 + padY * 2));

  canvas.width = width;
  canvas.height = height;
  const drawCtx = canvas.getContext('2d');
  if (!drawCtx) throw new Error('캔버스 2D 컨텍스트를 생성할 수 없습니다.');
  drawCtx.font = `600 ${fontPx}px sans-serif`;
  drawCtx.fillStyle = '#111827';
  drawCtx.textAlign = 'center';
  drawCtx.textBaseline = 'middle';
  drawCtx.fillText(label, width / 2, height / 2);

  const bytes = await canvasToPngBytes(canvas);
  canvas.width = 0;
  canvas.height = 0;
  return { bytes, width, height };
}

/**
 * Compute centered proportional `VisibleBoxRect` for a watermark inside a visible page box.
 */
export function computeWatermarkVisibleRect(
  assetWidth: number,
  assetHeight: number,
  pageVisibleWidthPt: number,
  pageVisibleHeightPt: number,
  scale: number
): VisibleBoxRect {
  const clampedScale = Math.max(0.1, Math.min(1.0, scale));
  const aspect = assetHeight / Math.max(1, assetWidth);
  let wNorm = clampedScale;
  let hNorm = (wNorm * pageVisibleWidthPt * aspect) / Math.max(1, pageVisibleHeightPt);
  if (hNorm > clampedScale) {
    hNorm = clampedScale;
    wNorm = (hNorm * pageVisibleHeightPt) / Math.max(1, pageVisibleWidthPt * aspect);
  }
  return {
    x: (1 - wNorm) / 2,
    y: (1 - hNorm) / 2,
    width: wNorm,
    height: hNorm,
  };
}

/**
 * Compute `VisibleBoxRect` for a 150 DPI page number badge placed at `position`.
 */
export function computePageNumberVisibleRect(
  assetWidth: number,
  assetHeight: number,
  pageVisibleWidthPt: number,
  pageVisibleHeightPt: number,
  position: PageNumberPosition,
  marginPt: number
): VisibleBoxRect {
  const ptScale = 72 / 150;
  const wNorm = Math.min(0.8, (assetWidth * ptScale) / Math.max(1, pageVisibleWidthPt));
  const hNorm = Math.min(0.2, (assetHeight * ptScale) / Math.max(1, pageVisibleHeightPt));
  const mx = Math.min(0.2, marginPt / Math.max(1, pageVisibleWidthPt));
  const my = Math.min(0.2, marginPt / Math.max(1, pageVisibleHeightPt));

  let x = (1 - wNorm) / 2;
  if (position.endsWith('left')) x = mx;
  else if (position.endsWith('right')) x = Math.max(0, 1 - mx - wNorm);

  let y = Math.max(0, 1 - my - hNorm);
  if (position.startsWith('top')) y = my;

  return { x, y, width: wNorm, height: hNorm };
}
