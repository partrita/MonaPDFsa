import { lazy, Suspense, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { open, save } from '@tauri-apps/plugin-dialog';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Navbar, ActiveTab } from './components/Navbar';
import { Toolbar } from './components/Toolbar';
import { PdfViewer } from './components/PdfViewer';
import { EditInspectorSidebar } from './components/EditInspectorSidebar';
import { Toast } from './components/Toast';
import { RedactionMode, SessionPage, RepairReport } from './types';
import { useDocumentSession } from './hooks/useDocumentSession';

const PageManagerTab = lazy(() =>
  import('./components/PageManagerTab').then((m) => ({ default: m.PageManagerTab }))
);
const AboutTab = lazy(() =>
  import('./components/AboutTab').then((m) => ({ default: m.AboutTab }))
);
const CompressModal = lazy(() =>
  import('./components/CompressModal').then((m) => ({ default: m.CompressModal }))
);
const UnlockModal = lazy(() =>
  import('./components/UnlockModal').then((m) => ({ default: m.UnlockModal }))
);
const RepairReportModal = lazy(() =>
  import('./components/RepairReportModal').then((m) => ({ default: m.RepairReportModal }))
);
const ProtectModal = lazy(() =>
  import('./components/ProtectModal').then((m) => ({ default: m.ProtectModal }))
);
const WatermarkModal = lazy(() =>
  import('./components/WatermarkModal').then((m) => ({ default: m.WatermarkModal }))
);
const PageNumbersModal = lazy(() =>
  import('./components/PageNumbersModal').then((m) => ({ default: m.PageNumbersModal }))
);
const SignatureModal = lazy(() =>
  import('./components/SignatureModal').then((m) => ({ default: m.SignatureModal }))
);
const ExportJpgModal = lazy(() =>
  import('./components/ExportJpgModal').then((m) => ({ default: m.ExportJpgModal }))
);
const CompareModal = lazy(() =>
  import('./components/CompareModal').then((m) => ({ default: m.CompareModal }))
);

const SUPPORTED_DROP_EXTS = new Set(['pdf', 'png', 'jpg', 'jpeg']);

function isSupportedDropPath(path: string): boolean {
  const dot = path.lastIndexOf('.');
  if (dot < 0) return false;
  return SUPPORTED_DROP_EXTS.has(path.slice(dot + 1).toLowerCase());
}

