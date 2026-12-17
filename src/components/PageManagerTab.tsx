import React, { useState, useRef, useEffect } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import type { DocumentSession, SessionPage } from '../types';
import {
  LayoutGrid,
  RotateCw,
  Trash2,
  Scissors,
  Download,
  Loader2,
  FilePlus,
  ArrowLeftRight,
  GripVertical,
  ChevronLeft,
  ChevronRight,
  CheckSquare,
  Square,
  FileOutput,
  FileImage,
} from 'lucide-react';

interface PageManagerTabProps {
  session: DocumentSession;
  onAddFiles: (paths: string[]) => Promise<void>;
  onReorderPages: (nextPages: SessionPage[]) => void;
  onMovePage: (fromIndex: number, toIndex: number) => void;
  onRotatePage: (pageId: string, delta: number) => void;
  onRotateAll: (delta: number) => void;
  onReverseOrder: () => void;
  onToggleSplitBreak: (pageId: string) => void;
  onToggleSelectPage: (pageId: string) => void;
  onSelectAllPages: (selected: boolean) => void;
  onRemovePage: (pageId: string) => void;
  onClearAll: () => void;
  onExportMerged: () => Promise<void>;
  onExtractSelected: () => Promise<void>;
  onExportSplitByBreaks: () => Promise<void>;
  onOpenExportJpg: () => void;
  isExporting: boolean;
}

