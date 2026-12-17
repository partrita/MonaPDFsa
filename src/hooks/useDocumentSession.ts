import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type {
  DocumentSession,
  MediaBoxRect,
  OpenStatus,
  PageNumberRule,
  RedactionItem,
  SessionPage,
  SignatureAsset,
  SignaturePlacement,
  SourceMeta,
  ViewerUndoSnapshot,
  WatermarkRule,
  ProtectRule,
  RepairOutcome,
  RepairReport,
} from '../types/index';
import { PdfDocManagerMap } from '../utils/pdfRenderer';

const MAX_UNDO_SNAPSHOTS = 50;

const INITIAL_SESSION: DocumentSession = {
  sources: {},
  pages: [],
  activePageId: undefined,
  signatureAssets: {},
  dirty: false,
  hasSavedChangesSinceLoad: false,
};

function createEmptySession(): DocumentSession {
  return {
    sources: {},
    pages: [],
    activePageId: undefined,
    signatureAssets: {},
    dirty: false,
    hasSavedChangesSinceLoad: false,
  };
}

export function pageHasPendingEdits(page: SessionPage): boolean {
  return (
    page.redactions.length > 0 ||
    page.cropBox !== undefined ||
    page.signatures.length > 0
  );
}

function makeSnapshot(page: SessionPage): ViewerUndoSnapshot {
  return {
    pageId: page.pageId,
    redactions: page.redactions.map((r) => ({ ...r, rect: { ...r.rect } })),
    cropBox: page.cropBox ? { ...page.cropBox } : undefined,
    signatures: page.signatures.map((s) => ({ ...s, rect: { ...s.rect } })),
  };
}

export type BlockedFile =
  | { kind: 'password'; filePath: string; displayName: string }
  | { kind: 'corrupted'; filePath: string; displayName: string; message: string };

export interface OpenFilesResult {
  addedPages: number;
  warnings: string[];
  errors: string[];
  blocked: BlockedFile[];
}

