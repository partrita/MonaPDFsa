import React, { useRef, useState } from 'react';
import type * as pdfjsLib from 'pdfjs-dist';
import { Trash2 } from 'lucide-react';
import type { MediaBoxRect } from '../types';
import {
  clampCropBox,
  mediaBoxRectToViewportRect,
  viewportRectToMediaBoxRect,
} from '../utils/coordMath';

type ResizeDir = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw';

interface CropOverlayProps {
  active: boolean;
  viewportWidth: number;
  viewportHeight: number;
  viewport: pdfjsLib.PageViewport;
  mediaBox: [number, number, number, number];
  cropBox?: MediaBoxRect;
  onChangeCropBox: (rect: MediaBoxRect | undefined) => void;
}

export const CropOverlay: React.FC<CropOverlayProps> = ({
  active,
  viewportWidth,
  viewportHeight,
  viewport,
  mediaBox,
  cropBox,
  onChangeCropBox,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [dragState, setDragState] = useState<{
    type: 'draw' | 'move' | 'resize';
    dir?: ResizeDir;
    startX: number;
    startY: number;
    origin: { left: number; top: number; width: number; height: number };
  } | null>(null);
  const [draftBox, setDraftBox] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);

  if (!active && !cropBox) return null;

  const currentBox =
    draftBox ??
    (cropBox
      ? mediaBoxRectToViewportRect(
          cropBox,
          mediaBox,
          (x, y) => viewport.convertToViewportPoint(x, y) as [number, number]
        )
      : { left: 0, top: 0, width: viewportWidth, height: viewportHeight });

  const getPointerPos = (e: React.PointerEvent) => {
    if (!containerRef.current) return { x: 0, y: 0 };
    const r = containerRef.current.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(viewportWidth, e.clientX - r.left)),
      y: Math.max(0, Math.min(viewportHeight, e.clientY - r.top)),
    };
  };

  const commitBox = (box: { left: number; top: number; width: number; height: number }) => {
    if (box.width < 12 || box.height < 12) return;
    const mapped = viewportRectToMediaBoxRect(
      box.left,
      box.top,
      box.width,
      box.height,
      mediaBox,
      (x, y) => viewport.convertToPdfPoint(x, y) as [number, number]
    );
    onChangeCropBox(clampCropBox(mapped) ?? undefined);
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (!active || e.button !== 0) return;
    if ((e.target as HTMLElement).closest('.crop-handle, .crop-box, button')) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const pos = getPointerPos(e);
    setDragState({
      type: 'draw',
      startX: pos.x,
      startY: pos.y,
      origin: { left: pos.x, top: pos.y, width: 0, height: 0 },
    });
    setDraftBox({ left: pos.x, top: pos.y, width: 0, height: 0 });
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!dragState) return;
    const pos = getPointerPos(e);
    const dx = pos.x - dragState.startX;
    const dy = pos.y - dragState.startY;
    const minPx = 20;

    if (dragState.type === 'draw') {
      setDraftBox({
        left: Math.min(dragState.startX, pos.x),
        top: Math.min(dragState.startY, pos.y),
        width: Math.abs(dx),
        height: Math.abs(dy),
      });
    } else if (dragState.type === 'move') {
      setDraftBox({
        left: Math.max(0, Math.min(viewportWidth - dragState.origin.width, dragState.origin.left + dx)),
        top: Math.max(0, Math.min(viewportHeight - dragState.origin.height, dragState.origin.top + dy)),
        width: dragState.origin.width,
        height: dragState.origin.height,
      });
    } else if (dragState.type === 'resize' && dragState.dir) {
      let { left, top, width, height } = dragState.origin;
      const right = left + width;
      const bottom = top + height;
      if (dragState.dir.includes('e')) width = Math.max(minPx, Math.min(viewportWidth - left, width + dx));
      if (dragState.dir.includes('w')) {
        const nl = Math.max(0, Math.min(right - minPx, left + dx));
        width = right - nl;
        left = nl;
      }
      if (dragState.dir.includes('s')) height = Math.max(minPx, Math.min(viewportHeight - top, height + dy));
      if (dragState.dir.includes('n')) {
        const nt = Math.max(0, Math.min(bottom - minPx, top + dy));
        height = bottom - nt;
        top = nt;
      }
      setDraftBox({ left, top, width, height });
    }
  };

  const handlePointerUp = () => {
    if (dragState && draftBox) {
      commitBox(draftBox);
    }
    setDragState(null);
    setDraftBox(null);
  };

  return (
    <div
      ref={containerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      style={{
        width: `${viewportWidth}px`,
        height: `${viewportHeight}px`,
        touchAction: active ? 'none' : 'auto',
      }}
      className={`absolute inset-0 ${active ? 'pointer-events-auto cursor-crosshair z-20' : 'pointer-events-none z-10'}`}
    >
      {/* Dimmed outer margin mask */}
      <div
        className="absolute inset-0 pointer-events-none bg-black/45"
        style={{
          clipPath: `polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%, 0% 0%, ${currentBox.left}px ${currentBox.top}px, ${currentBox.left}px ${currentBox.top + currentBox.height}px, ${currentBox.left + currentBox.width}px ${currentBox.top + currentBox.height}px, ${currentBox.left + currentBox.width}px ${currentBox.top}px, ${currentBox.left}px ${currentBox.top}px)`,
        }}
      />

      {/* Crop frame */}
      <div
        className={`crop-box absolute border-2 border-dashed border-amber-400 ${active ? 'cursor-move pointer-events-auto' : 'pointer-events-none'}`}
        style={{
          left: `${currentBox.left}px`,
          top: `${currentBox.top}px`,
          width: `${currentBox.width}px`,
          height: `${currentBox.height}px`,
        }}
        onPointerDown={(e) => {
          if (!active || e.button !== 0) return;
          if ((e.target as HTMLElement).closest('.crop-handle, button')) return;
          e.stopPropagation();
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          const pos = getPointerPos(e);
          setDragState({
            type: 'move',
            startX: pos.x,
            startY: pos.y,
            origin: currentBox,
          });
          setDraftBox(currentBox);
        }}
      >
        {active && cropBox && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onChangeCropBox(undefined);
            }}
            className="absolute -top-7 right-0 flex items-center gap-1 bg-gray-900/90 text-white text-[10px] px-2 py-0.5 rounded shadow hover:bg-red-600"
            title="자르기 해제"
          >
            <Trash2 className="w-3 h-3" />
            <span>자르기 해제</span>
          </button>
        )}

        {active &&
          (
            [
              { dir: 'nw' as ResizeDir, top: '-6px', left: '-6px', cursor: 'nw-resize' },
              { dir: 'n' as ResizeDir, top: '-6px', left: '50%', transform: 'translateX(-50%)', cursor: 'n-resize' },
              { dir: 'ne' as ResizeDir, top: '-6px', right: '-6px', cursor: 'ne-resize' },
              { dir: 'w' as ResizeDir, top: '50%', left: '-6px', transform: 'translateY(-50%)', cursor: 'w-resize' },
              { dir: 'e' as ResizeDir, top: '50%', right: '-6px', transform: 'translateY(-50%)', cursor: 'e-resize' },
              { dir: 'sw' as ResizeDir, bottom: '-6px', left: '-6px', cursor: 'sw-resize' },
              { dir: 's' as ResizeDir, bottom: '-6px', left: '50%', transform: 'translateX(-50%)', cursor: 's-resize' },
              { dir: 'se' as ResizeDir, bottom: '-6px', right: '-6px', cursor: 'se-resize' },
            ] as const
          ).map((h) => (
            <div
              key={h.dir}
              className="crop-handle absolute z-30"
              style={{
                top: 'top' in h ? h.top : undefined,
                left: 'left' in h ? h.left : undefined,
                right: 'right' in h ? h.right : undefined,
                bottom: 'bottom' in h ? h.bottom : undefined,
                transform: 'transform' in h ? h.transform : undefined,
                width: '12px',
                height: '12px',
                background: '#fbbf24',
                border: '1px solid #78350f',
                borderRadius: '2px',
                cursor: h.cursor,
              }}
              onPointerDown={(e) => {
                e.stopPropagation();
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                const pos = getPointerPos(e);
                setDragState({
                  type: 'resize',
                  dir: h.dir,
                  startX: pos.x,
                  startY: pos.y,
                  origin: currentBox,
                });
                setDraftBox(currentBox);
              }}
            />
          ))}
      </div>
    </div>
  );
};