export default function App() {
  const [isDark, setIsDark] = useState(false);
  const [activeTab, setActiveTab] = useState<ActiveTab>('viewer');
  const [organizerMounted, setOrganizerMounted] = useState(false);

  const {
    session,
    activePage,
    activePageNumber,
    docManagersRef,
    canUndo,
    canRedo,
    openFiles,
    unlockFile,
    repairFile,
    setProtectRule,
    setWatermark,
    setPageNumbers,
    closeSession,
    setActivePageId,
    navigateByIndex,
    addRedaction,
    updateRedaction,
    removeRedaction,
    clearPageRedactions,
    clearAllRedactions,
    setPageCropBox,
    addSignature,
    updateSignature,
    removeSignature,
    undo,
    redo,
    reorderPages,
    movePage,
    rotatePage,
    rotateAllPages,
    reversePages,
    toggleSplitBreak,
    toggleSelectPage,
    selectAllPages,
    removePage,
    clearAllPages,
    markSaved,
  } = useDocumentSession();

  const [scale, setScale] = useState(1.0);
  const [mode, setMode] = useState<RedactionMode>('hand');
  const [blockSize, setBlockSize] = useState(10);
  const [selectedRedactionId, setSelectedRedactionId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [compressOpen, setCompressOpen] = useState(false);
  const [protectOpen, setProtectOpen] = useState(false);
  const [watermarkOpen, setWatermarkOpen] = useState(false);
  const [pageNumbersOpen, setPageNumbersOpen] = useState(false);
  const [signatureOpen, setSignatureOpen] = useState(false);
  const [exportJpgOpen, setExportJpgOpen] = useState(false);
  const [compareState, setCompareState] = useState<{ open: boolean; initialFileB?: string }>({ open: false });
  const [unlockTarget, setUnlockTarget] = useState<{
    filePath: string;
    displayName: string;
    mode: 'replace' | 'append';
  } | null>(null);
  const [repairTarget, setRepairTarget] = useState<{
    filePath: string;
    displayName: string;
    message?: string;
    mode: 'replace' | 'append';
    stage: 'offer' | 'report';
    report?: RepairReport;
    busy: boolean;
    error: string | null;
  } | null>(null);
  const anyModalOpen =
    compressOpen ||
    protectOpen ||
    watermarkOpen ||
    pageNumbersOpen ||
    signatureOpen ||
    exportJpgOpen ||
    compareState.open ||
    !!unlockTarget ||
    !!repairTarget;
  const [notification, setNotification] = useState<{
    type: 'success' | 'error';
    message: string;
    detail?: string;
  } | null>(null);

  // Reveal window after first React commit (avoid rAF throttling while hidden).
  useEffect(() => {
    const id = window.setTimeout(() => {
      try {
        void getCurrentWindow().show().catch(() => {});
      } catch {
        // Ignore when running outside Tauri (e.g. vite dev/preview).
      }
    }, 0);
    return () => window.clearTimeout(id);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
  }, [isDark]);

  useEffect(() => {
    if (activeTab === 'organizer') setOrganizerMounted(true);
  }, [activeTab]);

  const totalRedactionsCount = useMemo(
    () => session.pages.reduce((sum, p) => sum + p.redactions.length, 0),
    [session.pages]
  );

  const primarySource = useMemo(() => {
    const firstPage = session.pages[0];
    if (!firstPage) return null;
    return session.sources[firstPage.sourceId] ?? null;
  }, [session.pages, session.sources]);

  const totalInputBytes = useMemo(
    () => Object.values(session.sources).reduce((sum, s) => sum + s.fileSize, 0),
    [session.sources]
  );

  const anySourceHasSignature = useMemo(
    () => Object.values(session.sources).some((s) => s.hasDigitalSignature),
    [session.sources]
  );

  const handleOpenPaths = useCallback(
    async (paths: string[], modeChoice: 'replace' | 'append') => {
      if (modeChoice === 'replace' && session.dirty) {
        const ok = window.confirm('저장하지 않은 편집 내용이 있습니다. 새 문서로 교체하시겠습니까?');
        if (!ok) return;
      }

      const res = await openFiles(paths, modeChoice);
      const firstBlocked = res.blocked[0];
      if (firstBlocked) {
        if (firstBlocked.kind === 'password') {
          setUnlockTarget({ ...firstBlocked, mode: modeChoice });
        } else {
          setRepairTarget({
            ...firstBlocked,
            mode: modeChoice,
            stage: 'offer',
            busy: false,
            error: null,
          });
        }
      }
      if (res.addedPages > 0) {
        if (modeChoice === 'replace') {
          setScale(1.0);
          setSelectedRedactionId(null);
          setActiveTab('viewer');
        }
        const warnText = res.warnings.length > 0 ? `\n${res.warnings.join('\n')}` : '';
        setNotification({
          type: 'success',
          message: `${res.addedPages}페이지를 불러왔습니다.${warnText}`,
        });
      } else if (res.errors.length > 0) {
        setNotification({
          type: 'error',
          message: res.errors.join('\n'),
        });
      }
    },
    [openFiles, session.dirty]
  );

  const dragDropRef = useRef({
    activeTab,
    anyModalOpen,
    isSaving,
    pagesLength: session.pages.length,
    handleOpenPaths,
  });
  dragDropRef.current = {
    activeTab,
    anyModalOpen,
    isSaving,
    pagesLength: session.pages.length,
    handleOpenPaths,
  };

  // Root Tauri v2 drag-and-drop listener (registered once on mount).
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let disposed = false;

    void getCurrentWebview()
      .onDragDropEvent((event) => {
        if (disposed || event.payload.type !== 'drop') return;
        const latest = dragDropRef.current;
        if (latest.anyModalOpen || latest.isSaving) return;

        const paths = event.payload.paths;
        if (!paths || paths.length === 0) return;

        const valid = paths.filter(isSupportedDropPath);
        if (valid.length === 0) {
          setNotification({
            type: 'error',
            message: '지원하지 않는 파일 형식입니다. (.pdf, .png, .jpg, .jpeg만 지원)',
          });
          return;
        }

        const dropMode = latest.activeTab === 'organizer' ? 'append' : 'replace';
        if (
          dropMode === 'replace' &&
          latest.pagesLength > 0 &&
          valid.length === 1 &&
          valid[0].toLowerCase().endsWith('.pdf')
        ) {
          const openForCompare = window.confirm(
            '확인: 새 문서로 교체\n취소: 현재 문서와 시각 비교 (Compare PDF)'
          );
          if (!openForCompare) {
            setCompareState({ open: true, initialFileB: valid[0] });
            return;
          }
        }
        void latest.handleOpenPaths(valid, dropMode);
      })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => {});

    return () => {
      disposed = true;
      if (unlisten) unlisten();
    };
  }, []);

  const handleOpenFileDialog = useCallback(async () => {
    try {
      const selected = await open({
        multiple: false,
        filters: [
          { name: 'All Supported Files', extensions: ['pdf', 'png', 'jpg', 'jpeg'] },
          { name: 'PDF Documents', extensions: ['pdf'] },
          { name: 'Images', extensions: ['png', 'jpg', 'jpeg'] },
        ],
      });
      if (!selected || Array.isArray(selected)) return;
      await handleOpenPaths([selected], 'replace');
    } catch (err: any) {
      setNotification({
        type: 'error',
        message: `파일 열기 실패: ${err?.message || String(err)}`,
      });
    }
  }, [handleOpenPaths]);

  const handlePickRepairFile = useCallback(async () => {
    const activeSource = primarySource || Object.values(session.sources)[0];
    if (activeSource?.filePath) {
      setRepairTarget({
        filePath: activeSource.filePath,
        displayName: activeSource.displayName,
        mode: 'replace',
        stage: 'offer',
        busy: false,
        error: null,
      });
      return;
    }
    const selected = await open({
      multiple: false,
      filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
    });
    if (!selected || Array.isArray(selected)) return;
    setRepairTarget({
      filePath: selected,
      displayName: selected.split(/[/\\]/).pop() || selected,
      mode: 'replace',
      stage: 'offer',
      busy: false,
      error: null,
    });
  }, [primarySource, session.sources]);

  const handleUnlockSubmit = useCallback(
    async (password: string) => {
      if (!unlockTarget) return;
      const res = await unlockFile(unlockTarget.filePath, password, unlockTarget.mode);
      setUnlockTarget(null);
      if (unlockTarget.mode === 'replace') {
        setScale(1.0);
        setSelectedRedactionId(null);
        setActiveTab('viewer');
      }
      const warnText = res.warnings.length > 0 ? `\n${res.warnings.join('\n')}` : '';
      setNotification({ type: 'success', message: `${res.addedPages}페이지를 불러왔습니다.${warnText}` });
    },
    [unlockTarget, unlockFile]
  );

  const handleRepairStart = useCallback(async () => {
    if (!repairTarget) return;
    setRepairTarget((prev) => (prev ? { ...prev, busy: true, error: null } : prev));
    try {
      const { report } = await repairFile(repairTarget.filePath, repairTarget.mode);
      if (repairTarget.mode === 'replace') {
        setScale(1.0);
        setSelectedRedactionId(null);
        setActiveTab('viewer');
      }
      setRepairTarget((prev) => (prev ? { ...prev, stage: 'report', report, busy: false } : prev));
    } catch (e: any) {
      setRepairTarget((prev) =>
        prev
          ? {
              ...prev,
              busy: false,
              error:
                e?.code === 'unrecoverablePdf'
                  ? `복구할 수 없는 파일입니다. ${e?.message ?? ''}`
                  : `복구 실패: ${e?.message ?? String(e)}`,
            }
          : prev
      );
    }
  }, [repairTarget, repairFile]);

  const renderFlattenedPage = useCallback(
    async (page: SessionPage) => {
      const manager = await docManagersRef.current.ensureLoaded(page.sourceId);
      return await manager.renderFlattenedRedactedPage(
        page.sourcePageIndex,
        page.redactions,
        2.0
      );
    },
    [docManagersRef]
  );

  const getPageSizePt = useCallback(
    async (page: SessionPage) => {
      const manager = await docManagersRef.current.ensureLoaded(page.sourceId);
      const pdfPage = await manager.getPage(page.sourcePageIndex);
      const rot = (pdfPage.rotate + page.rotation) % 360;
      const vp = pdfPage.getViewport({ scale: 1.0, rotation: rot });
      const w = page.cropBox ? vp.width * (page.rotation === 90 || page.rotation === 270 ? page.cropBox.height : page.cropBox.width) : vp.width;
      const h = page.cropBox ? vp.height * (page.rotation === 90 || page.rotation === 270 ? page.cropBox.width : page.cropBox.height) : vp.height;
      return { width: w, height: h };
    },
    [docManagersRef]
  );

  const handleSavePages = useCallback(
    async (targetPages: SessionPage[], defaultSuffix: string) => {
      if (targetPages.length === 0) return;
      try {
        const base = (primarySource?.displayName ?? 'document.pdf').replace(/\.[^./\\]+$/, '');
        const outputPath = await save({
          filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
          defaultPath: `${base}${defaultSuffix}.pdf`,
        });
        if (!outputPath) return;

        setIsSaving(true);
        const { buildAndExportPdf } = await import('./utils/exportPlanBuilder');
      const report = await buildAndExportPdf(session, {
          pages: targetPages,
          outputPath,
          renderFlattenedPage,
          getPageSizePt,
        });
        markSaved();
        setIsSaving(false);
        setNotification({
          type: 'success',
          message: `PDF가 저장되었습니다 (${targetPages.length}페이지).`,
          detail: report.outputPath,
        });
      } catch (err: any) {
        setIsSaving(false);
        setNotification({
          type: 'error',
          message: `저장 실패: ${err?.message || String(err)}`,
        });
      }
    },
    [primarySource, session, renderFlattenedPage, markSaved]
  );

  const handleSaveFile = useCallback(async () => {
    const suffix = totalRedactionsCount > 0 ? '_redacted' : '_edited';
    await handleSavePages(session.pages, suffix);
  }, [handleSavePages, session.pages, totalRedactionsCount]);

  const handleExtractSelected = useCallback(async () => {
    const selected = session.pages.filter((p) => p.selected);
    await handleSavePages(selected, '_extracted');
  }, [handleSavePages, session.pages]);

  const handleExportSplitByBreaks = useCallback(async () => {
    if (session.pages.length === 0) return;
    const groups: SessionPage[][] = [];
    let currentGroup: SessionPage[] = [];
    for (let i = 0; i < session.pages.length; i++) {
      currentGroup.push(session.pages[i]);
      if (session.pages[i].isSplitBreak || i === session.pages.length - 1) {
        groups.push(currentGroup);
        currentGroup = [];
      }
    }
    if (groups.length <= 1) return;

    try {
      const outputDir = await open({
        directory: true,
        multiple: false,
        title: '분할 PDF 파일을 저장할 폴더 선택',
      });
      if (!outputDir || Array.isArray(outputDir)) return;

      setIsSaving(true);
      const baseName = primarySource?.displayName ?? 'document.pdf';
      const { buildAndExportSplitPdfs } = await import('./utils/exportPlanBuilder');
      const result = await buildAndExportSplitPdfs(session, groups, {
        outputDir,
        baseName,
        renderFlattenedPage,
        getPageSizePt,
      });
      markSaved();
      setIsSaving(false);
      setNotification({
        type: 'success',
        message: `${result.files.length}개의 분할 PDF 문서가 저장되었습니다.`,
        detail: result.files[0]?.outputPath,
      });
    } catch (err: any) {
      setIsSaving(false);
      setNotification({
        type: 'error',
        message: `분할 내보내기 실패: ${err?.message || String(err)}`,
      });
    }
  }, [session, primarySource, renderFlattenedPage, markSaved]);

  const handleExecuteCompress = useCallback(
    async (outputPath: string, level: number) => {
      const { buildAndExportPdf } = await import('./utils/exportPlanBuilder');
      const report = await buildAndExportPdf(session, {
        compression: { level },
        outputPath,
        renderFlattenedPage,
        getPageSizePt,
      });
      markSaved();
      return report;
    },
    [session, renderFlattenedPage, markSaved]
  );

  // Keyboard shortcuts gated on active modal and non-editable focus target.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (anyModalOpen || isSaving) return;

      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      const isCmdOrCtrl = e.metaKey || e.ctrlKey;

      if (isCmdOrCtrl && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        void handleOpenFileDialog();
      } else if (isCmdOrCtrl && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSaveFile();
      } else if (activeTab === 'viewer' && !isEditable) {
        if (isCmdOrCtrl && e.key.toLowerCase() === 'z' && e.shiftKey) {
          e.preventDefault();
          redo();
        } else if (isCmdOrCtrl && e.key.toLowerCase() === 'z') {
          e.preventDefault();
          undo();
        } else if (isCmdOrCtrl && (e.key === '=' || e.key === '+')) {
          e.preventDefault();
          setScale((prev) => Math.min(4.0, prev + 0.15));
        } else if (isCmdOrCtrl && e.key === '-') {
          e.preventDefault();
          setScale((prev) => Math.max(0.3, prev - 0.15));
        } else if (isCmdOrCtrl && e.key === '0') {
          e.preventDefault();
          setScale(1.0);
        } else if (!isCmdOrCtrl && (e.key === 'ArrowLeft' || e.key === 'PageUp')) {
          navigateByIndex(activePageNumber - 1);
        } else if (!isCmdOrCtrl && (e.key === 'ArrowRight' || e.key === 'PageDown')) {
          navigateByIndex(activePageNumber + 1);
        } else if (!isCmdOrCtrl) {
          if (e.key.toLowerCase() === 'm') setMode('mosaic');
          else if (e.key.toLowerCase() === 'b') setMode('blackout');
          else if (e.key.toLowerCase() === 'w') setMode('whiteout');
          else if (e.key.toLowerCase() === 'h') setMode('hand');
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    anyModalOpen,
    isSaving,
    activeTab,
    activePageNumber,
    handleOpenFileDialog,
    handleSaveFile,
    undo,
    redo,
    navigateByIndex,
  ]);

  const activeDocManager = activePage
    ? docManagersRef.current.get(activePage.sourceId)
    : null;

  return (
    <div className="flex flex-col h-screen w-screen bg-gray-100 dark:bg-gray-900 text-gray-900 dark:text-gray-100 overflow-hidden font-sans relative">
      <Navbar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        isDark={isDark}
        setIsDark={setIsDark}
      />

      <div className={`flex-1 flex flex-col min-h-0 ${activeTab === 'viewer' ? '' : 'hidden'}`}>
        <Toolbar
          onOpenFile={handleOpenFileDialog}
          onSaveFile={handleSaveFile}
          onCompressFile={() => setCompressOpen(true)}
          onProtect={() => setProtectOpen(true)}
          onUnlockFile={() => void handleOpenFileDialog()}
          onRepairFile={() => void handlePickRepairFile()}
          onOpenWatermark={() => setWatermarkOpen(true)}
          onOpenPageNumbers={() => setPageNumbersOpen(true)}
          onOpenSignature={() => setSignatureOpen(true)}
          onOpenExportJpg={() => setExportJpgOpen(true)}
          onOpenCompare={() => setCompareState({ open: true })}
          protectActive={!!session.protect}
          watermarkActive={!!session.watermark}
          pageNumbersActive={!!session.pageNumbers}
          onCloseFile={() => {
            if (
              session.dirty &&
              !window.confirm('저장하지 않은 편집 내용이 있습니다. 문서를 닫으시겠습니까?')
            ) {
              return;
            }
            closeSession();
            setSelectedRedactionId(null);
          }}
          onUndo={undo}
          onRedo={redo}
          canUndo={canUndo}
          canRedo={canRedo}
          currentPage={activePageNumber}
          totalPages={session.pages.length}
          onPageChange={navigateByIndex}
          scale={scale}
          onScaleChange={setScale}
          onFitWidth={() => setScale(1.25)}
          onFitPage={() => setScale(0.85)}
          mode={mode}
          onModeChange={setMode}
          blockSize={blockSize}
          onBlockSizeChange={setBlockSize}
          redactionsCount={totalRedactionsCount}
          sidebarOpen={sidebarOpen}
          onToggleSidebar={() => setSidebarOpen((prev) => !prev)}
          isSaving={isSaving}
          hasDocument={session.pages.length > 0}
        />

        <div className="flex-1 flex min-h-0 relative">
          <PdfViewer
            docManager={activeDocManager}
            activePage={activePage}
            currentPageNumber={activePageNumber}
            totalPages={session.pages.length}
            onPageChange={navigateByIndex}
            scale={scale}
            mode={mode}
            blockSize={blockSize}
            hasDigitalSignature={anySourceHasSignature}
            watermark={session.watermark}
            pageNumbers={session.pageNumbers}
            signatureAssets={session.signatureAssets}
            selectedRedactionId={selectedRedactionId}
            onAddRedaction={(item) => {
              if (!activePage) return;
              addRedaction(activePage.pageId, item);
              setSelectedRedactionId(item.id);
            }}
            onUpdateRedaction={(id, updates) => {
              if (!activePage) return;
              updateRedaction(activePage.pageId, id, updates);
            }}
            onRemoveRedaction={(id) => {
              if (!activePage) return;
              removeRedaction(activePage.pageId, id);
              if (selectedRedactionId === id) setSelectedRedactionId(null);
            }}
            onSelectRedaction={setSelectedRedactionId}
            onChangeCropBox={(rect) => {
              if (!activePage) return;
              setPageCropBox(activePage.pageId, rect);
            }}
            onUpdateSignature={(sigId, rect) => {
              if (!activePage) return;
              updateSignature(activePage.pageId, sigId, rect);
            }}
            onRemoveSignature={(sigId) => {
              if (!activePage) return;
              removeSignature(activePage.pageId, sigId);
            }}
            onOpenFile={handleOpenFileDialog}
            hasDocument={session.pages.length > 0}
          />

          <EditInspectorSidebar
            open={sidebarOpen}
            onClose={() => setSidebarOpen(false)}
            session={session}
            activePageId={activePage?.pageId}
            selectedRedactionId={selectedRedactionId}
            onSelectPage={setActivePageId}
            onSelectRedaction={setSelectedRedactionId}
            onRemoveRedaction={(pageId, redactionId) => {
              removeRedaction(pageId, redactionId);
              if (selectedRedactionId === redactionId) setSelectedRedactionId(null);
            }}
            onClearPageRedactions={(pageId) => {
              clearPageRedactions(pageId);
              setSelectedRedactionId(null);
            }}
            onClearAllRedactions={() => {
              clearAllRedactions();
              setSelectedRedactionId(null);
            }}
          />
        </div>
      </div>

      {organizerMounted && (
        <div className={`flex-1 flex flex-col min-h-0 ${activeTab === 'organizer' ? '' : 'hidden'}`}>
          <Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center text-sm text-gray-500 dark:text-gray-400">
                페이지 관리 도구를 불러오는 중...
              </div>
            }
          >
            <PageManagerTab
              session={session}
              onAddFiles={(paths) => handleOpenPaths(paths, 'append')}
              onReorderPages={reorderPages}
              onMovePage={movePage}
              onRotatePage={rotatePage}
              onRotateAll={rotateAllPages}
              onReverseOrder={reversePages}
              onToggleSplitBreak={toggleSplitBreak}
              onToggleSelectPage={toggleSelectPage}
              onSelectAllPages={selectAllPages}
              onRemovePage={(pageId) =>
                removePage(pageId, () =>
                  window.confirm('이 페이지에 편집 내용이 있습니다. 삭제하시겠습니까?')
                )
              }
              onClearAll={() =>
                clearAllPages(() =>
                  window.confirm('편집 내용이 있는 페이지가 포함되어 있습니다. 모두 비우시겠습니까?')
                )
              }
              onExportMerged={() => handleSavePages(session.pages, '_organized')}
              onExtractSelected={handleExtractSelected}
              onExportSplitByBreaks={handleExportSplitByBreaks}
              onOpenExportJpg={() => setExportJpgOpen(true)}
              isExporting={isSaving}
            />
          </Suspense>
        </div>
      )}

      {activeTab === 'about' && (
        <div className="flex-1 flex flex-col min-h-0">
          <Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center text-sm text-gray-500 dark:text-gray-400">
                정보 화면을 불러오는 중...
              </div>
            }
          >
            <AboutTab />
          </Suspense>
        </div>
      )}

      {session.pages.length > 0 && compressOpen && (
        <Suspense fallback={null}>
          <CompressModal
            open={compressOpen}
            inputName={primarySource?.displayName ?? 'document.pdf'}
            inputSize={totalInputBytes}
            redactionsCount={totalRedactionsCount}
            onCompress={handleExecuteCompress}
            onClose={() => setCompressOpen(false)}
            onDone={(r) => {
              setCompressOpen(false);
              const fmt = (bytes: number) => {
                if (bytes >= 1048576) return (bytes / 1048576).toFixed(2) + ' MB';
                if (bytes >= 1024) return (bytes / 1024).toFixed(1) + ' KB';
                return bytes + ' B';
              };
              const prefix = totalRedactionsCount > 0 ? '가림 처리 및 ' : '';
              const msg =
                r.reductionPercent > 0
                  ? `${prefix}용량 최적화 완료: ${fmt(r.inputBytes)} → ${fmt(r.outputBytes)} (${r.reductionPercent.toFixed(1)}% 절감)`
                  : `${prefix}용량 최적화 완료: 이미 최적화된 파일입니다 (${fmt(r.outputBytes)}).`;
              setNotification({
                type: 'success',
                message: msg,
                detail: r.outputPath,
              });
            }}
          />
        </Suspense>
      )}

      <Suspense fallback={null}>
        {!!unlockTarget && (
          <UnlockModal
            open={true}
            displayName={unlockTarget.displayName}
            onSubmit={handleUnlockSubmit}
            onClose={() => setUnlockTarget(null)}
          />
        )}

        {!!repairTarget && (
          <RepairReportModal
            open={true}
            displayName={repairTarget.displayName}
            stage={repairTarget.stage}
            message={repairTarget.message}
            report={repairTarget.report}
            busy={repairTarget.busy}
            error={repairTarget.error}
            onRepair={() => void handleRepairStart()}
            onClose={() => setRepairTarget(null)}
          />
        )}

        {protectOpen && (
          <ProtectModal
            open={true}
            current={session.protect}
            onApply={setProtectRule}
            onClose={() => setProtectOpen(false)}
          />
        )}

        {watermarkOpen && (
          <WatermarkModal
            open={true}
            current={session.watermark}
            onApply={setWatermark}
            onClose={() => setWatermarkOpen(false)}
          />
        )}

        {pageNumbersOpen && (
          <PageNumbersModal
            open={true}
            totalPages={session.pages.length}
            current={session.pageNumbers}
            onApply={setPageNumbers}
            onClose={() => setPageNumbersOpen(false)}
          />
        )}

        {signatureOpen && (
          <SignatureModal
            open={true}
            onInsert={(asset) => {
              if (!activePage) return;
              addSignature(activePage.pageId, asset, {
                x: 0.35,
                y: 0.72,
                width: 0.3,
                height: 0.12,
              });
              setMode('sign');
            }}
            onClose={() => setSignatureOpen(false)}
          />
        )}

        {exportJpgOpen && (
          <ExportJpgModal
            open={true}
            session={session}
            docManagers={docManagersRef.current}
            defaultStem={primarySource?.displayName ?? 'document.pdf'}
            onClose={() => setExportJpgOpen(false)}
            onDone={(count, firstPath) => {
              setExportJpgOpen(false);
              setNotification({
                type: 'success',
                message: `${count}개의 이미지 파일을 저장했습니다.`,
                detail: firstPath,
              });
            }}
          />
        )}

        {compareState.open && (
          <CompareModal
            open={true}
            session={session}
            docManagers={docManagersRef.current}
            initialFileBPath={compareState.initialFileB}
            onClose={() => setCompareState({ open: false })}
          />
        )}
      </Suspense>

      {notification && (
        <Toast
          type={notification.type}
          message={notification.message}
          detail={notification.detail}
          onClose={() => setNotification(null)}
        />
      )}
    </div>
  );
}
