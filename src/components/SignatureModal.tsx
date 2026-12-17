import React, { useEffect, useRef, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { readFile } from '@tauri-apps/plugin-fs';
import { PenTool, Type, Upload, ShieldAlert, RotateCcw } from 'lucide-react';
import type { SignatureAsset } from '../types';
import { Modal } from './Modal';

interface SignatureModalProps {
  open: boolean;
  onInsert: (asset: SignatureAsset) => void;
  onClose: () => void;
}

export const SignatureModal: React.FC<SignatureModalProps> = ({
  open: isOpen,
  onInsert,
  onClose,
}) => {
  const [tab, setTab] = useState<'draw' | 'type' | 'upload'>('draw');
  const [typedText, setTypedText] = useState('');
  const [uploadedUrl, setUploadedUrl] = useState<string | null>(null);
  const [hasStroke, setHasStroke] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef(false);

  useEffect(() => {
    if (isOpen) {
      setTypedText('');
      setUploadedUrl(null);
      setHasStroke(false);
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        ctx?.clearRect(0, 0, canvas.width, canvas.height);
      }
    }
  }, [isOpen]);

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
    setHasStroke(false);
  };

  const getPos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * e.currentTarget.width,
      y: ((e.clientY - rect.top) / rect.height) * e.currentTarget.height,
    };
  };

  const handleUpload = async () => {
    const selected = await open({
      multiple: false,
      filters: [{ name: 'PNG Images', extensions: ['png'] }],
    });
    if (!selected || Array.isArray(selected)) return;
    const bytes = await readFile(selected);
    const blob = new Blob([bytes], { type: 'image/png' });
    const reader = new FileReader();
    reader.onload = () => setUploadedUrl(String(reader.result));
    reader.readAsDataURL(blob);
  };

  const handleApply = () => {
    let pngDataUrl = '';
    let label = '서명';

    if (tab === 'draw') {
      if (!canvasRef.current || !hasStroke) return;
      pngDataUrl = canvasRef.current.toDataURL('image/png');
      label = '직접 그린 서명';
    } else if (tab === 'type') {
      const txt = typedText.trim();
      if (!txt) return;
      const c = document.createElement('canvas');
      const ctx = c.getContext('2d');
      if (!ctx) return;
      const fontPx = 96;
      ctx.font = `italic 600 ${fontPx}px serif`;
      const m = ctx.measureText(txt);
      c.width = Math.max(40, Math.ceil(m.width + 40));
      c.height = Math.ceil(fontPx * 1.4);
      const dctx = c.getContext('2d');
      if (!dctx) return;
      dctx.font = `italic 600 ${fontPx}px serif`;
      dctx.fillStyle = '#111827';
      dctx.textBaseline = 'middle';
      dctx.fillText(txt, 20, c.height / 2);
      pngDataUrl = c.toDataURL('image/png');
      label = txt;
    } else {
      if (!uploadedUrl) return;
      pngDataUrl = uploadedUrl;
      label = '이미지 서명';
    }

    onInsert({
      assetId: `sig_${crypto.randomUUID()}`,
      label,
      pngDataUrl,
    });
    onClose();
  };

  const canInsert =
    (tab === 'draw' && hasStroke) ||
    (tab === 'type' && typedText.trim().length > 0) ||
    (tab === 'upload' && !!uploadedUrl);

  return (
    <Modal open={isOpen} title="시각적 서명 추가" subtitle="현재 페이지에 서명 이미지를 배치합니다" onClose={onClose}>
      <div className="p-5 space-y-4 text-xs">
        <div className="flex items-start gap-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 p-3 text-amber-900 dark:text-amber-200">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
          <span>이 서명은 시각적 이미지이며 암호화 전자서명(인증서)이 아닙니다.</span>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => setTab('draw')}
            className={`flex items-center justify-center gap-1.5 py-2 rounded-xl border font-semibold ${
              tab === 'draw' ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300' : 'border-gray-300 dark:border-gray-700'
            }`}
          >
            <PenTool className="w-3.5 h-3.5" />
            <span>그리기</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('type')}
            className={`flex items-center justify-center gap-1.5 py-2 rounded-xl border font-semibold ${
              tab === 'type' ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300' : 'border-gray-300 dark:border-gray-700'
            }`}
          >
            <Type className="w-3.5 h-3.5" />
            <span>텍스트 입력</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('upload')}
            className={`flex items-center justify-center gap-1.5 py-2 rounded-xl border font-semibold ${
              tab === 'upload' ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300' : 'border-gray-300 dark:border-gray-700'
            }`}
          >
            <Upload className="w-3.5 h-3.5" />
            <span>PNG 업로드</span>
          </button>
        </div>

        {tab === 'draw' && (
          <div className="space-y-2">
            <canvas
              ref={canvasRef}
              width={640}
              height={240}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                drawingRef.current = true;
                const ctx = e.currentTarget.getContext('2d');
                if (!ctx) return;
                const p = getPos(e);
                ctx.lineWidth = 4;
                ctx.lineCap = 'round';
                ctx.strokeStyle = '#111827';
                ctx.beginPath();
                ctx.moveTo(p.x, p.y);
                setHasStroke(true);
              }}
              onPointerMove={(e) => {
                if (!drawingRef.current) return;
                const ctx = e.currentTarget.getContext('2d');
                if (!ctx) return;
                const p = getPos(e);
                ctx.lineTo(p.x, p.y);
                ctx.stroke();
              }}
              onPointerUp={() => {
                drawingRef.current = false;
              }}
              className="w-full h-36 rounded-xl border border-gray-300 dark:border-gray-700 bg-white touch-none cursor-crosshair"
            />
            <button
              type="button"
              onClick={clearCanvas}
              className="flex items-center gap-1 text-gray-500 hover:text-gray-800"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>지우기</span>
            </button>
          </div>
        )}

        {tab === 'type' && (
          <label className="block space-y-1">
            <span className="font-semibold">서명 이름 (한글/유니코드 지원)</span>
            <input
              type="text"
              value={typedText}
              onChange={(e) => setTypedText(e.target.value)}
              placeholder="홍길동"
              className="w-full px-3.5 py-2 rounded-xl bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 text-base italic font-serif"
            />
          </label>
        )}

        {tab === 'upload' && (
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => void handleUpload()}
              className="px-3.5 py-2 rounded-xl border border-gray-300 dark:border-gray-700 font-semibold hover:bg-gray-100 dark:hover:bg-gray-800"
            >
              투명 PNG 서명 선택
            </button>
            {uploadedUrl && (
              <img src={uploadedUrl} alt="Signature preview" className="max-h-24 rounded border border-gray-200 bg-white p-1" />
            )}
          </div>
        )}
      </div>

      <div className="flex justify-end gap-2 px-5 py-3.5 bg-gray-50 dark:bg-gray-900/80 border-t border-gray-200 dark:border-gray-800">
        <button onClick={onClose} className="px-3.5 py-1.5 rounded-xl text-xs font-semibold border border-gray-300 dark:border-gray-700">
          취소
        </button>
        <button
          disabled={!canInsert}
          onClick={handleApply}
          className="px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white disabled:bg-gray-200 disabled:text-gray-400"
        >
          페이지에 배치
        </button>
      </div>
    </Modal>
  );
};
