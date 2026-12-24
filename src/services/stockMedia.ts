import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { probeMedia, resolveFfmpegTool } from "../../orchestrator/lib/media-tools";
import type { Manifest } from "../schema/manifest";
import type { ResolvedMedia, Timeline } from "../schema/timeline";

export type StockVideoCandidate = {
  id: number;
  duration: number;
  user: string;
  pageUrl: string;
  downloadUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
};

export type StockSearchOptions = {
  videoType: "film" | "all";
  perPage: number;
};

export type StockMediaProvider = {
  name: "pixabay";
  searchVideos(query: string, opts: StockSearchOptions): Promise<StockVideoCandidate[]>;
};

export type StockQueryPlanItem = {
  segmentId: string;
  role: "foreground" | "background";
  query?: string;
  directUrl?: string;
  localFile?: string;
};

export type StockMediaRunStats = {
  totalRequests: number;
  resolvedCount: number;
  cachedCount: number;
  apiFetchedCount: number;
  localCount: number;
  urlCount: number;
  fallbackCount: number;
  skippedNoApiKey: boolean;
  creditsFile: string;
  warnings: string[];
};

type CacheMeta = {
  source: "pixabay";
  sourceId: number;
  author: string;
  pageUrl: string;
  query: string;
  clipDurationSec: number | null;
  width: number;
  height: number;
};

type CreditEntry = {
  segmentId: string;
  role: "foreground" | "background";
  source: string;
  sourceId?: number | string | null;
  author?: string | null;
  pageUrl?: string | null;
  file: string;
  query?: string | null;
};

type PixabayVideoVariant = {
  url?: string;
  width?: number;
  height?: number;
  size?: number;
};

type PixabayHit = {
  id?: number;
  duration?: number;
  user?: string;
  pageURL?: string;
  videos?: Record<string, PixabayVideoVariant | undefined>;
};

type PixabayApiResponse = {
  hits?: PixabayHit[];
};

const API_DELAY_MS = 300;
const MAX_PREFERRED_BYTES = 25 * 1024 * 1024;
const VIDEO_EXT_RE = /\.(mp4|webm|mov)(\?.*)?$/i;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sha256Short(input: string): string {
  return createHash("sha256").update(input).digest("hex").slice(0, 8);
}

function normalizeQuery(query: string): string {
  return query.trim().replace(/\s+/g, " ").slice(0, 100);
}

