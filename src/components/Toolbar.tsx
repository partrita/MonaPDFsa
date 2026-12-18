import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  Save,
  XCircle,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Minimize2,
  Hand,
  Grid,
  Square,
  PanelRight,
  Sparkles,
  Gauge,
  Undo2,
  Redo2,
  Wrench,
  Lock,
  KeyRound,
  ChevronDown,
  Crop,
  PenTool,
  Stamp,
  Hash,
  FileImage,
  FileDiff,
} from 'lucide-react';
import { RedactionMode } from '../types';

interface ToolbarProps {
  onOpenFile: () => void;
  onSaveFile: () => void;
  onCompressFile: () => void;
  onCloseFile?: () => void;
  onProtect: () => void;
  onUnlockFile: () => void;
  onRepairFile: () => void;
  onOpenWatermark: () => void;
  onOpenPageNumbers: () => void;
  onOpenSignature: () => void;
  onOpenExportJpg: () => void;
  onOpenCompare: () => void;
  protectActive: boolean;
  watermarkActive: boolean;
  pageNumbersActive: boolean;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  currentPage: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  scale: number;
  onScaleChange: (scale: number) => void;
  onFitWidth: () => void;
  onFitPage: () => void;
  mode: RedactionMode;
  onModeChange: (mode: RedactionMode) => void;
  blockSize: number;
  onBlockSizeChange: (size: number) => void;
  redactionsCount: number;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  isSaving: boolean;
  hasDocument: boolean;
}

