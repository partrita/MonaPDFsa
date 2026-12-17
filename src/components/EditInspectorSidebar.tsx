import React from 'react';
import { DocumentSession, RedactionItem } from '../types';
import { Trash2, Grid, Square, X, ExternalLink, Info } from 'lucide-react';

interface EditInspectorSidebarProps {
  open: boolean;
  onClose: () => void;
  session: DocumentSession;
  activePageId?: string;
  selectedRedactionId: string | null;
  onSelectPage: (pageId: string) => void;
  onSelectRedaction: (id: string | null) => void;
  onRemoveRedaction: (pageId: string, redactionId: string) => void;
  onClearPageRedactions: (pageId: string) => void;
  onClearAllRedactions: () => void;
}

export const EditInspectorSidebar: React.FC<EditInspectorSidebarProps> = ({
  open,
  onClose,
  session,
  activePageId,
  selectedRedactionId,
  onSelectPage,
  onSelectRedaction,
  onRemoveRedaction,
  onClearPageRedactions,
  onClearAllRedactions,
}) => {
  if (!open) return null;

  const allRedactions = session.pages.flatMap((page, idx) =>
    page.redactions.map((item, itemIdx) => ({
      pageId: page.pageId,
      pageNumber: idx + 1,
      itemIdx: itemIdx + 1,
      item,
    }))
  );

  const currentPageItems = allRedactions.filter((x) => x.pageId === activePageId);
  const otherPageItems = allRedactions.filter((x) => x.pageId !== activePageId);
  const hasAnyCrop = session.pages.some((p) => p.cropBox !== undefined);
  const totalSignatures = session.pages.reduce((sum, p) => sum + p.signatures.length, 0);

  return (
    <aside className="w-72 border-l border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 flex flex-col shrink-0 select-none text-xs z-20 shadow-lg">
      <div className="h-[52px] px-4 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between">
        <div className="flex items-center gap-2 font-bold text-gray-900 dark:text-gray-100">
          <span>편집 목록</span>
          <span className="px-2 py-0.5 rounded-full bg-rose-100 dark:bg-rose-950 text-rose-600 dark:text-rose-400 font-semibold text-[10px]">
            총 {allRedactions.length}개
          </span>
        </div>
        <button
          onClick={onClose}
          className="p-1 rounded-md text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {allRedactions.length > 0 && (
        <div className="p-3 border-b border-gray-100 dark:border-gray-800/80 flex items-center gap-2 bg-gray-50/50 dark:bg-gray-800/50">
          {activePageId && currentPageItems.length > 0 && (
            <button
              onClick={() => onClearPageRedactions(activePageId)}
              className="flex-1 py-1.5 px-2 bg-white dark:bg-gray-800 hover:bg-love-50 hover:text-love-600 dark:hover:bg-love-950/40 dark:hover:text-love-400 text-gray-700 dark:text-gray-300 border border-gray-300 dark:border-gray-700 rounded text-[11px] font-semibold transition"
            >
              현재 페이지 지우기
            </button>
          )}
          <button
            onClick={onClearAllRedactions}
            className="flex-1 py-1.5 px-2 bg-white dark:bg-gray-800 hover:bg-love-50 hover:text-love-600 dark:hover:bg-love-950/40 dark:hover:text-love-400 text-gray-700 dark:text-gray-300 border border-gray-300 dark:border-gray-700 rounded text-[11px] font-semibold transition"
          >
            전체 비우기
          </button>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {hasAnyCrop && (
          <div className="flex items-start gap-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 p-2.5 text-[11px] text-amber-900 dark:text-amber-200">
            <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>자르기는 여백을 숨기며 원본 텍스트를 삭제하지 않습니다.</span>
          </div>
        )}

        {(session.watermark || session.pageNumbers || session.protect || totalSignatures > 0) && (
          <div className="rounded-lg border border-gray-200 dark:border-gray-800 p-2.5 space-y-1 text-[11px] text-gray-700 dark:text-gray-300">
            {session.watermark && <div>• 워터마크: {session.watermark.kind === 'text' ? session.watermark.text : '이미지'}</div>}
            {session.pageNumbers && <div>• 페이지 번호: {session.pageNumbers.template}</div>}
            {totalSignatures > 0 && <div>• 시각적 서명: {totalSignatures}건</div>}
            {session.protect && <div>• AES-256 암호 저장 활성화됨</div>}
          </div>
        )}

        {allRedactions.length === 0 ? (
          <div className="text-center py-12 text-gray-400 dark:text-gray-500">
            <p>등록된 편집 항목이 없습니다.</p>
            <p className="text-[11px] mt-1">툴바의 도구를 선택 후 PDF 위에서 드래그하세요.</p>
          </div>
        ) : (
          <>
            {currentPageItems.length > 0 && (
              <div>
                <h4 className="text-[11px] font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-2">
                  현재 페이지 ({currentPageItems[0].pageNumber}p)
                </h4>
                <div className="space-y-2">
                  {currentPageItems.map((entry) => (
                    <RedactionCard
                      key={entry.item.id}
                      item={entry.item}
                      pageNumber={entry.pageNumber}
                      index={entry.itemIdx}
                      selected={selectedRedactionId === entry.item.id}
                      onSelect={() => onSelectRedaction(entry.item.id)}
                      onRemove={() => onRemoveRedaction(entry.pageId, entry.item.id)}
                      onJump={() => onSelectPage(entry.pageId)}
                    />
                  ))}
                </div>
              </div>
            )}

            {otherPageItems.length > 0 && (
              <div>
                <h4 className="text-[11px] font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-2">
                  다른 페이지
                </h4>
                <div className="space-y-2">
                  {otherPageItems.map((entry) => (
                    <RedactionCard
                      key={entry.item.id}
                      item={entry.item}
                      pageNumber={entry.pageNumber}
                      index={entry.itemIdx}
                      selected={selectedRedactionId === entry.item.id}
                      onSelect={() => onSelectRedaction(entry.item.id)}
                      onRemove={() => onRemoveRedaction(entry.pageId, entry.item.id)}
                      onJump={() => onSelectPage(entry.pageId)}
                    />
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
};

const RedactionCard: React.FC<{
  item: RedactionItem;
  pageNumber: number;
  index: number;
  selected: boolean;
  onSelect: () => void;
  onRemove: () => void;
  onJump: () => void;
}> = ({ item, pageNumber, index, selected, onSelect, onRemove, onJump }) => {
  return (
    <div
      className={`p-2.5 rounded-lg border bg-white dark:bg-gray-800/80 transition flex items-center justify-between group shadow-sm cursor-pointer ${
        selected
          ? 'border-sky-500 ring-1 ring-sky-500'
          : 'border-gray-200 dark:border-gray-800 hover:border-sky-300 dark:hover:border-sky-700'
      }`}
      onClick={onSelect}
    >
      <div className="flex items-center gap-2.5 overflow-hidden cursor-pointer" onClick={onJump}>
        <div className="w-8 h-8 rounded bg-gray-100 dark:bg-gray-700 flex items-center justify-center text-gray-600 dark:text-gray-300 shrink-0">
          {item.style === 'mosaic' ? (
            <Grid className="w-4 h-4 text-sky-500" />
          ) : item.style === 'blackout' ? (
            <Square className="w-4 h-4 fill-current text-gray-900 dark:text-white" />
          ) : (
            <Square className="w-4 h-4 text-gray-400" />
          )}
        </div>

        <div className="truncate">
          <div className="flex items-center gap-1.5">
            <span className="font-bold text-gray-900 dark:text-gray-100">
              {pageNumber}페이지 #{index}
            </span>
            <span className="text-[10px] text-gray-500 dark:text-gray-400 capitalize">
              ({item.style === 'mosaic' ? '모자이크' : item.style === 'blackout' ? '블랙아웃' : '화이트아웃'})
            </span>
          </div>
          <p className="text-[10px] text-gray-400 dark:text-gray-500 font-mono mt-0.5">
            {Math.round(item.rect.width * 100)}% × {Math.round(item.rect.height * 100)}%
          </p>
        </div>
      </div>

      <div className="flex items-center gap-1">
        <button
          onClick={(e) => {
            e.stopPropagation();
            onJump();
          }}
          className="p-1 text-gray-400 hover:text-sky-600 dark:hover:text-sky-400 rounded transition opacity-0 group-hover:opacity-100"
          title="이 페이지로 이동"
        >
          <ExternalLink className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          className="p-1 text-gray-400 hover:text-red-600 dark:hover:text-red-400 rounded transition opacity-0 group-hover:opacity-100"
          title="삭제"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
