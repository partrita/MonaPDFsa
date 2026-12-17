/**
 * Parse 1-based comma-separated page numbers and ascending `start-end` ranges.
 * Empty input means all pages (`1..totalPages`).
 */
export function parsePageRanges(
  input: string,
  totalPages: number
): { pages: number[]; error?: string } {
  if (totalPages <= 0) {
    return { pages: [] };
  }
  const trimmed = input.trim();
  if (!trimmed) {
    return {
      pages: Array.from({ length: totalPages }, (_, i) => i + 1),
    };
  }

  const seen = new Set<number>();
  const parts = trimmed.split(',');
  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (!part) {
      return { pages: [], error: '빈 페이지 범위 항목이 있습니다.' };
    }
    if (part.includes('-')) {
      const segs = part.split('-');
      if (segs.length !== 2) {
        return { pages: [], error: `잘못된 범위 형식입니다: ${part}` };
      }
      const start = Number(segs[0].trim());
      const end = Number(segs[1].trim());
      if (!Number.isInteger(start) || !Number.isInteger(end)) {
        return { pages: [], error: `숫자만 입력하세요: ${part}` };
      }
      if (start < 1 || end > totalPages) {
        return { pages: [], error: `페이지 범위(1-${totalPages})를 벗어났습니다: ${part}` };
      }
      if (start > end) {
        return { pages: [], error: `시작 페이지가 끝 페이지보다 큽니다: ${part}` };
      }
      for (let p = start; p <= end; p++) {
        seen.add(p);
      }
    } else {
      const page = Number(part);
      if (!Number.isInteger(page)) {
        return { pages: [], error: `숫자만 입력하세요: ${part}` };
      }
      if (page < 1 || page > totalPages) {
        return { pages: [], error: `페이지 범위(1-${totalPages})를 벗어났습니다: ${part}` };
      }
      seen.add(page);
    }
  }

  const pages = Array.from(seen).sort((a, b) => a - b);
  return { pages };
}
