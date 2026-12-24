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
import { z } from "zod";
import { USER_AGENT } from "./fetch-openverse";
import { generateGeminiJsonWithImages, type GeminiInlineImage } from "./lib/gemini-client";
import { resolveFfmpegTool } from "./lib/media-tools";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_REPO_ROOT = path.resolve(__dirname, "..");

const OPENVERSE_IMAGE_ENDPOINT = "https://api.openverse.org/v1/images/";
const PIXABAY_IMAGE_ENDPOINT = "https://pixabay.com/api/";
const SEARCH_TIMEOUT_MS = 10_000;
const SEARCH_MAX_ATTEMPTS = 3;
const SEARCH_BACKOFF_MS = [3_000, 6_000] as const;
const DOWNLOAD_TIMEOUT_MS = 12_000;
const MAX_CANDIDATES_FOR_QA = 4;
const MIN_OPENVERSE_BEFORE_PIXABAY = 3;
const MIN_IMAGE_BYTES = 4096;
const MIN_THUMB_BYTES = 512;
const MAX_INLINE_THUMB_BYTES = 250 * 1024;
const MAX_DOWNLOAD_BYTES = 15 * 1024 * 1024;
const MISS_CACHE_TTL_MS = 3 * 24 * 60 * 60 * 1000;
const MIN_VISION_SCORE = 7;

export type ImageContext = {
  topic?: string;
  narration?: string;
  badgeTop?: string;
};

export type OpenverseImageResult = {
  filePath: string;
  source: "cache" | "downloaded";
  provider: string;
  title: string;
  id: string;
  license: string;
  visionScore?: number;
  visionReason?: string;
};

