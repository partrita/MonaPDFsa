import React, { useEffect, useRef, useState } from 'react';
import type { PdfDocManager, PageDimensions } from '../utils/pdfRenderer';
import { RedactionOverlay } from './RedactionOverlay';
import { CropOverlay } from './CropOverlay';
import { SignatureOverlay } from './SignatureOverlay';
import {
  MediaBoxRect,
  PageNumberRule,
  RedactionItem,
  RedactionMode,
  SessionPage,
  SignatureAsset,
  WatermarkRule,
} from '../types';
import { parsePageRanges } from '../utils/pageRanges';
import { Loader2, FileUp, AlertTriangle } from 'lucide-react';

interface PdfViewerProps {
  docManager: PdfDocManager | null;
  activePage: SessionPage | null;
  currentPageNumber: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  scale: number;
  mode: RedactionMode;
  blockSize: number;
  hasDigitalSignature: boolean;
  watermark?: WatermarkRule;
  pageNumbers?: PageNumberRule;
  signatureAssets: Record<string, SignatureAsset>;
  selectedRedactionId: string | null;
  onAddRedaction: (item: RedactionItem) => void;
  onUpdateRedaction: (
    id: string,
    updates: Partial<Pick<RedactionItem, 'rect' | 'blockSize' | 'imageData'>>
  ) => void;
  onRemoveRedaction: (id: string) => void;
  onSelectRedaction: (id: string | null) => void;
  onChangeCropBox: (rect: MediaBoxRect | undefined) => void;
  onUpdateSignature: (id: string, rect: MediaBoxRect) => void;
  onRemoveSignature: (id: string) => void;
  onOpenFile: () => void;
  hasDocument: boolean;
}

