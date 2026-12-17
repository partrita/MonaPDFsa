import React, { useState, useRef, useEffect, useCallback } from 'react';
import type * as pdfjsLib from 'pdfjs-dist';
import { RedactionItem, RedactionMode } from '../types';
import {
  mediaBoxRectToViewportRect,
  viewportRectToMediaBoxRect,
} from '../utils/coordMath';
import { createMosaicImageDataUrl } from '../utils/mosaicFilter';
import { Move, Trash2 } from 'lucide-react';

type ResizeDir = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw';

interface RedactionOverlayProps {
  viewportWidth: number;
  viewportHeight: number;
  viewport: pdfjsLib.PageViewport;
  mediaBox: [number, number, number, number];
  sourceCanvas: HTMLCanvasElement | null;
  mode: RedactionMode;
  blockSize: number;
  redactions: RedactionItem[];
  selectedRedactionId: string | null;
  onAddRedaction: (item: RedactionItem) => void;
  onUpdateRedaction: (
    id: string,
    updates: Partial<Pick<RedactionItem, 'rect' | 'blockSize' | 'imageData'>>
  ) => void;
  onRemoveRedaction: (id: string) => void;
  onSelectRedaction: (id: string | null) => void;
}

export const RedactionOverlay: React.FC<RedactionOverlayProps> = ({
  viewportWidth,
  viewportHeight,
  viewport,
  mediaBox,
  sourceCanvas,
  mode,
  blockSize,
  redactions,
  selectedRedactionId,
  onAddRedaction,
  onUpdateRedaction,
  onRemoveRedaction,
  onSelectRedaction,
}) => {
  const [isDrawing, setIsDrawing] = useState(false);
  const [startPoint, setStartPoint] = useState<{ x: number; y: number } | null>(null);
  const [currentPoint, setCurrentPoint] = useState<{ x: number; y: number } | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [interactionType, setInteractionType] = useState<'move' | 'resize' | null>(null);
  const [interactionDir, setInteractionDir] = useState<ResizeDir | null>(null);
  const [interactionStart, setInteractionStart] = useState<{ x: number; y: number } | null>(null);
  const [interactionOriginBox, setInteractionOriginBox] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const mosaicKeysRef = useRef<Record<string, string>>({});

  const isInteractive = mode === 'mosaic' || mode === 'blackout' || mode === 'whiteout';

  const toViewportRect = useCallback(
    (item: RedactionItem) =>
      mediaBoxRectToViewportRect(
        item.rect,
        mediaBox,
        (x, y) => viewport.convertToViewportPoint(x, y) as [number, number]
      ),
    [mediaBox, viewport]
  );

  const getPointerPos = (e: React.PointerEvent) => {
    if (!containerRef.current) return { x: 0, y: 0 };
    const rect = containerRef.current.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(rect.width, e.clientX - rect.left)),
      y: Math.max(0, Math.min(rect.height, e.clientY - rect.top)),
    };
  };

  useEffect(() => {
    if (!sourceCanvas || !selectedRedactionId || interactionType) return;
    const r = redactions.find((x) => x.id === selectedRedactionId);
    if (!r || r.style !== 'mosaic') return;

    const key = `${r.rect.x},${r.rect.y},${r.rect.width},${r.rect.height},${blockSize},${viewportWidth},${viewportHeight}`;
    if (mosaicKeysRef.current[r.id] === key) return;
    mosaicKeysRef.current[r.id] = key;

    const vBox = toViewportRect(r);
    const scaleFactorX = sourceCanvas.width / viewportWidth;
    const scaleFactorY = sourceCanvas.height / viewportHeight;
    const newImageData = createMosaicImageDataUrl(
      sourceCanvas,
      vBox.left * scaleFactorX,
      vBox.top * scaleFactorY,
      vBox.width * scaleFactorX,
      vBox.height * scaleFactorY,
      blockSize * scaleFactorX
    );

    if (newImageData && newImageData !== r.imageData) {
      onUpdateRedaction(r.id, { blockSize, imageData: newImageData });
    } else if (r.blockSize !== blockSize) {
      onUpdateRedaction(r.id, { blockSize });
    }
  }, [
    blockSize,
    selectedRedactionId,
    sourceCanvas,
    viewportWidth,
    viewportHeight,
    redactions,
    onUpdateRedaction,
    interactionType,
    toViewportRect,
  ]);

  const handleContainerPointerDown = (e: React.PointerEvent) => {
    if (!isInteractive || e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('.redaction-item, .resize-handle, button')) return;

    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const pos = getPointerPos(e);
    setStartPoint(pos);
    setCurrentPoint(pos);
    setIsDrawing(true);
    onSelectRedaction(null);
  };

  const handleContainerPointerMove = (e: React.PointerEvent) => {
    if (isDrawing && startPoint) {
      setCurrentPoint(getPointerPos(e));
    }

    if (interactionType === 'move' && activeId && interactionStart && interactionOriginBox) {
      const pos = getPointerPos(e);
      const dx = pos.x - interactionStart.x;
      const dy = pos.y - interactionStart.y;
      const left = Math.max(0, Math.min(viewportWidth - interactionOriginBox.width, interactionOriginBox.left + dx));
      const top = Math.max(0, Math.min(viewportHeight - interactionOriginBox.height, interactionOriginBox.top + dy));
      const rect = viewportRectToMediaBoxRect(
        left,
        top,
        interactionOriginBox.width,
        interactionOriginBox.height,
        mediaBox,
        (x, y) => viewport.convertToPdfPoint(x, y) as [number, number]
      );
      onUpdateRedaction(activeId, { rect });
    }

    if (
      interactionType === 'resize' &&
      activeId &&
      interactionStart &&
      interactionOriginBox &&
      interactionDir
    ) {
      const pos = getPointerPos(e);
      const dx = pos.x - interactionStart.x;
      const dy = pos.y - interactionStart.y;
      const minPx = 10;

      let { left, top, width, height } = interactionOriginBox;
      const right = left + width;
      const bottom = top + height;

      if (interactionDir.includes('e')) {
        width = Math.max(minPx, Math.min(viewportWidth - left, width + dx));
      }
      if (interactionDir.includes('w')) {
        const nextLeft = Math.max(0, Math.min(right - minPx, left + dx));
        width = right - nextLeft;
        left = nextLeft;
      }
      if (interactionDir.includes('s')) {
        height = Math.max(minPx, Math.min(viewportHeight - top, height + dy));
      }
      if (interactionDir.includes('n')) {
        const nextTop = Math.max(0, Math.min(bottom - minPx, top + dy));
        height = bottom - nextTop;
        top = nextTop;
      }

      const rect = viewportRectToMediaBoxRect(
        left,
        top,
        width,
        height,
        mediaBox,
        (x, y) => viewport.convertToPdfPoint(x, y) as [number, number]
      );
      onUpdateRedaction(activeId, { rect });
    }
  };

  const handleContainerPointerUp = () => {
    if (isDrawing && startPoint && currentPoint && sourceCanvas) {
      const x = Math.min(startPoint.x, currentPoint.x);
      const y = Math.min(startPoint.y, currentPoint.y);
      const width = Math.abs(currentPoint.x - startPoint.x);
      const height = Math.abs(currentPoint.y - startPoint.y);

      if (width >= 6 && height >= 6 && viewportWidth > 0 && viewportHeight > 0) {
        const rect = viewportRectToMediaBoxRect(
          x,
          y,
          width,
          height,
          mediaBox,
          (px, py) => viewport.convertToPdfPoint(px, py) as [number, number]
        );

        let imageData: string | undefined;
        if (mode === 'mosaic') {
          const scaleFactorX = sourceCanvas.width / viewportWidth;
          const scaleFactorY = sourceCanvas.height / viewportHeight;
          imageData = createMosaicImageDataUrl(
            sourceCanvas,
            x * scaleFactorX,
            y * scaleFactorY,
            width * scaleFactorX,
            height * scaleFactorY,
            blockSize * scaleFactorX
          );
        }

        onAddRedaction({
          id: crypto.randomUUID(),
          rect,
          style: mode as 'mosaic' | 'blackout' | 'whiteout',
          blockSize,
          imageData,
        });
      }
    }

    setIsDrawing(false);
    setStartPoint(null);
    setCurrentPoint(null);
    setActiveId(null);
    setInteractionType(null);
    setInteractionDir(null);
    setInteractionStart(null);
    setInteractionOriginBox(null);
  };

  const handleItemPointerDown = (e: React.PointerEvent, item: RedactionItem) => {
    e.stopPropagation();
    if (!isInteractive || e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    onSelectRedaction(item.id);
    setActiveId(item.id);
    setInteractionType('move');
    setInteractionStart(getPointerPos(e));
    setInteractionOriginBox(toViewportRect(item));
  };

  const handleHandlePointerDown = (
    e: React.PointerEvent,
    item: RedactionItem,
    dir: ResizeDir
  ) => {
    e.stopPropagation();
    if (!isInteractive || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    onSelectRedaction(item.id);
    setActiveId(item.id);
    setInteractionType('resize');
    setInteractionDir(dir);
    setInteractionStart(getPointerPos(e));
    setInteractionOriginBox(toViewportRect(item));
  };

  const dragRect =
    isDrawing && startPoint && currentPoint
      ? {
          x: Math.min(startPoint.x, currentPoint.x),
          y: Math.min(startPoint.y, currentPoint.y),
          width: Math.abs(currentPoint.x - startPoint.x),
          height: Math.abs(currentPoint.y - startPoint.y),
        }
      : null;

  return (
    <div
      ref={containerRef}
      onPointerDown={handleContainerPointerDown}
      onPointerMove={handleContainerPointerMove}
      onPointerUp={handleContainerPointerUp}
      onPointerCancel={handleContainerPointerUp}
      style={{
        width: `${viewportWidth}px`,
        height: `${viewportHeight}px`,
        touchAction: isInteractive ? 'none' : 'auto',
      }}
      className={`absolute inset-0 pointer-events-auto ${
        isInteractive ? 'cursor-crosshair' : 'cursor-default'
      }`}
    >
      {redactions.map((r) => {
        const box = toViewportRect(r);
        const selected = selectedRedactionId === r.id;
        const moving = interactionType === 'move' && activeId === r.id;
        const styleName =
          r.style === 'mosaic' ? '모자이크' : r.style === 'blackout' ? '블랙아웃' : '화이트아웃';

        return (
          <div
            key={r.id}
            className={`absolute z-10 select-none shadow-sm redaction-item group transition-shadow ${
              selected
                ? 'ring-2 ring-sky-500 ring-offset-1 bg-sky-500/10'
                : isInteractive
                  ? 'hover:ring-1 hover:ring-sky-400 hover:shadow-md'
                  : ''
            } ${
              isInteractive ? (moving ? 'cursor-grabbing' : 'cursor-move') : 'cursor-default'
            }`}
            style={{
              left: `${box.left}px`,
              top: `${box.top}px`,
              width: `${box.width}px`,
              height: `${box.height}px`,
            }}
            title={`${styleName}: 끌어서 이동, 모서리를 끌어 크기 조절`}
            onPointerDown={(e) => handleItemPointerDown(e, r)}
          >
            {r.style === 'mosaic' && r.imageData ? (
              <img
                src={r.imageData}
                alt="Mosaic"
                draggable={false}
                onDragStart={(e) => e.preventDefault()}
                className="w-full h-full object-fill rounded-[1px]"
              />
            ) : r.style === 'whiteout' ? (
              <div className="w-full h-full bg-white border border-gray-300/80 rounded-[1px]" />
            ) : (
              <div className="w-full h-full bg-black border border-gray-900 rounded-[1px]" />
            )}

            {selected &&
              [
                { dir: 'nw' as ResizeDir, top: '-6px', left: '-6px', cursor: 'nw-resize' },
                {
                  dir: 'n' as ResizeDir,
                  top: '-6px',
                  left: '50%',
                  transform: 'translateX(-50%)',
                  cursor: 'n-resize',
                },
                { dir: 'ne' as ResizeDir, top: '-6px', right: '-6px', cursor: 'ne-resize' },
                {
                  dir: 'w' as ResizeDir,
                  top: '50%',
                  left: '-6px',
                  transform: 'translateY(-50%)',
                  cursor: 'w-resize',
                },
                {
                  dir: 'e' as ResizeDir,
                  top: '50%',
                  right: '-6px',
                  transform: 'translateY(-50%)',
                  cursor: 'e-resize',
                },
                { dir: 'sw' as ResizeDir, bottom: '-6px', left: '-6px', cursor: 'sw-resize' },
                {
                  dir: 's' as ResizeDir,
                  bottom: '-6px',
                  left: '50%',
                  transform: 'translateX(-50%)',
                  cursor: 's-resize',
                },
                { dir: 'se' as ResizeDir, bottom: '-6px', right: '-6px', cursor: 'se-resize' },
              ].map((h) => (
                <div
                  key={h.dir}
                  className="resize-handle absolute z-50"
                  style={{
                    top: h.top,
                    left: h.left,
                    right: h.right,
                    bottom: h.bottom,
                    transform: h.transform,
                    width: '12px',
                    height: '12px',
                    background: '#ffffff',
                    border: '1px solid #3b82f6',
                    borderRadius: '2px',
                    cursor: h.cursor,
                    boxShadow: '0 1px 3px rgba(0,0,0,0.3)',
                  }}
                  onPointerDown={(e) => handleHandlePointerDown(e, r, h.dir)}
                />
              ))}

            <div className="opacity-0 group-hover:opacity-100 transition-opacity absolute -top-7 right-0 flex items-center gap-1 bg-gray-900/90 text-white text-[10px] px-1.5 py-0.5 rounded shadow-lg z-20 pointer-events-auto cursor-move">
              <Move className="w-3 h-3 text-sky-300" />
              <span className="font-semibold capitalize">{styleName}</span>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onRemoveRedaction(r.id);
                }}
                className="hover:text-red-400 p-0.5 rounded cursor-pointer"
                title="가림 삭제"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          </div>
        );
      })}

      {dragRect && dragRect.width > 2 && dragRect.height > 2 && (
        <div
          style={{
            left: `${dragRect.x}px`,
            top: `${dragRect.y}px`,
            width: `${dragRect.width}px`,
            height: `${dragRect.height}px`,
          }}
          className="absolute border-2 border-sky-500 border-dashed bg-sky-400/20 pointer-events-none z-20 animate-pulse"
        >
          <div className="absolute -top-5 left-0 bg-sky-600 text-white text-[9px] font-bold px-1 rounded shadow">
            {mode === 'mosaic' ? '모자이크 영역 선택 중' : '가림 영역 선택 중'}
          </div>
        </div>
      )}
    </div>
  );
};
