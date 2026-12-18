import { invoke } from '@tauri-apps/api/core';
import type * as PdfJsTypes from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { RedactionItem } from '../types/index';
import { mediaBoxRectToViewportRect } from './coordMath';
import { applyMosaicToCanvas } from './mosaicFilter';

let pdfjsPromise: Promise<typeof PdfJsTypes> | null = null;

async function loadPdfJs(): Promise<typeof PdfJsTypes> {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist')
      .then((mod) => {
        mod.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
        return mod;
      })
      .catch((err) => {
        pdfjsPromise = null;
        throw err;
      });
  }
  return pdfjsPromise;
}

export interface PageDimensions {
  width: number;
  height: number;
  canvasWidth: number;
  canvasHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  scale: number;
  rotation: number;
  mediaBox: [number, number, number, number];
  viewport: PdfJsTypes.PageViewport;
}

export class PdfDocManager {
  private pdfDoc: PdfJsTypes.PDFDocumentProxy | null = null;
  private currentRenderTask: PdfJsTypes.RenderTask | null = null;
  private renderSeq = 0;

  async loadFromUint8Array(data: Uint8Array): Promise<number> {
    const pdfjsLib = await loadPdfJs();
    const loadingTask = pdfjsLib.getDocument({
      data,
      cMapUrl: 'cmaps/',
      cMapPacked: true,
    });
    this.pdfDoc = await loadingTask.promise;
    return this.pdfDoc.numPages;
  }

  getNumPages(): number {
    return this.pdfDoc ? this.pdfDoc.numPages : 0;
  }

  async getPage(pageNum: number): Promise<PdfJsTypes.PDFPageProxy> {
    if (!this.pdfDoc) throw new Error('PDF 문서가 로드되지 않았습니다.');
    return await this.pdfDoc.getPage(pageNum);
  }

  cancelCurrentRender() {
    if (this.currentRenderTask) {
      try {
        this.currentRenderTask.cancel();
      } catch {
        // Ignore cancellation errors.
      }
      this.currentRenderTask = null;
    }
  }

  async renderPage(
    pageNum: number,
    canvas: HTMLCanvasElement,
    scale: number = 1.0,
    rotation: number = 0
  ): Promise<PageDimensions> {
    if (!this.pdfDoc) throw new Error('PDF 문서가 로드되지 않았습니다.');

    const seq = ++this.renderSeq;
    this.cancelCurrentRender();

    const page = await this.pdfDoc.getPage(pageNum);
    const pageRotation = (page.rotate + (rotation || 0)) % 360;
    const viewport = page.getViewport({ scale, rotation: pageRotation });
    const unscaledViewport = page.getViewport({ scale: 1.0, rotation: pageRotation });
    const mediaBox = (page.view as [number, number, number, number]) ?? [0, 0, unscaledViewport.width, unscaledViewport.height];

    const dpr = window.devicePixelRatio || 1;
    const rawW = viewport.width * dpr;
    const rawH = viewport.height * dpr;
    const maxDim = 4096;
    const dimScale = Math.max(rawW, rawH) > maxDim ? maxDim / Math.max(rawW, rawH) : 1;
    const effectiveDpr = dpr * dimScale;

    canvas.width = Math.max(1, Math.floor(viewport.width * effectiveDpr));
    canvas.height = Math.max(1, Math.floor(viewport.height * effectiveDpr));
    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('2D 캔버스 컨텍스트를 가져올 수 없습니다.');

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const transform = effectiveDpr !== 1 ? [effectiveDpr, 0, 0, effectiveDpr, 0, 0] : undefined;
    const task = page.render({
      canvasContext: ctx,
      viewport,
      ...(transform ? { transform } : {}),
    });
    this.currentRenderTask = task;
    try {
      await task.promise;
    } finally {
      if (this.currentRenderTask === task) {
        this.currentRenderTask = null;
      }
      page.cleanup();
    }
    if (seq !== this.renderSeq) throw { name: 'RenderingCancelledException' };

    return {
      width: unscaledViewport.width,
      height: unscaledViewport.height,
      canvasWidth: canvas.width,
      canvasHeight: canvas.height,
      viewportWidth: viewport.width,
      viewportHeight: viewport.height,
      scale,
      rotation: viewport.rotation,
      mediaBox,
      viewport,
    };
  }

  async renderThumbnail(
    pageNum: number,
    maxDim: number = 200,
    rotation: number = 0
  ): Promise<string> {
    if (!this.pdfDoc) return '';
    try {
      const page = await this.pdfDoc.getPage(pageNum);
      const pageRotation = (page.rotate + (rotation || 0)) % 360;
      const unscaled = page.getViewport({ scale: 1.0, rotation: pageRotation });
      const scale = Math.min(maxDim / unscaled.width, maxDim / unscaled.height);
      const viewport = page.getViewport({ scale, rotation: pageRotation });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      const ctx = canvas.getContext('2d');
      if (!ctx) return '';

      await page.render({ canvasContext: ctx, viewport }).promise;
      const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
      page.cleanup();
      canvas.width = 0;
      canvas.height = 0;
      return dataUrl;
    } catch {
      return '';
    }
  }

