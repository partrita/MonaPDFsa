import React, { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { Image as ImageIcon, Loader2 } from 'lucide-react';
import type { DocumentSession } from '../types';
import { packFramedBinaryPayload } from '../utils/exportPlanBuilder';
import { composeSessionPageToCanvas } from '../utils/pageCompositor';
import { parsePageRanges } from '../utils/pageRanges';
import type { PdfDocManagerMap } from '../utils/pdfRenderer';
import { Modal } from './Modal';

interface ExportJpgModalProps {
  open: boolean;
  session: DocumentSession;
  docManagers: PdfDocManagerMap;
  defaultStem: string;
  onClose: () => void;
  onDone: (count: number, firstPath?: string) => void;
}

export const ExportJpgModal: React.FC<ExportJpgModalProps> = ({
  open: isOpen,
  session,
  docManagers,
  defaultStem,
  onClose,
  onDone,
}) => {
  const [pageRange, setPageRange] = useState('');
  const [format, setFormat] = useState<'jpeg' | 'png'>('jpeg');
  const [dpi, setDpi] = useState<72 | 150 | 300>(150);
  const [quality, setQuality] = useState(85);
  const [includeEdits, setIncludeEdits] = useState(true);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cancelRef = useRef(false);

  useEffect(() => {
    if (isOpen) {
      setPageRange('');
      setFormat('jpeg');
      setDpi(150);
      setQuality(85);
      setIncludeEdits(true);
      setRunning(false);
      setProgress(null);
      setError(null);
      cancelRef.current = false;
    }
  }, [isOpen]);

  const parsed = parsePageRanges(pageRange, Math.max(1, session.pages.length));
  const canExport = session.pages.length > 0 && !parsed.error && parsed.pages.length > 0 && !running;

  const handleExport = async () => {
    if (!canExport) return;
    const extLabel = format === 'png' ? 'PNG' : 'JPG';
    const outputDir = await open({
      directory: true,
      multiple: false,
      title: `${extLabel} 이미지를 저장할 폴더 선택`,
    });
    if (!outputDir || Array.isArray(outputDir)) return;

    setRunning(true);
    setError(null);
    cancelRef.current = false;
    const targetNums = parsed.pages;
    setProgress({ done: 0, total: targetNums.length });

    let firstSaved: string | undefined;
    let savedCount = 0;

    try {
      for (let i = 0; i < targetNums.length; i++) {
        if (cancelRef.current) break;
        const pageNum = targetNums[i];
        const page = session.pages[pageNum - 1];
        if (!page) continue;

        const manager = await docManagers.ensureLoaded(page.sourceId);
        let imageBytes: Uint8Array;
        const mime = format === 'png' ? 'image/png' : 'image/jpeg';
        if (includeEdits) {
          const pdfPage = await manager.getPage(page.sourcePageIndex);
          const unscaled = pdfPage.getViewport({ scale: 1.0, rotation: (pdfPage.rotate + page.rotation) % 360 });
          const maxScale = 4096 / Math.max(1, unscaled.width, unscaled.height);
          const scale = Math.min(dpi / 72, maxScale);
          const canvas = await composeSessionPageToCanvas(manager, page, scale, {
            includeRedactions: true,
            includeCrop: true,
            includeOverlays: true,
            watermark: session.watermark,
            pageNumbers: session.pageNumbers,
            pageNumberIndex: pageNum,
            totalPages: session.pages.length,
            signatureAssets: session.signatureAssets,
          });
          const blob = await new Promise<Blob | null>((resolve) =>
            format === 'png'
              ? canvas.toBlob(resolve, mime)
              : canvas.toBlob(resolve, mime, quality / 100)
          );
          canvas.width = 0;
          canvas.height = 0;
          if (!blob) throw new Error(`${format.toUpperCase()} 인코딩 실패`);
          imageBytes = new Uint8Array(await blob.arrayBuffer());
        } else {
          imageBytes = await manager.renderPageToImageBytes(
            page.sourcePageIndex,
            dpi,
            format,
            quality / 100,
            page.rotation
          );
        }

        const outFormat = format === 'png' ? 'png' : 'jpg';
        const { payload } = packFramedBinaryPayload(
          () => ({
            outputDir,
            fileStem: defaultStem.replace(/\.[^./\\]+$/, ''),
            pageNumber: pageNum,
            format: outFormat,
          }),
          [{ assetId: outFormat, bytes: imageBytes, format }]
        );

        const savedPath = await invoke<string>('write_jpg_page', payload);
        if (!firstSaved) firstSaved = savedPath;
        savedCount++;
        setProgress({ done: i + 1, total: targetNums.length });
      }

      setRunning(false);
      if (!cancelRef.current) {
        onDone(savedCount, firstSaved);
      }
    } catch (e: any) {
      setRunning(false);
      setError(e?.message ? String(e.message) : String(e));
    }
  };

  return (
    <Modal open={isOpen} title="PDF를 이미지로 내보내기" subtitle="각 페이지를 JPG 또는 PNG 이미지 파일로 저장합니다" busy={running} onClose={onClose}>
      <div className="p-5 space-y-4 text-xs">
        <div className="space-y-1">
          <span className="font-semibold block">이미지 포맷</span>
          <div className="grid grid-cols-2 gap-2">
            {([
              { id: 'jpeg', label: 'JPG (작은 용량)' },
              { id: 'png', label: 'PNG (무손실)' },
            ] as const).map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={running}
                onClick={() => setFormat(opt.id)}
                className={`py-2 px-3 rounded-xl border text-xs font-medium transition-colors ${
                  format === opt.id
                    ? 'border-pine-600 bg-pine-50 dark:bg-pine-900/30 text-pine-700 dark:text-pine-300'
                    : 'border-gray-300 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
        <label className="block space-y-1">
          <span className="font-semibold">페이지 범위 (비워 두면 전체 {session.pages.length}페이지)</span>
          <input
            type="text"
            value={pageRange}
            disabled={running}
            onChange={(e) => setPageRange(e.target.value)}
            placeholder="예: 1-3, 5"
            className="w-full px-3.5 py-2 rounded-xl bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 text-sm"
          />
          {parsed.error && <span className="text-red-600 dark:text-red-400">{parsed.error}</span>}
        </label>

        <div>
          <span className="font-semibold block mb-1.5">해상도 (DPI, 최대 4096px)</span>
          <div className="grid grid-cols-3 gap-2">
            {([72, 150, 300] as const).map((v) => (
              <button
                key={v}
                type="button"
                disabled={running}
                onClick={() => setDpi(v)}
                className={`py-2 rounded-xl border font-semibold ${
                  dpi === v ? 'border-sky-500 bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300' : 'border-gray-300 dark:border-gray-700'
                }`}
              >
                {v} DPI
              </button>
            ))}
          </div>
        </div>

        <label className="block space-y-1">
          <span className="font-semibold">JPEG 품질 ({quality}%)</span>
          <input
            type="range"
            min={60}
            max={95}
            step={5}
            disabled={running}
            value={quality}
            onChange={(e) => setQuality(parseInt(e.target.value, 10))}
            className="w-full"
          />
        </label>

        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={includeEdits}
            disabled={running}
            onChange={(e) => setIncludeEdits(e.target.checked)}
          />
          <span>편집 내용(가림, 자르기, 워터마크, 서명) 포함</span>
        </label>

        {progress && (
          <div className="space-y-1">
            <div className="flex justify-between text-[11px] text-gray-600 dark:text-gray-300">
              <span>내보내는 중...</span>
              <span>
                {progress.done} / {progress.total}
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-gray-200 dark:bg-gray-800 overflow-hidden">
              <div
                className="h-full bg-pine-600 transition-all"
                style={{ width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%` }}
              />
            </div>
          </div>
        )}

        {error && (
          <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 p-3 text-red-700 dark:text-red-300">
            {error}
          </div>
        )}
      </div>

      <div className="flex justify-end gap-2 px-5 py-3.5 bg-gray-50 dark:bg-gray-900/80 border-t border-gray-200 dark:border-gray-800">
        {running ? (
          <button
            onClick={() => {
              cancelRef.current = true;
            }}
            className="px-4 py-2 rounded-xl text-xs font-bold bg-red-600 hover:bg-red-700 text-white"
          >
            중단
          </button>
        ) : (
          <>
            <button onClick={onClose} className="px-3.5 py-1.5 rounded-xl text-xs font-semibold border border-gray-300 dark:border-gray-700">
              닫기
            </button>
            <button
              disabled={!canExport}
              onClick={() => void handleExport()}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-pine-600 hover:bg-pine-700 text-white disabled:bg-gray-200 disabled:text-gray-400"
            >
              {running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImageIcon className="w-3.5 h-3.5" />}
              <span>폴더 선택 후 저장</span>
            </button>
          </>
        )}
      </div>
    </Modal>
  );
};
