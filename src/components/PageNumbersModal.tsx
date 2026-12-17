import React, { useEffect, useState } from 'react';
import type { PageNumberPosition, PageNumberRule } from '../types';
import { parsePageRanges } from '../utils/pageRanges';
import { Modal } from './Modal';

interface PageNumbersModalProps {
  open: boolean;
  totalPages: number;
  current?: PageNumberRule;
  onApply: (rule: PageNumberRule | undefined) => void;
  onClose: () => void;
}

const POSITIONS: Array<{ id: PageNumberPosition; label: string }> = [
  { id: 'top-left', label: '상단 왼쪽' },
  { id: 'top-center', label: '상단 가운데' },
  { id: 'top-right', label: '상단 오른쪽' },
  { id: 'bottom-left', label: '하단 왼쪽' },
  { id: 'bottom-center', label: '하단 가운데' },
  { id: 'bottom-right', label: '하단 오른쪽' },
];

export const PageNumbersModal: React.FC<PageNumbersModalProps> = ({
  open,
  totalPages,
  current,
  onApply,
  onClose,
}) => {
  const [template, setTemplate] = useState('{page} / {total}');
  const [position, setPosition] = useState<PageNumberPosition>('bottom-center');
  const [startNumber, setStartNumber] = useState(1);
  const [fontSizePt, setFontSizePt] = useState(12);
  const [marginPt, setMarginPt] = useState(24);
  const [pageRange, setPageRange] = useState('');

  useEffect(() => {
    if (open) {
      setTemplate(current?.template ?? '{page} / {total}');
      setPosition(current?.position ?? 'bottom-center');
      setStartNumber(current?.startNumber ?? 1);
      setFontSizePt(current?.fontSizePt ?? 12);
      setMarginPt(current?.marginPt ?? 24);
      setPageRange(current?.pageRange ?? '');
    }
  }, [open, current]);

  const parsedRange = parsePageRanges(pageRange, Math.max(1, totalPages));
  const canApply = template.trim().length > 0 && !parsedRange.error;

  return (
    <Modal open={open} title="페이지 번호 추가" subtitle="{page}와 {total} 치환자를 사용할 수 있습니다" onClose={onClose}>
      <div className="p-5 space-y-4 text-xs">
        <label className="block space-y-1">
          <span className="font-semibold">형식 템플릿</span>
          <input
            type="text"
            value={template}
            onChange={(e) => setTemplate(e.target.value)}
            placeholder="{page} / {total}"
            className="w-full px-3.5 py-2 rounded-xl bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 text-sm"
          />
        </label>

        <div>
          <span className="font-semibold block mb-1.5">위치 선택</span>
          <div className="grid grid-cols-3 gap-1.5">
            {POSITIONS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPosition(p.id)}
                className={`py-2 px-2 rounded-lg border text-[11px] font-medium ${
                  position === p.id
                    ? 'border-sky-500 bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 font-bold'
                    : 'border-gray-300 dark:border-gray-700'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <label className="block space-y-1">
            <span className="font-semibold">시작 번호</span>
            <input
              type="number"
              min={1}
              value={startNumber}
              onChange={(e) => setStartNumber(Math.max(1, parseInt(e.target.value, 10) || 1))}
              className="w-full px-3 py-1.5 rounded-xl bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600"
            />
          </label>
          <label className="block space-y-1">
            <span className="font-semibold">글꼴 크기 (pt)</span>
            <input
              type="number"
              min={6}
              max={48}
              value={fontSizePt}
              onChange={(e) => setFontSizePt(Math.max(6, parseInt(e.target.value, 10) || 12))}
              className="w-full px-3 py-1.5 rounded-xl bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600"
            />
          </label>
          <label className="block space-y-1">
            <span className="font-semibold">여백 (pt)</span>
            <input
              type="number"
              min={4}
              max={144}
              value={marginPt}
              onChange={(e) => setMarginPt(Math.max(4, parseInt(e.target.value, 10) || 24))}
              className="w-full px-3 py-1.5 rounded-xl bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600"
            />
          </label>
        </div>

        <label className="block space-y-1">
          <span className="font-semibold">적용 페이지 범위 (비워 두면 전체)</span>
          <input
            type="text"
            value={pageRange}
            onChange={(e) => setPageRange(e.target.value)}
            placeholder="예: 1-3, 5"
            className="w-full px-3.5 py-2 rounded-xl bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 text-sm"
          />
          {parsedRange.error && (
            <span className="text-red-600 dark:text-red-400">{parsedRange.error}</span>
          )}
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
              페이지 번호 제거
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
                template,
                position,
                startNumber,
                fontSizePt,
                marginPt,
                pageRange,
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