export function redactApiKey(text: string, apiKey?: string): string {
  let out = text.replace(/([?&]key=)[^&\s"']+/gi, "$1***");
  if (apiKey && apiKey.length >= 4) {
    out = out.split(apiKey).join("***");
  }
  return out;
}

function isVideoFilename(filePath: string): boolean {
  return VIDEO_EXT_RE.test(filePath);
}

function selectBestVariant(
  videos: Record<string, PixabayVideoVariant | undefined> | undefined,
): PixabayVideoVariant | null {
  if (!videos) {
    return null;
  }

  const orderedKeys = ["medium", "large", "small", "tiny"];
  const valid: Array<{ key: string; variant: PixabayVideoVariant }> = [];

  for (const key of orderedKeys) {
    const variant = videos[key];
    if (variant && typeof variant.url === "string" && variant.url.startsWith("http")) {
      valid.push({ key, variant });
    }
  }

  if (valid.length === 0) {
    return null;
  }

  const hdEfficient = valid.find(({ key, variant }) => {
    const w = variant.width ?? 0;
    const size = variant.size ?? 0;
    return (
      (key === "medium" || key === "large") &&
      w >= 720 &&
      w <= 1920 &&
      (size === 0 || size <= MAX_PREFERRED_BYTES)
    );
  });
  if (hdEfficient) {
    return hdEfficient.variant;
  }

  const hdAny = valid.find(({ variant }) => {
    const w = variant.width ?? 0;
    return w >= 720 && w <= 1920;
  });
  if (hdAny) {
    return hdAny.variant;
  }

  return valid[0].variant;
}

export function selectBestCandidate(
  candidates: StockVideoCandidate[],
  usedIds: ReadonlySet<number>,
  minDurationSec: number,
): StockVideoCandidate | null {
  const unused = candidates.filter((c) => !usedIds.has(c.id));
  if (unused.length === 0) {
    return null;
  }

  let best: StockVideoCandidate | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (const candidate of unused) {
    let score = 0;
    // Prefer portrait or square when available (Pixabay Video API lacks an orientation filter)
    if (candidate.height >= candidate.width) {
      score += 100;
    }
    if (candidate.duration >= minDurationSec) {
      score += 50;
    }
    if (candidate.width >= 1080 && candidate.width <= 1920) {
      score += 20;
    } else if (candidate.width >= 720 && candidate.width < 1080) {
      score += 10;
    }
    if (candidate.sizeBytes > MAX_PREFERRED_BYTES) {
      score -= 15;
    }

    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }

  return best;
}

export class PixabayVideoProvider implements StockMediaProvider {
  public readonly name = "pixabay" as const;
  private readonly apiKey: string;

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  async searchVideos(query: string, opts: StockSearchOptions): Promise<StockVideoCandidate[]> {
    const trimmed = normalizeQuery(query);
    if (!trimmed) {
      return [];
    }

    const params = new URLSearchParams({
      key: this.apiKey,
      q: trimmed,
      video_type: opts.videoType,
      per_page: String(opts.perPage),
      safesearch: "true",
    });

    const url = `https://pixabay.com/api/videos/?${params.toString()}`;
    let res: Response;
    try {
      res = await fetch(url, {
        headers: {
          Accept: "application/json",
        },
      });
    } catch (err) {
      const safeMessage = redactApiKey(err instanceof Error ? err.message : String(err), this.apiKey);
      throw new Error(`Pixabay request failed for query "${trimmed}": ${safeMessage}`);
    }

    if (!res.ok) {
      throw new Error(`Pixabay API returned HTTP ${res.status} for query "${trimmed}"`);
    }

    let payload: PixabayApiResponse;
    try {
      payload = (await res.json()) as PixabayApiResponse;
    } catch {
      throw new Error(`Invalid JSON response from Pixabay API for query "${trimmed}"`);
    }

    const candidates: StockVideoCandidate[] = [];
    for (const hit of payload.hits ?? []) {
      if (typeof hit.id !== "number") {
        continue;
      }
      const variant = selectBestVariant(hit.videos);
      if (!variant || !variant.url) {
        continue;
      }
      candidates.push({
        id: hit.id,
        duration: typeof hit.duration === "number" && hit.duration > 0 ? hit.duration : 0,
        user: typeof hit.user === "string" ? hit.user : "Pixabay Contributor",
        pageUrl: typeof hit.pageURL === "string" ? hit.pageURL : "",
        downloadUrl: variant.url,
        width: typeof variant.width === "number" ? variant.width : 0,
        height: typeof variant.height === "number" ? variant.height : 0,
        sizeBytes: typeof variant.size === "number" ? variant.size : 0,
      });
    }

    return candidates;
  }
}

export function collectStockQueries(manifest: Manifest): StockQueryPlanItem[] {
  const items: StockQueryPlanItem[] = [];

  for (const segment of manifest.segments) {
    if (segment.visualType === "media_frame") {
      const localFile = segment.props.file ?? segment.props.src;
      const query = segment.props.mediaQuery ?? segment.props.pexelsQuery;
      const directUrl = segment.props.mediaUrl;
      if (localFile || query || directUrl) {
        items.push({
          segmentId: segment.id,
          role: "foreground",
          localFile,
          query,
          directUrl,
        });
      }
    }

    const bgQuery = segment.bgMediaQuery ?? segment.bgPexelsQuery;
    const bgUrl = segment.bgMediaUrl;
    if (bgQuery || bgUrl) {
      items.push({
        segmentId: segment.id,
        role: "background",
        query: bgQuery,
        directUrl: bgUrl,
      });
    }
  }

  return items;
}

async function downloadFile(url: string, destPath: string, apiKey?: string): Promise<void> {
  let res: Response;
  try {
    res = await fetch(url);
  } catch (err) {
    throw new Error(
      `Failed to download media: ${redactApiKey(err instanceof Error ? err.message : String(err), apiKey)}`,
    );
  }

  if (!res.ok) {
    throw new Error(`Failed to download media (HTTP ${res.status})`);
  }

  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length === 0) {
    throw new Error("Downloaded media file is empty");
  }
  writeFileSync(destPath, buffer);
}

function trimVideoWithFfmpeg(
  inputPath: string,
  outputPath: string,
  maxDurationSec: number,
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
      inputPath,
      "-an",
      "-t",
      maxDurationSec.toFixed(2),
      "-c:v",
      "copy",
      "-movflags",
      "+faststart",
      outputPath,
    ],
    { encoding: "utf-8", maxBuffer: 10 * 1024 * 1024 },
  );

  return res.error == null && res.status === 0 && existsSync(outputPath) && statSync(outputPath).size > 0;
}

