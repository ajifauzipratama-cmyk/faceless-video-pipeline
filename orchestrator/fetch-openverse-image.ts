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
import { USER_AGENT } from "./fetch-openverse";
import { resolveFfmpegTool } from "./lib/media-tools";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_REPO_ROOT = path.resolve(__dirname, "..");

const OPENVERSE_IMAGE_ENDPOINT = "https://api.openverse.org/v1/images/";
const SEARCH_TIMEOUT_MS = 10_000;
const SEARCH_MAX_ATTEMPTS = 3;
const SEARCH_BACKOFF_MS = [3_000, 6_000] as const;
const DOWNLOAD_TIMEOUT_MS = 12_000;
const MAX_CANDIDATES_TO_TRY = 5;
const MIN_IMAGE_BYTES = 4096;
const MAX_DOWNLOAD_BYTES = 15 * 1024 * 1024;
const MISS_CACHE_TTL_MS = 3 * 24 * 60 * 60 * 1000;

export type OpenverseImageResult = {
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
  updatedAt: string;
};

type CacheIndex = Record<string, CacheIndexEntry>;

type OpenverseImageItem = {
  id?: string;
  title?: string;
  url?: string;
  thumbnail?: string | null;
  source?: string;
  creator?: string | null;
  license?: string;
  foreign_landing_url?: string | null;
  filetype?: string | null;
  category?: string | null;
  width?: number | null;
  height?: number | null;
};

type OpenverseImageSearchResponse = {
  results?: OpenverseImageItem[];
};

export function slugifyImageQuery(query: string): string {
  const slug = query
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug || "img";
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

function isDisallowedFormatUrl(urlStr: string): boolean {
  try {
    const pathname = new URL(urlStr).pathname.toLowerCase();
    return pathname.endsWith(".svg") || pathname.endsWith(".gif");
  } catch {
    const lowered = urlStr.toLowerCase();
    return /\.(svg|gif)(\?.*)?$/i.test(lowered);
  }
}

function isDisallowedFiletype(filetype: string | null | undefined): boolean {
  if (!filetype) {
    return false;
  }
  const lowered = filetype.toLowerCase().trim();
  return lowered === "svg" || lowered === "gif" || lowered.includes("svg+xml");
}

function scoreWidthTier(width: number | null): { tier: number; dist: number } {
  if (width === null || !Number.isFinite(width)) {
    return { tier: 2, dist: 0 };
  }
  if (width >= 800 && width <= 2400) {
    return { tier: 0, dist: Math.abs(width - 1400) };
  }
  return { tier: 1, dist: Math.abs(width - 1400) };
}

function selectRankedImageCandidates(
  items: OpenverseImageItem[],
  unavailableSources: Set<string>,
): OpenverseImageItem[] {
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
    if (isDisallowedFiletype(item.filetype) || isDisallowedFormatUrl(item.url)) {
      return false;
    }

    const width =
      typeof item.width === "number" && Number.isFinite(item.width) && item.width > 0
        ? item.width
        : null;
    const height =
      typeof item.height === "number" && Number.isFinite(item.height) && item.height > 0
        ? item.height
        : null;

    if (width !== null && height !== null) {
      if (width < 500 || height < 400) {
        return false;
      }
      const ratio = width / height;
      if (ratio > 2.4 || ratio < 0.45) {
        return false;
      }
    } else if (width !== null && width < 500) {
      return false;
    } else if (height !== null && height < 400) {
      return false;
    }

    return true;
  });

  const sorted = [...eligible].sort((a, b) => {
    const catA = (a.category ?? "").toLowerCase().trim() === "photograph" ? 0 : 1;
    const catB = (b.category ?? "").toLowerCase().trim() === "photograph" ? 0 : 1;
    if (catA !== catB) {
      return catA - catB;
    }

    const widthA =
      typeof a.width === "number" && Number.isFinite(a.width) && a.width > 0 ? a.width : null;
    const widthB =
      typeof b.width === "number" && Number.isFinite(b.width) && b.width > 0 ? b.width : null;
    const rankA = scoreWidthTier(widthA);
    const rankB = scoreWidthTier(widthB);
    if (rankA.tier !== rankB.tier) {
      return rankA.tier - rankB.tier;
    }
    return rankA.dist - rankB.dist;
  });

  // Interleave distinct sources first so one flaky host doesn't exhaust all 5 tries
  const ordered: OpenverseImageItem[] = [];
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

async function searchOpenverseImages(query: string): Promise<OpenverseImageItem[] | null> {
  const params = new URLSearchParams({
    q: query,
    license: "cc0",
    page_size: "20",
  });
  const url = `${OPENVERSE_IMAGE_ENDPOINT}?${params.toString()}`;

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
          `  [Openverse image search retry ${attempt}/${SEARCH_MAX_ATTEMPTS}] network error (${msg}), waiting ${waitMs / 1000}s...`,
        );
        await sleep(waitMs);
        continue;
      }
      console.warn(`  [Openverse image] search failed for "${query}": ${msg}`);
      return null;
    }

    if (response.ok) {
      try {
        const data = (await response.json()) as OpenverseImageSearchResponse;
        return Array.isArray(data.results) ? data.results : [];
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`  [Openverse image] invalid JSON for "${query}": ${msg}`);
        return null;
      }
    }

    const isRetryable = response.status === 429 || response.status >= 500;
    if (isRetryable && attempt < SEARCH_MAX_ATTEMPTS) {
      const waitMs = SEARCH_BACKOFF_MS[attempt - 1];
      console.warn(
        `  [Openverse image search retry ${attempt}/${SEARCH_MAX_ATTEMPTS}] HTTP ${response.status}, waiting ${waitMs / 1000}s...`,
      );
      await sleep(waitMs);
      continue;
    }

    console.warn(`  [Openverse image] search returned HTTP ${response.status} for "${query}"`);
    return null;
  }

  return null;
}