export const PageManagerTab: React.FC<PageManagerTabProps> = ({
  session,
  onAddFiles,
  onReorderPages,
  onMovePage,
  onRotatePage,
  onRotateAll,
  onReverseOrder,
  onToggleSplitBreak,
  onToggleSelectPage,
  onSelectAllPages,
  onRemovePage,
  onClearAll,
  onExportMerged,
  onExtractSelected,
  onExportSplitByBreaks,
  onOpenExportJpg,
  isExporting,
}) => {
  const pages = session.pages;
  const [isLoading, setIsLoading] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    index: number | null;
    side: 'before' | 'after';
  } | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const pagesRef = useRef<SessionPage[]>(pages);
  const dropTargetRef = useRef<{ index: number | null; side: 'before' | 'after' } | null>(null);
  const mouseDragRef = useRef<{
    id: string;
    sourceIndex: number;
    startX: number;
    startY: number;
    active: boolean;
  } | null>(null);

  useEffect(() => {
    pagesRef.current = pages;
  }, [pages]);

  useEffect(() => {
    return () => {
      mouseDragRef.current = null;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, []);

  const handleAddFilesClick = async () => {
    try {
      const selected = await open({
        multiple: true,
        filters: [
          { name: 'All Supported Files', extensions: ['pdf', 'png', 'jpg', 'jpeg'] },
          { name: 'PDF Documents (*.pdf)', extensions: ['pdf'] },
          { name: 'Image Files (*.png, *.jpg, *.jpeg)', extensions: ['png', 'jpg', 'jpeg'] },
        ],
      });
      if (!selected) return;
      const filePaths = Array.isArray(selected) ? selected : [selected];
      setIsLoading(true);
      await onAddFiles(filePaths);
    } finally {
      setIsLoading(false);
    }
  };

  const computeInsertIndex = (source: number, target: number, pos: 'before' | 'after') => {
    if (source < target) {
      return pos === 'before' ? target - 1 : target;
    }
    return pos === 'before' ? target : target + 1;
  };

  const clearMouseDrag = () => {
    mouseDragRef.current = null;
    dropTargetRef.current = null;
    setDragId(null);
    setDropTarget(null);
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
  };

  const setDropTargetBoth = (v: { index: number | null; side: 'before' | 'after' } | null) => {
    dropTargetRef.current = v;
    setDropTarget((prev) => {
      if (!v && !prev) return prev;
      if (v && prev && v.index === prev.index && v.side === prev.side) return prev;
      return v;
    });
  };

  const applyMouseDrop = () => {
    const drag = mouseDragRef.current;
    const target = dropTargetRef.current;
    const list = pagesRef.current;
    if (drag) {
      const sourceIndex = list.findIndex((p) => p.pageId === drag.id);
      if (drag.active && sourceIndex >= 0) {
        if (!target || target.index === null) {
          if (sourceIndex !== list.length - 1) {
            const updated = [...list];
            const [moved] = updated.splice(sourceIndex, 1);
            updated.push(moved);
            onReorderPages(updated);
          }
        } else {
          const targetIndex = target.index;
          if (sourceIndex !== targetIndex) {
            const insertAt = computeInsertIndex(sourceIndex, targetIndex, target.side);
            if (insertAt !== sourceIndex) {
              const updated = [...list];
              const [moved] = updated.splice(sourceIndex, 1);
              const clamped = Math.max(0, Math.min(updated.length, insertAt));
              updated.splice(clamped, 0, moved);
              onReorderPages(updated);
            }
          }
        }
      }
    }
    clearMouseDrag();
  };

  const handleCardMouseDown = (e: React.MouseEvent, index: number) => {
    if (e.button !== 0) return;
    const el = e.target as HTMLElement;
    if (el.closest('button, input')) return;
    const list = pagesRef.current;
    if (index < 0 || index >= list.length) return;
    const id = list[index].pageId;

    mouseDragRef.current = {
      id,
      sourceIndex: index,
      startX: e.clientX,
      startY: e.clientY,
      active: false,
    };

    const handleWindowMove = (ev: MouseEvent) => {
      const drag = mouseDragRef.current;
      if (!drag) return;
      const dx = ev.clientX - drag.startX;
      const dy = ev.clientY - drag.startY;
      if (!drag.active) {
        if (Math.hypot(dx, dy) < 6) return;
        drag.active = true;
        setDragId(drag.id);
        document.body.style.cursor = 'grabbing';
        document.body.style.userSelect = 'none';
      }
      ev.preventDefault();

      const scroller = scrollRef.current;
      if (scroller) {
        const r = scroller.getBoundingClientRect();
        if (ev.clientY < r.top + 70) scroller.scrollTop -= 14;
        else if (ev.clientY > r.bottom - 70) scroller.scrollTop += 14;
      }

      const under = document
        .elementFromPoint(ev.clientX, ev.clientY)
        ?.closest?.('[data-page-index]') as HTMLElement | null;
      if (!under) {
        setDropTargetBoth({ index: null, side: 'after' });
        return;
      }
      const tIdx = Number(under.dataset.pageIndex);
      if (Number.isNaN(tIdx)) {
        setDropTargetBoth({ index: null, side: 'after' });
        return;
      }
      const rect = under.getBoundingClientRect();
      const side = ev.clientX - rect.left < rect.width / 2 ? 'before' : 'after';
      setDropTargetBoth({ index: tIdx, side });
    };

    const handleWindowUp = () => {
      window.removeEventListener('mousemove', handleWindowMove);
      window.removeEventListener('mouseup', handleWindowUp);
      const drag = mouseDragRef.current;
      if (!drag || !drag.active) {
        clearMouseDrag();
        return;
      }
      applyMouseDrop();
    };

    window.addEventListener('mousemove', handleWindowMove);
    window.addEventListener('mouseup', handleWindowUp);
  };

  const splitBreakCount = pages.filter((p) => p.isSplitBreak).length;
  const selectedCount = pages.filter((p) => p.selected).length;
  const allSelected = pages.length > 0 && selectedCount === pages.length;

  return (
    <div className="relative flex-1 flex flex-col h-full bg-gray-50 dark:bg-gray-950 overflow-hidden select-none">
      <div className="h-[52px] px-4 bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between gap-2 overflow-x-auto text-xs shrink-0 select-none shadow-sm z-10">
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="w-7 h-7 rounded-lg bg-gradient-to-tr from-amber-500 to-orange-500 text-white flex items-center justify-center shadow-sm shadow-amber-500/20 shrink-0">
            <LayoutGrid className="w-4 h-4" />
          </div>
          <div className="flex items-center gap-2">
            <h2 className="text-xs font-bold text-gray-900 dark:text-gray-100 whitespace-nowrap">
              PDF 페이지 관리
            </h2>
            <span className="text-[10px] font-semibold px-2 py-0.5 bg-gray-100 dark:bg-gray-800 rounded-full text-gray-600 dark:text-gray-400 shrink-0">
              총 {pages.length}페이지
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={handleAddFilesClick}
            disabled={isLoading}
            className="flex items-center gap-1 px-2.5 py-1.5 bg-white dark:bg-gray-800 hover:bg-pine-50 dark:hover:bg-pine-950/50 text-pine-800 dark:text-pine-200 rounded-lg text-xs font-semibold transition active:scale-95 whitespace-nowrap border border-pine-300 dark:border-pine-700 shadow-xs"
            title="PDF 및 이미지 파일 추가"
          >
            <FilePlus className="w-3.5 h-3.5 text-pine-700 dark:text-pine-300" />
            <span>파일 추가</span>
          </button>

          {pages.length > 0 && (
            <>
              <button
                onClick={() => onSelectAllPages(!allSelected)}
                className="flex items-center gap-1 px-2.5 py-1.5 bg-white dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-200 rounded-lg text-xs font-medium transition active:scale-95 whitespace-nowrap border border-gray-300 dark:border-gray-700 shadow-xs"
                title={allSelected ? '선택 해제' : '전체 선택'}
              >
                {allSelected ? <CheckSquare className="w-3.5 h-3.5 text-pine-600" /> : <Square className="w-3.5 h-3.5" />}
                <span>{allSelected ? '선택 해제' : '전체 선택'}</span>
              </button>

              {selectedCount > 0 && (
                <button
                  onClick={onExtractSelected}
                  disabled={isExporting}
                  className="flex items-center gap-1 px-2.5 py-1.5 bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white rounded-lg text-xs font-semibold transition active:scale-95 whitespace-nowrap shadow-xs"
                  title="선택한 페이지를 새 PDF로 추출"
                >
                  <FileOutput className="w-3.5 h-3.5" />
                  <span>선택 추출 ({selectedCount})</span>
                </button>
              )}

              <button
                onClick={() => onRotateAll(90)}
                className="flex items-center gap-1 px-2.5 py-1.5 bg-white dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-200 rounded-lg text-xs font-medium transition active:scale-95 whitespace-nowrap border border-gray-300 dark:border-gray-700 shadow-xs"
                title="모든 페이지 시계방향 90도 회전"
              >
                <RotateCw className="w-3.5 h-3.5" />
                <span>전체 90° 회전</span>
              </button>

              <button
                onClick={onReverseOrder}
                className="flex items-center gap-1 px-2.5 py-1.5 bg-white dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-200 rounded-lg text-xs font-medium transition active:scale-95 whitespace-nowrap border border-gray-300 dark:border-gray-700 shadow-xs"
                title="페이지 순서 반전"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                <span>순서 반전</span>
              </button>

              <button
                onClick={onClearAll}
                className="p-1.5 bg-white dark:bg-gray-800 hover:bg-love-50 hover:text-love-600 dark:hover:bg-love-950/40 text-gray-600 dark:text-gray-300 rounded-lg text-xs transition active:scale-95 border border-gray-300 dark:border-gray-700 shadow-xs"
                title="전체 페이지 비우기"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>

              <div className="h-5 w-px bg-gray-200 dark:bg-gray-700 mx-1" />

              {splitBreakCount > 0 && (
                <button
                  onClick={onExportSplitByBreaks}
                  disabled={isExporting}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-foam-600 hover:bg-foam-700 disabled:bg-gray-100 dark:disabled:bg-gray-800 disabled:text-gray-400 text-white font-semibold rounded-lg text-xs shadow-sm shadow-foam-600/20 transition active:scale-95 whitespace-nowrap border border-foam-700/30 disabled:cursor-not-allowed"
                >
                  {isExporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Scissors className="w-3.5 h-3.5" />}
                  <span>모두 분할 ({splitBreakCount + 1}개 파일)</span>
                </button>
              )}

              <button
                onClick={onOpenExportJpg}
                disabled={isExporting}
                className="flex items-center gap-1.5 px-2.5 py-1.5 bg-white dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-200 rounded-lg text-xs font-medium transition active:scale-95 whitespace-nowrap border border-gray-300 dark:border-gray-700 shadow-xs"
                title="페이지를 이미지(JPG/PNG)로 내보내기"
              >
                <FileImage className="w-3.5 h-3.5" />
                <span>이미지로 내보내기</span>
              </button>

              <button
                onClick={onExportMerged}
                disabled={isExporting}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-pine-600 hover:bg-pine-700 disabled:bg-gray-100 dark:disabled:bg-gray-800 disabled:text-gray-400 text-white font-semibold rounded-lg text-xs shadow-sm shadow-pine-600/20 transition active:scale-95 whitespace-nowrap border border-pine-700/30 disabled:cursor-not-allowed"
              >
                {isExporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                <span>PDF로 내보내기</span>
              </button>
            </>
          )}
        </div>
      </div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto p-6">
        {pages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center p-8">
            <div
              onClick={handleAddFilesClick}
              className="max-w-md w-full p-10 rounded-2xl border-2 border-dashed border-gray-300 dark:border-gray-700 bg-white/50 dark:bg-gray-900/50 backdrop-blur hover:border-amber-500 dark:hover:border-amber-500 cursor-pointer transition flex flex-col items-center gap-4 group"
            >
              <div className="w-16 h-16 rounded-2xl bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center group-hover:scale-110 transition shadow-inner">
                <LayoutGrid className="w-8 h-8" />
              </div>
              <div>
                <h3 className="text-base font-bold text-gray-900 dark:text-gray-100">
                  편집할 PDF 및 이미지 문서들을 불러오세요
                </h3>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                  여러 개의 PDF 및 이미지(.png, .jpg)를 추가하여 순서 변경, 삭제, 회전, 추출, 분할 및 병합을 수행할 수 있습니다.
                </p>
              </div>
              <button className="px-5 py-2.5 rounded-xl bg-pine-600 hover:bg-pine-700 text-white font-semibold text-xs shadow-md shadow-pine-600/25 transition active:scale-95">
                파일 열기 (PDF / 이미지)
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 gap-5 pb-12 min-h-[200px]">
            {pages.map((item, index) => {
              const sourceMeta = session.sources[item.sourceId];
              const sourceName = sourceMeta?.displayName ?? 'document.pdf';
              const isDragging = dragId === item.pageId;
              const isOver =
                dropTarget !== null && dropTarget.index === index && dragId !== item.pageId;
              const showBefore = isOver && dropTarget?.side === 'before';
              const showAfter = isOver && dropTarget?.side === 'after';

              return (
                <div
                  key={item.pageId}
                  data-page-index={index}
                  title="마우스 왼쪽 버튼으로 잡고 끌어서 순서 변경"
                  onMouseDown={(e) => handleCardMouseDown(e, index)}
                  className={`group relative flex flex-col bg-white dark:bg-gray-900 rounded-2xl border-2 transition-all duration-150 select-none cursor-grab active:cursor-grabbing ${
                    isDragging
                      ? 'opacity-40 scale-95 border-amber-500 border-dashed shadow-none'
                      : item.selected
                      ? 'border-sky-500 shadow-md ring-2 ring-sky-500/30'
                      : isOver
                      ? 'border-amber-500 shadow-xl shadow-amber-500/20 scale-[1.03]'
                      : 'border-gray-200 dark:border-gray-800 shadow-sm hover:shadow-lg hover:border-amber-300 dark:hover:border-amber-700'
                  }`}
                >
                  {showBefore && (
                    <div className="absolute -left-4 top-1 bottom-1 w-2 rounded-full bg-amber-500 shadow-lg shadow-amber-500/40 z-30 pointer-events-none animate-pulse" />
                  )}
                  {showAfter && (
                    <div className="absolute -right-4 top-1 bottom-1 w-2 rounded-full bg-amber-500 shadow-lg shadow-amber-500/40 z-30 pointer-events-none animate-pulse" />
                  )}

                  <div className="absolute -top-2.5 -left-2.5 z-20 w-6 h-6 rounded-full bg-gradient-to-tr from-amber-500 to-orange-500 text-white font-black text-[11px] flex items-center justify-center shadow-md pointer-events-none">
                    {index + 1}
                  </div>

                  <button
                    type="button"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleSelectPage(item.pageId);
                    }}
                    className="absolute top-2 left-2 z-20 p-1 rounded-md bg-white/90 dark:bg-gray-900/90 border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:border-sky-500 transition"
                    title="추출할 페이지 선택"
                  >
                    {item.selected ? (
                      <CheckSquare className="w-3.5 h-3.5 text-sky-600" />
                    ) : (
                      <Square className="w-3.5 h-3.5" />
                    )}
                  </button>

                  <div className="absolute top-2 right-2 z-20 opacity-70 group-hover:opacity-100 transition-opacity bg-gray-900/80 hover:bg-amber-500 text-white p-1.5 rounded-lg pointer-events-none cursor-grab">
                    <GripVertical className="w-4 h-4" />
                  </div>

                  <div className="p-3 pb-1 flex items-center justify-center min-h-[160px] bg-gray-100/60 dark:bg-gray-950/60 rounded-t-2xl overflow-hidden relative pointer-events-none">
                    {item.thumbnailUrl ? (
                      <img
                        src={item.thumbnailUrl}
                        alt={`Page ${item.sourcePageIndex}`}
                        draggable={false}
                        style={{ transform: `rotate(${item.rotation}deg)` }}
                        className="max-h-[150px] w-auto object-contain rounded shadow-sm transition-transform duration-200 pointer-events-none"
                      />
                    ) : (
                      <div className="flex items-center justify-center h-32 text-gray-400">
                        <Loader2 className="w-5 h-5 animate-spin" />
                      </div>
                    )}

                    {item.isSplitBreak && (
                      <div className="absolute bottom-0 inset-x-0 bg-emerald-600/95 text-white text-[10px] font-bold text-center py-0.5 shadow-md">
                        ✂️ 여기서 분할
                      </div>
                    )}
                  </div>

                  <div className="p-2.5 flex flex-col gap-1.5 border-t border-gray-100 dark:border-gray-800">
                    <div className="flex items-center justify-between text-[10px] text-gray-500 dark:text-gray-400">
                      <span className="truncate max-w-[90px] font-medium" title={sourceName}>
                        {sourceName}
                      </span>
                      <span className="font-mono bg-gray-100 dark:bg-gray-800 px-1 py-0.5 rounded text-[9px] shrink-0">
                        p.{item.sourcePageIndex}
                      </span>
                    </div>

                    <div className="flex items-center justify-between pt-1 border-t border-gray-50 dark:border-gray-800">
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          draggable={false}
                          disabled={index === 0}
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            onMovePage(index, index - 1);
                          }}
                          className="p-1 hover:bg-amber-100 hover:text-amber-800 dark:hover:bg-amber-950/50 text-gray-600 dark:text-gray-300 disabled:opacity-20 rounded transition"
                          title="앞으로 이동"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          draggable={false}
                          disabled={index === pages.length - 1}
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            onMovePage(index, index + 1);
                          }}
                          className="p-1 hover:bg-amber-100 hover:text-amber-800 dark:hover:bg-amber-950/50 text-gray-600 dark:text-gray-300 disabled:opacity-20 rounded transition"
                          title="뒤로 이동"
                        >
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          draggable={false}
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            onRotatePage(item.pageId, 90);
                          }}
                          className="p-1 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 rounded transition"
                          title="시계방향 90도 회전"
                        >
                          <RotateCw className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          draggable={false}
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleSplitBreak(item.pageId);
                          }}
                          className={`p-1 rounded transition ${
                            item.isSplitBreak
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700 font-bold'
                              : 'hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-600 dark:text-gray-400 hover:text-emerald-700'
                          }`}
                          title={item.isSplitBreak ? '분할 지점 해제' : '이 페이지 뒤에서 분할'}
                        >
                          <Scissors className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          draggable={false}
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            onRemovePage(item.pageId);
                          }}
                          className="p-1 hover:bg-love-50 text-gray-600 dark:text-gray-400 hover:text-love-600 rounded transition"
                          title="이 페이지 제거"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
            {dragId && dropTarget?.index === null && (
              <div className="flex items-center justify-center min-h-[200px] rounded-2xl border-2 border-dashed border-amber-500 bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 text-xs font-bold animate-pulse">
                여기에 놓으면 맨 끝으로 이동
              </div>
            )}
          </div>
        )}
      </div>

      {dragId && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-40 px-4 py-2 rounded-full bg-gray-900/90 text-white text-xs font-semibold shadow-xl pointer-events-none">
          마우스를 놓으면 순서가 변경됩니다
        </div>
      )}
    </div>
  );
};