function probeDurationSafe(filePath: string, repoRoot: string): number | null {
  try {
    const info = probeMedia(filePath, repoRoot);
    return info.durationSec && info.durationSec > 0 ? info.durationSec : null;
  } catch {
    return null;
  }
}

function writeMediaCredits(outDir: string, credits: CreditEntry[]): string {
  mkdirSync(outDir, { recursive: true });
  const creditsPath = path.join(outDir, "media_credits.txt");

  if (credits.length === 0) {
    writeFileSync(creditsPath, "No external stock media resolved for this run.\n", "utf-8");
    return creditsPath;
  }

  const lines = [
    "Media Credits",
    "=============",
    "",
    ...credits.map((c) => {
      const parts = [
        `[${c.segmentId} / ${c.role}]`,
        `source=${c.source}`,
        c.sourceId != null ? `id=${c.sourceId}` : null,
        c.author ? `author=${c.author}` : null,
        c.query ? `query="${c.query}"` : null,
        c.pageUrl ? `url=${c.pageUrl}` : null,
        `file=${c.file}`,
      ].filter(Boolean);
      return parts.join(" | ");
    }),
    "",
  ];

  writeFileSync(creditsPath, lines.join("\n"), "utf-8");
  return creditsPath;
}

export type ResolveStockMediaOptions = {
  runDir: string;
  timelinePath: string;
  outDir: string;
  repoRoot: string;
  apiKey?: string;
  provider?: StockMediaProvider;
};