export function useDocumentSession() {
  const [session, setSession] = useState<DocumentSession>(INITIAL_SESSION);
  const [undoStack, setUndoStack] = useState<ViewerUndoSnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<ViewerUndoSnapshot[]>([]);
  const docManagersRef = useRef(new PdfDocManagerMap());
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const thumbBatchRef = useRef(0);

  useEffect(() => {
    const managers = docManagersRef.current;
    return () => {
      thumbBatchRef.current++;
      managers.clear();
    };
  }, []);

  const streamThumbnailsForPages = useCallback(
    async (pagesToRender: SessionPage[]) => {
      const batchId = ++thumbBatchRef.current;
      const bySource = new Map<string, SessionPage[]>();
      for (const p of pagesToRender) {
        const list = bySource.get(p.sourceId) ?? [];
        list.push(p);
        bySource.set(p.sourceId, list);
      }

      for (const [sourceId, items] of bySource.entries()) {
        if (batchId !== thumbBatchRef.current) return;
        try {
          const manager = await docManagersRef.current.ensureLoaded(sourceId);
          const chunk = new Map<string, string>();
          // Cap eager thumbnail rendering to avoid memory spikes on large PDFs.
          const limit = Math.min(items.length, 30);
          for (let i = 0; i < limit; i++) {
            if (batchId !== thumbBatchRef.current) return;
            const item = items[i];
            const url = await manager.renderThumbnail(
              item.sourcePageIndex,
              180,
              item.rotation
            );
            if (url) chunk.set(item.pageId, url);
            if ((i + 1) % 4 === 0 || i === limit - 1) {
              const snapshotChunk = new Map(chunk);
              chunk.clear();
              setSession((prev) => ({
                ...prev,
                pages: prev.pages.map((p) => {
                  const thumb = snapshotChunk.get(p.pageId);
                  return thumb ? { ...p, thumbnailUrl: thumb } : p;
                }),
              }));
              await new Promise((r) => setTimeout(r, 16));
            }
          }
        } catch {
          // Ignore thumbnail errors on closed sources.
        }
      }
    },
    []
  );

  const pagesForSource = (src: SourceMeta): SessionPage[] =>
    Array.from({ length: src.pageCount }, (_, i) => ({
      pageId: crypto.randomUUID(),
      sourceId: src.sourceId,
      sourcePageIndex: i + 1,
      rotation: 0 as const,
      redactions: [],
      signatures: [],
      selected: false,
      isSplitBreak: false,
    }));

  const sourceWarnings = (src: SourceMeta): string[] => {
    const out: string[] = [];
    if (src.ownerLockRemoved) {
      out.push(`${src.displayName}: 소유자 제한(편집/인쇄 잠금)을 해제했습니다.`);
    }
    if (src.hasDigitalSignature) {
      out.push(`${src.displayName}: 전자서명이 포함된 문서입니다. 저장 시 서명이 무효화될 수 있습니다.`);
    }
    return out;
  };

  /** Id of the single open source to swap out in replace mode. */
  const replaceTarget = (mode: 'replace' | 'append'): string | undefined => {
    if (mode !== 'replace') return undefined;
    const ids = Object.keys(sessionRef.current.sources);
    return ids.length === 1 ? ids[0] : undefined;
  };

  const commitNewSources = useCallback(
    (
      newSources: Record<string, SourceMeta>,
      newPages: SessionPage[],
      mode: 'replace' | 'append'
    ) => {
      if (mode === 'replace') {
        for (const oldId of Object.keys(sessionRef.current.sources)) {
          docManagersRef.current.release(oldId);
        }
        setUndoStack([]);
        setRedoStack([]);
        setSession({
          sources: newSources,
          pages: newPages,
          activePageId: newPages[0]?.pageId,
          signatureAssets: {},
          dirty: false,
          hasSavedChangesSinceLoad: false,
        });
      } else {
        setSession((prev) => ({
          ...prev,
          sources: { ...prev.sources, ...newSources },
          pages: [...prev.pages, ...newPages],
          activePageId: prev.activePageId ?? newPages[0]?.pageId,
          dirty: prev.pages.length > 0 ? true : prev.dirty,
        }));
      }
      void streamThumbnailsForPages(newPages);
    },
    [streamThumbnailsForPages]
  );

  const openFiles = useCallback(
    async (paths: string[], mode: 'replace' | 'append'): Promise<OpenFilesResult> => {
      const warnings: string[] = [];
      const errors: string[] = [];
      const blocked: BlockedFile[] = [];
      const newSources: Record<string, SourceMeta> = {};
      const newPages: SessionPage[] = [];
      const replaceSourceId = replaceTarget(mode);

      for (let idx = 0; idx < paths.length; idx++) {
        const path = paths[idx];
        try {
          const status = await invoke<OpenStatus>('doc_open', {
            path,
            replaceSourceId: idx === 0 ? replaceSourceId : undefined,
          });

          if (status.status === 'ready') {
            const src = { ...status.source, filePath: path };
            newSources[src.sourceId] = src;
            await docManagersRef.current.ensureLoaded(src.sourceId);
            warnings.push(...sourceWarnings(src));
            newPages.push(...pagesForSource(src));
          } else if (status.status === 'passwordRequired') {
            blocked.push({ kind: 'password', filePath: status.filePath, displayName: status.displayName });
          } else if (status.status === 'unsupportedEncryption') {
            errors.push(`${status.displayName}: 지원하지 않는 암호화 방식입니다. ${status.message}`);
          } else if (status.status === 'corrupted') {
            blocked.push({
              kind: 'corrupted',
              filePath: status.filePath,
              displayName: status.displayName,
              message: status.error.message,
            });
          }
        } catch (err: any) {
          errors.push(err?.message ? String(err.message) : String(err));
        }
      }

      if (newPages.length > 0) {
        commitNewSources(newSources, newPages, mode);
      }
      return { addedPages: newPages.length, warnings, errors, blocked };
    },
    [commitNewSources]
  );

  /** Open a password-protected PDF with its user password. */
  const unlockFile = useCallback(
    async (path: string, password: string, mode: 'replace' | 'append'): Promise<OpenFilesResult> => {
      const rawSrc = await invoke<SourceMeta>('doc_unlock', {
        path,
        password,
        replaceSourceId: replaceTarget(mode),
      });
      const src = { ...rawSrc, filePath: path };
      await docManagersRef.current.ensureLoaded(src.sourceId);
      commitNewSources({ [src.sourceId]: src }, pagesForSource(src), mode);
      return { addedPages: src.pageCount, warnings: sourceWarnings(src), errors: [], blocked: [] };
    },
    [commitNewSources]
  );

  /** Repair a damaged PDF and open the recovered pages. */
  const repairFile = useCallback(
    async (
      path: string,
      mode: 'replace' | 'append'
    ): Promise<{ result: OpenFilesResult; report: RepairReport }> => {
      const outcome = await invoke<RepairOutcome>('doc_repair', {
        path,
        replaceSourceId: replaceTarget(mode),
      });
      const src = { ...outcome.source, filePath: path };
      await docManagersRef.current.ensureLoaded(src.sourceId);
      commitNewSources({ [src.sourceId]: src }, pagesForSource(src), mode);
      return {
        result: { addedPages: src.pageCount, warnings: sourceWarnings(src), errors: [], blocked: [] },
        report: outcome.report,
      };
    },
    [commitNewSources]
  );

  const setProtectRule = useCallback((rule: ProtectRule | undefined) => {
    setSession((prev) => ({ ...prev, protect: rule }));
  }, []);

  const setWatermark = useCallback((rule: WatermarkRule | undefined) => {
    setSession((prev) => ({ ...prev, dirty: true, watermark: rule }));
  }, []);

  const setPageNumbers = useCallback((rule: PageNumberRule | undefined) => {
    setSession((prev) => ({ ...prev, dirty: true, pageNumbers: rule }));
  }, []);

  const closeSession = useCallback(() => {
    thumbBatchRef.current++;
    docManagersRef.current.clear();
    setUndoStack([]);
    setRedoStack([]);
    setSession(createEmptySession());
  }, []);

  const setActivePageId = useCallback((pageId: string) => {
    setSession((prev) => ({ ...prev, activePageId: pageId }));
  }, []);

  const navigateByIndex = useCallback((oneBasedIndex: number) => {
    setSession((prev) => {
      if (prev.pages.length === 0) return prev;
      const clamped = Math.max(1, Math.min(prev.pages.length, oneBasedIndex));
      return { ...prev, activePageId: prev.pages[clamped - 1].pageId };
    });
  }, []);

  const pushViewerSnapshot = useCallback((page: SessionPage) => {
    const snap = makeSnapshot(page);
    setUndoStack((prev) => [...prev.slice(-(MAX_UNDO_SNAPSHOTS - 1)), snap]);
    setRedoStack([]);
  }, []);

  const addRedaction = useCallback(
    (pageId: string, item: RedactionItem) => {
      setSession((prev) => {
        const target = prev.pages.find((p) => p.pageId === pageId);
        if (!target) return prev;
        pushViewerSnapshot(target);
        return {
          ...prev,
          dirty: true,
          pages: prev.pages.map((p) =>
            p.pageId === pageId ? { ...p, redactions: [...p.redactions, item] } : p
          ),
        };
      });
    },
    [pushViewerSnapshot]
  );

  const updateRedaction = useCallback(
    (
      pageId: string,
      redactionId: string,
      updates: Partial<Pick<RedactionItem, 'rect' | 'blockSize' | 'imageData'>>
    ) => {
      setSession((prev) => ({
        ...prev,
        dirty: true,
        pages: prev.pages.map((p) =>
          p.pageId === pageId
            ? {
                ...p,
                redactions: p.redactions.map((r) =>
                  r.id === redactionId ? { ...r, ...updates } : r
                ),
              }
            : p
        ),
      }));
    },
    []
  );

  const removeRedaction = useCallback(
    (pageId: string, redactionId: string) => {
      setSession((prev) => {
        const target = prev.pages.find((p) => p.pageId === pageId);
        if (!target) return prev;
        pushViewerSnapshot(target);
        return {
          ...prev,
          dirty: true,
          pages: prev.pages.map((p) =>
            p.pageId === pageId
              ? { ...p, redactions: p.redactions.filter((r) => r.id !== redactionId) }
              : p
          ),
        };
      });
    },
    [pushViewerSnapshot]
  );

  const clearPageRedactions = useCallback(
    (pageId: string) => {
      setSession((prev) => {
        const target = prev.pages.find((p) => p.pageId === pageId);
        if (!target || target.redactions.length === 0) return prev;
        pushViewerSnapshot(target);
        return {
          ...prev,
          dirty: true,
          pages: prev.pages.map((p) =>
            p.pageId === pageId ? { ...p, redactions: [] } : p
          ),
        };
      });
    },
    [pushViewerSnapshot]
  );

  const clearAllRedactions = useCallback(() => {
    setSession((prev) => {
      const target = prev.pages.find((p) => p.pageId === prev.activePageId);
      if (target) pushViewerSnapshot(target);
      return {
        ...prev,
        dirty: true,
        pages: prev.pages.map((p) => ({ ...p, redactions: [] })),
      };
    });
  }, [pushViewerSnapshot]);

  const setPageCropBox = useCallback(
    (pageId: string, cropBox: MediaBoxRect | undefined) => {
      setSession((prev) => {
        const target = prev.pages.find((p) => p.pageId === pageId);
        if (!target) return prev;
        pushViewerSnapshot(target);
        return {
          ...prev,
          dirty: true,
          pages: prev.pages.map((p) => ({
            ...p,
            cropBox: cropBox ? { ...cropBox } : undefined,
          })),
        };
      });
    },
    [pushViewerSnapshot]
  );

  const addSignature = useCallback(
    (pageId: string, asset: SignatureAsset, rect: MediaBoxRect) => {
      setSession((prev) => {
        const target = prev.pages.find((p) => p.pageId === pageId);
        if (!target) return prev;
        pushViewerSnapshot(target);
        const placement: SignaturePlacement = {
          id: crypto.randomUUID(),
          assetId: asset.assetId,
          rect,
        };
        return {
          ...prev,
          dirty: true,
          signatureAssets: { ...prev.signatureAssets, [asset.assetId]: asset },
          pages: prev.pages.map((p) =>
            p.pageId === pageId
              ? { ...p, signatures: [...p.signatures, placement] }
              : p
          ),
        };
      });
    },
    [pushViewerSnapshot]
  );

  const updateSignature = useCallback(
    (pageId: string, signatureId: string, rect: MediaBoxRect) => {
      setSession((prev) => ({
        ...prev,
        dirty: true,
        pages: prev.pages.map((p) =>
          p.pageId === pageId
            ? {
                ...p,
                signatures: p.signatures.map((s) =>
                  s.id === signatureId ? { ...s, rect } : s
                ),
              }
            : p
        ),
      }));
    },
    []
  );

  const removeSignature = useCallback(
    (pageId: string, signatureId: string) => {
      setSession((prev) => {
        const target = prev.pages.find((p) => p.pageId === pageId);
        if (!target) return prev;
        pushViewerSnapshot(target);
        return {
          ...prev,
          dirty: true,
          pages: prev.pages.map((p) =>
            p.pageId === pageId
              ? {
                  ...p,
                  signatures: p.signatures.filter((s) => s.id !== signatureId),
                }
              : p
          ),
        };
      });
    },
    [pushViewerSnapshot]
  );

  const undo = useCallback(() => {
    if (undoStack.length === 0) return;
    const snap = undoStack[undoStack.length - 1];
    const currentPage = sessionRef.current.pages.find((p) => p.pageId === snap.pageId);
    if (!currentPage) {
      setUndoStack((prev) => prev.filter((s) => s.pageId !== snap.pageId));
      return;
    }
    const redoSnap = makeSnapshot(currentPage);
    setUndoStack((prev) => prev.slice(0, -1));
    setRedoStack((prev) => [...prev.slice(-(MAX_UNDO_SNAPSHOTS - 1)), redoSnap]);
    setSession((prev) => ({
      ...prev,
      dirty: true,
      activePageId: snap.pageId,
      pages: prev.pages.map((p) =>
        p.pageId === snap.pageId
          ? {
              ...p,
              redactions: snap.redactions,
              cropBox: snap.cropBox,
              signatures: snap.signatures,
            }
          : p
      ),
    }));
  }, [undoStack]);

  const redo = useCallback(() => {
    if (redoStack.length === 0) return;
    const snap = redoStack[redoStack.length - 1];
    const currentPage = sessionRef.current.pages.find((p) => p.pageId === snap.pageId);
    if (!currentPage) {
      setRedoStack((prev) => prev.filter((s) => s.pageId !== snap.pageId));
      return;
    }
    const undoSnap = makeSnapshot(currentPage);
    setRedoStack((prev) => prev.slice(0, -1));
    setUndoStack((prev) => [...prev.slice(-(MAX_UNDO_SNAPSHOTS - 1)), undoSnap]);
    setSession((prev) => ({
      ...prev,
      dirty: true,
      activePageId: snap.pageId,
      pages: prev.pages.map((p) =>
        p.pageId === snap.pageId
          ? {
              ...p,
              redactions: snap.redactions,
              cropBox: snap.cropBox,
              signatures: snap.signatures,
            }
          : p
      ),
    }));
  }, [redoStack]);

  const releaseUnreferencedSources = useCallback(
    (remainingPages: SessionPage[], currentSources: Record<string, SourceMeta>) => {
      const activeIds = new Set(remainingPages.map((p) => p.sourceId));
      const nextSources: Record<string, SourceMeta> = {};
      for (const [sid, meta] of Object.entries(currentSources)) {
        if (activeIds.has(sid)) {
          nextSources[sid] = meta;
        } else {
          docManagersRef.current.release(sid);
        }
      }
      return nextSources;
    },
    []
  );

  const reorderPages = useCallback((nextPages: SessionPage[]) => {
    setSession((prev) => ({
      ...prev,
      dirty: true,
      pages: nextPages,
    }));
  }, []);

  const movePage = useCallback((fromIndex: number, toIndex: number) => {
    setSession((prev) => {
      if (toIndex < 0 || toIndex >= prev.pages.length || fromIndex === toIndex) return prev;
      const updated = [...prev.pages];
      const [moved] = updated.splice(fromIndex, 1);
      updated.splice(toIndex, 0, moved);
      return { ...prev, dirty: true, pages: updated };
    });
  }, []);

  const rotatePage = useCallback((pageId: string, delta: number) => {
    setSession((prev) => ({
      ...prev,
      dirty: true,
      pages: prev.pages.map((p) => {
        if (p.pageId !== pageId) return p;
        const nextRot = (((p.rotation + delta) % 360) + 360) % 360;
        return { ...p, rotation: nextRot as 0 | 90 | 180 | 270 };
      }),
    }));
  }, []);

  const rotateAllPages = useCallback((delta: number) => {
    setSession((prev) => ({
      ...prev,
      dirty: true,
      pages: prev.pages.map((p) => {
        const nextRot = (((p.rotation + delta) % 360) + 360) % 360;
        return { ...p, rotation: nextRot as 0 | 90 | 180 | 270 };
      }),
    }));
  }, []);

  const reversePages = useCallback(() => {
    setSession((prev) => ({
      ...prev,
      dirty: true,
      pages: [...prev.pages].reverse(),
    }));
  }, []);

  const toggleSplitBreak = useCallback((pageId: string) => {
    setSession((prev) => ({
      ...prev,
      dirty: true,
      pages: prev.pages.map((p) =>
        p.pageId === pageId ? { ...p, isSplitBreak: !p.isSplitBreak } : p
      ),
    }));
  }, []);

  const toggleSelectPage = useCallback((pageId: string) => {
    setSession((prev) => ({
      ...prev,
      pages: prev.pages.map((p) =>
        p.pageId === pageId ? { ...p, selected: !p.selected } : p
      ),
    }));
  }, []);

  const selectAllPages = useCallback((selected: boolean) => {
    setSession((prev) => ({
      ...prev,
      pages: prev.pages.map((p) => ({ ...p, selected })),
    }));
  }, []);

  const removePage = useCallback(
    (pageId: string, confirmIfEdited?: () => boolean) => {
      const target = sessionRef.current.pages.find((p) => p.pageId === pageId);
      if (!target) return;
      if (pageHasPendingEdits(target) && confirmIfEdited && !confirmIfEdited()) {
        return;
      }

      setUndoStack((prev) => prev.filter((s) => s.pageId !== pageId));
      setRedoStack((prev) => prev.filter((s) => s.pageId !== pageId));

      setSession((prev) => {
        const idx = prev.pages.findIndex((p) => p.pageId === pageId);
        if (idx < 0) return prev;
        const remaining = prev.pages.filter((p) => p.pageId !== pageId);
        const nextSources = releaseUnreferencedSources(remaining, prev.sources);

        let nextActiveId = prev.activePageId;
        if (prev.activePageId === pageId) {
          nextActiveId = remaining[Math.min(idx, remaining.length - 1)]?.pageId;
        }

        return {
          ...prev,
          sources: nextSources,
          pages: remaining,
          activePageId: nextActiveId,
          dirty: remaining.length > 0,
        };
      });
    },
    [releaseUnreferencedSources]
  );

  const clearAllPages = useCallback(
    (confirmIfEdited?: () => boolean) => {
      const hasEdits = sessionRef.current.pages.some(pageHasPendingEdits);
      if (hasEdits && confirmIfEdited && !confirmIfEdited()) {
        return;
      }
      closeSession();
    },
    [closeSession]
  );

  const markSaved = useCallback(() => {
    setSession((prev) => ({
      ...prev,
      dirty: false,
      hasSavedChangesSinceLoad: true,
    }));
  }, []);

  const activeIndex = session.pages.findIndex((p) => p.pageId === session.activePageId);
  const activePage = activeIndex >= 0 ? session.pages[activeIndex] : session.pages[0] ?? null;
  const activePageNumber = activeIndex >= 0 ? activeIndex + 1 : session.pages.length > 0 ? 1 : 0;

  return {
    session,
    activePage,
    activePageNumber,
    docManagersRef,
    canUndo: undoStack.length > 0,
    canRedo: redoStack.length > 0,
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
  };
}
