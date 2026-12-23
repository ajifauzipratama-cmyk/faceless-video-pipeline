import type { Caption } from "@remotion/captions";

export type CaptionPage = {
  captions: Caption[];
  startMs: number;
  endMs: number;
};

type PaginateOptions = {
  maxWords?: number;
  pauseThresholdMs?: number;
};

const SENTENCE_END_RE = /[.!?]["'”’)\]]*$/;

export function paginateCaptions(
  captions: Caption[],
  options: PaginateOptions = {},
): CaptionPage[] {
  if (captions.length === 0) {
    return [];
  }

  const maxWords = Math.max(1, options.maxWords ?? 4);
  const pauseThresholdMs = options.pauseThresholdMs ?? 300;

  // Step 1: hard split into utterance groups at sentence endings or long pauses
  const groups: Caption[][] = [];
  let currentGroup: Caption[] = [];

  for (let i = 0; i < captions.length; i += 1) {
    const cap = captions[i];
    currentGroup.push(cap);

    const trimmed = cap.text.trim();
    const isSentenceEnd = cap.pageBreakAfter === true || SENTENCE_END_RE.test(trimmed);
    const nextCap = captions[i + 1];
    const isLongPause =
      nextCap !== undefined && nextCap.startMs - cap.endMs > pauseThresholdMs;

    if (isSentenceEnd || isLongPause || !nextCap) {
      groups.push(currentGroup);
      currentGroup = [];
    }
  }

  // Step 2: balanced split within each utterance group (never crossing sentence boundaries)
  const chunks: Caption[][] = [];
  for (const group of groups) {
    const total = group.length;
    const pageCount = Math.ceil(total / maxWords);
    const baseSize = Math.floor(total / pageCount);
    const remainder = total % pageCount;

    let offset = 0;
    for (let p = 0; p < pageCount; p += 1) {
      const size = baseSize + (p < remainder ? 1 : 0);
      chunks.push(group.slice(offset, offset + size));
      offset += size;
    }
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
