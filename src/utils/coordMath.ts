import type { MediaBoxRect, VisibleBoxRect } from '../types/index';

export function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function normalizeBox(box: [number, number, number, number]): [number, number, number, number] {
  const mx0 = Math.min(box[0], box[2]);
  const my0 = Math.min(box[1], box[3]);
  const mx1 = Math.max(box[0], box[2]);
  const my1 = Math.max(box[1], box[3]);
  return [mx0, my0, mx1, my1];
}

/** Convert two PDF user-space points into a top-left normalized MediaBoxRect in [0, 1]. */
export function pdfPointsToMediaBoxRect(
  p1: [number, number],
  p2: [number, number],
  mediaBox: [number, number, number, number]
): MediaBoxRect {
  const [mx0, my0, mx1, my1] = normalizeBox(mediaBox);
  const mw = Math.max(1e-6, mx1 - mx0);
  const mh = Math.max(1e-6, my1 - my0);

  const px0 = Math.min(p1[0], p2[0]);
  const px1 = Math.max(p1[0], p2[0]);
  const py0 = Math.min(p1[1], p2[1]);
  const py1 = Math.max(p1[1], p2[1]);

  const x = clamp01((px0 - mx0) / mw);
  const right = clamp01((px1 - mx0) / mw);
  const y = clamp01((my1 - py1) / mh);
  const bottom = clamp01((my1 - py0) / mh);

  return {
    x,
    y,
    width: Math.max(0, right - x),
    height: Math.max(0, bottom - y),
  };
}

/** Convert a top-left normalized MediaBoxRect into PDF user-space [x0, y0, x1, y1] (bottom-left origin). */
export function mediaBoxRectToPdfPoints(
  rect: MediaBoxRect,
  mediaBox: [number, number, number, number]
): [number, number, number, number] {
  const [mx0, my0, mx1, my1] = normalizeBox(mediaBox);
  const mw = mx1 - mx0;
  const mh = my1 - my0;

  const x0 = mx0 + clamp01(rect.x) * mw;
  const x1 = mx0 + clamp01(rect.x + rect.width) * mw;
  const y1 = my1 - clamp01(rect.y) * mh;
  const y0 = my1 - clamp01(rect.y + rect.height) * mh;
  return [x0, y0, x1, y1];
}

/** Map a MediaBoxRect onto HTML viewport coordinates using PDF.js `convertToViewportPoint`. */
export function mediaBoxRectToViewportRect(
  rect: MediaBoxRect,
  mediaBox: [number, number, number, number],
  convertToViewportPoint: (x: number, y: number) => [number, number]
): { left: number; top: number; width: number; height: number } {
  const [x0, y0, x1, y1] = mediaBoxRectToPdfPoints(rect, mediaBox);
  const v1 = convertToViewportPoint(x0, y0);
  const v2 = convertToViewportPoint(x1, y1);
  const left = Math.min(v1[0], v2[0]);
  const top = Math.min(v1[1], v2[1]);
  const width = Math.abs(v2[0] - v1[0]);
  const height = Math.abs(v2[1] - v1[1]);
  return { left, top, width, height };
}

/** Map HTML viewport coordinates onto a MediaBoxRect using PDF.js `convertToPdfPoint`. */
export function viewportRectToMediaBoxRect(
  left: number,
  top: number,
  width: number,
  height: number,
  mediaBox: [number, number, number, number],
  convertToPdfPoint: (x: number, y: number) => [number, number]
): MediaBoxRect {
  const p1 = convertToPdfPoint(left, top);
  const p2 = convertToPdfPoint(left + width, top + height);
  return pdfPointsToMediaBoxRect(p1, p2, mediaBox);
}

/** Clamp a crop rectangle to non-degenerate [0, 1] bounds. */
export function clampCropBox(rect: MediaBoxRect): MediaBoxRect | null {
  const x = clamp01(rect.x);
  const y = clamp01(rect.y);
  const right = clamp01(rect.x + rect.width);
  const bottom = clamp01(rect.y + rect.height);
  const width = right - x;
  const height = bottom - y;
  if (width <= 0.005 || height <= 0.005) {
    return null;
  }
  return { x, y, width, height };
}

/** Project a content-bound MediaBoxRect into post-crop, post-rotation VisibleBoxRect. */
export function projectMediaBoxRectToVisibleBox(
  rect: MediaBoxRect,
  cropBox: MediaBoxRect | undefined,
  rotation: 0 | 90 | 180 | 270
): VisibleBoxRect | null {
  const crop = cropBox ?? { x: 0, y: 0, width: 1, height: 1 };
  if (crop.width <= 0 || crop.height <= 0) return null;

  const ix0 = Math.max(crop.x, rect.x);
  const iy0 = Math.max(crop.y, rect.y);
  const ix1 = Math.min(crop.x + crop.width, rect.x + rect.width);
  const iy1 = Math.min(crop.y + crop.height, rect.y + rect.height);

  if (ix1 <= ix0 || iy1 <= iy0) {
    return null;
  }

  const cx = (ix0 - crop.x) / crop.width;
  const cy = (iy0 - crop.y) / crop.height;
  const cw = (ix1 - ix0) / crop.width;
  const ch = (iy1 - iy0) / crop.height;

  switch (rotation) {
    case 0:
      return { x: cx, y: cy, width: cw, height: ch };
    case 90:
      return { x: 1 - cy - ch, y: cx, width: ch, height: cw };
    case 180:
      return { x: 1 - cx - cw, y: 1 - cy - ch, width: cw, height: ch };
    case 270:
      return { x: cy, y: 1 - cx - cw, width: ch, height: cw };
  }
}
