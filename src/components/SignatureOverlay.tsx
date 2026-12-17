import React, { useRef, useState } from 'react';
import type * as pdfjsLib from 'pdfjs-dist';
import { Trash2 } from 'lucide-react';
import type { MediaBoxRect, SignatureAsset, SignaturePlacement } from '../types';
import {
  mediaBoxRectToViewportRect,
  viewportRectToMediaBoxRect,
} from '../utils/coordMath';

interface SignatureOverlayProps {
  active: boolean;
  viewportWidth: number;
  viewportHeight: number;
  viewport: pdfjsLib.PageViewport;
  mediaBox: [number, number, number, number];
  signatures: SignaturePlacement[];
  signatureAssets: Record<string, SignatureAsset>;
  onUpdateSignature: (id: string, rect: MediaBoxRect) => void;
  onRemoveSignature: (id: string) => void;
}

export const SignatureOverlay: React.FC<SignatureOverlayProps> = ({
  active,
  viewportWidth,
  viewportHeight,
  viewport,
  mediaBox,
  signatures,
  signatureAssets,
  onUpdateSignature,
  onRemoveSignature,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{
    id: string;
    kind: 'move' | 'resize';
    startX: number;
    startY: number;
    origin: { left: number; top: number; width: number; height: number };
  } | null>(null);

  if (signatures.length === 0) return null;

  const getPointerPos = (e: React.PointerEvent) => {
    if (!containerRef.current) return { x: 0, y: 0 };
    const r = containerRef.current.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(viewportWidth, e.clientX - r.left)),
      y: Math.max(0, Math.min(viewportHeight, e.clientY - r.top)),
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const pos = getPointerPos(e);
    const dx = pos.x - drag.startX;
    const dy = pos.y - drag.startY;
    let { left, top, width, height } = drag.origin;

    if (drag.kind === 'move') {
      left = Math.max(0, Math.min(viewportWidth - width, left + dx));
      top = Math.max(0, Math.min(viewportHeight - height, top + dy));
    } else {
      const aspect = drag.origin.height / Math.max(1, drag.origin.width);
      width = Math.max(24, Math.min(viewportWidth - left, width + dx));
      height = Math.max(16, Math.min(viewportHeight - top, width * aspect));
    }

    const rect = viewportRectToMediaBoxRect(
      left,
      top,
      width,
      height,
      mediaBox,
      (x, y) => viewport.convertToPdfPoint(x, y) as [number, number]
    );
    onUpdateSignature(drag.id, rect);
  };

  return (
    <div
      ref={containerRef}
      onPointerMove={handlePointerMove}
      onPointerUp={() => setDrag(null)}
      onPointerCancel={() => setDrag(null)}
      style={{ width: `${viewportWidth}px`, height: `${viewportHeight}px` }}
      className={`absolute inset-0 ${active ? 'pointer-events-auto z-20' : 'pointer-events-none z-10'}`}
    >
      {signatures.map((sig) => {
        const asset = signatureAssets[sig.assetId];
        if (!asset) return null;
        const box = mediaBoxRectToViewportRect(
          sig.rect,
          mediaBox,
          (x, y) => viewport.convertToViewportPoint(x, y) as [number, number]
        );
        return (
          <div
            key={sig.id}
            style={{
              left: `${box.left}px`,
              top: `${box.top}px`,
              width: `${box.width}px`,
              height: `${box.height}px`,
            }}
            className={`group absolute select-none ${
              active
                ? 'pointer-events-auto cursor-move ring-2 ring-indigo-500 bg-indigo-500/5'
                : 'pointer-events-none'
            }`}
            onPointerDown={(e) => {
              if (!active || e.button !== 0) return;
              if ((e.target as HTMLElement).closest('button, .sig-resize')) return;
              e.stopPropagation();
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
              const pos = getPointerPos(e);
              setDrag({
                id: sig.id,
                kind: 'move',
                startX: pos.x,
                startY: pos.y,
                origin: box,
              });
            }}
          >
            <img
              src={asset.pngDataUrl}
              alt={asset.label}
              draggable={false}
              className="w-full h-full object-contain pointer-events-none"
            />
            {active && (
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemoveSignature(sig.id);
                  }}
                  className="absolute -top-6 right-0 p-1 rounded bg-gray-900/90 text-white hover:bg-red-600 shadow"
                  title="서명 삭제"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
                <div
                  className="sig-resize absolute -bottom-1.5 -right-1.5 w-3 h-3 bg-indigo-600 border border-white rounded-sm cursor-se-resize"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    e.preventDefault();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    const pos = getPointerPos(e);
                    setDrag({
                      id: sig.id,
                      kind: 'resize',
                      startX: pos.x,
                      startY: pos.y,
                      origin: box,
                    });
                  }}
                />
              </>
            )}
          </div>
        );
      })}
    </div>
  );
};
