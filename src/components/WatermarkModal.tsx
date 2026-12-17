import React, { useEffect, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { readFile } from '@tauri-apps/plugin-fs';
import { Image as ImageIcon, Type } from 'lucide-react';
import type { WatermarkRule } from '../types';
import { Modal } from './Modal';

interface WatermarkModalProps {
  open: boolean;
  current?: WatermarkRule;
  onApply: (rule: WatermarkRule | undefined) => void;
  onClose: () => void;
}

export const WatermarkModal: React.FC<WatermarkModalProps> = ({
  open: isOpen,
  current,
  onApply,
  onClose,
}) => {
  const [kind, setKind] = useState<'text' | 'image'>('text');
  const [text, setText] = useState('CONFIDENTIAL');
  const [imageDataUrl, setImageDataUrl] = useState<string | undefined>(undefined);
  const [opacity, setOpacity] = useState(0.25);
  const [angleDeg, setAngleDeg] = useState(-45);
  const [scale, setScale] = useState(0.5);

  useEffect(() => {
    if (isOpen) {
      setKind(current?.kind ?? 'text');
      setText(current?.text ?? 'CONFIDENTIAL');
      setImageDataUrl(current?.imageDataUrl);
      setOpacity(current?.opacity ?? 0.25);
      setAngleDeg(current?.angleDeg ?? -45);
      setScale(current?.scale ?? 0.5);
    }
  }, [open, current]);

  const handlePickImage = async () => {
    const selected = await open({
      multiple: false,
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg'] }],
    });
    if (!selected || Array.isArray(selected)) return;
    const bytes = await readFile(selected);
    const mime = selected.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg';
    const blob = new Blob([bytes], { type: mime });
    const reader = new FileReader();
    reader.onload = () => setImageDataUrl(String(reader.result));
    reader.readAsDataURL(blob);
  };

  const canApply = kind === 'text' ? text.trim().length > 0 : !!imageDataUrl;

  return (
    <Modal open={isOpen} title="워터마크 설정" subtitle="모든 페이지 중앙에 워터마크를 배치합니다" onClose={onClose}>
      <div className="p-5 space-y-4 text-xs">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setKind('text')}
            className={`flex items-center justify-center gap-1.5 py-2 rounded-xl border font-semibold ${
              kind === 'text'
                ? 'border-sky-500 bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300'
                : 'border-gray-300 dark:border-gray-700'
            }`}
          >
            <Type className="w-4 h-4" />
            <span>텍스트</span>
          </button>
          <button
            type="button"
            onClick={() => setKind('image')}
            className={`flex items-center justify-center gap-1.5 py-2 rounded-xl border font-semibold ${
              kind === 'image'
                ? 'border-sky-500 bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300'
                : 'border-gray-300 dark:border-gray-700'
            }`}
          >
            <ImageIcon className="w-4 h-4" />
            <span>이미지</span>
          </button>
        </div>

        {kind === 'text' ? (
          <label className="block space-y-1">
            <span className="font-semibold text-gray-700 dark:text-gray-300">워터마크 문구 (유니코드/한글 지원)</span>
            <input
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 text-sm"
            />
          </label>
        ) : (
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => void handlePickImage()}
              className="px-3.5 py-2 rounded-xl border border-gray-300 dark:border-gray-700 font-semibold hover:bg-gray-100 dark:hover:bg-gray-800"
            >
              이미지 선택 (.png, .jpg)
            </button>
            {imageDataUrl && (
              <img src={imageDataUrl} alt="Watermark preview" className="max-h-24 rounded border border-gray-200" />
            )}
          </div>
        )}

        <label className="block space-y-1">
          <span className="font-semibold">투명도 ({Math.round(opacity * 100)}%)</span>
          <input
            type="range"
            min={0.05}
            max={1}
            step={0.05}
            value={opacity}
            onChange={(e) => setOpacity(parseFloat(e.target.value))}
            className="w-full"
          />
        </label>

        <label className="block space-y-1">
          <span className="font-semibold">회전 각도 ({angleDeg}°)</span>
          <input
            type="range"
            min={-90}
            max={90}
            step={5}
            value={angleDeg}
            onChange={(e) => setAngleDeg(parseInt(e.target.value, 10))}
            className="w-full"
          />
        </label>

        <label className="block space-y-1">
          <span className="font-semibold">크기 비율 ({Math.round(scale * 100)}%)</span>
          <input
            type="range"
            min={0.1}
            max={1.0}
            step={0.05}
            value={scale}
            onChange={(e) => setScale(parseFloat(e.target.value))}
            className="w-full"
          />
        </label>
      </div>

      <div className="flex items-center justify-between px-5 py-3.5 bg-gray-50 dark:bg-gray-900/80 border-t border-gray-200 dark:border-gray-800">
        <div>
          {current && (
            <button
              onClick={() => {
                onApply(undefined);
                onClose();
              }}
              className="px-3.5 py-1.5 rounded-xl text-xs font-semibold text-red-600 border border-red-300 dark:border-red-800 hover:bg-red-50"
            >
              워터마크 제거
            </button>
          )}
        </div>
        <div className="flex gap-2">
          <button onClick={onClose} className="px-3.5 py-1.5 rounded-xl text-xs font-semibold border border-gray-300 dark:border-gray-700">
            취소
          </button>
          <button
            disabled={!canApply}
            onClick={() => {
              onApply({
                kind,
                text: kind === 'text' ? text : undefined,
                imageDataUrl: kind === 'image' ? imageDataUrl : undefined,
                opacity,
                angleDeg,
                scale,
              });
              onClose();
            }}
            className="px-4 py-2 rounded-xl text-xs font-bold bg-pine-600 hover:bg-pine-700 text-white disabled:bg-gray-200 disabled:text-gray-400"
          >
            적용
          </button>
        </div>
      </div>
    </Modal>
  );
};
