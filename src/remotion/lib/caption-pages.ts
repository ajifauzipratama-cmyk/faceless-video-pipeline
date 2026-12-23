import type { Caption } from "@remotion/captions";

export type CaptionPage = {
  captions: Caption[];
  startMs: number;
  endMs: number;
};

type PaginateOptions = {
  target?: number;
  min?: number;
  max?: number;
};

export function paginateCaptions(
  captions: Caption[],
  options: PaginateOptions = {},
): CaptionPage[] {
  if (captions.length === 0) {
    return [];
  }

  const target = options.target ?? 4;
  const max = options.max ?? 5;
  const total = captions.length;

  let pageCount = Math.max(1, Math.round(total / target));
  while (Math.ceil(total / pageCount) > max) {
    pageCount += 1;
  }

  const baseSize = Math.floor(total / pageCount);
  const remainder = total % pageCount;

  const chunks: Caption[][] = [];
  let offset = 0;
  for (let i = 0; i < pageCount; i += 1) {
    const size = baseSize + (i < remainder ? 1 : 0);
    chunks.push(captions.slice(offset, offset + size));
    offset += size;
  }

  return chunks.map((chunk, idx) => {
    const nextChunk = chunks[idx + 1];
    return {
      captions: chunk,
      startMs: chunk[0].startMs,
      endMs: nextChunk ? nextChunk[0].startMs : Number.POSITIVE_INFINITY,
    };
  });
}
