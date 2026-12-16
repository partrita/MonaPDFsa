# MonaPDFsa

[![CI](https://github.com/partrita/MonaPDFsa/actions/workflows/ci.yml/badge.svg)](https://github.com/partrita/MonaPDFsa/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/partrita/MonaPDFsa?display_name=tag)](https://github.com/partrita/MonaPDFsa/releases)

MonaPDFsa is a free desktop PDF editor. You can view PDFs, redact sensitive text, organize pages, and reduce file size.

The app uses Rust, Tauri v2, React, TypeScript, and Tailwind CSS. It runs on Windows, macOS, and Linux.

## Key Features

### PDF Redaction

- **Mosaic, Blackout, and Whiteout**: Draw mask boxes on any page to hide sensitive content.
- **Permanent Text Removal**: Remove PDF text operators and annotations inside each masked area to block copy, search, and OCR.
- **High-DPI Coordinate Support**: Keep mask positions and sizes accurate on Retina and High-DPI displays.
- **Unsaved Edit Preservation**: Keep pending redactions when you run the size optimizer.

### Page Organizer

- **Reorder Pages**: Drag page cards to change the page order.
- **Merge PDFs and Images**: Add multiple PDF, JPG, and PNG files into one document.
- **Rotate and Delete**: Rotate pages by 90° or remove unwanted pages.
- **Split and Save**: Mark split points with the scissors icon, then save numbered PDF files to a chosen folder.

### Size Optimizer and Performance

- **Target Size Compression**: Enter a target size in MB or select a preset (`75%`, `50%`, or `25%`).
- **Fast Thumbnail Loading**: `generateThumbnailsBatch` reuses one document instance to render 100+ page documents without repeated decoding (`~0.69 ms` vs `~1.86 ms` per decode loop).

## Roadmap (iLovePDF Feature Checklist)

This list tracks lightweight iLovePDF features for MonaPDFsa. Heavy conversions (Office, HTML, OCR) are excluded to keep the app small.

### Organize PDF

- [x] **Merge PDF**: Combine multiple PDF files into one document.
- [x] **Split PDF**: Split one PDF into multiple files.
- [x] **Remove Pages**: Delete selected pages from a PDF.
- [x] **Organize Pages**: Reorder pages with drag and drop.
- [ ] **Extract Pages**: Save selected pages as a new PDF.

### Optimize PDF

- [x] **Compress PDF**: Reduce PDF file size by target MB or percentage.
- [ ] **Repair PDF**: Fix damaged PDF files and recover data.

### Convert

- [x] **JPG/PNG to PDF**: Add JPG and PNG images into a PDF document.
- [ ] **PDF to JPG**: Export PDF pages as JPG images.

### Edit PDF

- [x] **Rotate PDF**: Rotate pages by 90°.
- [ ] **Add Page Numbers**: Insert page numbers into a PDF.
- [ ] **Add Watermark**: Place text or image watermarks on pages.
- [ ] **Crop PDF**: Trim page margins or selected areas.

### PDF Security

- [x] **Redact PDF**: Remove sensitive text and apply mosaic, blackout, or whiteout masks.
- [ ] **Unlock PDF**: Remove password protection from a PDF.
- [ ] **Protect PDF**: Add a password and encrypt a PDF.
- [ ] **Sign PDF**: Add electronic signatures to a PDF.
- [ ] **Compare PDF**: Show differences between two PDF files.

## Screenshots

### 1. Mosaic Redaction

<img src="screenshot/pdf_masaic.png" alt="Mosaic redaction" width="800">

Drag on the page to apply pixel blocks. Use the toolbar to select move, mosaic, blackout, or whiteout.

### 2. Blackout Redaction

<img src="screenshot/pdf_censors.png" alt="Blackout redaction" width="800">

Blackout boxes hide text. The right panel lists each mask with its page, type, and size.

### 3. Page Manager

<img src="screenshot/pdf_manager.png" alt="Page manager" width="800">

Drag cards to reorder pages. Use card controls to rotate, split, or delete pages, then save one merged PDF or multiple split PDFs.

### 4. Size Optimizer

<img src="screenshot/pdf_compressed.png" alt="Size optimizer" width="800">

Enter a target size in MB or choose a preset (`75%`, `50%`, `25%`), then save the compressed file.

## macOS Installation Note

Unnotarized macOS builds trigger Gatekeeper with this warning:

> “MonaPDFsa” is damaged and can’t be opened. You should move it to the Trash.

Run one of these commands in Terminal to clear the quarantine attribute:

```bash
# Clear quarantine on the installed app
xattr -cr /Applications/MonaPDFsa.app

# Or clear quarantine on the downloaded DMG file
xattr -d com.apple.quarantine MonaPDFsa.dmg
```

## Repository Structure

```text
.
├── crates/monapdfsa-core/   # Core Rust PDF engine (redact, merge, split, compress) and CLI tools
├── src-tauri/               # Tauri v2 desktop shell, commands, and platform config
├── src/                     # React + TypeScript frontend (components, types, utils)
├── tests/                   # Node.js unit tests and thumbnail benchmark script
├── examples/                # Sample PDF document for local testing
├── public/                  # Static assets, icons, and PDF.js cmaps
└── screenshot/              # README screenshots
```

## Local Tests and Build

### Run Tests

```bash
# Frontend and logic unit tests
npm test

# Rust core engine tests
npm run test:rust
# Or run all workspace tests
cargo test --workspace
```

### Build Frontend

```bash
# Type-check and build with Vite
npm run build
```

### Run Local Utilities and Benchmarks

```bash
# Thumbnail generation benchmark
node tests/benchmark_thumbnails.mjs

# Sample redaction CLI test
npm run redact:example

# Generate sample PDF document
npm run sample:generate
```

### Run and Package Desktop App

```bash
# Start Tauri development mode
cargo tauri dev

# Build native installer for your platform
cargo tauri build
```

## CI and Release Workflows

- **CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml))**: Runs on `push` and `pull_request` to `main`. Executes Node.js and Rust tests, then builds Windows, macOS, and Linux artifacts without publishing a release.
- **Release ([`.github/workflows/release.yml`](.github/workflows/release.yml))**: Runs when you push a `v*` tag. Executes tests and publishes Windows (`.exe`/`.msi`), macOS (`.dmg`), and Linux (`.deb`/`.AppImage`) installers to GitHub Releases.

```bash
git tag v0.1.0
git push origin v0.1.0
```
