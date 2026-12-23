import { ESTIMATED_WORDS_PER_SECOND } from "../config/video";
import type { Manifest, Segment } from "../schema/manifest";

const WORD_TOKEN_RE = /[\p{L}\p{N}]/u;

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) {
    return 0;
  }
  return trimmed.split(/\s+/).filter((token) => WORD_TOKEN_RE.test(token)).length;
}

/**
 * Estimates segment duration in milliseconds from narration word count and pauseAfterMs.
 * Placeholder until real TTS timing arrives via timeline.json in Stage 1B.
 */
export function estimateSegmentMs(segment: Pick<Segment, "narration" | "pauseAfterMs">): number {
  const words = countWords(segment.narration);
  const speechMs = (words / ESTIMATED_WORDS_PER_SECOND) * 1000;
  return Math.round(speechMs + segment.pauseAfterMs);
}

/**
 * Estimates total manifest duration in milliseconds.
 * Placeholder until real TTS timing arrives via timeline.json in Stage 1B.
 */
export function estimateManifestMs(manifest: Pick<Manifest, "segments">): number {
  return manifest.segments.reduce((total, segment) => total + estimateSegmentMs(segment), 0);
}