export const PdfViewer: React.FC<PdfViewerProps> = ({
  docManager,
  activePage,
  currentPageNumber,
  totalPages,
  onPageChange,
  scale,
  mode,
  blockSize,
  hasDigitalSignature,
  watermark,
  pageNumbers,
  signatureAssets,
  selectedRedactionId,
  onAddRedaction,
  onUpdateRedaction,
  onRemoveRedaction,
  onSelectRedaction,
  onChangeCropBox,
  onUpdateSignature,
  onRemoveSignature,
  onOpenFile,
  hasDocument,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [dimensions, setDimensions] = useState<PageDimensions | null>(null);
  const [isRendering, setIsRendering] = useState(false);
  const lastPageTurnTimeRef = useRef(0);

  const [isPanning, setIsPanning] = useState(false);
  const [panStart, setPanStart] = useState<{
    x: number;
    y: number;
    scrollLeft: number;
    scrollTop: number;
  } | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !hasDocument) return;

    const handleWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return;

      const now = Date.now();
      if (now - lastPageTurnTimeRef.current < 300) return;

      const { scrollTop, scrollHeight, clientHeight } = container;
      const isAtBottom = scrollTop + clientHeight >= scrollHeight - 6;
      const isAtTop = scrollTop <= 6;
      const fitsInContainer = scrollHeight <= clientHeight + 10;

      if (e.deltaY > 15) {
        if ((fitsInContainer || isAtBottom) && currentPageNumber < totalPages) {
          e.preventDefault();
          lastPageTurnTimeRef.current = now;
          onPageChange(currentPageNumber + 1);
          setTimeout(() => {
            if (containerRef.current) containerRef.current.scrollTop = 0;
          }, 0);
        }
      } else if (e.deltaY < -15) {
        if ((fitsInContainer || isAtTop) && currentPageNumber > 1) {
          e.preventDefault();
          lastPageTurnTimeRef.current = now;
          onPageChange(currentPageNumber - 1);
          setTimeout(() => {
            if (containerRef.current) {
              containerRef.current.scrollTop =
                containerRef.current.scrollHeight - containerRef.current.clientHeight;
            }
          }, 0);
        }
      }
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      container.removeEventListener('wheel', handleWheel);
    };
  }, [currentPageNumber, totalPages, onPageChange, hasDocument]);

  useEffect(() => {
    let active = true;

    async function doRender() {
      if (!docManager || !canvasRef.current || !hasDocument || !activePage) return;
      setIsRendering(true);

      try {
        const dim = await docManager.renderPage(
          activePage.sourcePageIndex,
          canvasRef.current,
          scale,
          activePage.rotation
        );
        if (active) {
          setDimensions(dim);
        }
      } catch (err: any) {
        if (err?.name !== 'RenderingCancelledException') {
          console.error('Render error:', err);
        }
      } finally {
        if (active) {
          setIsRendering(false);
        }
      }
    }

    doRender();

    return () => {
      active = false;
      if (docManager) {
        docManager.cancelCurrentRender();
      }
    };
  }, [docManager, activePage, scale, hasDocument]);

  const handlePanMouseDown = (e: React.MouseEvent) => {
    if (mode !== 'hand' || !containerRef.current) return;
    setIsPanning(true);
    setPanStart({
      x: e.clientX,
      y: e.clientY,
      scrollLeft: containerRef.current.scrollLeft,
      scrollTop: containerRef.current.scrollTop,
    });
  };

  const handlePanMouseMove = (e: React.MouseEvent) => {
    if (!isPanning || !panStart || !containerRef.current) return;
    const dx = e.clientX - panStart.x;
    const dy = e.clientY - panStart.y;
    containerRef.current.scrollLeft = panStart.scrollLeft - dx;
    containerRef.current.scrollTop = panStart.scrollTop - dy;
  };

  const handlePanMouseUp = () => {
    setIsPanning(false);
    setPanStart(null);
  };

  if (!hasDocument || !activePage) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-gray-50 dark:bg-gray-900 select-none">
        <div className="max-w-md w-full p-8 rounded-2xl border-2 border-dashed border-gray-300 dark:border-gray-700 bg-white/50 dark:bg-gray-800/50 backdrop-blur flex flex-col items-center gap-4 shadow-sm">
          <div className="w-16 h-16 rounded-2xl bg-pine-50 dark:bg-pine-950/60 text-pine-600 dark:text-pine-400 flex items-center justify-center shadow-inner">
            <FileUp className="w-8 h-8" />
          </div>
          <div>
            <h3 className="text-base font-bold text-gray-900 dark:text-gray-100">
              열린 PDF 문서가 없습니다
            </h3>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
              PDF 또는 이미지(.png, .jpg) 파일을 드래그하여 놓거나 아래 버튼으로 열어보세요.
            </p>
          </div>
          <button
            onClick={onOpenFile}
            className="px-5 py-2.5 rounded-xl bg-pine-600 hover:bg-pine-700 text-white font-semibold text-xs shadow-md shadow-pine-600/25 transition active:scale-95"
          >
            PDF 열기
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      onMouseDown={handlePanMouseDown}
      onMouseMove={handlePanMouseMove}
      onMouseUp={handlePanMouseUp}
      onMouseLeave={handlePanMouseUp}
      className={`flex-1 overflow-auto bg-gray-200/70 dark:bg-gray-950 p-6 flex flex-col items-center ${
        mode === 'hand' ? (isPanning ? 'cursor-grabbing' : 'cursor-grab') : ''
      }`}
    >
      {hasDigitalSignature && (
        <div className="mb-4 max-w-2xl w-full flex items-center gap-2 px-3.5 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-900 dark:text-amber-200 shrink-0">
          <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
          <span>이 문서에는 기존 전자서명이 포함되어 있으며, 편집 후 저장 시 전자서명이 무효화될 수 있습니다.</span>
        </div>
      )}

      <div className="relative shadow-2xl shadow-black/20 rounded-sm bg-white shrink-0">
        <canvas ref={canvasRef} className="block rounded-sm" />

        {dimensions && (
          <>
            <RedactionOverlay
              viewportWidth={dimensions.viewportWidth}
              viewportHeight={dimensions.viewportHeight}
              viewport={dimensions.viewport}
              mediaBox={dimensions.mediaBox}
              sourceCanvas={canvasRef.current}
              mode={mode}
              blockSize={blockSize}
              redactions={activePage.redactions}
              selectedRedactionId={selectedRedactionId}
              onAddRedaction={onAddRedaction}
              onUpdateRedaction={onUpdateRedaction}
              onRemoveRedaction={onRemoveRedaction}
              onSelectRedaction={onSelectRedaction}
            />

            <CropOverlay
              active={mode === 'crop'}
              viewportWidth={dimensions.viewportWidth}
              viewportHeight={dimensions.viewportHeight}
              viewport={dimensions.viewport}
              mediaBox={dimensions.mediaBox}
              cropBox={activePage.cropBox}
              onChangeCropBox={onChangeCropBox}
            />

            <SignatureOverlay
              active={mode === 'sign'}
              viewportWidth={dimensions.viewportWidth}
              viewportHeight={dimensions.viewportHeight}
              viewport={dimensions.viewport}
              mediaBox={dimensions.mediaBox}
              signatures={activePage.signatures}
              signatureAssets={signatureAssets}
              onUpdateSignature={onUpdateSignature}
              onRemoveSignature={onRemoveSignature}
            />

            {watermark && (
              <div className="absolute inset-0 pointer-events-none flex items-center justify-center overflow-hidden z-10">
                {watermark.kind === 'image' && watermark.imageDataUrl ? (
                  <img
                    src={watermark.imageDataUrl}
                    alt="Watermark"
                    style={{
                      opacity: watermark.opacity,
                      transform: `rotate(${watermark.angleDeg}deg)`,
                      maxWidth: `${Math.round(watermark.scale * 100)}%`,
                      maxHeight: `${Math.round(watermark.scale * 100)}%`,
                    }}
                  />
                ) : (
                  <span
                    className="font-bold text-gray-700 whitespace-nowrap select-none"
                    style={{
                      opacity: watermark.opacity,
                      transform: `rotate(${watermark.angleDeg}deg)`,
                      fontSize: `${Math.max(16, Math.round(dimensions.viewportWidth * watermark.scale * 0.16))}px`,
                    }}
                  >
                    {watermark.text}
                  </span>
                )}
              </div>
            )}

            {pageNumbers &&
              parsePageRanges(pageNumbers.pageRange, totalPages).pages.includes(currentPageNumber) && (
                <div
                  className={`absolute pointer-events-none z-10 text-gray-900 font-semibold px-2 py-1 ${
                    pageNumbers.position.startsWith('top') ? 'top-2' : 'bottom-2'
                  } ${
                    pageNumbers.position.endsWith('left')
                      ? 'left-2'
                      : pageNumbers.position.endsWith('right')
                        ? 'right-2'
                        : 'left-1/2 -translate-x-1/2'
                  }`}
                  style={{ fontSize: `${Math.max(10, Math.round(pageNumbers.fontSizePt * scale))}px` }}
                >
                  {pageNumbers.template
                    .replace(/\{page\}/g, String(pageNumbers.startNumber + currentPageNumber - 1))
                    .replace(/\{total\}/g, String(totalPages))}
                </div>
              )}
          </>
        )}

        {isRendering && (
          <div className="absolute inset-0 bg-white/40 dark:bg-black/30 backdrop-blur-[1px] flex items-center justify-center pointer-events-none rounded-sm">
            <div className="flex items-center gap-2 bg-gray-900/80 text-white text-xs font-semibold px-3 py-1.5 rounded-full shadow-lg">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>페이지 로딩 중...</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