export async function resolveStockMediaForRun(
  options: ResolveStockMediaOptions,
): Promise<StockMediaRunStats> {
  const { runDir, timelinePath, outDir, repoRoot } = options;
  const apiKey = options.apiKey ?? process.env.PIXABAY_API_KEY?.trim() ?? "";
  const provider: StockMediaProvider | null =
    options.provider ?? (apiKey ? new PixabayVideoProvider(apiKey) : null);

  const timeline = JSON.parse(readFileSync(timelinePath, "utf-8")) as Timeline;
  const mediaDir = path.join(runDir, "media");
  const cacheRoot = path.join(repoRoot, "assets_cache", "stock");
  mkdirSync(mediaDir, { recursive: true });

  const usedHitIds = new Set<number>();
  const credits: CreditEntry[] = [];
  const warnings: string[] = [];

  let totalRequests = 0;
  let resolvedCount = 0;
  let cachedCount = 0;
  let apiFetchedCount = 0;
  let localCount = 0;
  let urlCount = 0;
  let fallbackCount = 0;
  let skippedNoApiKey = false;
  let warnedNoKey = false;
  let madeApiRequest = false;

  const resolveDirectUrl = async (
    segmentId: string,
    role: "foreground" | "background",
    directUrl: string,
    segDurationSec: number,
  ): Promise<ResolvedMedia | null> => {
    totalRequests += 1;
    const hash8 = sha256Short(directUrl);
    const urlPath = (() => {
      try {
        return new URL(directUrl).pathname;
      } catch {
        return directUrl;
      }
    })();
    const extMatch = urlPath.match(/\.(mp4|webm|mov|jpg|jpeg|png|webp)$/i);
    const ext = extMatch ? extMatch[1].toLowerCase() : "mp4";
    const isVideo = /^(mp4|webm|mov)$/.test(ext);
    const fileName = `url_${hash8}.${ext}`;
    const finalPath = path.join(mediaDir, fileName);
    const tmpPath = path.join(mediaDir, `.tmp_${fileName}`);

    try {
      if (!existsSync(finalPath)) {
        await downloadFile(directUrl, tmpPath, apiKey);
        if (isVideo) {
          const trimmed = trimVideoWithFfmpeg(tmpPath, finalPath, segDurationSec + 1.5, repoRoot);
          if (!trimmed) {
            copyFileSync(tmpPath, finalPath);
          }
        } else {
          copyFileSync(tmpPath, finalPath);
        }
      }
      const clipDurationSec = isVideo ? probeDurationSafe(finalPath, repoRoot) : null;
      const resolved: ResolvedMedia = {
        src: `media/${fileName}`,
        mediaType: isVideo ? "video" : "image",
        clipDurationSec,
        source: "url",
        sourceId: hash8,
        author: null,
        pageUrl: directUrl,
        query: null,
      };
      urlCount += 1;
      resolvedCount += 1;
      credits.push({
        segmentId,
        role,
        source: "url",
        sourceId: hash8,
        pageUrl: directUrl,
        file: resolved.src,
      });
      return resolved;
    } catch (err) {
      const msg = `[${segmentId}/${role}] Failed to download direct URL: ${redactApiKey(
        err instanceof Error ? err.message : String(err),
        apiKey,
      )}`;
      console.warn(`  ⚠ ${msg}`);
      warnings.push(msg);
      fallbackCount += 1;
      return null;
    } finally {
      if (existsSync(tmpPath)) {
        unlinkSync(tmpPath);
      }
    }
  };

  const resolveByQuery = async (
    segmentId: string,
    role: "foreground" | "background",
    rawQuery: string,
    segDurationSec: number,
  ): Promise<ResolvedMedia | null> => {
    totalRequests += 1;
    const query = normalizeQuery(rawQuery);
    const hash8 = sha256Short(query.toLowerCase());
    const cacheDir = path.join(cacheRoot, hash8);
    const cacheMetaPath = path.join(cacheDir, "meta.json");
    const cacheClipPath = path.join(cacheDir, "clip.mp4");

    // 1. Reuse cache if available and clip id not already used in this run
    if (existsSync(cacheMetaPath) && existsSync(cacheClipPath)) {
      try {
        const meta = JSON.parse(readFileSync(cacheMetaPath, "utf-8")) as CacheMeta;
        if (typeof meta.sourceId === "number" && !usedHitIds.has(meta.sourceId)) {
          const outName = `stock_${meta.sourceId}.mp4`;
          const destPath = path.join(mediaDir, outName);
          copyFileSync(cacheClipPath, destPath);
          usedHitIds.add(meta.sourceId);

          const clipDurationSec =
            meta.clipDurationSec ?? probeDurationSafe(destPath, repoRoot) ?? null;
          const resolved: ResolvedMedia = {
            src: `media/${outName}`,
            mediaType: "video",
            clipDurationSec,
            source: "pixabay",
            sourceId: meta.sourceId,
            author: meta.author,
            pageUrl: meta.pageUrl,
            query,
          };
          cachedCount += 1;
          resolvedCount += 1;
          credits.push({
            segmentId,
            role,
            source: "pixabay (cache)",
            sourceId: meta.sourceId,
            author: meta.author,
            pageUrl: meta.pageUrl,
            file: resolved.src,
            query,
          });
          console.log(`  HIT  [${segmentId}/${role}] "${query}" -> ${outName}`);
          return resolved;
        }
      } catch {
        // Ignore corrupt cache and proceed to fresh fetch
      }
    }

    // 2. Skip API call gracefully if PIXABAY_API_KEY is missing
    if (!provider) {
      skippedNoApiKey = true;
      fallbackCount += 1;
      if (!warnedNoKey) {
        const warnMsg =
          "PIXABAY_API_KEY tidak disetel — melewati pencarian otomatis Pixabay; file lokal & URL langsung tetap diproses.";
        console.warn(`  ⚠ [stockMedia] ${warnMsg}`);
        warnings.push(warnMsg);
        warnedNoKey = true;
      }
      return null;
    }

    // 3. Call Pixabay API (primary query, then 2-word fallback if empty)
    let chosen: StockVideoCandidate | null = null;
    try {
      if (madeApiRequest) {
        await sleep(API_DELAY_MS);
      }
      madeApiRequest = true;
      const primaryHits = await provider.searchVideos(query, {
        videoType: "film",
        perPage: 15,
      });
      chosen = selectBestCandidate(primaryHits, usedHitIds, segDurationSec);

      if (!chosen) {
        const fallbackQuery = query.split(" ").slice(0, 2).join(" ");
        if (fallbackQuery) {
          await sleep(API_DELAY_MS);
          const fallbackHits = await provider.searchVideos(fallbackQuery, {
            videoType: "all",
            perPage: 15,
          });
          chosen = selectBestCandidate(fallbackHits, usedHitIds, segDurationSec);
        }
      }
    } catch (err) {
      const safeMsg = `[${segmentId}/${role}] ${redactApiKey(
        err instanceof Error ? err.message : String(err),
        apiKey,
      )}`;
      console.warn(`  ⚠ ${safeMsg}`);
      warnings.push(safeMsg);
      fallbackCount += 1;
      return null;
    }

    if (!chosen) {
      const missMsg = `[${segmentId}/${role}] No unused Pixabay video found for "${query}"`;
      console.warn(`  ⚠ ${missMsg}`);
      warnings.push(missMsg);
      fallbackCount += 1;
      return null;
    }

    // 4. Download & trim via FFmpeg (no audio, bounded duration)
    const outName = `stock_${chosen.id}.mp4`;
    const finalPath = path.join(mediaDir, outName);
    const tmpDlPath = path.join(mediaDir, `.tmp_dl_${chosen.id}.mp4`);

    try {
      await downloadFile(chosen.downloadUrl, tmpDlPath, apiKey);
      const trimmed = trimVideoWithFfmpeg(
        tmpDlPath,
        finalPath,
        segDurationSec + 1.5,
        repoRoot,
      );
      if (!trimmed) {
        copyFileSync(tmpDlPath, finalPath);
      }

      const clipDurationSec =
        probeDurationSafe(finalPath, repoRoot) ??
        (chosen.duration > 0 ? Math.min(chosen.duration, segDurationSec + 1.5) : null);

      mkdirSync(cacheDir, { recursive: true });
      copyFileSync(finalPath, cacheClipPath);
      const meta: CacheMeta = {
        source: "pixabay",
        sourceId: chosen.id,
        author: chosen.user,
        pageUrl: chosen.pageUrl,
        query,
        clipDurationSec,
        width: chosen.width,
        height: chosen.height,
      };
      writeFileSync(cacheMetaPath, `${JSON.stringify(meta, null, 2)}\n`, "utf-8");

      usedHitIds.add(chosen.id);
      apiFetchedCount += 1;
      resolvedCount += 1;

      const resolved: ResolvedMedia = {
        src: `media/${outName}`,
        mediaType: "video",
        clipDurationSec,
        source: "pixabay",
        sourceId: chosen.id,
        author: chosen.user,
        pageUrl: chosen.pageUrl,
        query,
      };
      credits.push({
        segmentId,
        role,
        source: "pixabay",
        sourceId: chosen.id,
        author: chosen.user,
        pageUrl: chosen.pageUrl,
        file: resolved.src,
        query,
      });
      console.log(
        `  MISS [${segmentId}/${role}] "${query}" -> ${outName} (${chosen.width}x${chosen.height}, ${clipDurationSec ?? "?"}s)`,
      );
      return resolved;
    } catch (err) {
      const safeMsg = `[${segmentId}/${role}] Failed to fetch/trim Pixabay clip ${chosen.id}: ${redactApiKey(
        err instanceof Error ? err.message : String(err),
        apiKey,
      )}`;
      console.warn(`  ⚠ ${safeMsg}`);
      warnings.push(safeMsg);
      fallbackCount += 1;
      return null;
    } finally {
      if (existsSync(tmpDlPath)) {
        unlinkSync(tmpDlPath);
      }
    }
  };

  for (const segment of timeline.segments) {
    const segDurationSec = segment.durationInFrames / timeline.fps;

    // Foreground media for media_frame segments
    if (segment.visualType === "media_frame") {
      const localName = segment.props.file ?? segment.props.src;
      const directUrl = segment.props.mediaUrl;
      const query = segment.props.mediaQuery ?? segment.props.pexelsQuery;
      let resolved: ResolvedMedia | null = null;

      if (localName) {
        const localPath = path.join(mediaDir, localName);
        if (existsSync(localPath)) {
          totalRequests += 1;
          const isVideo = isVideoFilename(localName);
          resolved = {
            src: `media/${localName}`,
            mediaType: isVideo ? "video" : "image",
            clipDurationSec: isVideo ? probeDurationSafe(localPath, repoRoot) : null,
            source: "local",
            sourceId: null,
            author: null,
            pageUrl: null,
            query: null,
          };
          localCount += 1;
          resolvedCount += 1;
          credits.push({
            segmentId: segment.id,
            role: "foreground",
            source: "local",
            file: resolved.src,
          });
        }
      }

      if (!resolved && directUrl) {
        resolved = await resolveDirectUrl(segment.id, "foreground", directUrl, segDurationSec);
      }

      if (!resolved && query) {
        resolved = await resolveByQuery(segment.id, "foreground", query, segDurationSec);
      }

      if (resolved) {
        segment.resolvedMedia = resolved;
      } else {
        delete segment.resolvedMedia;
      }
    }

    // Background media for any segment with bgMediaQuery / bgPexelsQuery / bgMediaUrl
    const bgUrl = segment.bgMediaUrl;
    const bgQuery = segment.bgMediaQuery ?? segment.bgPexelsQuery;
    let resolvedBg: ResolvedMedia | null = null;

    if (bgUrl) {
      resolvedBg = await resolveDirectUrl(segment.id, "background", bgUrl, segDurationSec);
    }
    if (!resolvedBg && bgQuery) {
      resolvedBg = await resolveByQuery(segment.id, "background", bgQuery, segDurationSec);
    }

    if (resolvedBg) {
      segment.resolvedBgMedia = resolvedBg;
    } else {
      delete segment.resolvedBgMedia;
    }
  }

  writeFileSync(timelinePath, `${JSON.stringify(timeline, null, 2)}\n`, "utf-8");
  const creditsFile = writeMediaCredits(outDir, credits);

  return {
    totalRequests,
    resolvedCount,
    cachedCount,
    apiFetchedCount,
    localCount,
    urlCount,
    fallbackCount,
    skippedNoApiKey,
    creditsFile,
    warnings,
  };
}
