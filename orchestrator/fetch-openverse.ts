import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveFfmpegTool } from "./lib/media-tools";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_REPO_ROOT = path.resolve(__dirname, "..");

export const USER_AGENT =
  "faceless-video-pipeline/1.0 (https://github.com/ajifauzipratama-cmyk/faceless-video-pipeline)";

const OPENVERSE_ENDPOINT = "https://api.openverse.org/v1/audio/";
const SEARCH_TIMEOUT_MS = 10_000;
const SEARCH_MAX_ATTEMPTS = 3;
const SEARCH_BACKOFF_MS = [3_000, 6_000] as const;
const DOWNLOAD_TIMEOUT_MS = 12_000;
const MAX_CANDIDATES_TO_TRY = 5;
const MIN_AUDIO_BYTES = 1024;
const MAX_DOWNLOAD_BYTES = 15 * 1024 * 1024;
const MISS_CACHE_TTL_MS = 3 * 24 * 60 * 60 * 1000;

export type OpenverseSfxResult = {
  filePath: string;
  source: "cache" | "downloaded";
  provider: string;
  title: string;
  id: string;
  license: string;
};

type CacheIndexEntry = {
  status: "ok" | "miss";
  id?: string;
  title?: string;
  provider?: string;
  creator?: string | null;
  license?: string;
  foreignLandingUrl?: string | null;
  durationMs?: number | null;
  updatedAt: string;
};

type CacheIndex = Record<string, CacheIndexEntry>;

type OpenverseAudioItem = {
  id?: string;
  title?: string;
  url?: string;
  source?: string;
  creator?: string | null;
  license?: string;
  foreign_landing_url?: string | null;
  duration?: number | null;
};

type OpenverseSearchResponse = {
  results?: OpenverseAudioItem[];
};

export function slugifySfxQuery(query: string): string {
  const slug = query
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug || "sfx";
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readCacheIndex(indexPath: string): CacheIndex {
  if (!existsSync(indexPath)) {
    return {};
  }
  try {
    const raw = readFileSync(indexPath, "utf-8");
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as CacheIndex;
    }
  } catch {
    // Corrupted index — start fresh without failing the pipeline.
  }
  return {};
}

function writeCacheIndex(indexPath: string, index: CacheIndex): void {
  mkdirSync(path.dirname(indexPath), { recursive: true });
  writeFileSync(indexPath, `${JSON.stringify(index, null, 2)}\n`, "utf-8");
}

function isValidHttpUrl(value: unknown): value is string {
  if (typeof value !== "string") {
    return false;
  }
  return value.startsWith("https://") || value.startsWith("http://");
}

function scoreDurationTier(durationMs: number | null): { tier: number; dist: number } {
  if (durationMs === null || !Number.isFinite(durationMs)) {
    return { tier: 2, dist: 0 };
  }
  if (durationMs >= 200 && durationMs <= 6000) {
    return { tier: 0, dist: Math.abs(durationMs - 2000) };
  }
  if (durationMs > 6000 && durationMs <= 15000) {
    return { tier: 1, dist: durationMs };
  }
  return { tier: 99, dist: durationMs };
}

function selectRankedCandidates(
  items: OpenverseAudioItem[],
  unavailableSources: Set<string>,
): OpenverseAudioItem[] {
  const eligible = items.filter((item) => {
    if (!item || typeof item !== "object") {
      return false;
    }
    if ((item.license ?? "").toLowerCase() !== "cc0") {
      return false;
    }
    if (!isValidHttpUrl(item.url)) {
      return false;
    }
    const sourceKey = (item.source ?? "unknown").toLowerCase().trim();
    if (unavailableSources.has(sourceKey)) {
      return false;
    }
    const dur =
      typeof item.duration === "number" && Number.isFinite(item.duration)
        ? item.duration
        : null;
    if (dur !== null && (dur < 200 || dur > 30_000)) {
      return false;
    }
    return true;
  });

  // Sort by duration tier (200-6000ms closest to 2s first, then 6-15s, then null)
  const sorted = [...eligible].sort((a, b) => {
    const durA = typeof a.duration === "number" && Number.isFinite(a.duration) ? a.duration : null;
    const durB = typeof b.duration === "number" && Number.isFinite(b.duration) ? b.duration : null;
    const rankA = scoreDurationTier(durA);
    const rankB = scoreDurationTier(durB);
    if (rankA.tier !== rankB.tier) {
      return rankA.tier - rankB.tier;
    }
    return rankA.dist - rankB.dist;
  });

  // Interleave distinct sources first so one flaky host doesn't exhaust all 5 tries
  const ordered: OpenverseAudioItem[] = [];
  const usedIndices = new Set<number>();
  const seenSources = new Set<string>();

  for (let i = 0; i < sorted.length && ordered.length < MAX_CANDIDATES_TO_TRY; i += 1) {
    const src = (sorted[i].source ?? "unknown").toLowerCase().trim();
    if (!seenSources.has(src)) {
      seenSources.add(src);
      usedIndices.add(i);
      ordered.push(sorted[i]);
    }
  }
  for (let i = 0; i < sorted.length && ordered.length < MAX_CANDIDATES_TO_TRY; i += 1) {
    if (!usedIndices.has(i)) {
      ordered.push(sorted[i]);
    }
  }

  return ordered;
}