type CacheIndexEntry = {
  status: "ok" | "miss";
  id?: string;
  title?: string;
  provider?: string;
  creator?: string | null;
  license?: string;
  foreignLandingUrl?: string | null;
  visionScore?: number;
  visionReason?: string;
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

type PixabayImageHit = {
  id?: number;
  pageURL?: string;
  tags?: string;
  previewURL?: string;
  webformatURL?: string;
  largeImageURL?: string;
  imageWidth?: number;
  imageHeight?: number;
  user?: string;
};

type PixabayImageSearchResponse = {
  hits?: PixabayImageHit[];
};

type NormalizedImageCandidate = {
  id: string;
  title: string;
  url: string;
  thumbnailUrl: string | null;
  provider: string;
  creator: string | null;
  license: string;
  foreignLandingUrl: string | null;
  category: string | null;
  width: number | null;
  height: number | null;
};

const visionQaResponseSchema = z.object({
  selectedIndex: z.number().int().nullable(),
  scores: z.array(
    z.object({
      index: z.number().int().min(0),
      score: z.number().min(1).max(10),
      reason: z.string().trim().min(2),
    }),
  ),
});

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

function selectOpenverseCandidates(
  items: OpenverseImageItem[],
  query: string,
  unavailableSources: Set<string>,
): NormalizedImageCandidate[] {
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

  // Interleave distinct sources first so one flaky host doesn't exhaust all slots
  const ordered: OpenverseImageItem[] = [];
  const usedIndices = new Set<number>();
  const seenSources = new Set<string>();

  for (let i = 0; i < sorted.length && ordered.length < MAX_CANDIDATES_FOR_QA; i += 1) {
    const src = (sorted[i].source ?? "unknown").toLowerCase().trim();
    if (!seenSources.has(src)) {
      seenSources.add(src);
      usedIndices.add(i);
      ordered.push(sorted[i]);
    }
  }
  for (let i = 0; i < sorted.length && ordered.length < MAX_CANDIDATES_FOR_QA; i += 1) {
    if (!usedIndices.has(i)) {
      ordered.push(sorted[i]);
    }
  }

  return ordered.map((item, idx) => ({
    id: item.id ?? `ov-${idx}`,
    title: item.title ?? query,
    url: item.url as string,
    thumbnailUrl:
      isValidHttpUrl(item.thumbnail) && !isDisallowedFormatUrl(item.thumbnail)
        ? item.thumbnail
        : null,
    provider: (item.source ?? "unknown").toLowerCase().trim(),
    creator: item.creator ?? null,
    license: (item.license ?? "cc0").toLowerCase(),
    foreignLandingUrl: item.foreign_landing_url ?? null,
    category: item.category ?? null,
    width: typeof item.width === "number" && Number.isFinite(item.width) ? item.width : null,
    height: typeof item.height === "number" && Number.isFinite(item.height) ? item.height : null,
  }));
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

async function searchPixabayImages(
  query: string,
  apiKey: string,
  maxCount: number,
): Promise<NormalizedImageCandidate[] | null> {
  const safeQuery = query.trim().slice(0, 100);
  const url =
    `${PIXABAY_IMAGE_ENDPOINT}?key=${encodeURIComponent(apiKey)}` +
    `&q=${encodeURIComponent(safeQuery)}` +
    `&image_type=photo&safesearch=true&per_page=10&min_width=640`;

  try {
    const response = await fetch(url, {
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
    });

    if (!response.ok) {
      console.warn(`  [Pixabay image] search returned HTTP ${response.status} for "${safeQuery}"`);
      return null;
    }

    const data = (await response.json()) as PixabayImageSearchResponse;
    const hits = Array.isArray(data.hits) ? data.hits : [];
    const results: NormalizedImageCandidate[] = [];

    for (const hit of hits) {
      if (results.length >= maxCount) {
        break;
      }
      const primaryUrl = isValidHttpUrl(hit.largeImageURL)
        ? hit.largeImageURL
        : isValidHttpUrl(hit.webformatURL)
          ? hit.webformatURL
          : null;
      if (!primaryUrl || isDisallowedFormatUrl(primaryUrl)) {
        continue;
      }
      const width =
        typeof hit.imageWidth === "number" && Number.isFinite(hit.imageWidth)
          ? hit.imageWidth
          : null;
      const height =
        typeof hit.imageHeight === "number" && Number.isFinite(hit.imageHeight)
          ? hit.imageHeight
          : null;
      if (width !== null && height !== null) {
        if (width < 500 || height < 400) {
          continue;
        }
        const ratio = width / height;
        if (ratio > 2.4 || ratio < 0.45) {
          continue;
        }
      }
      const thumbUrl = isValidHttpUrl(hit.previewURL)
        ? hit.previewURL
        : isValidHttpUrl(hit.webformatURL)
          ? hit.webformatURL
          : null;

      results.push({
        id: hit.id !== undefined ? String(hit.id) : `px-${results.length}`,
        title: (hit.tags ?? safeQuery).trim() || safeQuery,
        url: primaryUrl,
        thumbnailUrl: thumbUrl && !isDisallowedFormatUrl(thumbUrl) ? thumbUrl : null,
        provider: "pixabay",
        creator: hit.user ?? null,
        license: "pixabay",
        foreignLandingUrl: isValidHttpUrl(hit.pageURL) ? hit.pageURL : null,
        category: "photograph",
        width,
        height,
      });
    }

    return results;
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const safeMsg = rawMsg.replaceAll(apiKey, "[REDACTED]");
    console.warn(`  [Pixabay image] search failed for "${safeQuery}": ${safeMsg}`);
    return null;
  }
}

type DownloadAttemptResult =
  | { ok: true; buffer: Buffer; contentType: string }
  | { ok: false; hostFailure: boolean; reason: string };

async function tryDownloadImageUrl(
  url: string,
  minBytes: number = MIN_IMAGE_BYTES,
): Promise<DownloadAttemptResult> {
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
    if (buffer.length <= minBytes || buffer.length > MAX_DOWNLOAD_BYTES) {
      return { ok: false, hostFailure: false, reason: `invalid size (${buffer.length} bytes)` };
    }

    return { ok: true, buffer, contentType };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, hostFailure: true, reason: msg };
  }
}

