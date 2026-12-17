# MonaPDFsa 11-Feature Unified Roadmap

*   **Author**: deepthought
*   **Status**: Proposed
*   **Date**: 2026-12-17

---

## Overview

MonaPDFsa is an offline desktop PDF editor. It uses Rust (`monapdfsa-core` on `lopdf 0.45`), Tauri v2, React, TypeScript, and `pdfjs-dist 4.10.38`. The app supports redaction, page merge, split, reorder, rotate, delete, image import, and size compression.

This design defines one architecture for the 11 remaining roadmap items in [`README.md`](../../README.md#L31-L67):

1.  **Extract Pages**: Save selected pages as a new PDF.
2.  **Repair PDF**: Recover valid pages from damaged PDF files or return an error.
3.  **PDF to JPG**: Export document pages as JPEG image files.
4.  **Add Page Numbers**: Place page numbers on document pages using OS-supported Unicode glyphs.
5.  **Add Watermark**: Place text or image watermarks on pages using OS-supported Unicode glyphs.
6.  **Crop PDF**: Trim visible page margins through PDF `/CropBox`.
7.  **Drag and drop open**: Open or append files by dropping them onto the app window.
8.  **Unlock PDF**: Remove password protection with a user password or strip empty-password owner restrictions.
9.  **Protect PDF**: Encrypt saved PDF files with V5 AES-256 password protection.
10. **Visual Signature (`Sign PDF`)**: Place drawn, typed Unicode, or PNG visual signatures on pages.
11. **Compare PDF**: Show visual pixel differences between two PDF files.

English UI labels in this document are functional specifications. The implementation localizes all visible UI text to Korean.

The design connects these features through a shared live session, one fixed-order Rust export pipeline, and the 3-tab interface. All platform installers must stay under 50 MiB.

---

## The Problem

Users cannot complete common local PDF tasks without external tools or web services. Adding the 11 items onto the current codebase creates four architectural and usability problems:

1.  **Separate document states across tabs**: [`src/App.tsx`](../../src/App.tsx#L29-L48) tracks one open PDF (`loadedPdf`) in `Viewer` with redactions keyed by 1-based page numbers. [`src/components/PageManagerTab.tsx`](../../src/components/PageManagerTab.tsx#L22-L35) holds a separate page list and local Base64 cache (`fileCacheRef`) in `Organizer`. Users cannot combine `Organizer` page edits with `Viewer` redactions, crops, or stamps in one session. Sharing one session across both tabs requires stable page IDs so reordering, rotating, or deleting pages keeps page-bound edits aligned.
2.  **Save commands tied to disk paths**: Every backend command in [`src-tauri/src/commands.rs`](../../src-tauri/src/commands.rs#L75-L189) reloads source files from disk paths. Unlocked or repaired in-memory PDFs have no unencrypted file on disk. Combining edits across commands duplicates canvas flattening code.
3.  **Engine and IPC bottlenecks**: Base64 JSON transport in [`src-tauri/src/commands.rs`](../../src-tauri/src/commands.rs#L32-L72) holds multiple copies in memory. Image import helpers discard alpha channels. `lopdf 0.45` loads zero pages for user-password PDFs unless called with `LoadOptions::with_password`.
4.  **Toolbar crowding and security ambiguity**: Adding 11 top-level buttons crowds the 3-tab UI. Labeling a visual stamp as "Sign PDF" or offering `/CropBox` trimming inside a redaction tool misleads users unless the UI states security limits.

This design solves these issues by separating pre-open checks (`Unlock`, `Repair`), one live session keyed by page UUID, one atomic Rust export pipeline, and isolated read-only tools (`PDF to JPG`, `Compare PDF`).

---

## Goals

*   **Deliver all 11 roadmap items**: Implement all 11 features under one architecture while passing all permanent redaction tests.
*   **Share one live session**: Bind `Viewer` and `Organizer` to one `DocumentSession` keyed by stable page UUIDs (`pageId`). Reordering, rotating, deleting, or merging pages keeps edits attached to the target page.
*   **Use one atomic export pipeline**: Route all PDF saves through one fixed-order Rust pipeline (`Assemble -> Redact -> Crop -> Overlay -> Compress -> Cleanup -> Protect -> Atomic Write`). Keep searchable text on unredacted pages and prevent partial-write truncation on same-file overwrite.
*   **Support Unicode visual overlays without bundled fonts**: Render Latin and CJK (including Korean) text supported by installed OS fonts as tightly cropped, deduplicated RGBA + `/SMask` Image XObjects.
*   **Enforce binary size and offline limits**: Keep all Windows, macOS, and Linux installers under 50 MiB (enforced in CI) and make zero network requests at runtime.
*   **Keep the 3-tab interface minimal**: Keep [`src/components/Navbar.tsx`](../../src/components/Navbar.tsx#L4) at 3 tabs (`Viewer`, `Organizer`, `About`), group secondary tools in one menu, and show security notices for visual signing and non-destructive cropping.
*   **Fix core defects**: Fix inherited page-attribute loss and duplicate-page object-ID collisions in `merge.rs`, `/Rotate` reset and object pruning in `redact.rs`, no-growth guards in `compress.rs`, alpha-channel loss in `image_import.rs`, and unsupported `.webp`/`.bmp` filters.

---

## Non-Goals

*   **Cryptographic digital signatures**: No PKCS#7, PAdES, X.509 certificate signing, or timestamp verification.
*   **Password cracking**: No brute-force or dictionary recovery of forgotten user passwords.
*   **External native binaries or bundled fonts**: No `qpdf`, `pdfium`, `mupdf`, Ghostscript, OpenSSL, or bundled CJK TrueType fonts.
*   **Searchable added overlay text**: Added watermarks, page numbers, and typed signatures are visual-only images and are not searchable PDF text.
*   **Text-layer diffing in `Compare PDF`**: v1 uses visual pixel diff only.
*   **Legacy AES-128 (V4) and granular PDF permission flags**: v1 uses V5 AES-256 encryption only.
*   **Tiled watermarks and watermark page ranges**: v1 places one centered watermark across all pages.
*   **OCR or format conversion**: No OCR, Office-to-PDF, or HTML-to-PDF conversion.
*   **Release disk logging or telemetry**: Keep logging debug-only and make zero network requests.
*   **OS file-association launch**: Launching the app through OS `Open With` double-click is out of scope.

---

## Resolved Decisions

The author resolved three design questions before technical specification:

*   **Undo/Redo Scope** ([Alternative F](#alternative-f-unified-cross-tab-undoredo-history)): `Viewer` canvas-only Undo (`redactions`, `cropBox`, `signatures`). `Organizer` shows a confirmation prompt before deleting pages with pending edits, and `Organizer` actions and document rules use reset or remove controls.
*   **`SessionStore` Backing** ([Alternative G](#alternative-g-hybrid-ram-plus-encrypted-temp-file-spillover-for-sessionstore)): Pure in-memory `SessionStore` holding `Arc<Vec<u8>>` with a 256 MiB combined cap and swap-aware quota accounting (`replaceSourceId`).
*   **Page Number Representation** ([Alternative H](#alternative-h-dynamic-standard-14-vector-text-for-pure-ascii-page-numbers)): Unified Canvas RGBA + `/SMask` overlay at 150 DPI for both ASCII and Unicode formats.

---

## Critical User Journeys (CUJs)

### CUJ 1: Open, Unlock, or Repair a PDF (Including Drag and Drop)

*   **Given**: The user runs MonaPDFsa in `Viewer` or `Organizer`, with or without unsaved edits.
*   **When**: The user drops a `.pdf`, `.png`, `.jpg`, or `.jpeg` file onto the window (or selects one with a file picker).
    *   If the PDF requires a user password, the app opens the Unlock dialog.
    *   If the PDF uses an unsupported encryption handler, the app shows an `UnsupportedEncryption` error notice.
    *   If the PDF has owner-only restrictions with an empty user password, the app unlocks permissions automatically and notifies the user.
    *   If the PDF is damaged, the app shows an error notice with a `Try Repair` action.
*   **Then**:
    *   In `Viewer`, the app asks for confirmation before replacing a session with unsaved edits. Dropping a second PDF onto an open document offers `Replace Document` or `Compare PDF`.
    *   Replacing an open document uses swap-aware quota accounting (`replaceSourceId`) so replacing a large file does not trigger `MemoryLimitExceeded` before the new file succeeds.
    *   In `Organizer`, dropped files append to the active session.
    *   Unlocked, repaired, and imported-image sources load into the Rust `SessionStore` without session spillover temp files on disk and render in PDF.js without error.
    *   After repair, the UI displays `RepairReport` (recovered pages, skipped objects, warnings), or returns `UnrecoverablePdf` when zero valid pages survive.

### CUJ 2: Edit, Redact, Crop, and Stamp in One Shared Session

*   **Given**: A user opens a multi-page PDF in the live session.
*   **When**: The user reorders and rotates pages in `Organizer`, then switches to `Viewer`. The user draws redactions, sets a crop box, configures a Korean watermark and page numbers, and places a visual signature.
*   **Then**:
    *   All edits stay bound to their `pageId` across tab switches and page reordering.
    *   Deleting a page (or clearing all pages) with pending edits requires user confirmation.
    *   The UI shows notices that `Crop PDF` hides margins without deleting text and `Visual Signature` has no cryptographic certificate.
    *   Live preview compositing matches the fixed save order so overlays align with preview bounds inside the cropped, rotated visible box.

### CUJ 3: Extract Selected Pages and Export Pages to JPG

*   **Given**: A live session with optional pending edits (rotations, redactions, crops, overlays).
*   **When**: The user checks pages in `Organizer` and clicks `Extract Selected`, or opens `PDF to JPG`, selects a page range, DPI, quality, and output folder, and starts export.
*   **Then**:
    *   `Extract Selected` writes a valid PDF containing only selected pages with inherited page attributes preserved and pending edits applied.
    *   `PDF to JPG` composites optional pending edits with `composeSessionPageToCanvas`, renders one page at a time, writes numbered `.jpg` files through Rust binary IPC (`write_jpg_page`), shows progress, and supports cancel.

### CUJ 4: Save With Optional Compression and Password Protection

*   **Given**: A session with unsaved edits (redactions, crops, Unicode overlays) and optional `Protect PDF` password settings (confirmed with a second password input).
*   **When**: The user saves the document (including overwriting the source path) or runs `Size Optimizer`.
*   **Then**:
    *   The Rust export pipeline runs in fixed order (`Assemble -> Redact -> Crop -> Overlay -> Compress -> Cleanup -> Protect -> Atomic Write`).
    *   Redacted pages flatten into raster images so redacted text bytes, annotations, and thumbnails are absent from the saved file. Unredacted pages keep searchable text.
    *   Transparent overlays preserve alpha channels through compression. Compression preserves all pending edits.
    *   If `Protect PDF` is enabled, the saved file requires the configured password (V5 AES-256 only, with an optional owner password or a generated random owner password).
    *   Atomic file replacement prevents partial-write truncation if save fails.

### CUJ 5: Compare Two PDFs

*   **Given**: The user wants to compare an open PDF (or File A) against a second PDF (File B).
*   **When**: The user opens `Compare PDF` from the `Tools` menu (or drops a second file and selects `Compare PDF`) and navigates through pages.
*   **Then**:
    *   `Compare PDF` runs isolated from the live edit session and does not change session edits.
    *   If the active session has unsaved edits or post-load saves, `Compare PDF` notifies the user that File A inspects the originally loaded source instead of a newly saved file on disk.
    *   Visual pixel diff renders on demand for the active visible page pair (`1.5x` scale, 4096 px max side) in `side-by-side` and `overlay` views with `+1 / -1` page-offset controls.
    *   Differing page sizes align on a common top-left white canvas.
    *   Closing the modal calls `doc_close` for File B and any manually picked File A.

---

## Technical Plan (Architecture)

The architecture divides the 11 features into five layers so pre-open checks, live editing, deterministic export, and read-only inspection stay decoupled.

```text
+-------------------------------------------------------------------------+
| React Frontend (3 Tabs: Viewer | Organizer | About)                     |
|                                                                         |
|  Layer 0: Root Tauri v2 Drag-and-Drop Router                            |
|  Layer 2: useDocumentSession (UUID pageId, Viewer Canvas-Only Undo)     |
|           + PdfDocManagerMap (sourceId -> pdfjs-dist, binary Uint8Arr)  |
|           + pageCompositor (shared preview / JPG compositor)            |
|           + exportPlanBuilder (packs stateless framed binary payload)   |
|  Layer 4: Read-Only Tools (PDF to JPG modal, Compare PDF modal)         |
+------------------------------------+------------------------------------+
                                     | Tauri v2 Raw Binary & Typed JSON IPC
+------------------------------------v------------------------------------+
| Rust Backend (src-tauri + crates/monapdfsa-core)                        |
|                                                                         |
|  Layer 1: SessionStore (Mutex<HashMap<SourceId, SourceEntry>> holding   |
|           Arc<Vec<u8>>, AtomicU64 IDs, 256 MiB cap, swap-aware quota)   |
|           + crypto.rs / repair.rs (Unlock & bounded Repair checks)      |
|  Layer 3: pipeline.rs -> execute_export_plan(ExportPlan)                |
|           1. Assemble (merge/extract/rotate + inherited attrs + clone)  |
|           2. Redact   (flatten across page.view + strip Annots/Thumb/   |
|                        PieceInfo/AcroForm/StructTreeRoot/MarkInfo)      |
|           3. Crop     (clamped /CropBox, clear Trim/Bleed/ArtBox)       |
|           4. Overlay  (shared RGBA + /SMask XObjects, ObjectId dedup)   |
|           5. Compress (in-memory optimization, preserve /SMask)         |
|           6. Cleanup  (prune_objects, renumber_objects, trailer /ID)    |
|           7. Protect  (lopdf V5 AES-256 encryption only)                |
|           8. Atomic   (no-growth guard + NamedTempFile::persist)        |
+-------------------------------------------------------------------------+
```

### Layer 0: Window Ingress (`Drag and drop open`)

*   Attach one root-level Tauri v2 drag-drop listener in `App.tsx`. Do not register separate listeners in `PageManagerTab.tsx`.
*   Native Tauri drop events do not conflict with pointer-based card dragging in `PageManagerTab.tsx`.
*   Routing rules:
    *   Ignore drops while a modal (`Unlock`, `Repair`, `Compare`, `Compress`, `Export`) is open.
    *   Accept `.pdf`, `.png`, `.jpg`, and `.jpeg` only. Remove `.webp` and `.bmp` from UI filters and Rust checks to match `image 0.25` features (`["png", "jpeg"]`).
    *   In `Viewer`: prompt before replacing a session with unsaved edits; if a document is already open and one PDF drops, offer `Replace Document` or `Compare PDF`.
    *   In `Organizer`: append dropped files to the live session.

### Layer 1: In-Memory `SessionStore` and Pre-Session Checks (`Unlock PDF`, `Repair PDF`)

*   **`SessionStore`**: Managed by `tauri::State<Mutex<SessionStore>>`. Maps monotonic `AtomicU64` `sourceId` strings to `SourceEntry` holding `Arc<Vec<u8>>` and source metadata (`displayName`, `fileSize`, `pageCount`, `wasEncrypted`, `ownerLockRemoved`, `hasDigitalSignature`).
    *   Enforces a 256 MiB combined cap across active sources. Checks `fs::metadata` file length before reading disk bytes or calling `image_to_pdf_bytes`. Loading past the cap returns `MemoryLimitExceeded`.
    *   **Swap-aware quota (`replaceSourceId`)**: `doc_open`, `doc_unlock`, and `doc_repair` accept an optional `replaceSourceId`. Rust checks `(current_bytes - replaced_bytes + new_bytes) <= 256 MiB` and removes `replaceSourceId` only after the new source succeeds.
    *   Image files (`.png`, `.jpg`, `.jpeg`) convert into 1-page PDF bytes through `image_import::image_to_pdf_bytes` inside `doc_open` before entering `SessionStore`.
    *   Heavy Rust commands clone the `Arc<Vec<u8>>` under a short lock and run on `tauri::async_runtime::spawn_blocking`.
    *   Closing a session, deleting all pages referencing a `sourceId`, or closing `CompareModal` calls `doc_close(sourceId)` to free RAM immediately.
*   **Binary Transport**: `doc_open` returns `OpenStatus` metadata. `doc_get_bytes(sourceId)` streams raw PDF bytes over Tauri binary IPC (`tauri::ipc::Response`), replacing Base64 JSON reads.
*   **`Unlock PDF`**:
    *   Inspect incoming bytes with `crypto::inspect_pdf_bytes` before full load so `lopdf` never silently returns zero pages. Classify into `Ready`, `PasswordRequired`, `UnsupportedEncryption` (public-key `/SubFilter` or unsupported revision), or `Corrupted`.
    *   Owner-only restrictions with an empty user password (`""`) unlock automatically inside `doc_open`, store unencrypted PDF bytes in `SessionStore`, and set `ownerLockRemoved = true`.
    *   User-password PDFs return `OpenStatus::PasswordRequired`. The UI opens `UnlockModal` and calls `doc_unlock(path, password, replaceSourceId)` with a 128 MiB decompression cap. Valid passwords store unencrypted PDF bytes in `SessionStore` and return `SourceMeta`.
    *   Passwords are never written to disk or logs.
*   **`Repair PDF`**:
    *   Damaged PDFs return `OpenStatus::Corrupted` from `doc_open`. The open-failure notice offers a `Try Repair` button (also reachable from the `Tools` menu).
    *   `doc_repair(path, replaceSourceId)` runs an isolated pure-Rust recovery filter: enforce a 256 MiB input cap, fail closed with `UnrecoverablePdf` on damaged encrypted PDFs, scan for the first `%PDF-` marker and strip leading garbage before it (or prepend `%PDF-1.7\n` and force an xref-less scan when no `%PDF-` header exists), and trim trailing bytes only after the **last** `%%EOF` marker.
    *   Run `lopdf` lenient loading with a 128 MiB decompression cap, prune and renumber objects, count `skippedObjects`, and verify with a strict re-parse.
    *   Return `UnrecoverablePdf` when zero valid pages survive. On success, insert verified bytes into `SessionStore` and return `RepairOutcome { source, report }`.

### Layer 2: Shared Live Document Session and Coordinate Contract

*   **Frontend Session (`useDocumentSession`)**: Lifts state above `Viewer` and `Organizer`. Every `SessionPage` carries a stable UUID (`pageId`) pointing to `(sourceId, sourcePageIndex, rotation, cropBox, redactions[], signatures[], selected, isSplitBreak)`. `isSplitBreak` marks a split boundary immediately after that page in `Organizer`. Document rules (`watermark`, `pageNumbers`, `protect`, `compression`) live at the session root.
*   **Viewer Canvas-Only Undo**: `Cmd/Ctrl+Z` and `Cmd/Ctrl+Shift+Z` undo or redo `Viewer` canvas edits (`redactions`, `cropBox`, `signatures`, max 50 snapshots).
    *   Deleting a page (or clearing all pages) with pending edits requires confirmation in `Organizer`.
    *   When `Organizer` reorders, rotates, or deletes pages, `Viewer` keeps tracking the active `pageId` or selects the nearest remaining page. Snapshots referencing deleted `pageId` values are pruned from `viewerUndoStack`.
*   **Post-Save Session Transition**: Saving a file sets `dirty = false`, sets `hasSavedChangesSinceLoad = true`, and keeps the live non-destructive session in memory. Re-opening an overwritten path allocates a new `sourceId`.
*   **Multi-Source Preview (`PdfDocManagerMap`)**: Uses a plain `Map<SourceId, PdfDocManager>` (no LRU eviction). Reuses `loadFromUint8Array(bytes)` without `bytes.slice()` copies. Managers destroy and call `doc_close(sourceId)` when zero pages reference that source. `Organizer` renders thumbnails directly from open session managers.
*   **Canonical Coordinate Contract**:
    *   `MediaBoxRect` uses top-left origin `[0.0, 1.0]` relative to unrotated source `/MediaBox` `[mx0, my0, mx1, my1]` (used for `redactions`, `cropBox`, and `signatures`). Screen clicks convert to PDF points `(px, py)` through `viewport.convertToPdfPoint` and normalize as `nx = (px - mx0) / (mx1 - mx0)` and `ny = (my1 - py) / (my1 - my0)`.
    *   `VisibleBoxRect` uses top-left origin `[0.0, 1.0]` relative to post-rotation, post-crop visible page display space (used for `OverlayPlacement.visibleRect`). `coordMath.ts` projects content-bound `SignaturePlacement` from `MediaBoxRect` through effective `/CropBox` and `/Rotate` into `VisibleBoxRect`, omitting signatures outside `/CropBox` and rotating signature PNGs with page content.
    *   Two separate canvas render contracts handle preview vs. flattening:
        1. `composeSessionPageToCanvas` applies `rotation -> redactions -> crop -> overlays` for live preview and `PDF to JPG`.
        2. `renderFlattenedRedactedPage` renders at `rotation = 0` in PDF.js's native `page.view` box (effective source `/CropBox`, or `/MediaBox` if absent) with black redaction masks painted onto that frame.

### Layer 3: Single Deterministic Export Pipeline (`export_pdf`, `export_split_pdfs`)

*   Replace legacy save commands (`cmd_pdf_merge`, `cmd_pdf_split`, `cmd_pdf_organize_and_export`, `cmd_pdf_split_all`, `cmd_pdf_apply_redactions`, `cmd_compress_pdf`, `save_file_bytes`) and duplicated flattening loops with one `exportPlanBuilder` and two commands: `export_pdf` and `export_split_pdfs`.
*   **Stateless Framed Binary Export IPC**: Both `export_pdf` and `export_split_pdfs` receive one raw binary `tauri::ipc::Request<'_>` framed as `[u32 little-endian json_len][UTF-8 JSON header][concatenated raw asset bytes]` with a 128 MiB payload cap (`MemoryLimitExceeded`). The JSON header carries `AssetManifestEntry` byte offsets and lengths (`format: "jpeg" | "png"`).
*   **Split Export Semantics**: `export_split_pdfs` creates one `ExportPlan` per split segment (at `isSplitBreak` markers or per page for "Split All"), resets page numbers (`1..M`) per output file, applies session `compression` and `protect` rules, names outputs with `next_split_output_path` (`{stem}_{n}.pdf`), and stops immediately on the first I/O error returning `CoreError`.
*   **Fixed 8-Stage Pipeline (`pipeline.rs`)**:
    1.  **Assemble (`merge.rs`)**: Collect pages from `SessionStore` (`Save`, `Merge`, `Reorder`, `Delete`, `Split`, `Extract Pages`). Materialize inherited `/MediaBox`, `/CropBox`, `/Rotate`, and `/Resources` before reparenting. Clone `/Page` and copy-on-write clone shared `/Resources` and `/XObject` dictionaries when pages repeat or share resources, fixing duplicate-page ID collisions, and apply delta rotation.
    2.  **Permanent Redaction (`redact.rs`)**: Run `apply_pipeline_redactions` on every page with one or more redaction masks. Draw the flattened JPEG across the source `page.view` box while keeping original `/MediaBox` origin and `/Rotate` so Stage 3 and Stage 4 align on redacted and unredacted pages. Strip all `/Annots`, `/Thumb`, `/PieceInfo`, page-linked `/AcroForm` fields, `/StructTreeRoot`, and `/MarkInfo`. Call `doc.prune_objects()`. Unredacted pages keep searchable vector text.
    3.  **Crop (`merge.rs`)**: Clamp `cropBox` inside `/MediaBox` `[mx0, my0, mx1, my1]` with non-degenerate check (`cx1 > cx0 && cy1 > cy0`), and remove `/TrimBox`, `/BleedBox`, and `/ArtBox`.
    4.  **Visual Overlays (`overlay.rs`)**: Reuse the shared Image XObject helper to decode each unique `assetId` RGBA PNG once into a `DeviceRGB` `FlateDecode` Image XObject plus an 8-bit `DeviceGray` `/SMask` stream, sharing one `ObjectId` across pages. Normalize `/Contents` arrays and balance `q`/`Q` stack depth before appending `q /GsN gs <cm> /OvlN Do Q` adjusted for `/CropBox` and `/Rotate`. Apply opacity once in `/ExtGState` (overlay PNGs render at `1.0` opacity). Resolve indirect `/XObject` and `/ExtGState` references without overwriting entries. Scale centered watermarks proportionally to preserve aspect ratio across mixed page sizes.
    5.  **Optional Compress (`compress.rs`)**: Run `compress_document_in_place` in memory, skip `/SMask` streams, and keep original image stream bytes whenever re-encoding makes a stream larger.
    6.  **Cleanup & Trailer ID**: Run `prune_objects()`, `renumber_objects()`, and ensure a 16-byte `trailer["ID"]` exists.
    7.  **Optional Protect (`crypto.rs`, Always Last)**: Encrypt with `lopdf` V5 (AES-256 R6) only (`doc.version = "2.0"`, 32-byte `getrandom` key, native UTF-8 passwords). Generate a random 32-byte hex `ownerPassword` when only `userPassword` is set. Serialize encrypted documents to memory with `doc.save_to(&mut buffer)` and unencrypted documents with `doc.save_modern(&mut buffer)`.
    8.  **No-Growth Guard & Atomic Write (`pipeline.rs`)**: When `plan.compression.is_some() && !plan.has_session_edits && plan.protect.is_none()` on one source, keep the smaller of compressed or original bytes. Write final bytes with `tempfile::NamedTempFile::new_in`, call `sync_all()`, and replace `outputPath` with `persist()`.

### Layer 4: Read-Only Tools (`PDF to JPG`, `Compare PDF`)

*   **`PDF to JPG` (`ExportJpgModal.tsx`)**:
    *   Accepts shared page-range syntax (`pageRanges.ts`), DPI (`72 | 150 | 300`, 4096 px max side), JPEG quality (`60%–95%`, default `85%`), pending-edits toggle, and output folder picker.
    *   Renders pages sequentially on one recycled canvas with `composeSessionPageToCanvas`, sends each JPEG buffer to Rust binary IPC command `write_jpg_page` using `OpenOptions::create_new(true)` (`<stem>_page_001.jpg`, incrementing `<stem>_page_001_1.jpg` on collision), releases page memory between pages, and supports progress and cancel. Frontend `tauri-plugin-fs` write permissions stay disabled.
*   **`Compare PDF` (`CompareModal.tsx`)**:
    *   Runs isolated from `DocumentSession`. File A defaults to the active session's first source (or lets the user pick a file; when the session has unsaved edits, merged sources, or `hasSavedChangesSinceLoad`, shows a notice that File A inspects the originally loaded source rather than a newly saved disk file).
    *   Loads File B (and any manually picked File A) through `doc_open` + reusable callback-driven `UnlockModal` (without modifying the live session), and calls `doc_close` for File B and any custom File A on close.
    *   Computes visual pixel diff on demand for the active visible page pair (`1.5x` scale, 4096 px max side) in `side-by-side` and `overlay` views with `+1 / -1` page-offset controls, aligns differing page sizes onto a common top-left white canvas, and highlights pixel differences (`max(|dR|, |dG|, |dB|) > 24`) in red.

### Minimal 3-Tab UI

*   **`Navbar`**: Keeps 3 tabs (`Viewer`, `Organizer`, `About`).
*   **`Toolbar` & `Viewer`**: Adds two mode buttons (`Crop`, `Sign`) and one `Tools` popover menu button to the 52 px toolbar instead of 11 separate top-level buttons. Splits `CropOverlay.tsx` and `SignatureOverlay.tsx` out of `RedactionOverlay.tsx`. Groups `Watermark`, `Page Numbers`, `Protect PDF`, `Unlock PDF`, `Repair PDF`, `Size Optimizer`, `PDF to JPG`, and `Compare PDF` inside the `Tools` menu. Clicking `Unlock` or `Repair` from `Tools` opens a file picker and prompts before replacing a session with unsaved edits. Replaces `RedactionSidebar.tsx` with `EditInspectorSidebar.tsx` showing page redactions, crop box, visual signatures, document rules, and pending-changes count. Displays security notices for visual signatures, non-destructive cropping, and `/Sig` annotations. Gates single-key shortcuts, `Cmd/Ctrl+Z`, and arrow navigation when modals or editable fields have focus.
*   **`Organizer`**: Binds directly to `useDocumentSession`, adds per-card checkboxes, `Select All / Clear`, `Extract Selected`, and `Export JPG`.
*   **`About`**: Keeps static info and loads runtime app version through async `getAppVersion()` (`@tauri-apps/api/app` `getVersion()` with fallback) in `techStack.ts`, listing stack names without hardcoded patch numbers.

---

## Alternatives Considered

### Alternative A: Bundle `qpdf` or `pdfium` for Repair, Encryption, and PDF-to-JPG

*   **Pros**: Mature repair of severely malformed PDFs, native encryption handlers, and fast native rasterization.
*   **Cons**: Adds large cross-platform C/C++ binaries and build chains across Windows, macOS, and Linux, risks exceeding the 50 MiB installer ceiling, and duplicates PDF.js rendering.
*   **Reason for Rejection**: The 50 MiB installer budget and cross-platform build simplicity rule out large C/C++ PDF binaries. Pure Rust (`lopdf 0.45`) and PDF.js cover the target scope with zero external native binaries.

### Alternative B: Embed Bundled or OS TrueType Fonts for Selectable Unicode Overlays

*   **Pros**: Added Korean, CJK, and Latin overlays stay vector-sharp at all zoom levels and remain searchable PDF text.
*   **Cons**: Bundled CJK fonts add 10–30 MiB to installers. Runtime OS font lookup and TrueType subsetting add cross-platform typography drift and complex font-embedding code in `lopdf`.
*   **Reason for Rejection**: Visual-only Canvas overlays support OS-installed Unicode glyphs with zero bundled font size and matching preview-to-export rendering.

### Alternative C: Full-Page Raster Flattening for Overlays

*   **Pros**: Reuses `process_page_flattening` without RGBA + `/SMask` Image XObjects.
*   **Cons**: Rasterizing unredacted pages destroys searchable text and inflates multi-page output size.
*   **Reason for Rejection**: Tightly cropped RGBA + `/SMask` Image XObjects preserve searchable vector text on unredacted pages and deduplicate repeated watermarks and signatures.

### Alternative D: Keep Separate Viewer/Organizer States and Per-Feature Save Commands

*   **Pros**: Avoids refactoring `App.tsx`, `PageManagerTab.tsx`, and Tauri commands.
*   **Cons**: Keeps mutable 1-based page-index redactions that break on reorder or delete, duplicates flattening loops, and blocks in-memory unlocked or repaired files from entering `Viewer` and `Organizer`.
*   **Reason for Rejection**: Shared live editing across tools requires one UUID-keyed `DocumentSession` and one fixed-order export pipeline.

### Alternative E: Put `Unlock`, `Repair`, `Compare`, and `PDF to JPG` Inside Mutable Session State

*   **Pros**: Routes every feature through one session API.
*   **Cons**: Mixes pre-open checks and read-only tools into mutable edit lifecycles, creating stale session state after modal close or cancel.
*   **Reason for Rejection**: Isolating pre-open checks and read-only modals keeps session state minimal and predictable.

### Alternative F: Unified Cross-Tab Undo/Redo History

*   **Pros**: Lets `Cmd/Ctrl+Z` reverse `Organizer` reorder, rotate, delete, and merge actions.
*   **Cons**: Forces `SessionStore` to retain deleted sources until session close and complicates state sync between tabs.
*   **Reason for Rejection**: `Viewer` canvas-only Undo keeps session memory and `Organizer` state simpler, while delete confirmation and direct reset controls protect against accidental edits.

### Alternative G: Hybrid RAM Plus Encrypted Temp-File Spillover for `SessionStore`

*   **Pros**: Handles PDFs larger than RAM while encrypting spilled temp files.
*   **Cons**: Adds temp-file management, orphan cleanup, disk-space errors, and decryption overhead per read.
*   **Reason for Rejection**: A pure in-memory `SessionStore` capped at 256 MiB removes session spillover temp files completely.

### Alternative H: Dynamic Standard-14 Vector Text for Pure-ASCII Page Numbers

*   **Pros**: Produces tiny vector operators when page numbers contain ASCII characters only.
*   **Cons**: Maintains two layout and coordinate paths and causes font and layout differences between ASCII and Korean labels.
*   **Reason for Rejection**: Rendering all page numbers at 150 DPI through the shared RGBA + `/SMask` overlay keeps one code path (~2–4 KiB per badge, ~1.5–2 MiB total for 500 pages, ~1.5–3 s export time with progress feedback).

### Alternative I: Frontend `@tauri-apps/plugin-fs` Writes for `PDF to JPG`

*   **Pros**: Avoids adding a Rust binary IPC command for writing `.jpg` files.
*   **Cons**: `src-tauri/capabilities/default.json` grants `fs:default` only, `src-tauri/tauri.conf.json` sets `"csp": null`, and checking file collisions in JavaScript with `exists` + `writeFile` introduces a TOCTOU race.
*   **Reason for Rejection**: Routing JPG writes through Rust command `write_jpg_page` with `OpenOptions::create_new(true)` keeps filesystem permissions strict and collision checks atomic.

### Alternative J: Dual Myers Text + Visual Diff in `Compare PDF` and Legacy AES-128 (V4) in `Protect PDF`

*   **Pros**: Offers text-stream line comparison alongside pixel diff, and supports legacy PDF 1.6 AES-128 readers.
*   **Cons**: Text diff requires a separate Myers engine, reading-order grouping, and extra UI fallback for scanned pages; V4 AES-128 uses Latin-1 encoding that conflicts with Korean UTF-8 passwords and adds permission-flag complexity.
*   **Reason for Rejection**: Visual pixel diff handles text, scans, and visual overlays in one code path; V5 AES-256 supports UTF-8 Korean passwords natively with fewer edge cases.

---

## Non-Functional Requirements

*   **Security & Privacy**:
    *   **Permanent Redaction Safety**: Redacted pages flatten to raster images, strip `/Annots`, `/Thumb`, `/PieceInfo`, page-linked `/AcroForm` fields, `/StructTreeRoot`, and `/MarkInfo`, and run `doc.prune_objects()`. Automated Rust tests verify redacted text bytes, annotations, and thumbnails are absent in saved output.
    *   **No Session Plaintext Temp Files**: Decrypted and repaired PDFs live in Rust `SessionStore` RAM only and drop on `doc_close`. Passwords never touch disk or logs.
    *   **Offline Runtime**: The app makes zero network requests at runtime. Logging remains debug-only with no release disk log files.
    *   **Explicit Security Notices**: Visual Signature states it carries no cryptographic certificate; Crop states `/CropBox` hides margins without deleting text; PDFs with `/Sig` annotations show an invalidation warning on open.
*   **Performance, Memory & Binary Size**:
    *   **Installer Size Ceiling**: All Windows, macOS, and Linux release installers must stay under 50 MiB (`52428800` bytes), aided by `[profile.release]` flags and enforced by CI. Baseline installer sizes will be recorded on the first CI run of the size check.
    *   **Bounded RAM**: `SessionStore` caps combined active sources at 256 MiB (`MemoryLimitExceeded`). `lopdf` loading caps stream decompression at 128 MiB (`DecompressionLimitExceeded`).
    *   **Binary IPC & Bounded Canvas Memory**: Raw binary IPC transfers PDF bytes and export assets. `PDF to JPG` and `Compare PDF` render one active page at a time using recycled canvases.
    *   **Asset Deduplication**: Repeated watermark and signature overlays reuse one PDF `ObjectId` across all target pages.
*   **Reliability & Compatibility**:
    *   **Atomic File Replacement**: PDF exports write to a sibling temporary file with `tempfile::NamedTempFile::new_in`, call `sync_all()`, and replace `outputPath` with `persist()`.
    *   **PDF Compatibility**: Automated tests verify encrypted V5 (`doc.version = "2.0"`) outputs reopen in `lopdf` and PDF.js. Manual checks verify Adobe Acrobat and macOS Preview compatibility.
    *   **Toolchain Alignment**: Update `src-tauri/Cargo.toml` `rust-version` to `1.88` to match `lopdf 0.45`.

---

## Risks & Mitigations

| Risk / Limit | Failure Mode | Mitigation |
| :--- | :--- | :--- |
| **Damaged PDF 1.5+ `/ObjStm` streams in `Repair PDF`** | Compressed `/Catalog` or `/Page` objects inside damaged `/ObjStm` streams fail recovery in `lopdf` lenient loading. | Fail closed with `UnrecoverablePdf` and show an error notice. Do not add a custom PDF parser. |
| **Total process RAM peak on multi-file sessions** | Peak RAM across `SessionStore` (256 MiB), framed export buffer (128 MiB), `lopdf` trees, and PDF.js workers can reach ~1–1.5 GiB on maximum-size sessions. | Enforce 256 MiB `SessionStore` cap and 128 MiB export payload cap, destroy PDF.js workers on `doc_close`, and never write session spillover temp files. |
| **Non-page PDF metadata on redacted documents** | Redacting a page removes page content, `/Annots`, `/Thumb`, `/PieceInfo`, page-linked `/AcroForm` fields, `/StructTreeRoot`, and `/MarkInfo`, but document `/Info`, XMP `/Metadata`, or `/Outlines` may still contain sensitive titles. | Strip page-level leak paths and structure trees automatically; document remaining document-level metadata limits in the UI and `README.md`. |
| **Large multi-file merge exceeding 256 MiB RAM cap** | Merging or comparing large PDFs hits the `SessionStore` 256 MiB limit. | Use `replaceSourceId` for document replacement, return `MemoryLimitExceeded` before OOM, and release unreferenced sources on page delete or modal close. |
| **Windows file locks during same-file overwrite** | `std::fs::rename` fails over Explorer-locked files on Windows. | Use `tempfile::NamedTempFile::persist` and return `IoError` without deleting the original file if locked. |
| **OS-dependent Unicode font availability** | Canvas renders only glyphs installed on the user's OS; rare scripts without system fonts render fallback boxes. | Document OS font dependency in the UI and show live preview before export. |

---

## Additional Resources

*   Product roadmap and feature checklist: [`README.md`](../../README.md#L31-L67)
*   Core Rust engine manifest: [`crates/monapdfsa-core/Cargo.toml`](../../crates/monapdfsa-core/Cargo.toml)
*   Tauri backend commands: [`src-tauri/src/commands.rs`](../../src-tauri/src/commands.rs)
*   Frontend root shell and state: [`src/App.tsx`](../../src/App.tsx)
*   Page manager component: [`src/components/PageManagerTab.tsx`](../../src/components/PageManagerTab.tsx)

---

## Future Improvements

*   **OS File-Association Launch (`Open With`)**: Route OS double-click file arguments into `doc_open`.
*   **Cryptographic PAdES Signing**: Add optional PKCS#12 certificate signing after defining certificate storage and selection flows.
*   **Unified Cross-Tab Undo/Redo**: Extend undo snapshots to `Organizer` actions if users report accidental page deletions.

---

## Detailed Implementation Plan

### Cross-Language IPC & Domain Schemas

#### Rust IPC Types

All Rust structs use `#[serde(rename_all = "camelCase")]`. Unit enum `ErrorCode` uses `#[serde(rename_all = "camelCase")]`. Tagged enum `OpenStatus` uses `#[serde(tag = "status", rename_all = "camelCase", rename_all_fields = "camelCase")]`.

```text
enum ErrorCode {
  PasswordRequired | InvalidPassword | UnsupportedEncryption |
  CorruptedPdf | UnrecoverablePdf | DecompressionLimitExceeded |
  MemoryLimitExceeded | SourceNotFound | UnsupportedFileType |
  InvalidPageSpec | IoError
}

struct CoreError { code: ErrorCode, message: String, page?: u32 }

struct SourceMeta {
  sourceId: String, displayName: String, fileSize: u64, pageCount: usize,
  wasEncrypted: bool, ownerLockRemoved: bool, hasDigitalSignature: bool
}

enum OpenStatus {
  Ready { source: SourceMeta }
  | PasswordRequired { filePath: String, displayName: String }
  | UnsupportedEncryption { filePath: String, displayName: String, message: String }
  | Corrupted { filePath: String, displayName: String, error: CoreError }
}

struct RepairReport { recoveredPages: usize, skippedObjects: usize, warnings: Vec<String> }
struct RepairOutcome { source: SourceMeta, report: RepairReport }

struct OperationReport {
  inputBytes: u64, outputBytes: u64, reductionPercent: f64,
  imageCount: usize, outputPath: String, warnings: Vec<String>
}

struct SplitExportReport { files: Vec<OperationReport> }

struct CompressRule { level: u8 }
struct CompressionStats { imageCount: usize, structureStripped: bool }

// V5 AES-256 only. If ownerPassword is omitted, Rust generates a random 32-byte hex password.
struct ProtectRule { userPassword: String, ownerPassword?: String }

// Top-left normalized coordinates in [0.0, 1.0] relative to unrotated source /MediaBox
struct MediaBoxRect { x: f64, y: f64, width: f64, height: f64 }

// Top-left normalized coordinates in [0.0, 1.0] relative to post-rotation, post-crop visible page box
struct VisibleBoxRect { x: f64, y: f64, width: f64, height: f64 }

struct AssetManifestEntry {
  assetId: String, byteOffset: usize, byteLength: usize, format: "jpeg" | "png"
}

struct OverlayPlacement {
  assetId: String, visibleRect: VisibleBoxRect, opacity: f32
}

struct ExportPagePlan {
  sourceId: String,
  sourcePageIndex: u32, // 1-based page index in source PDF
  rotationDelta: u16,
  cropBox?: MediaBoxRect,
  flattenedAssetId?: String, // Set when page has >= 1 redaction
  overlays: Vec<OverlayPlacement>
}

struct ExportPlan {
  pages: Vec<ExportPagePlan>,
  assets: Vec<AssetManifestEntry>,
  compression?: CompressRule,
  protect?: ProtectRule,
  hasSessionEdits: bool
}

struct ExportSplitRequest {
  plans: Vec<ExportPlan>,
  assets: Vec<AssetManifestEntry>,
  outputDir: String,
  baseName: String
}
```

Command signatures:
*   `doc_open(path: String, replaceSourceId?: String) -> Result<OpenStatus, CoreError>`
*   `doc_unlock(path: String, password: String, replaceSourceId?: String) -> Result<SourceMeta, CoreError>`
*   `doc_repair(path: String, replaceSourceId?: String) -> Result<RepairOutcome, CoreError>`
*   `doc_get_bytes(sourceId: String) -> Result<tauri::ipc::Response, CoreError>`
*   `doc_close(sourceId: String) -> Result<(), CoreError>`
*   `export_pdf(request: tauri::ipc::Request<'_>) -> Result<OperationReport, CoreError>`
*   `export_split_pdfs(request: tauri::ipc::Request<'_>) -> Result<SplitExportReport, CoreError>`
*   `write_jpg_page(request: tauri::ipc::Request<'_>) -> Result<String, CoreError>`

#### TypeScript-Only Session Types (`src/types/index.ts`)

```text
type PageNumberPosition =
  "top-left" | "top-center" | "top-right" |
  "bottom-left" | "bottom-center" | "bottom-right"

struct WatermarkRule {
  kind: "text" | "image", text?: string, imageDataUrl?: string,
  opacity: number,   // default 0.25
  angleDeg: number,  // default -45
  scale: number      // default 0.5
}

struct PageNumberRule {
  template: string,           // default "{page} / {total}"
  position: PageNumberPosition, // default "bottom-center"
  startNumber: number,        // default 1
  fontSizePt: number,         // default 12
  marginPt: number,           // default 24
  pageRange: string           // default "" (all pages)
}

struct RedactionItem { id: string, rect: MediaBoxRect }
struct SignatureAsset { assetId: string, label: string, pngDataUrl: string }
struct SignaturePlacement { id: string, assetId: string, rect: MediaBoxRect }

struct SessionPage {
  pageId: string, sourceId: string, sourcePageIndex: number,
  rotation: 0 | 90 | 180 | 270,
  cropBox?: MediaBoxRect,
  redactions: RedactionItem[],
  signatures: SignaturePlacement[],
  selected: boolean,
  isSplitBreak: boolean
}

struct ViewerUndoSnapshot {
  pageId: string,
  redactions: RedactionItem[],
  cropBox?: MediaBoxRect,
  signatures: SignaturePlacement[]
}

struct DocumentSession {
  sources: Record<string, SourceMeta>,
  pages: SessionPage[],
  activePageId?: string,
  watermark?: WatermarkRule,
  pageNumbers?: PageNumberRule,
  protect?: ProtectRule,
  compression?: CompressRule,
  dirty: boolean,
  hasSavedChangesSinceLoad: boolean
}
```

---

### Phased Implementation Plan (4 Implementation Waves)

#### Wave 1: Shared Session, Binary IPC, Export Pipeline, Core Fixes, `Extract Pages`, and `Drag and drop open`

1.  `Cargo.toml` (Modify): Add release size optimization profile (`opt-level = "s"`, `lto = "thin"`, `strip = true`, `codegen-units = 1`).
2.  `crates/monapdfsa-core/Cargo.toml` (Modify): Add `getrandom = "0.4"` and `tempfile = "3"`.
3.  `src-tauri/Cargo.toml` (Modify): Update `rust-version = "1.88"`. Remove unused direct `base64` and `lopdf` dependencies after `commands.rs` routes through `monapdfsa-core`.
4.  `.gitignore` (Modify): Remove `Cargo.lock` so release builds track locked dependencies.
5.  `Cargo.lock` (Create): Generate and commit workspace lockfile after dependency updates.
6.  `package.json` (Modify): Update `"test"` to `"node --experimental-strip-types --test tests/monapdfsa.test.mjs"` and add `"test:rust": "cargo test --workspace"`. Keep `"build"` running `"npm test && tsc && vite build"`.
7.  `.github/workflows/ci.yml` (Modify): In `test` job, run `npm run build`, `cargo test --workspace`, and `cargo clippy --workspace --all-targets -- -D warnings`. In `build-artifacts` job, add a cross-platform `node -e` size check failing if zero installers match or any installer exceeds `52428800` bytes.
8.  `.github/workflows/release.yml` (Modify): Sync `test` job with `ci.yml`. Split build and installer size verification (`52428800` bytes cap) from the publish step so oversized artifacts never publish.
9.  `crates/monapdfsa-core/src/pdf/mod.rs` (Modify): Expose `pipeline`. Remove the `split::split_pdf` test block.
10. `crates/monapdfsa-core/src/pdf/split.rs` (Delete): Remove obsolete file replaced by `export_split_pdfs` and `pageRanges.ts`.
11. `crates/monapdfsa-core/src/pdf/image_import.rs` (Modify): Extract one shared Image XObject encoder (JPEG `DCTDecode`, RGB `FlateDecode`, RGBA + `/SMask`, and `zlib_compress`). Fix PNG alpha-channel loss, enforce a 256 MiB pre-read `fs::metadata` cap, and reject `.webp`/`.bmp`.
12. `crates/monapdfsa-core/src/pdf/merge.rs` (Modify): Add `materialize_inherited_page_attrs`, `assemble_pages_from_sources` (fixing duplicate-page ID collisions and copy-on-write cloning shared `/Resources` and `/XObject` dicts), and `apply_crop_box` (clamping inside non-zero `/MediaBox` with `cx1 > cx0 && cy1 > cy0` guard and deleting `/TrimBox`, `/BleedBox`, `/ArtBox`). Reject `.webp`/`.bmp`.
13. `crates/monapdfsa-core/src/pdf/redact.rs` (Modify): Add `apply_pipeline_redactions` drawing flattened JPEGs across `page.view` (keeping `/MediaBox` origin and `/Rotate`), stripping all `/Annots`, `/Thumb`, `/PieceInfo`, page-linked `/AcroForm` fields, `/StructTreeRoot`, and `/MarkInfo`, and calling `doc.prune_objects()`. Expose `pub(crate)` `resolve_page_resources` and `add_xobjects_to_page_resources` (fixing indirect `/XObject` overwrite bugs and adding `/ExtGState` merging). Reuse the shared Image XObject encoder.
14. `crates/monapdfsa-core/src/bin/redact_cli.rs` (Modify): Update CLI binary to call the unified redaction pipeline.
15. `crates/monapdfsa-core/src/pdf/compress.rs` (Modify): Expose `pub(crate) strip_logical_structure(doc)` and add `compress_document_in_place(doc, &CompressRule) -> Result<CompressionStats, CoreError>`. Skip `/SMask` streams and keep original stream bytes on image growth. Keep `CompressionOptions` for `mod.rs` tests.
16. `crates/monapdfsa-core/src/pdf/pipeline.rs` (Create): Define Rust IPC types, `write_atomic` (`tempfile::NamedTempFile::new_in` + `sync_all()` + `persist()`), and `execute_export_plan`.
17. `src-tauri/src/session.rs` (Create): Define `SessionStore` using `AtomicU64` IDs, `Arc<Vec<u8>>`, 256 MiB cap, swap-aware `insert_replacing`, and idempotent `remove`/`clear`.
18. `src-tauri/src/commands.rs` (Modify): Implement `doc_open`, `doc_get_bytes`, `doc_close`, framed binary `export_pdf`, and framed binary `export_split_pdfs` (reusing `next_split_output_path`). Remove legacy save/read commands after frontend migration.
19. `src-tauri/src/lib.rs` (Modify): Manage `Mutex<SessionStore>`, keep `tauri-plugin-log` debug-only, and register Wave 1 commands.
20. `src/types/index.ts` (Modify): Define all TypeScript types matching Rust schemas and `DocumentSession` contracts.
21. `src/utils/coordMath.ts` (Create): Implement viewport-to-`MediaBoxRect` normalization and `SignaturePlacement`-to-`VisibleBoxRect` projection across all four rotations and non-zero `/MediaBox` origins.
22. `src/utils/pageCompositor.ts` (Create): Implement `composeSessionPageToCanvas` applying `rotation -> redactions -> crop -> overlays`.
23. `src/utils/exportPlanBuilder.ts` (Create): Pack `ExportPlan` JSON header and raw asset buffers into one framed `Uint8Array` payload.
24. `src/utils/pdfRenderer.ts` (Modify): Use `Map<SourceId, PdfDocManager>`, reuse `loadFromUint8Array` without `bytes.slice()`, expose `viewport` from `renderPage`, implement `renderFlattenedRedactedPage` in `page.view` space at `rotation = 0`, align Organizer thumbnail rotation `(page.rotate + rotation) % 360`, and remove `generateThumbnailsBatch`.
25. `src/utils/techStack.ts` (Modify): Export async `getAppVersion()` reading `@tauri-apps/api/app` `getVersion()` with fallback, and drop hardcoded dependency patch numbers.
26. `src/hooks/useDocumentSession.ts` (Create): Implement shared `DocumentSession`, `Viewer` canvas-only Undo (max 50 snapshots), `Organizer` delete confirmation, and `doc_close` cleanup for unreferenced sources.
27. `src/components/Modal.tsx` (Create): Shared accessible modal wrapper with backdrop, close button, and `Escape` key handler.
28. `src/App.tsx` (Modify): Lift `useDocumentSession` and `PdfDocManagerMap`, attach one root `onDragDropEvent` listener, gate single-key shortcuts and `Cmd/Ctrl+Z` on open modals and editable focus targets, and remove duplicated flattening loops.
29. `src/components/Toolbar.tsx` (Modify): Wire session actions (`Save`, `Save As`, `Undo`, `Redo`) to `useDocumentSession`.
30. `src/components/PdfViewer.tsx` (Modify): Render from `PdfDocManagerMap`, pass `viewport` to overlays, and display `/Sig` invalidation warning banners.
31. `src/components/RedactionOverlay.tsx` (Modify): Convert screen coordinates through `coordMath.ts` on draw, move, and resize.
32. `src/components/RedactionSidebar.tsx` (Delete): Remove legacy sidebar replaced by `EditInspectorSidebar.tsx`.
33. `src/components/EditInspectorSidebar.tsx` (Create): List page redactions, crop box, visual signatures, document rules, and pending-changes count.
34. `src/components/PageManagerTab.tsx` (Modify): Bind to `useDocumentSession`, remove local `pages` and `fileCacheRef`, add per-card checkboxes, `Select All / Clear`, `isSplitBreak` toggles, `Extract Selected`, and accept `.pdf`, `.png`, `.jpg`, `.jpeg` only.
35. `src/components/CompressModal.tsx` (Modify): Migrate from `cmd_compress_pdf` to `exportPlanBuilder` + `export_pdf` and display `OperationReport`.
36. `src/components/AboutTab.tsx` (Modify): Load runtime version with `getAppVersion()` via `useEffect`.

*   **Wave 1 Checkpoint**: `npm run build && cargo test --workspace && cargo clippy --workspace --all-targets -- -D warnings`.

#### Wave 2: Security and Recovery Gates (`Unlock PDF`, `Protect PDF`, `Repair PDF`)

37. `crates/monapdfsa-core/src/pdf/mod.rs` (Modify): Expose `crypto` and `repair`.
38. `crates/monapdfsa-core/src/pdf/crypto.rs` (Create): Implement `inspect_pdf_bytes` (parsing `/Encrypt` dict, checking empty-password decryption, and scanning `/AcroForm` and `/Annots` for `/Sig`), `load_decrypted_bytes` (128 MiB cap), `ensure_trailer_id`, and `encrypt_document` (V5 AES-256 only, `doc.version = "2.0"`, 32-byte `getrandom` key, random 32-byte hex owner password when omitted).
39. `crates/monapdfsa-core/src/pdf/repair.rs` (Create): Implement `repair_pdf_bytes` (256 MiB cap, fail closed on damaged encrypted PDFs, scan `%PDF-` / strip leading garbage or prepend `%PDF-1.7\n` with xref-less scan, trim after last `%%EOF`, 128 MiB lenient load, deterministic `skippedObjects` delta, prune/renumber, strict re-parse validation).
40. `crates/monapdfsa-core/src/pdf/pipeline.rs` (Modify): Wire Stage 7 (`Protect`) and serialize encrypted outputs with `doc.save_to(&mut buffer)` vs unencrypted outputs with `doc.save_modern(&mut buffer)`.
41. `src-tauri/src/commands.rs` (Modify): Wire `crypto::inspect_pdf_bytes` into `doc_open` (auto-unlocking empty-password owner locks) and add `doc_unlock` and `doc_repair` on `spawn_blocking`.
42. `src-tauri/src/lib.rs` (Modify): Register `doc_unlock` and `doc_repair` commands.
43. `src/App.tsx` (Modify): Mount `UnlockModal` (with reusable callback contract for session open and `CompareModal`), `RepairReportModal`, and `ProtectModal`.
44. `src/components/Toolbar.tsx` (Modify): Add the `Tools` popover menu and delete the commented `PDF 열기` JSX block.
45. `src/components/UnlockModal.tsx` (Create): Password prompt with show/hide toggle and notice that the app cannot recover forgotten passwords.
46. `src/components/RepairReportModal.tsx` (Create): Display `RepairReport` (`recoveredPages`, `skippedObjects`, `warnings`).
47. `src/components/ProtectModal.tsx` (Create): V5 AES-256 password input with confirmation, show/hide toggle, optional owner password, and warning that forgotten passwords cannot be bypassed.

*   **Wave 2 Checkpoint**: `npm run build && cargo test --workspace && cargo clippy --workspace --all-targets -- -D warnings`.

#### Wave 3: Page Geometry and Visual Overlays (`Crop PDF`, `Add Watermark`, `Add Page Numbers`, `Visual Signature`)

48. `crates/monapdfsa-core/src/pdf/mod.rs` (Modify): Expose `overlay`.
49. `crates/monapdfsa-core/src/pdf/overlay.rs` (Create): Reuse shared Image XObject encoder, deduplicate `ObjectId` across pages, normalize `/Contents` arrays and balance `q`/`Q` stack depth, emit `q /GsN gs <cm> /OvlN Do Q` (applying opacity once in `/ExtGState`), and map `VisibleBoxRect` across all four `/Rotate` orientations.
50. `crates/monapdfsa-core/src/pdf/pipeline.rs` (Modify): Wire Stages 3 (`Crop`) and 4 (`Overlay`).
51. `src/utils/overlayRenderer.ts` (Create): Render tightly cropped transparent RGBA PNGs at `1.0` opacity (300 DPI centered watermark with baked angle and proportional scaling; 300 DPI visual signature; 150 DPI page numbers).
52. `src/utils/pageRanges.ts` (Create): Implement 1-based comma-separated page and ascending `start-end` range parser (used by `Page Numbers` and Wave 4 `PDF to JPG`), rejecting reversed or out-of-bounds ranges.
53. `src/utils/pageCompositor.ts` (Modify): Composite crop mask, watermark, page numbers, and visual signatures.
54. `src/utils/exportPlanBuilder.ts` (Modify): Project `SignaturePlacement` with `coordMath.ts`, rasterize unique overlays, and pack assets into the framed payload.
55. `src/App.tsx` (Modify): Mount `WatermarkModal`, `PageNumbersModal`, and `SignatureModal`.
56. `src/components/Toolbar.tsx` (Modify): Add `Crop` and `Sign` mode buttons.
57. `src/components/PdfViewer.tsx` (Modify): Render `CropOverlay` and `SignatureOverlay` conditionally by active pointer mode.
58. `src/components/CropOverlay.tsx` (Create): Interactive single-box crop overlay displaying a dimmed margin mask over the uncropped page.
59. `src/components/SignatureOverlay.tsx` (Create): Interactive aspect-locked signature placement overlay.
60. `src/components/EditInspectorSidebar.tsx` (Modify): Show non-destructive crop notice and active rule summaries.
61. `src/components/WatermarkModal.tsx` (Create): Configure centered text or image watermark, opacity, angle, and scale.
62. `src/components/PageNumbersModal.tsx` (Create): Configure template (`{page}`, `{total}` per output document), 6-position grid, start number, font size, margin, and page range.
63. `src/components/SignatureModal.tsx` (Create): Draw on Canvas, type Unicode text, or upload PNG stamp; display non-cryptographic visual signature notice.

*   **Wave 3 Checkpoint**: `npm run build && cargo test --workspace && cargo clippy --workspace --all-targets -- -D warnings`.

#### Wave 4: Read-Only Tools, Tests, and Documentation (`PDF to JPG`, `Compare PDF`, `README.md`)

64. `src-tauri/src/commands.rs` (Modify): Add `write_jpg_page` binary IPC command writing numbered `.jpg` files with `OpenOptions::create_new(true)` (`<stem>_page_001.jpg`, incrementing `<stem>_page_001_1.jpg` on collision).
65. `src-tauri/src/lib.rs` (Modify): Register `write_jpg_page`.
66. `src/utils/pdfRenderer.ts` (Modify): Add `renderPageToJpegBytes` (single recycled canvas, 4096 px max side, `page.cleanup()`) and `renderPageToImageData` (`1.5x` scale, 4096 px max side).
67. `src/App.tsx` (Modify): Mount `ExportJpgModal` and `CompareModal`.
68. `src/components/Toolbar.tsx` (Modify): Wire `PDF to JPG` and `Compare PDF` actions in `Tools` menu.
69. `src/components/PageManagerTab.tsx` (Modify): Add `Export JPG` trigger button.
70. `src/components/ExportJpgModal.tsx` (Create): Select page range, DPI (`72 | 150 | 300`), JPEG quality (`60%–95%`, default `85%`), pending-edits toggle, and output folder; stream JPEGs to `write_jpg_page` with progress and cancel.
71. `src/components/CompareModal.tsx` (Create): Load File B (and optional File A) with `doc_open` + reusable `UnlockModal` callback, compute visual pixel diff (`max(|dR|, |dG|, |dB|) > 24`, red diff highlight, top-left white common canvas, `+1 / -1` page-offset controls), show loaded-vs-saved source notice when needed, and call `doc_close` on close.
72. `crates/monapdfsa-core/tests/pipeline_integration.rs` (Create): Test redacted text, `/Annots`, `/Thumb`, `/PieceInfo`, and page-linked `/AcroForm` absence; `/SMask` preservation; V5 AES-256 encrypt/decrypt and wrong-password rejection; empty-password auto-unlock and `UnsupportedEncryption`; `Repair PDF` recovery, 128 MiB cap, and `UnrecoverablePdf`; inherited attrs, duplicate-page and shared-`/Resources` isolation; overlay `ObjectId` dedup; `NamedTempFile::persist` atomic overwrite and error cleanup.
73. `src-tauri/tests/session_tests.rs` (Create): Test `SessionStore` 256 MiB cap, `replaceSourceId` swap-aware quota, `SourceNotFound`, `doc_close` idempotency, and `write_jpg_page` collision-safe naming.
74. `tests/monapdfsa.test.mjs` (Modify): Import TypeScript modules directly via Node 22 `--experimental-strip-types` to test `pageRanges.ts`, `coordMath.ts` (all 4 rotations, non-zero `/MediaBox`, `/CropBox`, signature projection), and `exportPlanBuilder.ts` framed payload packing.
75. `README.md` (Modify): Update roadmap checklist after implementation, remove stale `generateThumbnailsBatch` note, and document security limits for visual signing, non-destructive cropping, unlock, and repair.

---

### Verification Plan

*   **Compilation/Build**:
    *   `npm run build` (`node --experimental-strip-types --test tests/monapdfsa.test.mjs && tsc && vite build`).
    *   `cargo check --workspace --all-targets`.
    *   `cargo tauri build` (CI enforces every installer artifact < `52428800` bytes / 50 MiB).
*   **Unit & Integration Tests**:
    *   `npm test` (`node --experimental-strip-types --test tests/monapdfsa.test.mjs`).
    *   `cargo test --workspace` (`monapdfsa-core` unit tests, `pipeline_integration.rs`, and `src-tauri` `session_tests.rs`).
*   **Static Analysis & Linting**:
    *   `cargo clippy --workspace --all-targets -- -D warnings`.
*   **Manual UI Verification**:
    *   Author verifies CUJ 1 through CUJ 5 on at least one desktop OS (Windows, macOS, or Linux): drag-and-drop, Unlock, Repair, combined Redact + Crop + Korean Watermark + Page Numbers + Visual Signature + Protect, Extract Selected, PDF to JPG with cancel, and visual Compare PDF.

---

### Revision History

*   **Pass 1 Revision**: Consolidated 11-feature architecture into 4 implementation waves, added pure-logic test plan, and added `isSplitBreak` and `OpenStatus` contracts.
*   **Pass 2 Revision**: Applied all Pass-2 review fixes (`P2-B1`–`P2-B10`, `P2-M1`–`P2-M10`, `P2-N1`–`P2-N3`) and Stage 8 simplifications (stateless framed binary export, `NamedTempFile::persist`, Rust `write_jpg_page`, visual-only `Compare PDF`, V5 AES-256-only `Protect PDF`, single-watermark v1, and Node 22 `--experimental-strip-types` tests).

---

*Drafted with EGM*