async function searchOpenverse(query: string): Promise<OpenverseAudioItem[] | null> {
  const params = new URLSearchParams({
    q: query,
    license: "cc0",
    page_size: "20",
  });
  const url = `${OPENVERSE_ENDPOINT}?${params.toString()}`;

  for (let attempt = 1; attempt <= SEARCH_MAX_ATTEMPTS; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(url, {
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (attempt < SEARCH_MAX_ATTEMPTS) {
        const waitMs = SEARCH_BACKOFF_MS[attempt - 1];
        console.warn(
          `  [Openverse search retry ${attempt}/${SEARCH_MAX_ATTEMPTS}] network error (${msg}), waiting ${waitMs / 1000}s...`,
        );
        await sleep(waitMs);
        continue;
      }
      console.warn(`  [Openverse] search failed for "${query}": ${msg}`);
      return null;
    }

    if (response.ok) {
      try {
        const data = (await response.json()) as OpenverseSearchResponse;
        return Array.isArray(data.results) ? data.results : [];
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`  [Openverse] invalid JSON for "${query}": ${msg}`);
        return null;
      }
    }

    const isRetryable = response.status === 429 || response.status >= 500;
    if (isRetryable && attempt < SEARCH_MAX_ATTEMPTS) {
      const waitMs = SEARCH_BACKOFF_MS[attempt - 1];
      console.warn(
        `  [Openverse search retry ${attempt}/${SEARCH_MAX_ATTEMPTS}] HTTP ${response.status}, waiting ${waitMs / 1000}s...`,
      );
      await sleep(waitMs);
      continue;
    }

    console.warn(`  [Openverse] search returned HTTP ${response.status} for "${query}"`);
    return null;
  }

  return null;
}

function normalizeWithFfmpeg(
  tmpInputPath: string,
  outMp3Path: string,
  repoRoot: string,
): boolean {
  const ffmpeg = resolveFfmpegTool("ffmpeg", repoRoot);
  const res = spawnSync(
    ffmpeg.cmd,
    [
      ...ffmpeg.prefixArgs,
      "-hide_banner",
      "-y",
      "-i",
      tmpInputPath,
      "-vn",
      "-t",
      "4.0",
      "-ar",
      "44100",
      "-ac",
      "2",
      "-c:a",
      "libmp3lame",
      "-b:a",
      "128k",
      outMp3Path,
    ],
    {
      encoding: "utf-8",
      maxBuffer: 10 * 1024 * 1024,
    },
  );

  if (res.error || res.status !== 0) {
    const errText = res.error ? res.error.message : (res.stderr || "").trim().slice(-400);
    console.warn(`  [Openverse] FFmpeg normalize failed: ${errText}`);
    return false;
  }

  return existsSync(outMp3Path) && statSync(outMp3Path).size > MIN_AUDIO_BYTES;
}