  /**
   * Render a redacted page at rotation = 0 in PDF.js native `page.view` space
   * and return raw JPEG bytes for Stage 2 pipeline flattening.
   */
  async renderFlattenedRedactedPage(
    pageNum: number,
    pageRedactions: RedactionItem[],
    scale: number = 2.0
  ): Promise<Uint8Array> {
    if (!this.pdfDoc) throw new Error('PDF 문서가 로드되지 않았습니다.');
    const page = await this.pdfDoc.getPage(pageNum);
    const viewport = page.getViewport({ scale, rotation: 0 });
    const mediaBox = (page.view as [number, number, number, number]) ?? [0, 0, viewport.width / scale, viewport.height / scale];

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('캔버스 2D 컨텍스트를 생성할 수 없습니다.');

    await page.render({ canvasContext: ctx, viewport }).promise;

    for (const r of pageRedactions) {
      const box = mediaBoxRectToViewportRect(
        r.rect,
        mediaBox,
        (x, y) => viewport.convertToViewportPoint(x, y) as [number, number]
      );

      if (r.style === 'blackout') {
        ctx.fillStyle = '#000000';
        ctx.fillRect(box.left, box.top, box.width, box.height);
      } else if (r.style === 'whiteout') {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(box.left, box.top, box.width, box.height);
      } else if (r.style === 'mosaic') {
        applyMosaicToCanvas(
          ctx,
          box.left,
          box.top,
          box.width,
          box.height,
          (r.blockSize || 14) * scale
        );
      }
    }

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.9)
    );
    page.cleanup();
    canvas.width = 0;
    canvas.height = 0;

    if (!blob) {
      throw new Error('플래트닝 JPEG 생성에 실패했습니다.');
    }
    return new Uint8Array(await blob.arrayBuffer());
  }

  /** Render a single page to JPEG or PNG bytes capped at 4096 px max side. */
  async renderPageToImageBytes(
    pageNum: number,
    dpi: 72 | 150 | 300,
    format: 'jpeg' | 'png',
    quality: number,
    rotation: number = 0
  ): Promise<Uint8Array> {
    if (!this.pdfDoc) throw new Error('PDF 문서가 로드되지 않았습니다.');
    const page = await this.pdfDoc.getPage(pageNum);
    const pageRotation = (page.rotate + (rotation || 0)) % 360;
    const unscaled = page.getViewport({ scale: 1.0, rotation: pageRotation });
    const rawScale = dpi / 72;
    const maxScale = 4096 / Math.max(1, unscaled.width, unscaled.height);
    const scale = Math.min(rawScale, maxScale);
    const viewport = page.getViewport({ scale, rotation: pageRotation });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('캔버스 2D 컨텍스트를 생성할 수 없습니다.');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;

    const mime = format === 'png' ? 'image/png' : 'image/jpeg';
    const blob = await new Promise<Blob | null>((resolve) =>
      format === 'png'
        ? canvas.toBlob(resolve, mime)
        : canvas.toBlob(resolve, mime, Math.max(0.1, Math.min(1.0, quality)))
    );
    page.cleanup();
    canvas.width = 0;
    canvas.height = 0;
    if (!blob) throw new Error(`${format.toUpperCase()} 인코딩에 실패했습니다.`);
    return new Uint8Array(await blob.arrayBuffer());
  }

  /** Render a single page to JPEG bytes capped at 4096 px max side. */
  async renderPageToJpegBytes(
    pageNum: number,
    dpi: 72 | 150 | 300,
    quality: number,
    rotation: number = 0
  ): Promise<Uint8Array> {
    return this.renderPageToImageBytes(pageNum, dpi, 'jpeg', quality, rotation);
  }

  /** Render a page to ImageData (1.5x scale, 4096 px max side) for visual pixel diff. */
  async renderPageToImageData(
    pageNum: number,
    targetScale: number = 1.5
  ): Promise<ImageData> {
    if (!this.pdfDoc) throw new Error('PDF 문서가 로드되지 않았습니다.');
    const page = await this.pdfDoc.getPage(pageNum);
    const unscaled = page.getViewport({ scale: 1.0 });
    const maxScale = 4096 / Math.max(1, unscaled.width, unscaled.height);
    const scale = Math.min(targetScale, maxScale);
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('캔버스 2D 컨텍스트를 생성할 수 없습니다.');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    page.cleanup();
    canvas.width = 0;
    canvas.height = 0;
    return data;
  }

  destroy() {
    this.renderSeq++;
    this.cancelCurrentRender();
    if (this.pdfDoc) {
      this.pdfDoc.destroy();
      this.pdfDoc = null;
    }
  }
}

export class PdfDocManagerMap {
  private managers = new Map<string, PdfDocManager>();
  private pendingLoads = new Map<string, Promise<PdfDocManager>>();

  get(sourceId: string): PdfDocManager | null {
    return this.managers.get(sourceId) ?? null;
  }

  async ensureLoaded(sourceId: string): Promise<PdfDocManager> {
    const existingManager = this.managers.get(sourceId);
    if (existingManager) return existingManager;

    const pending = this.pendingLoads.get(sourceId);
    if (pending) return pending;

    const loadPromise = (async () => {
      const buffer = await invoke<ArrayBuffer>('doc_get_bytes', { sourceId });
      const manager = new PdfDocManager();
      await manager.loadFromUint8Array(new Uint8Array(buffer));
      this.managers.set(sourceId, manager);
      return manager;
    })();

    this.pendingLoads.set(sourceId, loadPromise);
    try {
      return await loadPromise;
    } finally {
      this.pendingLoads.delete(sourceId);
    }
  }

  release(sourceId: string) {
    const manager = this.managers.get(sourceId);
    if (manager) {
      manager.destroy();
      this.managers.delete(sourceId);
    }
    void invoke('doc_close', { sourceId }).catch(() => {});
  }

  clear() {
    for (const sourceId of Array.from(this.managers.keys())) {
      this.release(sourceId);
    }
  }
}
