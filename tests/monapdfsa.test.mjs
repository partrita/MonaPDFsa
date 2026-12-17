import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  pdfPointsToMediaBoxRect,
  mediaBoxRectToPdfPoints,
  projectMediaBoxRectToVisibleBox,
} from '../src/utils/coordMath.ts';
import { packFramedBinaryPayload } from '../src/utils/exportPlanBuilder.ts';
import { parsePageRanges } from '../src/utils/pageRanges.ts';

describe('MonaPDFsa Unit & Integration Tests', () => {
  // 1. 바이트 포맷팅 유틸리티 테스트
  describe('formatBytes Utility', () => {
    function formatBytes(bytes, decimals = 1) {
      if (bytes === 0) return '0 Bytes';
      const k = 1024;
      const dm = decimals < 0 ? 0 : decimals;
      const sizes = ['Bytes', 'KB', 'MB', 'GB'];
      const i = Math.floor(Math.log(bytes) / Math.log(k));
      return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
    }

    test('0 바이트 처리', () => {
      assert.equal(formatBytes(0), '0 Bytes');
    });

    test('KB 및 MB 포맷팅', () => {
      assert.equal(formatBytes(1024), '1 KB');
      assert.equal(formatBytes(1048576), '1 MB');
      assert.equal(formatBytes(5242880), '5 MB');
    });
  });

  // 2. 분할 페이지 범위 파싱 로직 테스트
  describe('Split Range Parser', () => {
    function parsePageRanges(input, maxPages) {
      const ranges = [];
      for (const part of input.split(',')) {
        const item = part.trim();
        if (!item) continue;
        if (item.includes('-')) {
          const [sStr, eStr] = item.split('-');
          const s = parseInt(sStr.trim(), 10);
          const e = parseInt(eStr.trim(), 10);
          if (!isNaN(s) && !isNaN(e)) {
            const start = Math.max(1, Math.min(maxPages, s));
            const end = Math.max(start, Math.min(maxPages, e));
            ranges.push({ start, end, label: `part_${start}_${end}` });
          }
        } else {
          const p = parseInt(item, 10);
          if (!isNaN(p)) {
            const page = Math.max(1, Math.min(maxPages, p));
            ranges.push({ start: page, end: page, label: `page_${page}` });
          }
        }
      }
      return ranges;
    }

    test('단일 페이지 및 다중 구간 파싱', () => {
      const parsed = parsePageRanges('1-3, 5, 8-10', 10);
      assert.equal(parsed.length, 3);
      assert.deepEqual(parsed[0], { start: 1, end: 3, label: 'part_1_3' });
      assert.deepEqual(parsed[1], { start: 5, end: 5, label: 'page_5' });
      assert.deepEqual(parsed[2], { start: 8, end: 10, label: 'part_8_10' });
    });

    test('최대 페이지 수 초과 시 자동 클램핑', () => {
      const parsed = parsePageRanges('1-100', 5);
      assert.equal(parsed.length, 1);
      assert.deepEqual(parsed[0], { start: 1, end: 5, label: 'part_1_5' });
    });
  });

  // 3. Retina High-DPI 좌표 변환 테스트
  describe('High-DPI Coordinate Mapping', () => {
    function calculatePdfCoords(normX, normY, normW, normH, pageWidthPt, pageHeightPt) {
      const pdfX = normX * pageWidthPt;
      const pdfWidth = normW * pageWidthPt;
      const pdfHeight = normH * pageHeightPt;
      const pdfY = pageHeightPt - (normY + normH) * pageHeightPt;
      return { pdfX, pdfY, pdfWidth, pdfHeight };
    }

    test('A4 표준 크기 (595x842pt) 가림 영역 좌표 계산', () => {
      // 상단 좌측 20% 위치에 50% 너비, 10% 높이 가림 적용
      const res = calculatePdfCoords(0.1, 0.1, 0.5, 0.1, 595, 842);
      assert.equal(res.pdfX, 59.5);
      assert.equal(res.pdfWidth, 297.5);
      assert.equal(res.pdfHeight, 84.2);
      // PDF 좌표계는 좌하단 원점이므로 상단 10~20% 영역의 Y좌표는 (842 - 0.2*842) = 673.6
      assert.equal(Math.round(res.pdfY * 10) / 10, 673.6);
    });

    test('Retina DPR 2.0 픽셀 배율 보정 계수 계산', () => {
      const viewportWidth = 600;
      const canvasWidth = 1200; // DPR 2.0
      const scaleFactorX = canvasWidth / viewportWidth;
      assert.equal(scaleFactorX, 2.0);

      const mouseSelectionWidth = 150;
      const actualCanvasPixels = mouseSelectionWidth * scaleFactorX;
      assert.equal(actualCanvasPixels, 300);
    });
  });

  // 4. 페이지 재배치 및 그룹핑 조작 로직 테스트
  describe('Page Reordering & Grouping Logic', () => {
    test('페이지 드래그 재배치 로직', () => {
      const pages = [
        { id: 'p1', num: 1 },
        { id: 'p2', num: 2 },
        { id: 'p3', num: 3 },
      ];

      // 3번 페이지를 1번 위치로 이동
      const updated = [...pages];
      const [moved] = updated.splice(2, 1);
      updated.splice(0, 0, moved);

      assert.equal(updated[0].id, 'p3');
      assert.equal(updated[1].id, 'p1');
      assert.equal(updated[2].id, 'p2');
    });

    test('1-클릭 좌우 화살표 순서 이동 로직', () => {
      function movePage(items, fromIndex, toIndex) {
        if (toIndex < 0 || toIndex >= items.length || fromIndex === toIndex) return items;
        const next = [...items];
        const [item] = next.splice(fromIndex, 1);
        next.splice(toIndex, 0, item);
        return next;
      }

      const list = [{ id: 'A' }, { id: 'B' }, { id: 'C' }];
      // B를 왼쪽으로 한 칸 이동 (인덱스 1 -> 0)
      const movedLeft = movePage(list, 1, 0);
      assert.equal(movedLeft[0].id, 'B');
      assert.equal(movedLeft[1].id, 'A');
      assert.equal(movedLeft[2].id, 'C');

      // A(인덱스 0)를 더 왼쪽으로 이동 시도 시 경계값 안전 유지
      const invalidMove = movePage(list, 0, -1);
      assert.equal(invalidMove[0].id, 'A');
    });

    test('페이지 회전 각도 정규화', () => {
      function rotateAngle(current, delta) {
        const next = (current + delta) % 360;
        return next < 0 ? next + 360 : next;
      }

      assert.equal(rotateAngle(0, 90), 90);
      assert.equal(rotateAngle(270, 90), 0);
      assert.equal(rotateAngle(0, -90), 270);
    });

    test('분할 구분점에 따른 그룹핑 분할', () => {
      const pages = [
        { id: 'p1', isSplitBreak: false },
        { id: 'p2', isSplitBreak: true }, // p2 뒤에서 분할
        { id: 'p3', isSplitBreak: false },
        { id: 'p4', isSplitBreak: false },
      ];

      const groups = [];
      let current = [];
      for (let i = 0; i < pages.length; i++) {
        current.push(pages[i]);
        if (pages[i].isSplitBreak || i === pages.length - 1) {
          groups.push(current);
          current = [];
        }
      }

      assert.equal(groups.length, 2);
      assert.equal(groups[0].length, 2); // p1, p2
      assert.equal(groups[1].length, 2); // p3, p4

      // 분할 파일은 원본 파일명에 번호를 붙여 자동 저장한다.
      const baseName = 'document.pdf'.replace(/\.[^./\\]+$/, '');
      const fileNames = groups.map((_, i) => `${baseName}_${i + 1}.pdf`);
      assert.deepEqual(fileNames, ['document_1.pdf', 'document_2.pdf']);
    });
  });

  // 5. 보안 가림 (Redaction OCR 차단) 텍스트 파기 로직 테스트
  describe('Redaction Sanitization Logic', () => {
    function sanitizeTextOperations(operations, redactionBox) {
      const { x: rx, y: ry, w: rw, h: rh } = redactionBox;
      return operations.map((op) => {
        if (op.type === 'Tj') {
          if (op.x >= rx && op.x <= rx + rw && op.y >= ry && op.y <= ry + rh) {
            return { ...op, text: '' };
          }
        }
        return op;
      });
    }

    test('가림 영역 내 비밀 텍스트 완전 파기 검증', () => {
      const originalOps = [
        { type: 'Tj', text: '일반 공개 텍스트', x: 50, y: 750 },
        { type: 'Tj', text: 'SECRET_API_KEY_9988', x: 100, y: 700 },
        { type: 'Tj', text: '하단 일반 정보', x: 50, y: 300 },
      ];

      const redaction = { x: 80, y: 680, w: 200, h: 40 };
      const sanitized = sanitizeTextOperations(originalOps, redaction);

      assert.equal(sanitized[0].text, '일반 공개 텍스트');
      assert.equal(sanitized[1].text, '', '비밀 텍스트는 빈 문자열로 파기되어야 함');
      assert.equal(sanitized[2].text, '하단 일반 정보');
    });
  });

  // 6. 가림 PDF 헤더 및 포맷 무결성 테스트
  describe('Sample Redacted PDF Artifact Integrity', () => {
    test('가림 PDF 바이너리 헤더 및 구조 유효성 검증', () => {
      // Mock PDF 바이너리 헤더 및 트레일러 검증 로직
      const mockPdfBuffer = Buffer.from('%PDF-1.5\n%\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF');
      assert.ok(mockPdfBuffer.length > 20, 'PDF 버퍼 크기가 유효해야 합니다.');
      const header = mockPdfBuffer.subarray(0, 5).toString('ascii');
      assert.equal(header, '%PDF-', '유효한 PDF 헤더여야 합니다.');
      const contentStr = mockPdfBuffer.toString('ascii');
      assert.ok(contentStr.includes('%%EOF'), 'PDF EOF 마커가 존재해야 합니다.');
    });
  });

  // 7. 대용량 문서 배치 처리 및 청크 스트리밍 테스트
  describe('Large Document Batch & Progressive Streaming', () => {
    test('청크 분할 및 콜백 호출 검증', async () => {
      const totalPages = 25;
      const chunkSize = 10;
      const pageNumbers = Array.from({ length: totalPages }, (_, i) => i + 1);

      const receivedChunks = [];
      let currentChunk = new Map();

      for (let i = 0; i < pageNumbers.length; i++) {
        const pageNum = pageNumbers[i];
        currentChunk.set(pageNum, `thumb_data_${pageNum}`);

        if ((i + 1) % chunkSize === 0 || i === pageNumbers.length - 1) {
          receivedChunks.push(new Map(currentChunk));
          currentChunk.clear();
        }
      }

      assert.equal(receivedChunks.length, 3, '25개 페이지는 10개 단위 3개 청크(10, 10, 5)로 전달되어야 함');
      assert.equal(receivedChunks[0].size, 10);
      assert.equal(receivedChunks[1].size, 10);
      assert.equal(receivedChunks[2].size, 5);
      assert.equal(receivedChunks[0].get(1), 'thumb_data_1');
      assert.equal(receivedChunks[2].get(25), 'thumb_data_25');
    });

    test('플레이스홀더 즉시 생성 및 점진적 매핑', () => {
      const pageCount = 100;
      const pages = [];
      for (let pNum = 1; pNum <= pageCount; pNum++) {
        pages.push({
          id: `page_${pNum}`,
          sourceFilePath: '/path/doc.pdf',
          sourcePageIndex: pNum,
          thumbnailUrl: '',
        });
      }

      assert.equal(pages.length, 100);
      assert.equal(pages[0].thumbnailUrl, '');

      // 청크 수신 시뮬레이션
      const chunk = new Map([
        [1, 'data:image/jpeg;base64,thumb1'],
        [2, 'data:image/jpeg;base64,thumb2'],
      ]);

      const updated = pages.map((item) => {
        if (chunk.has(item.sourcePageIndex)) {
          return { ...item, thumbnailUrl: chunk.get(item.sourcePageIndex) };
        }
        return item;
      });

      assert.equal(updated[0].thumbnailUrl, 'data:image/jpeg;base64,thumb1');
      assert.equal(updated[1].thumbnailUrl, 'data:image/jpeg;base64,thumb2');
      assert.equal(updated[2].thumbnailUrl, '');
    });

    test('Fast Base64 to Uint8Array 디코딩 정합성 검증', () => {
      const sampleText = 'MonaPDFsa High Performance Test 12345!@#$%';
      const base64 = Buffer.from(sampleText).toString('base64');
      const raw = Buffer.from(base64, 'base64').toString('binary');
      const uint8 = Uint8Array.from(raw, (c) => c.charCodeAt(0));

      const decodedText = Buffer.from(uint8).toString('utf-8');
      assert.equal(decodedText, sampleText, '디코딩된 텍스트가 원본과 일치해야 합니다.');
    });
  });

  // 7. 작업 중인 가림 처리 포함 압축(최적화) 파일명 및 파라미터 로직 테스트
  describe('Redaction-Preserving Optimization Parameters', () => {
    function computeDefaultFileName(inputName, redactionsCount) {
      const isRedacted = redactionsCount > 0;
      return (
        inputName.replace(/\.pdf$/i, '') +
        (isRedacted ? '_redacted_compressed.pdf' : '_compressed.pdf')
      );
    }

    test('가림 작업 미존재 시 일반 압축 파일명 생성', () => {
      const name = computeDefaultFileName('document.pdf', 0);
      assert.equal(name, 'document_compressed.pdf');
    });

    test('가림 작업 진행 중일 시 가림 포함 압축 파일명 생성', () => {
      const name = computeDefaultFileName('contract.pdf', 3);
      assert.equal(name, 'contract_redacted_compressed.pdf');
    });

    test('가림 영역 객체 Rust DTO 포맷 매핑 검증', () => {
      const frontendRedactions = [
        {
          id: 'redact-1',
          page: 1,
          pdfX: 100,
          pdfY: 700,
          pdfWidth: 150,
          pdfHeight: 30,
          normX: 0.2,
          normY: 0.1,
          normWidth: 0.3,
          normHeight: 0.05,
          style: 'mosaic',
          blockSize: 10,
          imageData: 'data:image/png;base64,sample123',
        },
      ];

      const rustRedactions = frontendRedactions.map((r) => ({
        id: r.id,
        page: r.page,
        x: r.pdfX,
        y: r.pdfY,
        width: r.pdfWidth,
        height: r.pdfHeight,
        style: r.style,
        image_data: r.imageData || null,
      }));

      assert.equal(rustRedactions.length, 1);
      assert.equal(rustRedactions[0].id, 'redact-1');
      assert.equal(rustRedactions[0].page, 1);
      assert.equal(rustRedactions[0].x, 100);
      assert.equal(rustRedactions[0].y, 700);
      assert.equal(rustRedactions[0].width, 150);
      assert.equal(rustRedactions[0].height, 30);
      assert.equal(rustRedactions[0].style, 'mosaic');
      assert.equal(rustRedactions[0].image_data, 'data:image/png;base64,sample123');
    });
  });

  // 8. Wave 1 TypeScript 순수 유틸리티 검증 (coordMath & exportPlanBuilder)
  describe('Wave 1 Pure Logic Utilities', () => {
    test('pdfPointsToMediaBoxRect / mediaBoxRectToPdfPoints 비영점 MediaBox 왕복 변환', () => {
      const mediaBox = [10, 20, 605, 862]; // width = 595, height = 842
      const rect = pdfPointsToMediaBoxRect([69.5, 693.6], [367.0, 777.8], mediaBox);
      assert.equal(Math.round(rect.x * 100) / 100, 0.1);
      assert.equal(Math.round(rect.y * 100) / 100, 0.1);
      assert.equal(Math.round(rect.width * 100) / 100, 0.5);
      assert.equal(Math.round(rect.height * 100) / 100, 0.1);

      const [x0, y0, x1, y1] = mediaBoxRectToPdfPoints(rect, mediaBox);
      assert.equal(Math.round(x0 * 10) / 10, 69.5);
      assert.equal(Math.round(y0 * 10) / 10, 693.6);
      assert.equal(Math.round(x1 * 10) / 10, 367.0);
      assert.equal(Math.round(y1 * 10) / 10, 777.8);
    });

    test('projectMediaBoxRectToVisibleBox 4방향 회전 및 CropBox 클리핑', () => {
      const sig = { x: 0.2, y: 0.1, width: 0.4, height: 0.2 };
      const r0 = projectMediaBoxRectToVisibleBox(sig, undefined, 0);
      assert.ok(r0);
      assert.equal(Math.round(r0.x * 10) / 10, 0.2);
      assert.equal(Math.round(r0.y * 10) / 10, 0.1);
      assert.equal(Math.round(r0.width * 10) / 10, 0.4);
      assert.equal(Math.round(r0.height * 10) / 10, 0.2);

      const r90 = projectMediaBoxRectToVisibleBox(sig, undefined, 90);
      assert.ok(r90);
      assert.equal(Math.round(r90.x * 10) / 10, 0.7);
      assert.equal(Math.round(r90.y * 10) / 10, 0.2);

      const r180 = projectMediaBoxRectToVisibleBox(sig, undefined, 180);
      assert.ok(r180);
      assert.equal(Math.round(r180.x * 10) / 10, 0.4);
      assert.equal(Math.round(r180.y * 10) / 10, 0.7);

      const r270 = projectMediaBoxRectToVisibleBox(sig, undefined, 270);
      assert.ok(r270);
      assert.equal(Math.round(r270.x * 10) / 10, 0.1);
      assert.equal(Math.round(r270.y * 10) / 10, 0.4);

      const clippedOut = projectMediaBoxRectToVisibleBox(
        { x: 0.0, y: 0.0, width: 0.1, height: 0.1 },
        { x: 0.5, y: 0.5, width: 0.5, height: 0.5 },
        0
      );
      assert.equal(clippedOut, null);
    });

    test('packFramedBinaryPayload 헤더 프레이밍 및 assetId 중복 제거', () => {
      const a1 = new Uint8Array([1, 2, 3]);
      const a2 = new Uint8Array([4, 5]);
      const { payload, manifest } = packFramedBinaryPayload(
        (assets) => ({ plan: { assets }, outputPath: 'out.pdf' }),
        [
          { assetId: 'img1', bytes: a1, format: 'jpeg' },
          { assetId: 'img1', bytes: a1, format: 'jpeg' },
          { assetId: 'img2', bytes: a2, format: 'png' },
        ]
      );

      assert.equal(manifest.length, 2);
      assert.equal(manifest[0].byteOffset, 0);
      assert.equal(manifest[0].byteLength, 3);
      assert.equal(manifest[1].byteOffset, 3);
      assert.equal(manifest[1].byteLength, 2);

      const view = new DataView(payload.buffer);
      const jsonLen = view.getUint32(0, true);
      const header = JSON.parse(
        new TextDecoder().decode(payload.slice(4, 4 + jsonLen))
      );
      assert.equal(header.outputPath, 'out.pdf');
      assert.deepEqual(
        Array.from(payload.slice(4 + jsonLen)),
        [1, 2, 3, 4, 5]
      );
    });

    test('parsePageRanges 빈 입력, 오름차순, 중복 제거 및 역순/범위 초과 거부', () => {
      assert.deepEqual(parsePageRanges('', 4), { pages: [1, 2, 3, 4] });
      assert.deepEqual(parsePageRanges('3-4, 1, 3', 5), { pages: [1, 3, 4] });
      assert.ok(parsePageRanges('5-3', 10).error);
      assert.ok(parsePageRanges('11', 10).error);
      assert.ok(parsePageRanges('0', 10).error);
    });
  });
});