export async function fetchOpenverseSfx(
  query: string,
  options: { unavailableSources?: Set<string>; repoRoot?: string } = {},
): Promise<OpenverseSfxResult | null> {
  const trimmed = query.trim();
  if (!trimmed) {
    return null;
  }

  const repoRoot = options.repoRoot ?? DEFAULT_REPO_ROOT;
  const unavailableSources = options.unavailableSources ?? new Set<string>();
  const cacheDir = path.join(repoRoot, "assets", "audio", "sfx-cache");
  const indexPath = path.join(cacheDir, "index.json");
  mkdirSync(cacheDir, { recursive: true });

  const slug = slugifySfxQuery(trimmed);
  const mp3Path = path.join(cacheDir, `${slug}.mp3`);
  const tmpPath = path.join(cacheDir, `${slug}.tmp`);
  const index = readCacheIndex(indexPath);
  const cached = index[slug];

  if (cached) {
    if (cached.status === "ok" && existsSync(mp3Path) && statSync(mp3Path).size > MIN_AUDIO_BYTES) {
      return {
        filePath: mp3Path,
        source: "cache",
        provider: cached.provider ?? "openverse",
        title: cached.title ?? trimmed,
        id: cached.id ?? slug,
        license: cached.license ?? "cc0",
      };
    }

    if (cached.status === "miss") {
      const updatedMs = Date.parse(cached.updatedAt);
      if (Number.isFinite(updatedMs) && Date.now() - updatedMs < MISS_CACHE_TTL_MS) {
        return null;
      }
    }
  }

  const results = await searchOpenverse(trimmed);
  if (results === null) {
    // Transient search error — do NOT cache miss.
    return null;
  }

  if (results.length === 0) {
    index[slug] = { status: "miss", updatedAt: new Date().toISOString() };
    writeCacheIndex(indexPath, index);
    return null;
  }

  const candidates = selectRankedCandidates(results, unavailableSources);
  if (candidates.length === 0) {
    // Only record miss if nothing was skipped due to unavailableSources
    const hadAnyCc0 = results.some(
      (item) => (item.license ?? "").toLowerCase() === "cc0" && isValidHttpUrl(item.url),
    );
    if (!hadAnyCc0 || unavailableSources.size === 0) {
      index[slug] = { status: "miss", updatedAt: new Date().toISOString() };
      writeCacheIndex(indexPath, index);
    }
    return null;
  }

  let sawHostFailure = false;

  for (const candidate of candidates) {
    const provider = (candidate.source ?? "unknown").toLowerCase().trim();
    if (unavailableSources.has(provider)) {
      continue;
    }
    if (!isValidHttpUrl(candidate.url)) {
      continue;
    }

    try {
      const response = await fetch(candidate.url, {
        redirect: "follow",
        headers: {
          "User-Agent": USER_AGENT,
        },
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      });

      if (!response.ok) {
        if (response.status === 403 || response.status >= 500) {
          unavailableSources.add(provider);
          sawHostFailure = true;
          console.warn(
            `  [Openverse] source "${provider}" returned HTTP ${response.status}; marking unavailable for this run.`,
          );
        } else {
          console.warn(`  [Openverse] candidate HTTP ${response.status} from "${provider}" — skipping.`);
        }
        continue;
      }

      const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
      if (contentType.includes("text/html")) {
        console.warn(`  [Openverse] rejected text/html response from "${provider}".`);
        continue;
      }

      const contentLengthHeader = response.headers.get("content-length");
      if (contentLengthHeader) {
        const declaredSize = Number.parseInt(contentLengthHeader, 10);
        if (Number.isFinite(declaredSize) && declaredSize > MAX_DOWNLOAD_BYTES) {
          console.warn(`  [Openverse] skipped oversized file (${declaredSize} bytes) from "${provider}".`);
          continue;
        }
      }

      const arrayBuf = await response.arrayBuffer();
      const buffer = Buffer.from(arrayBuf);
      if (buffer.length <= MIN_AUDIO_BYTES || buffer.length > MAX_DOWNLOAD_BYTES) {
        console.warn(`  [Openverse] skipped invalid download size (${buffer.length} bytes) from "${provider}".`);
        continue;
      }

      try {
        writeFileSync(tmpPath, buffer);
        const normalized = normalizeWithFfmpeg(tmpPath, mp3Path, repoRoot);
        if (!normalized) {
          if (existsSync(mp3Path)) {
            unlinkSync(mp3Path);
          }
          continue;
        }

        const id = candidate.id ?? slug;
        const title = candidate.title ?? trimmed;
        const license = (candidate.license ?? "cc0").toLowerCase();
        const durationMs =
          typeof candidate.duration === "number" && Number.isFinite(candidate.duration)
            ? candidate.duration
            : null;

        index[slug] = {
          status: "ok",
          id,
          title,
          provider,
          creator: candidate.creator ?? null,
          license,
          foreignLandingUrl: candidate.foreign_landing_url ?? null,
          durationMs,
          updatedAt: new Date().toISOString(),
        };
        writeCacheIndex(indexPath, index);

        return {
          filePath: mp3Path,
          source: "downloaded",
          provider,
          title,
          id,
          license,
        };
      } finally {
        if (existsSync(tmpPath)) {
          unlinkSync(tmpPath);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      unavailableSources.add(provider);
      sawHostFailure = true;
      console.warn(
        `  [Openverse] source "${provider}" failed (${msg}); marking unavailable for this run.`,
      );
      if (existsSync(tmpPath)) {
        unlinkSync(tmpPath);
      }
    }
  }

  if (!sawHostFailure) {
    index[slug] = { status: "miss", updatedAt: new Date().toISOString() };
    writeCacheIndex(indexPath, index);
  }
  return null;
}
