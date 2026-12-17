import React, { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { AlertTriangle, ChevronLeft, ChevronRight, FileDiff, FolderOpen } from 'lucide-react';
import type { DocumentSession, OpenStatus, SourceMeta } from '../types';
import { PdfDocManager, type PdfDocManagerMap } from '../utils/pdfRenderer';
import { Modal } from './Modal';
import { UnlockModal } from './UnlockModal';

interface CompareModalProps {
  open: boolean;
  session: DocumentSession;
  docManagers: PdfDocManagerMap;
  initialFileBPath?: string;
  onClose: () => void;
}

interface CompareDocState {
  sourceMeta: SourceMeta;
  manager: PdfDocManager;
  ownedByModal: boolean;
}

export const CompareModal: React.FC<CompareModalProps> = ({
  open: isOpen,
  session,
  docManagers,
  initialFileBPath,
  onClose,
}) => {
  const [docA, setDocA] = useState<CompareDocState | null>(null);
  const [docB, setDocB] = useState<CompareDocState | null>(null);
  const [pageA, setPageA] = useState(1);
  const [offsetB, setOffsetB] = useState(0);
  const [viewMode, setViewMode] = useState<'side-by-side' | 'overlay'>('side-by-side');
  const [diffPercent, setDiffPercent] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unlockPrompt, setUnlockPrompt] = useState<{
    slot: 'A' | 'B';
    filePath: string;
    displayName: string;
  } | null>(null);

  const canvasARef = useRef<HTMLCanvasElement>(null);
  const canvasBRef = useRef<HTMLCanvasElement>(null);
  const canvasDiffRef = useRef<HTMLCanvasElement>(null);
  const ownedIdsRef = useRef<string[]>([]);

  const releaseSlot = (doc: CompareDocState | null) => {
    if (doc?.ownedByModal) {
      doc.manager.destroy();
      ownedIdsRef.current = ownedIdsRef.current.filter((id) => id !== doc.sourceMeta.sourceId);
      void invoke('doc_close', { sourceId: doc.sourceMeta.sourceId }).catch(() => {});
    }
  };

  const loadIntoSlot = async (slot: 'A' | 'B', path: string) => {
    setError(null);
    try {
      const status = await invoke<OpenStatus>('doc_open', { path });
      if (status.status === 'ready') {
        const buf = await invoke<ArrayBuffer>('doc_get_bytes', { sourceId: status.source.sourceId });
        const manager = new PdfDocManager();
        await manager.loadFromUint8Array(new Uint8Array(buf));
        ownedIdsRef.current.push(status.source.sourceId);
        const state: CompareDocState = { sourceMeta: status.source, manager, ownedByModal: true };
        if (slot === 'A') {
          setDocA((prev) => {
            releaseSlot(prev);
            return state;
          });
          setPageA(1);
        } else {
          setDocB((prev) => {
            releaseSlot(prev);
            return state;
          });
        }
      } else if (status.status === 'passwordRequired') {
        setUnlockPrompt({ slot, filePath: status.filePath, displayName: status.displayName });
      } else if (status.status === 'unsupportedEncryption') {
        setError(`${status.displayName}: ${status.message}`);
      } else {
        setError(`${status.displayName}: ${status.error.message}`);
      }
    } catch (e: any) {
      setError(e?.message ? String(e.message) : String(e));
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setPageA(1);
    setOffsetB(0);
    setError(null);
    setDiffPercent(null);

    const firstPage = session.pages[0];
    if (firstPage && session.sources[firstPage.sourceId]) {
      void docManagers.ensureLoaded(firstPage.sourceId).then((mgr) => {
        setDocA({
          sourceMeta: session.sources[firstPage.sourceId],
          manager: mgr,
          ownedByModal: false,
        });
      });
    } else {
      setDocA(null);
    }

    if (initialFileBPath) {
      void loadIntoSlot('B', initialFileBPath);
    }

    return () => {
      for (const id of ownedIdsRef.current) {
        void invoke('doc_close', { sourceId: id }).catch(() => {});
      }
      ownedIdsRef.current = [];
      setDocB(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialFileBPath]);

  useEffect(() => {
    if (!isOpen || !docA || !docB) return;
    let cancelled = false;

    async function renderDiff() {
      if (!docA || !docB) return;
      const targetB = pageA + offsetB;
      if (targetB < 1 || targetB > docB.sourceMeta.pageCount) {
        setDiffPercent(null);
        return;
      }

      const [imgA, imgB] = await Promise.all([
        docA.manager.renderPageToImageData(pageA, 1.5),
        docB.manager.renderPageToImageData(targetB, 1.5),
      ]);
      if (cancelled) return;

      const w = Math.max(imgA.width, imgB.width);
      const h = Math.max(imgA.height, imgB.height);

      const normalizeToWhite = (src: ImageData) => {
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d')!;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        const tmp = document.createElement('canvas');
        tmp.width = src.width;
        tmp.height = src.height;
        tmp.getContext('2d')!.putImageData(src, 0, 0);
        ctx.drawImage(tmp, 0, 0);
        const out = ctx.getImageData(0, 0, w, h);
        tmp.width = 0;
        c.width = 0;
        return out;
      };

      const normA = imgA.width === w && imgA.height === h ? imgA : normalizeToWhite(imgA);
      const normB = imgB.width === w && imgB.height === h ? imgB : normalizeToWhite(imgB);

      const diffData = new ImageData(w, h);
      let diffPixels = 0;
      const totalPixels = w * h;

      for (let i = 0; i < normA.data.length; i += 4) {
        const dR = Math.abs(normA.data[i] - normB.data[i]);
        const dG = Math.abs(normA.data[i + 1] - normB.data[i + 1]);
        const dB = Math.abs(normA.data[i + 2] - normB.data[i + 2]);
        const maxDelta = Math.max(dR, dG, dB);
        if (maxDelta > 24) {
          diffPixels++;
          diffData.data[i] = 239;
          diffData.data[i + 1] = 68;
          diffData.data[i + 2] = 68;
          diffData.data[i + 3] = 220;
        } else {
          diffData.data[i] = normA.data[i];
          diffData.data[i + 1] = normA.data[i + 1];
          diffData.data[i + 2] = normA.data[i + 2];
          diffData.data[i + 3] = 90;
        }
      }

      setDiffPercent((diffPixels / Math.max(1, totalPixels)) * 100);

      const paint = (canvas: HTMLCanvasElement | null, data: ImageData) => {
        if (!canvas) return;
        canvas.width = data.width;
        canvas.height = data.height;
        canvas.getContext('2d')?.putImageData(data, 0, 0);
      };

      paint(canvasARef.current, normA);
      paint(canvasBRef.current, normB);
      paint(canvasDiffRef.current, diffData);
    }

    void renderDiff().catch((e) => setError(String(e)));
    return () => {
      cancelled = true;
    };
  }, [isOpen, docA, docB, pageA, offsetB, viewMode]);

  const pickFile = async (slot: 'A' | 'B') => {
    const selected = await open({
      multiple: false,
      filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
    });
    if (!selected || Array.isArray(selected)) return;
    await loadIntoSlot(slot, selected);
  };

  const showSourceNotice =
    session.dirty || session.hasSavedChangesSinceLoad || Object.keys(session.sources).length > 1;

  return (
    <Modal
      open={isOpen}
      title="PDF 시각 비교"
      subtitle="두 PDF 페이지의 시각적 픽셀 차이를 비교합니다"
      maxWidthClass="max-w-5xl"
      onClose={() => {
        releaseSlot(docA);
        releaseSlot(docB);
        onClose();
      }}
    >
      <div className="p-4 space-y-3 text-xs max-h-[82vh] flex flex-col">
        {showSourceNotice && docA && !docA.ownedByModal && (
          <div className="flex items-center gap-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 p-2.5 text-amber-900 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>파일 A는 편집 전 처음 불러온 원본 소스입니다. 방금 저장한 파일을 비교하려면 파일 A를 직접 선택하세요.</span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              onClick={() => void pickFile('A')}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>파일 A: {docA?.sourceMeta.displayName ?? '선택'}</span>
            </button>
            <button
              onClick={() => void pickFile('B')}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800"
            >
              <FileDiff className="w-3.5 h-3.5" />
              <span>파일 B: {docB?.sourceMeta.displayName ?? '비교 파일 선택'}</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setViewMode((v) => (v === 'side-by-side' ? 'overlay' : 'side-by-side'))}
              className="px-3 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 font-semibold"
            >
              보기: {viewMode === 'side-by-side' ? '나란히 + 차이' : '차이 오버레이'}
            </button>

            <div className="flex items-center gap-1">
              <button
                disabled={pageA <= 1}
                onClick={() => setPageA((p) => Math.max(1, p - 1))}
                className="p-1.5 rounded border border-gray-300 dark:border-gray-700 disabled:opacity-30"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="px-2 font-semibold">
                {pageA} / {docA?.sourceMeta.pageCount ?? 0}
              </span>
              <button
                disabled={!docA || pageA >= docA.sourceMeta.pageCount}
                onClick={() => setPageA((p) => p + 1)}
                className="p-1.5 rounded border border-gray-300 dark:border-gray-700 disabled:opacity-30"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-1">
              <button
                onClick={() => setOffsetB((o) => o - 1)}
                className="px-2 py-1 rounded border border-gray-300 dark:border-gray-700"
              >
                B -1
              </button>
              <span className="px-1">오프셋: {offsetB >= 0 ? `+${offsetB}` : offsetB}</span>
              <button
                onClick={() => setOffsetB((o) => o + 1)}
                className="px-2 py-1 rounded border border-gray-300 dark:border-gray-700"
              >
                B +1
              </button>
            </div>
          </div>
        </div>

        {diffPercent !== null && (
          <div className="text-[11px] font-semibold text-gray-600 dark:text-gray-300">
            픽셀 차이 비율: {diffPercent.toFixed(2)}% (빨간색 영역이 서로 다른 부분)
          </div>
        )}

        {error && (
          <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 p-3 text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        <div className="flex-1 overflow-auto grid gap-3 bg-gray-100 dark:bg-gray-950 p-3 rounded-xl" style={{ gridTemplateColumns: viewMode === 'side-by-side' ? '1fr 1fr 1fr' : '1fr' }}>
          {viewMode === 'side-by-side' && (
            <>
              <div className="space-y-1">
                <div className="font-semibold text-center">파일 A ({pageA}p)</div>
                <canvas ref={canvasARef} className="w-full h-auto bg-white rounded shadow" />
              </div>
              <div className="space-y-1">
                <div className="font-semibold text-center">파일 B ({pageA + offsetB}p)</div>
                <canvas ref={canvasBRef} className="w-full h-auto bg-white rounded shadow" />
              </div>
            </>
          )}
          <div className="space-y-1">
            <div className="font-semibold text-center">시각 차이 (빨간색)</div>
            <canvas ref={canvasDiffRef} className="w-full h-auto bg-white rounded shadow mx-auto max-w-2xl" />
          </div>
        </div>
      </div>

      <UnlockModal
        open={!!unlockPrompt}
        displayName={unlockPrompt?.displayName ?? ''}
        onSubmit={async (password) => {
          if (!unlockPrompt) return;
          const src = await invoke<SourceMeta>('doc_unlock', {
            path: unlockPrompt.filePath,
            password,
          });
          const buf = await invoke<ArrayBuffer>('doc_get_bytes', { sourceId: src.sourceId });
          const manager = new PdfDocManager();
          await manager.loadFromUint8Array(new Uint8Array(buf));
          ownedIdsRef.current.push(src.sourceId);
          const state: CompareDocState = { sourceMeta: src, manager, ownedByModal: true };
          if (unlockPrompt.slot === 'A') {
            setDocA((prev) => {
              releaseSlot(prev);
              return state;
            });
            setPageA(1);
          } else {
            setDocB((prev) => {
              releaseSlot(prev);
              return state;
            });
          }
          setUnlockPrompt(null);
        }}
        onClose={() => setUnlockPrompt(null)}
      />
    </Modal>
  );
};