type DownloadAttemptResult =
  | { ok: true; buffer: Buffer }
  | { ok: false; hostFailure: boolean; reason: string };

async function tryDownloadImageUrl(url: string): Promise<DownloadAttemptResult> {
  try {
    const response = await fetch(url, {
      redirect: "follow",
      headers: {
        "User-Agent": USER_AGENT,
      },
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });

    if (!response.ok) {
      const isHostErr = response.status === 403 || response.status >= 500;
      return { ok: false, hostFailure: isHostErr, reason: `HTTP ${response.status}` };
    }

    const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
    if (
      contentType.includes("text/html") ||
      contentType.includes("image/svg+xml") ||
      contentType.includes("image/gif")
    ) {
      return { ok: false, hostFailure: false, reason: `rejected content-type ${contentType}` };
    }

    const contentLengthHeader = response.headers.get("content-length");
    if (contentLengthHeader) {
      const declaredSize = Number.parseInt(contentLengthHeader, 10);
      if (Number.isFinite(declaredSize) && declaredSize > MAX_DOWNLOAD_BYTES) {
        return { ok: false, hostFailure: false, reason: `oversized (${declaredSize} bytes)` };
      }
    }

    const arrayBuf = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuf);
    if (buffer.length <= MIN_IMAGE_BYTES || buffer.length > MAX_DOWNLOAD_BYTES) {
      return { ok: false, hostFailure: false, reason: `invalid size (${buffer.length} bytes)` };
    }

    return { ok: true, buffer };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, hostFailure: true, reason: msg };
  }
}

function normalizeImageWithFfmpeg(
  tmpInputPath: string,
  outJpgPath: string,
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
      "-vf",
      "scale=960:800:force_original_aspect_ratio=increase,crop=960:800",
      "-frames:v",
      "1",
      "-q:v",
      "4",
      outJpgPath,
    ],
    {
      encoding: "utf-8",
      maxBuffer: 10 * 1024 * 1024,
    },
  );

  if (res.error || res.status !== 0) {
    const errText = res.error ? res.error.message : (res.stderr || "").trim().slice(-400);
    console.warn(`  [Openverse image] FFmpeg normalize failed: ${errText}`);
    return false;
  }

  return existsSync(outJpgPath) && statSync(outJpgPath).size > MIN_IMAGE_BYTES;
}

export async function fetchOpenverseImage(
  query: string,
  options: { unavailableSources?: Set<string>; repoRoot?: string } = {},
): Promise<OpenverseImageResult | null> {
  const trimmed = query.trim();
  if (!trimmed) {
    return null;
  }

  const repoRoot = options.repoRoot ?? DEFAULT_REPO_ROOT;
  const unavailableSources = options.unavailableSources ?? new Set<string>();
  const cacheDir = path.join(repoRoot, "assets", "images", "image-cache");
  const indexPath = path.join(cacheDir, "index.json");
  mkdirSync(cacheDir, { recursive: true });

  const slug = slugifyImageQuery(trimmed);
  const jpgPath = path.join(cacheDir, `${slug}.jpg`);
  const tmpPath = path.join(cacheDir, `${slug}.tmp`);
  const index = readCacheIndex(indexPath);
  const cached = index[slug];

  if (cached) {
    if (cached.status === "ok" && existsSync(jpgPath) && statSync(jpgPath).size > MIN_IMAGE_BYTES) {
      return {
        filePath: jpgPath,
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

  const results = await searchOpenverseImages(trimmed);
  if (results === null) {
    // Transient search error — do NOT cache miss.
    return null;
  }

  if (results.length === 0) {
    index[slug] = { status: "miss", updatedAt: new Date().toISOString() };
    writeCacheIndex(indexPath, index);
    return null;
  }

  const candidates = selectRankedImageCandidates(results, unavailableSources);
  if (candidates.length === 0) {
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

    let dl = await tryDownloadImageUrl(candidate.url);
    if (!dl.ok && isValidHttpUrl(candidate.thumbnail) && candidate.thumbnail !== candidate.url && !isDisallowedFormatUrl(candidate.thumbnail)) {
      console.warn(
        `  [Openverse image] primary URL failed from "${provider}" (${dl.reason}); trying thumbnail once...`,
      );
      dl = await tryDownloadImageUrl(candidate.thumbnail);
    }

    if (!dl.ok) {
      if (dl.hostFailure) {
        unavailableSources.add(provider);
        sawHostFailure = true;
        console.warn(
          `  [Openverse image] source "${provider}" failed (${dl.reason}); marking unavailable for this run.`,
        );
      } else {
        console.warn(`  [Openverse image] skipped candidate from "${provider}" (${dl.reason}).`);
      }
      continue;
    }

    try {
      writeFileSync(tmpPath, dl.buffer);
      const normalized = normalizeImageWithFfmpeg(tmpPath, jpgPath, repoRoot);
      if (!normalized) {
        if (existsSync(jpgPath)) {
          unlinkSync(jpgPath);
        }
        continue;
      }

      const id = candidate.id ?? slug;
      const title = candidate.title ?? trimmed;
      const license = (candidate.license ?? "cc0").toLowerCase();

      index[slug] = {
        status: "ok",
        id,
        title,
        provider,
        creator: candidate.creator ?? null,
        license,
        foreignLandingUrl: candidate.foreign_landing_url ?? null,
        updatedAt: new Date().toISOString(),
      };
      writeCacheIndex(indexPath, index);

      return {
        filePath: jpgPath,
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
  }

  if (!sawHostFailure) {
    index[slug] = { status: "miss", updatedAt: new Date().toISOString() };
    writeCacheIndex(indexPath, index);
  }
  return null;
}