export const Toolbar: React.FC<ToolbarProps> = ({
  onOpenFile: _onOpenFile,
  onSaveFile,
  onCompressFile,
  onCloseFile,
  onProtect,
  onUnlockFile,
  onRepairFile,
  onOpenWatermark,
  onOpenPageNumbers,
  onOpenSignature,
  onOpenExportJpg,
  onOpenCompare,
  protectActive,
  watermarkActive,
  pageNumbersActive,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  currentPage,
  totalPages,
  onPageChange,
  scale,
  onScaleChange,
  onFitWidth,
  onFitPage,
  mode,
  onModeChange,
  blockSize,
  onBlockSizeChange,
  redactionsCount,
  sidebarOpen,
  onToggleSidebar,
  isSaving,
  hasDocument,
}) => {
  const [toolsOpen, setToolsOpen] = useState(false);
  const toolsBtnRef = useRef<HTMLButtonElement>(null);
  const [popupPos, setPopupPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  useEffect(() => {
    if (!toolsOpen) return;
    const handleResize = () => setToolsOpen(false);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [toolsOpen]);

  const handleToggleTools = () => {
    if (!toolsOpen && toolsBtnRef.current) {
      const rect = toolsBtnRef.current.getBoundingClientRect();
      setPopupPos({
        top: rect.bottom + 6,
        left: Math.max(8, Math.min(rect.left, window.innerWidth - 360)),
      });
    }
    setToolsOpen((v) => !v);
  };

  const menuItem = (
    label: string,
    desc: string,
    icon: React.ReactNode,
    action: () => void,
    badge?: boolean
  ) => (
    <button
      key={label}
      onClick={() => {
        setToolsOpen(false);
        action();
      }}
      className="w-full flex items-start gap-2.5 px-2.5 py-2 rounded-lg text-left hover:bg-gray-100 dark:hover:bg-gray-800/80 text-gray-800 dark:text-gray-200 transition-colors"
    >
      <span className="mt-0.5 text-gray-500 dark:text-gray-400 shrink-0">{icon}</span>
      <span className="flex-1 min-w-0">
        <span className="block text-xs font-medium leading-tight">{label}</span>
        <span className="block text-[10px] text-gray-500 dark:text-gray-400 mt-0.5 truncate">{desc}</span>
      </span>
      {badge && <span className="w-2 h-2 rounded-full bg-pine-500 mt-1 shrink-0" />}
    </button>
  );

  return (
    <div className="h-[52px] bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-800 px-4 flex items-center justify-between gap-2 overflow-x-auto text-xs shrink-0 select-none shadow-sm">
      {/* File Operations */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          onClick={onSaveFile}
          disabled={!hasDocument || isSaving}
          className={`flex items-center gap-1.5 px-2.5 md:px-3 py-1.5 rounded-lg font-semibold transition active:scale-95 shrink-0 whitespace-nowrap ${
            hasDocument && !isSaving
              ? 'bg-pine-600 hover:bg-pine-700 text-white shadow-sm shadow-pine-600/20'
              : 'bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400 border border-gray-200 dark:border-gray-700 cursor-not-allowed'
          }`}
          title="모자이크/가림 처리를 적용하여 새 PDF로 저장 (Cmd+S)"
        >
          <Save className="w-4 h-4 shrink-0" />
          <span className="hidden md:inline">{isSaving ? '저장 중...' : '파일 저장'}</span>
          {redactionsCount > 0 && (
            <span className="ml-0.5 px-1.5 py-0.2 bg-white/20 rounded-full text-[10px] font-bold shrink-0">
              {redactionsCount}
            </span>
          )}
        </button>

        {hasDocument && onCloseFile && (
          <button
            onClick={onCloseFile}
            className="flex items-center gap-1.5 px-2.5 md:px-2.5 py-1.5 rounded-lg bg-white hover:bg-love-50 dark:bg-gray-800 dark:hover:bg-love-950/40 text-gray-700 hover:text-love-600 dark:text-gray-200 dark:hover:text-love-400 font-medium border border-gray-300 dark:border-gray-700 transition active:scale-95 shrink-0 whitespace-nowrap"
            title="현재 열린 문서를 닫고 초기화"
          >
            <XCircle className="w-4 h-4 text-love-500 shrink-0" />
            <span className="hidden md:inline">문서 닫기</span>
          </button>
        )}

        <div className="relative shrink-0">
          <button
            ref={toolsBtnRef}
            onClick={handleToggleTools}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-200 font-medium whitespace-nowrap"
            title="보안, 편집 및 최적화 도구"
          >
            <Wrench className="w-4 h-4" />
            <span className="hidden md:inline">도구</span>
            <ChevronDown className="w-3 h-3" />
          </button>
          {toolsOpen &&
            createPortal(
              <>
                <div className="fixed inset-0 z-[9998]" onClick={() => setToolsOpen(false)} />
                <div
                  style={{ top: popupPos.top, left: popupPos.left }}
                  className="fixed z-[9999] w-[340px] max-w-[calc(100vw-16px)] rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 shadow-2xl p-2.5 space-y-2.5"
                >
                  <div>
                    <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                      보안 및 복구
                    </div>
                    <div className="space-y-0.5">
                      {menuItem('PDF 암호 설정', '저장 시 열기/권한 암호 적용', <Lock className="w-4 h-4" />, onProtect, protectActive)}
                      {menuItem('손상된 PDF 복구', '구조 오류 검사 및 복구', <Wrench className="w-4 h-4" />, onRepairFile)}
                    </div>
                  </div>
                  <div className="border-t border-gray-200 dark:border-gray-800 pt-2">
                    <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                      편집 및 주석
                    </div>
                    <div className="space-y-0.5">
                      {menuItem('워터마크 설정', '텍스트/이미지 워터마크 추가', <Stamp className="w-4 h-4" />, onOpenWatermark, watermarkActive)}
                      {menuItem('페이지 번호 추가', '머리글/바닥글 번호 삽입', <Hash className="w-4 h-4" />, onOpenPageNumbers, pageNumbersActive)}
                      {menuItem('시각적 서명 추가', '서명 이미지 배치', <PenTool className="w-4 h-4" />, onOpenSignature)}
                    </div>
                  </div>
                  <div className="border-t border-gray-200 dark:border-gray-800 pt-2">
                    <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                      최적화 및 내보내기
                    </div>
                    <div className="space-y-0.5">
                      {menuItem('용량 최적화', '이미지 리샘플링 및 PDF 압축', <Gauge className="w-4 h-4" />, onCompressFile)}
                      {menuItem('이미지로 내보내기 (JPG/PNG)', '페이지를 고화질 이미지로 저장', <FileImage className="w-4 h-4" />, onOpenExportJpg)}
                      {menuItem('PDF 시각 비교', '두 PDF 문서의 시각적 차이 비교', <FileDiff className="w-4 h-4" />, onOpenCompare)}
                    </div>
                  </div>
                </div>
              </>,
              document.body
            )}
        </div>

        <button
          onClick={onUndo}
          disabled={!canUndo}
          className="p-1.5 rounded-lg text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-30"
          title="실행 취소 (Cmd/Ctrl+Z)"
        >
          <Undo2 className="w-4 h-4" />
        </button>
        <button
          onClick={onRedo}
          disabled={!canRedo}
          className="p-1.5 rounded-lg text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-30"
          title="다시 실행 (Cmd/Ctrl+Shift+Z)"
        >
          <Redo2 className="w-4 h-4" />
        </button>
      </div>

      <div className="h-5 w-[1px] bg-gray-200 dark:bg-gray-700 mx-1" />

      {/* Page Counter Display (Scroll to Navigate) */}
      <div
        className="flex items-center gap-1 px-2 py-1 rounded-lg bg-gray-50 dark:bg-gray-800/60 border border-gray-200/80 dark:border-gray-700/80 text-gray-600 dark:text-gray-300 font-medium"
        title="마우스 스크롤로 페이지 이동 가능"
      >
        <input
          type="number"
          min={1}
          max={totalPages || 1}
          value={totalPages ? currentPage : 0}
          onChange={(e) => {
            const val = parseInt(e.target.value);
            if (!isNaN(val)) onPageChange(val);
          }}
          disabled={!hasDocument}
          className="w-11 text-center py-0.5 px-1 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 rounded text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-sky-500 disabled:opacity-50"
        />
        <span className="text-[11px] text-gray-500 dark:text-gray-400">/ {totalPages || 0}</span>
      </div>


      <div className="h-5 w-[1px] bg-gray-200 dark:bg-gray-700 mx-1" />

      {/* Zoom Controls */}
      <div className="flex items-center gap-1">
        <button
          onClick={() => onScaleChange(Math.max(0.3, scale - 0.15))}
          disabled={!hasDocument}
          className="p-1.5 rounded-md hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 disabled:opacity-30"
          title="축소"
        >
          <ZoomOut className="w-4 h-4" />
        </button>

        <button
          onClick={() => onScaleChange(1.0)}
          disabled={!hasDocument}
          className="px-2 py-1 rounded hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 font-semibold min-w-[3.5rem] text-center"
          title="100% 배율"
        >
          {Math.round(scale * 100)}%
        </button>

        <button
          onClick={() => onScaleChange(Math.min(4.0, scale + 0.15))}
          disabled={!hasDocument}
          className="p-1.5 rounded-md hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 disabled:opacity-30"
          title="확대"
        >
          <ZoomIn className="w-4 h-4" />
        </button>

        <button
          onClick={onFitWidth}
          disabled={!hasDocument}
          className="p-1.5 rounded-md hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 disabled:opacity-30"
          title="가로 너비 맞춤"
        >
          <Maximize2 className="w-4 h-4" />
        </button>

        <button
          onClick={onFitPage}
          disabled={!hasDocument}
          className="p-1.5 rounded-md hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 disabled:opacity-30"
          title="페이지 전체 맞춤"
        >
          <Minimize2 className="w-4 h-4" />
        </button>
      </div>

      <div className="h-5 w-[1px] bg-gray-200 dark:bg-gray-700 mx-1" />

      {/* Redaction Tools */}
      <div className="flex items-center gap-1 bg-gray-100 dark:bg-gray-800 p-1 rounded-lg border border-gray-200 dark:border-gray-700 shrink-0">
        <button
          onClick={() => onModeChange('hand')}
          className={`flex items-center gap-1.5 px-2 md:px-2.5 py-1 rounded-md transition shrink-0 whitespace-nowrap ${
            mode === 'hand'
              ? 'bg-white dark:bg-gray-700 text-pine-700 dark:text-pine-200 font-bold border border-gray-300 dark:border-gray-600 shadow-sm'
              : 'text-gray-700 dark:text-gray-300 hover:text-gray-900 dark:hover:text-gray-100 hover:bg-white/60 dark:hover:bg-gray-700/60'
          }`}
          title="스크롤 / 이동 모드 (H)"
        >
          <Hand className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden md:inline">이동</span>
        </button>

        <button
          onClick={() => onModeChange('mosaic')}
          className={`flex items-center gap-1.5 px-2 md:px-2.5 py-1 rounded-md transition shrink-0 whitespace-nowrap ${
            mode === 'mosaic'
              ? 'bg-rose-600 hover:bg-rose-700 text-white font-bold shadow-sm shadow-rose-600/30'
              : 'text-gray-700 dark:text-gray-300 hover:text-gray-900 dark:hover:text-gray-100 hover:bg-white/60 dark:hover:bg-gray-700/60'
          }`}
          title="드래그하여 모자이크 처리 (M)"
        >
          <Grid className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden md:inline">모자이크</span>
        </button>

        <button
          onClick={() => onModeChange('blackout')}
          className={`flex items-center gap-1.5 px-2 md:px-2.5 py-1 rounded-md transition shrink-0 whitespace-nowrap ${
            mode === 'blackout'
              ? 'bg-gray-900 text-white dark:bg-gray-700 dark:text-white font-bold shadow-sm border border-gray-900 dark:border-gray-600'
              : 'text-gray-700 dark:text-gray-300 hover:text-gray-900 dark:hover:text-gray-100 hover:bg-white/60 dark:hover:bg-gray-700/60'
          }`}
          title="드래그하여 검정색 박스로 가리기 (B)"
        >
          <Square className="w-3.5 h-3.5 fill-current shrink-0" />
          <span className="hidden md:inline">블랙아웃</span>
        </button>

        <button
          onClick={() => onModeChange('whiteout')}
          className={`flex items-center gap-1.5 px-2 md:px-2.5 py-1 rounded-md transition shrink-0 whitespace-nowrap ${
            mode === 'whiteout'
              ? 'bg-white text-gray-900 border-2 border-gray-400 dark:bg-gray-100 dark:text-gray-900 dark:border-gray-300 font-bold shadow-sm'
              : 'text-gray-700 dark:text-gray-300 hover:text-gray-900 dark:hover:text-gray-100 hover:bg-white/60 dark:hover:bg-gray-700/60'
          }`}
          title="드래그하여 흰색 박스로 가리기 (W)"
        >
          <Square className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden md:inline">화이트아웃</span>
        </button>

        <button
          onClick={() => onModeChange('crop')}
          className={`flex items-center gap-1.5 px-2 md:px-2.5 py-1 rounded-md transition shrink-0 whitespace-nowrap ${
            mode === 'crop'
              ? 'bg-amber-500 text-white font-bold shadow-sm'
              : 'text-gray-700 dark:text-gray-300 hover:text-gray-900 dark:hover:text-gray-100 hover:bg-white/60 dark:hover:bg-gray-700/60'
          }`}
          title="여백 자르기 (CropBox)"
        >
          <Crop className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden md:inline">자르기</span>
        </button>
      </div>

      {/* Mosaic Block Size Slider (active when mosaic tool selected) */}
      {mode === 'mosaic' && (
        <div className="flex items-center gap-1.5 md:gap-2 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 px-2 md:px-2.5 py-1 rounded-lg shrink-0 whitespace-nowrap">
          <Sparkles className="w-3.5 h-3.5 text-rose-500 shrink-0" />
          <span className="hidden md:inline text-rose-600 dark:text-rose-300 font-medium">격자:</span>
          <input
            type="range"
            min={2}
            max={40}
            step={2}
            value={blockSize}
            onChange={(e) => onBlockSizeChange(parseInt(e.target.value))}
            className="w-16 md:w-20 accent-rose-500 h-1.5 bg-rose-200 rounded-lg cursor-pointer"
          />
          <span className="text-rose-600 dark:text-rose-300 font-bold text-[11px] w-5 text-right shrink-0">
            {blockSize}
          </span>
        </div>
      )}

      {/* Sidebar Toggle */}
      <div className="flex items-center gap-1 ml-auto shrink-0">
        <button
          onClick={onToggleSidebar}
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border transition shrink-0 whitespace-nowrap ${
            sidebarOpen
              ? 'bg-gray-100 dark:bg-gray-800 border-gray-300 dark:border-gray-600 text-pine-700 dark:text-pine-200 font-semibold shadow-xs'
              : 'border-transparent text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 hover:border-gray-200 dark:hover:border-gray-700'
          }`}
          title="가림 영역 목록 패널 열기/닫기"
        >
          <PanelRight className="w-4 h-4 shrink-0" />
          <span className="hidden md:inline font-medium">가림 목록</span>
          {redactionsCount > 0 && (
            <span className="px-1.5 py-0.2 bg-gray-200 dark:bg-gray-700 rounded-full text-[10px] font-bold shrink-0">
              {redactionsCount}
            </span>
          )}
        </button>
      </div>
    </div>
  );
};