function resizeThumbnailWithFfmpeg(
  buffer: Buffer,
  tmpDir: string,
  tag: string,
  repoRoot: string,
): { mimeType: string; dataBase64: string } | null {
  const inPath = path.join(tmpDir, `${tag}.in.tmp`);
  const outPath = path.join(tmpDir, `${tag}.thumb.jpg`);
  try {
    writeFileSync(inPath, buffer);
    const ffmpeg = resolveFfmpegTool("ffmpeg", repoRoot);
    const res = spawnSync(
      ffmpeg.cmd,
      [
        ...ffmpeg.prefixArgs,
        "-hide_banner",
        "-y",
        "-i",
        inPath,
        "-vf",
        "scale='min(512,iw)':-2",
        "-frames:v",
        "1",
        "-q:v",
        "6",
        outPath,
      ],
      {
        encoding: "utf-8",
        maxBuffer: 10 * 1024 * 1024,
      },
    );

    if (res.error || res.status !== 0 || !existsSync(outPath)) {
      return null;
    }
    const thumbBuf = readFileSync(outPath);
    if (thumbBuf.length <= MIN_THUMB_BYTES) {
      return null;
    }
    return {
      mimeType: "image/jpeg",
      dataBase64: thumbBuf.toString("base64"),
    };
  } finally {
    if (existsSync(inPath)) {
      unlinkSync(inPath);
    }
    if (existsSync(outPath)) {
      unlinkSync(outPath);
    }
  }
}

function inferInlineMimeType(contentType: string): string | null {
  if (contentType.includes("image/jpeg") || contentType.includes("image/jpg")) {
    return "image/jpeg";
  }
  if (contentType.includes("image/png")) {
    return "image/png";
  }
  if (contentType.includes("image/webp")) {
    return "image/webp";
  }
  return null;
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

async function prepareCandidateThumb(
  candidate: NormalizedImageCandidate,
  cacheDir: string,
  slug: string,
  idx: number,
  repoRoot: string,
  unavailableSources: Set<string>,
): Promise<{ inlineImage: GeminiInlineImage; usedHostFailure: boolean } | null> {
  if (unavailableSources.has(candidate.provider)) {
    return null;
  }

  let dl: DownloadAttemptResult | null = null;
  let fromFullUrl = false;
  if (candidate.thumbnailUrl) {
    dl = await tryDownloadImageUrl(candidate.thumbnailUrl, MIN_THUMB_BYTES);
  }
  if (!dl || !dl.ok) {
    fromFullUrl = true;
    dl = await tryDownloadImageUrl(candidate.url, MIN_IMAGE_BYTES);
  }

  if (!dl.ok) {
    if (dl.hostFailure) {
      unavailableSources.add(candidate.provider);
      console.warn(
        `  [Vision QA] source "${candidate.provider}" failed thumbnail fetch (${dl.reason}); marking unavailable for this run.`,
      );
      return null;
    }
    return null;
  }

  const knownMime = inferInlineMimeType(dl.contentType);
  if (!fromFullUrl && knownMime && dl.buffer.length <= MAX_INLINE_THUMB_BYTES) {
    return {
      inlineImage: {
        mimeType: knownMime,
        dataBase64: dl.buffer.toString("base64"),
      },
      usedHostFailure: false,
    };
  }

  const resized = resizeThumbnailWithFfmpeg(dl.buffer, cacheDir, `${slug}-${idx}`, repoRoot);
  if (!resized) {
    return null;
  }
  return {
    inlineImage: resized,
    usedHostFailure: false,
  };
}

function buildVisionQaPrompt(
  query: string,
  evalCandidates: Array<{ index: number; candidate: NormalizedImageCandidate }>,
  context?: ImageContext,
): string {
  const candidateMeta = evalCandidates.map(({ index, candidate }) => ({
    index,
    provider: candidate.provider,
    title: candidate.title,
  }));

  return [
    "You are a strict visual QA judge for a YouTube Shorts automotive explainer.",
    `Target imageQuery: "${query}"`,
    ...(context?.topic ? [`Episode topic: "${context.topic}"`] : []),
    ...(context?.badgeTop ? [`Card badgeTop: "${context.badgeTop}"`] : []),
    ...(context?.narration ? [`Segment narration: "${context.narration}"`] : []),
    "",
    "CANDIDATE IMAGES:",
    JSON.stringify(candidateMeta, null, 2),
    "",
    "TASK:",
    "- Inspect each attached candidate image carefully (matched by index 0..N-1).",
    "- Score each image from 1 to 10 on visual quality, sharpness, and literal relevance to the narration and target query.",
    "- STRICT SELECTION RULES:",
    "  * Select ONLY an image with score >= 7 that clearly shows the real automotive component, mechanism, or scene described in the narration.",
    "  * REJECT (score <= 5) any random car badge/emblem, unrelated vintage/antique car, watermark, large promotional text overlay, blurry diagram, cartoon/clipart, or off-topic object.",
    "  * If NO image scores >= 7, you MUST return selectedIndex: null.",
    "",
    "Return ONLY valid JSON matching:",
    JSON.stringify(
      {
        selectedIndex: null,
        scores: [
          {
            index: 0,
            score: 4,
            reason: "Short concrete explanation of what the image actually shows",
          },
        ],
      },
      null,
      2,
    ),
  ].join("\n");
}

async function downloadAndSaveCandidate(
  candidate: NormalizedImageCandidate,
  tmpPath: string,
  jpgPath: string,
  repoRoot: string,
  unavailableSources: Set<string>,
): Promise<{ ok: true } | { ok: false; hostFailure: boolean }> {
  let dl = await tryDownloadImageUrl(candidate.url, MIN_IMAGE_BYTES);
  if (
    !dl.ok &&
    candidate.thumbnailUrl &&
    candidate.thumbnailUrl !== candidate.url &&
    !isDisallowedFormatUrl(candidate.thumbnailUrl)
  ) {
    console.warn(
      `  [Openverse image] primary URL failed from "${candidate.provider}" (${dl.reason}); trying thumbnail once...`,
    );
    dl = await tryDownloadImageUrl(candidate.thumbnailUrl, MIN_IMAGE_BYTES);
  }

  if (!dl.ok) {
    if (dl.hostFailure) {
      unavailableSources.add(candidate.provider);
      console.warn(
        `  [Openverse image] source "${candidate.provider}" failed (${dl.reason}); marking unavailable for this run.`,
      );
    } else {
      console.warn(
        `  [Openverse image] skipped candidate from "${candidate.provider}" (${dl.reason}).`,
      );
    }
    return { ok: false, hostFailure: dl.hostFailure };
  }

  try {
    writeFileSync(tmpPath, dl.buffer);
    const normalized = normalizeImageWithFfmpeg(tmpPath, jpgPath, repoRoot);
    if (!normalized) {
      if (existsSync(jpgPath)) {
        unlinkSync(jpgPath);
      }
      return { ok: false, hostFailure: false };
    }
    return { ok: true };
  } finally {
    if (existsSync(tmpPath)) {
      unlinkSync(tmpPath);
    }
  }
}

export async function fetchOpenverseImage(
  query: string,
  options: { unavailableSources?: Set<string>; repoRoot?: string; context?: ImageContext } = {},
): Promise<OpenverseImageResult | null> {
  const trimmed = query.trim();
  if (!trimmed) {
    return null;
  }

  const repoRoot = options.repoRoot ?? DEFAULT_REPO_ROOT;
  const unavailableSources = options.unavailableSources ?? new Set<string>();
  const context = options.context;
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
        ...(cached.visionScore !== undefined ? { visionScore: cached.visionScore } : {}),
        ...(cached.visionReason ? { visionReason: cached.visionReason } : {}),
      };
    }

    if (cached.status === "miss") {
      const updatedMs = Date.parse(cached.updatedAt);
      if (Number.isFinite(updatedMs) && Date.now() - updatedMs < MISS_CACHE_TTL_MS) {
        return null;
      }
    }
  }

  const openverseResults = await searchOpenverseImages(trimmed);
  const openverseFailed = openverseResults === null;
  const candidates: NormalizedImageCandidate[] = openverseResults
    ? selectOpenverseCandidates(openverseResults, trimmed, unavailableSources)
    : [];

  const pixabayKey = process.env.PIXABAY_API_KEY?.trim() ?? "";
  let pixabayFailed = false;
  if (
    candidates.length < MIN_OPENVERSE_BEFORE_PIXABAY &&
    pixabayKey.length > 0 &&
    !unavailableSources.has("pixabay")
  ) {
    const needed = MAX_CANDIDATES_FOR_QA - candidates.length;
    const pxResults = await searchPixabayImages(trimmed, pixabayKey, needed);
    if (pxResults === null) {
      pixabayFailed = true;
    } else {
      const seenUrls = new Set(candidates.map((c) => c.url));
      for (const px of pxResults) {
        if (candidates.length >= MAX_CANDIDATES_FOR_QA) {
          break;
        }
        if (!seenUrls.has(px.url)) {
          seenUrls.add(px.url);
          candidates.push(px);
        }
      }
    }
  }

  if (candidates.length === 0) {
    if (openverseFailed || pixabayFailed) {
      // Transient search error — do NOT cache miss.
      return null;
    }
    const hadAnyCc0 = (openverseResults ?? []).some(
      (item) => (item.license ?? "").toLowerCase() === "cc0" && isValidHttpUrl(item.url),
    );
    if (!hadAnyCc0 || unavailableSources.size === 0) {
      index[slug] = { status: "miss", updatedAt: new Date().toISOString() };
      writeCacheIndex(indexPath, index);
    }
    return null;
  }

  const geminiKey = process.env.GEMINI_API_KEY?.trim() ?? "";

  // ---------------------------------------------------------------------------
  // Path A: Gemini Vision QA enabled — score up to 4 thumbnails in 1 call
  // ---------------------------------------------------------------------------
  if (geminiKey.length > 0) {
    const evalItems: Array<{
      index: number;
      candidate: NormalizedImageCandidate;
      inlineImage: GeminiInlineImage;
    }> = [];

    for (const candidate of candidates) {
      if (evalItems.length >= MAX_CANDIDATES_FOR_QA) {
        break;
      }
      const prepared = await prepareCandidateThumb(
        candidate,
        cacheDir,
        slug,
        evalItems.length,
        repoRoot,
        unavailableSources,
      );
      if (!prepared) {
        continue;
      }
      const idx = evalItems.length;
      evalItems.push({
        index: idx,
        candidate,
        inlineImage: {
          ...prepared.inlineImage,
          label: `Candidate image index ${idx} (provider=${candidate.provider})`,
        },
      });
    }

    if (evalItems.length === 0) {
      // Could not fetch any thumbnails (likely host outages) — do not cache miss.
      return null;
    }

    let qaParsed: z.infer<typeof visionQaResponseSchema>;
    try {
      const qaPrompt = buildVisionQaPrompt(trimmed, evalItems, context);
      const qaRes = await generateGeminiJsonWithImages<unknown>({
        agentName: "vision-qa",
        prompt: qaPrompt,
        images: evalItems.map((e) => e.inlineImage),
        systemInstruction:
          "You are a strict automotive visual QA judge. Only approve sharp, literal matches scoring >= 7. Return ONLY valid JSON.",
        apiKey: geminiKey,
        temperature: 0.15,
      });

      const validated = visionQaResponseSchema.safeParse(qaRes.parsed);
      if (!validated.success) {
        console.warn(
          `  [Vision QA] invalid JSON schema for "${trimmed}" — falling back to 3D without caching miss.`,
        );
        return null;
      }
      qaParsed = validated.data;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(
        `  [Vision QA] API error for "${trimmed}" (${msg}) — falling back to 3D without caching miss.`,
      );
      return null;
    }

    const selIdx = qaParsed.selectedIndex;
    const scoreMap = new Map(qaParsed.scores.map((s) => [s.index, s]));
    const selectedScore = selIdx !== null ? scoreMap.get(selIdx) : undefined;

    if (
      selIdx === null ||
      selIdx < 0 ||
      selIdx >= evalItems.length ||
      !selectedScore ||
      selectedScore.score < MIN_VISION_SCORE
    ) {
      const best = [...qaParsed.scores].sort((a, b) => b.score - a.score)[0];
      console.log(
        `  [Vision QA] REJECTED all ${evalItems.length} candidate(s) for "${trimmed}"` +
          (best ? ` (best score=${best.score}/10: ${best.reason})` : "") +
          " — falling back to 3D.",
      );
      index[slug] = { status: "miss", updatedAt: new Date().toISOString() };
      writeCacheIndex(indexPath, index);
      return null;
    }

    const chosen = evalItems[selIdx].candidate;
    const saveRes = await downloadAndSaveCandidate(
      chosen,
      tmpPath,
      jpgPath,
      repoRoot,
      unavailableSources,
    );
    if (!saveRes.ok) {
      return null;
    }

    index[slug] = {
      status: "ok",
      id: chosen.id,
      title: chosen.title,
      provider: chosen.provider,
      creator: chosen.creator,
      license: chosen.license,
      foreignLandingUrl: chosen.foreignLandingUrl,
      visionScore: selectedScore.score,
      visionReason: selectedScore.reason,
      updatedAt: new Date().toISOString(),
    };
    writeCacheIndex(indexPath, index);

    console.log(
      `  [Vision QA] APPROVED "${trimmed}" -> ${chosen.provider}:${chosen.id} (score=${selectedScore.score}/10: ${selectedScore.reason})`,
    );

    return {
      filePath: jpgPath,
      source: "downloaded",
      provider: chosen.provider,
      title: chosen.title,
      id: chosen.id,
      license: chosen.license,
      visionScore: selectedScore.score,
      visionReason: selectedScore.reason,
    };
  }

  // ---------------------------------------------------------------------------
  // Path B: No GEMINI_API_KEY configured — keep keyless fallback download loop
  // ---------------------------------------------------------------------------
  console.log("  [Vision QA] skipped (GEMINI_API_KEY not set)");
  let sawHostFailure = false;

  for (const candidate of candidates) {
    if (unavailableSources.has(candidate.provider)) {
      continue;
    }
    const saveRes = await downloadAndSaveCandidate(
      candidate,
      tmpPath,
      jpgPath,
      repoRoot,
      unavailableSources,
    );
    if (!saveRes.ok) {
      if (saveRes.hostFailure) {
        sawHostFailure = true;
      }
      continue;
    }

    index[slug] = {
      status: "ok",
      id: candidate.id,
      title: candidate.title,
      provider: candidate.provider,
      creator: candidate.creator,
      license: candidate.license,
      foreignLandingUrl: candidate.foreignLandingUrl,
      updatedAt: new Date().toISOString(),
    };
    writeCacheIndex(indexPath, index);

    return {
      filePath: jpgPath,
      source: "downloaded",
      provider: candidate.provider,
      title: candidate.title,
      id: candidate.id,
      license: candidate.license,
    };
  }

  if (!sawHostFailure) {
    index[slug] = { status: "miss", updatedAt: new Date().toISOString() };
    writeCacheIndex(indexPath, index);
  }
  return null;
}
