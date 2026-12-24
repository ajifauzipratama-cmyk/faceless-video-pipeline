import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { VIDEO_FPS, VIDEO_HEIGHT, VIDEO_WIDTH } from "../src/config/video";
import { countWords, estimateManifestMs, estimateSegmentMs } from "../src/lib/estimate";
import {
  computeSegmentPlacements,
  getThemeTransitionFrames,
} from "../src/remotion/lib/transition-plan";
import { manifestSchema, resolveBgmMood, type BgmMood } from "../src/schema/manifest";
import { timelineSchema, type Timeline } from "../src/schema/timeline";
import {
  collectStockQueries,
  resolveStockMediaForRun,
  type StockMediaRunStats,
  type StockQueryPlanItem,
} from "../src/services/stockMedia";
import { ensureAudioAssets } from "./ensure-audio-assets";
import {
  fetchOpenverseSfx,
  slugifySfxQuery,
  type OpenverseSfxResult,
} from "./fetch-openverse";
import {
  fetchOpenverseImage,
  slugifyImageQuery,
  type OpenverseImageResult,
} from "./fetch-openverse-image";
import { assertRenderGate, lintManifest, type LintIssue } from "./lib/manifest-lint";
import {
  masterAudioMixAndLoudnorm,
  probeMedia,
  resolveFfmpegTool,
  resolveRemotionBin,
  resolveSfxPaths,
  selectBgmTrack,
  selectPreviewSegments,
  type AudioMixSummary,
  type LoudnessResult,
  type MediaProbeResult,
  type SfxCue,
  type SfxKind,
} from "./lib/media-tools";

type RenderMode = "still" | "video";

type CliOptions = {
  videoId: string;
  mode: RenderMode;
  dryRun: boolean;
  safeZone: boolean;
};

type StillEntry = {
  file: string;
  segmentId: string;
  segmentIndex: number;
  visualType: string;
  frame: number;
  width: number | null;
  height: number | null;
  fileSizeBytes: number;
  fileSizeMB: number;
};

type QaOpenverseEntry = {
  segmentId: string;
  query: string;
  status: "cache" | "downloaded" | "skipped_or_miss";
  provider?: string;
  soundId?: string;
  title?: string;
  license?: string;
};

type QaAudioReport = {
  bgmMood: BgmMood;
  bgmFile: string | null;
  bgmIsPlaceholder: boolean;
  sfxCueCount: number;
  sfxBreakdown: Record<SfxKind, number>;
  sidechainDucking: boolean;
  openverse: QaOpenverseEntry[];
  unavailableSfxSources: string[];
};

type QaOpenverseImageEntry = {
  segmentId: string;
  query: string;
  status: "cache" | "downloaded" | "skipped_or_miss";
  provider?: string;
  imageId?: string;
  title?: string;
  license?: string;
  visionScore?: number;
  visionReason?: string;
  fallbackQueryUsed?: string;
};

type QaVisualReport = {
  openverseImages: QaOpenverseImageEntry[];
  unavailableImageSources: string[];
};

type QaReport = {
  videoId: string;
  mode: RenderMode;
  dryRun: boolean;
  showSafeZone: boolean;
  generatedAt: string;
  durationSec: number | null;
  resolution: string | null;
  fps: number | null;
  fileSizeMB: number;
  segmentCount: number;
  warningCount: number;
  warnings: LintIssue[];
  manifest: {
    status: string;
    segmentCount: number;
    estimatedDurationSec: number;
  };
  stockQueries?: StockQueryPlanItem[];
  stockMedia?: StockMediaRunStats;
  visual?: QaVisualReport;
  audio?: QaAudioReport;
  timeline?: {
    totalDurationInFrames: number;
    effectiveTotalFrames: number;
    totalTransitionOverlap: number;
    boundarySource: string;
    fps: number;
  };
  stills?: StillEntry[];
  video?: {
    file: string;
    fileSizeBytes: number;
    fileSizeMB: number;
    probe: MediaProbeResult;
    loudness: LoudnessResult;
    audioMix: AudioMixSummary;
  };
};

const VIDEO_ID_RE = /^[a-z0-9][a-z0-9_-]*$/;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

function printUsage(): void {
  console.error(
    "Usage: npx tsx orchestrator/run-stage1.ts --video-id <id> [--mode still|video] [--dry-run] [--safe-zone]",
  );
}

function parseBoolValue(raw: string, flagName: string): boolean {
  const lowered = raw.toLowerCase();
  if (lowered === "true" || lowered === "1" || lowered === "yes") {
    return true;
  }
  if (lowered === "false" || lowered === "0" || lowered === "no") {
    return false;
  }
  throw new Error(`Invalid boolean value for ${flagName}: "${raw}"`);
}

function parseArgs(argv: string[]): CliOptions | null {
  let videoId: string | undefined;
  let mode: RenderMode = "still";
  let dryRun = false;
  let safeZone = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      printUsage();
      return null;
    }

    if (arg === "--video-id") {
      videoId = argv[++i];
    } else if (arg.startsWith("--video-id=")) {
      videoId = arg.slice("--video-id=".length);
    } else if (arg === "--mode") {
      const value = argv[++i];
      if (value !== "still" && value !== "video") {
        throw new Error(`Invalid --mode value: "${value}". Use "still" or "video".`);
      }
      mode = value;
    } else if (arg.startsWith("--mode=")) {
      const value = arg.slice("--mode=".length);
      if (value !== "still" && value !== "video") {
        throw new Error(`Invalid --mode value: "${value}". Use "still" or "video".`);
      }
      mode = value;
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg.startsWith("--dry-run=")) {
      dryRun = parseBoolValue(arg.slice("--dry-run=".length), "--dry-run");
    } else if (arg === "--safe-zone") {
      safeZone = true;
    } else if (arg.startsWith("--safe-zone=")) {
      safeZone = parseBoolValue(arg.slice("--safe-zone=".length), "--safe-zone");
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!videoId) {
    throw new Error("Missing required argument: --video-id");
  }
  if (!VIDEO_ID_RE.test(videoId)) {
    throw new Error(
      `Invalid --video-id "${videoId}". Use lowercase letters, numbers, '_' or '-' starting with alphanumeric.`,
    );
  }

  return { videoId, mode, dryRun, safeZone };
}

function bytesToMB(bytes: number): number {
  return Number((bytes / (1024 * 1024)).toFixed(2));
}

function runCommand(cmd: string, args: string[], label: string): void {
  const result = spawnSync(cmd, args, {
    cwd: REPO_ROOT,
    stdio: "inherit",
  });
  if (result.error) {
    throw new Error(`${label} failed to start: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`${label} exited with code ${result.status}`);
  }
}

function resolvePythonBin(): string {
  if (process.env.PYTHON_BIN) {
    return process.env.PYTHON_BIN;
  }
  const venvPython = path.join(REPO_ROOT, ".venv", "bin", "python3");
  if (existsSync(venvPython)) {
    return venvPython;
  }
  return "python3";
}

function syncToPublicActiveRun(
  runDir: string,
  timelinePath: string,
  timeline: Timeline,
  publicActiveRunDir: string,
  resolvedImageFiles: Map<string, string>,
): { mediaFileCount: number; imageFileCount: number } {
  rmSync(publicActiveRunDir, { recursive: true, force: true });
  const publicAudioDir = path.join(publicActiveRunDir, "audio");
  mkdirSync(publicAudioDir, { recursive: true });

  for (const segment of timeline.segments) {
    const basename = path.basename(segment.audioPath);
    const srcAudio = path.join(runDir, "audio", basename);
    if (!existsSync(srcAudio)) {
      throw new Error(`Missing segment audio file: ${srcAudio}`);
    }
    copyFileSync(srcAudio, path.join(publicAudioDir, basename));
  }

  copyFileSync(timelinePath, path.join(publicActiveRunDir, "timeline.json"));

  let mediaFileCount = 0;
  const runMediaDir = path.join(runDir, "media");
  if (existsSync(runMediaDir) && statSync(runMediaDir).isDirectory()) {
    const publicMediaDir = path.join(publicActiveRunDir, "media");
    cpSync(runMediaDir, publicMediaDir, { recursive: true });
    mediaFileCount = readdirSync(runMediaDir).filter((name) => !name.startsWith(".tmp_")).length;
  }

  let imageFileCount = 0;
  if (resolvedImageFiles.size > 0) {
    const publicImagesDir = path.join(publicActiveRunDir, "images");
    mkdirSync(publicImagesDir, { recursive: true });
    for (const [slug, srcPath] of resolvedImageFiles.entries()) {
      if (existsSync(srcPath)) {
        copyFileSync(srcPath, path.join(publicImagesDir, `${slug}.jpg`));
        imageFileCount += 1;
      }
    }
  }

  return { mediaFileCount, imageFileCount };
}

function writeQaReport(outDir: string, report: QaReport): string {
  mkdirSync(outDir, { recursive: true });
  const reportPath = path.join(outDir, "qa_report.json");
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf-8");
  return reportPath;
}

async function main(): Promise<number> {
  let options: CliOptions | null;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`✖ ${err instanceof Error ? err.message : String(err)}`);
    printUsage();
    return 2;
  }

  if (!options) {
    return 0;
  }

  const { videoId, mode, dryRun, safeZone } = options;
  const runDir = path.join(REPO_ROOT, "runs", videoId);
  const manifestPath = path.join(runDir, "manifest.json");
  const timelinePath = path.join(runDir, "timeline.json");
  const outDir = path.join(runDir, "out");
  const publicActiveRunDir = path.join(REPO_ROOT, "public", "active-run");

  console.log(
    `=== Stage 1/2C Pipeline — videoId=${videoId}, mode=${mode}, dryRun=${dryRun}, safeZone=${safeZone} ===`,
  );

  // Step (a): Validate manifest & Gate 1
  console.log("\n[1/6] Validating manifest...");
  if (!existsSync(manifestPath)) {
    console.error(`✖ Manifest not found: ${manifestPath}`);
    return 2;
  }

  let rawManifest: unknown;
  try {
    rawManifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
  } catch (err) {
    console.error(
      `✖ Invalid JSON in "${manifestPath}": ${err instanceof Error ? err.message : String(err)}`,
    );
    return 1;
  }

  const parsed = manifestSchema.safeParse(rawManifest);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const p = issue.path.length > 0 ? issue.path.join(".") : "(root)";
      console.error(`✖ [schema] ${p}: ${issue.message}`);
    }
    return 1;
  }

  const manifest = parsed.data;
  const estimatedSec = Number((estimateManifestMs(manifest) / 1000).toFixed(2));
  console.log(
    `✔ Schema valid — ${manifest.videoId} (${manifest.segments.length} segments, status: ${manifest.status}, lang: ${manifest.language})`,
  );
  for (const segment of manifest.segments) {
    const words = countWords(segment.narration);
    const sec = (estimateSegmentMs(segment) / 1000).toFixed(1);
    console.log(`  ${segment.id} [${segment.visualType}] ${words} kata, ~${sec}s`);
  }
  console.log(`  Estimated total: ~${estimatedSec.toFixed(1)}s`);

  const issues = lintManifest(manifest);
  const lintErrors = issues.filter((i) => i.level === "error");
  const lintWarnings = issues.filter((i) => i.level === "warning");

  for (const issue of lintErrors) {
    console.error(`✖ [error]${issue.segmentId ? ` [${issue.segmentId}]` : ""} ${issue.message}`);
  }
  for (const issue of lintWarnings) {
    console.warn(`⚠ [warning]${issue.segmentId ? ` [${issue.segmentId}]` : ""} ${issue.message}`);
  }

  const gate = assertRenderGate(manifest, { dryRun });
  if (!gate.ok) {
    console.error(`✖ [gate] ${gate.message}`);
    return 1;
  }
  console.log(`✔ ${gate.message}`);

  if (lintErrors.length > 0) {
    console.error(`✖ Aborting due to ${lintErrors.length} lint error(s).`);
    return 1;
  }

  const effectiveSafeZone = safeZone ? true : manifest.showSafeZone;

  if (dryRun) {
    const stockQueries = collectStockQueries(manifest);
    console.log(
      `\n[DRY-RUN] Skipping edge-tts, Pixabay API, public sync, and Remotion render (${manifest.segments.length} segments, ~${estimatedSec.toFixed(1)}s).`,
    );
    if (stockQueries.length > 0) {
      console.log(`[DRY-RUN] Stock media queries planned (${stockQueries.length}):`);
      for (const item of stockQueries) {
        const desc = item.query
          ? `query="${item.query}"`
          : item.directUrl
            ? `url="${item.directUrl}"`
            : `local="${item.localFile}"`;
        console.log(`  - ${item.segmentId} (${item.role}): ${desc}`);
      }
    } else {
      console.log("[DRY-RUN] No stock media queries defined in manifest.");
    }

    const imageQueries = manifest.segments
      .filter((s) => Boolean(s.imageQuery))
      .map((s) => ({
        segmentId: s.id,
        query: s.imageQuery!,
        fallback: s.imageQueryFallback,
      }));
    if (imageQueries.length > 0) {
      console.log(`[DRY-RUN] Openverse image queries planned (${imageQueries.length}):`);
      for (const item of imageQueries) {
        const fbNote = item.fallback ? ` (fallback="${item.fallback}")` : "";
        console.log(`  - ${item.segmentId}: imageQuery="${item.query}"${fbNote}`);
      }
    }

    const reportPath = writeQaReport(outDir, {
      videoId,
      mode,
      dryRun: true,
      showSafeZone: effectiveSafeZone,
      generatedAt: new Date().toISOString(),
      durationSec: estimatedSec,
      resolution: `${VIDEO_WIDTH}x${VIDEO_HEIGHT}`,
      fps: VIDEO_FPS,
      fileSizeMB: 0,
      segmentCount: manifest.segments.length,
      warningCount: lintWarnings.length,
      warnings: lintWarnings,
      manifest: {
        status: manifest.status,
        segmentCount: manifest.segments.length,
        estimatedDurationSec: estimatedSec,
      },
      stockQueries,
    });
    console.log(`✔ QA report saved: ${reportPath}`);
    return 0;
  }

  // Step (b): Generate TTS (cache-aware)
  console.log("\n[2/6] Generating TTS & timeline...");
  const pythonBin = resolvePythonBin();
  runCommand(
    pythonBin,
    [path.join(REPO_ROOT, "scripts", "generate_tts.py"), "--manifest", manifestPath, "--no-publish"],
    "generate_tts.py",
  );

  // Step (c): Fetch & cache optional stock media via adapter
  console.log("\n[3/6] Resolving stock media (Pixabay adapter / cache / local)...");
  const stockMediaStats = await resolveStockMediaForRun({
    runDir,
    timelinePath,
    outDir,
    repoRoot: REPO_ROOT,
  });
  console.log(
    `✔ Stock media summary — requests=${stockMediaStats.totalRequests}, resolved=${stockMediaStats.resolvedCount} ` +
      `(cache=${stockMediaStats.cachedCount}, api=${stockMediaStats.apiFetchedCount}, local=${stockMediaStats.localCount}, url=${stockMediaStats.urlCount}), ` +
      `fallback=${stockMediaStats.fallbackCount}`,
  );

  const timeline = timelineSchema.parse(JSON.parse(readFileSync(timelinePath, "utf-8")));

  // Step (c2): Resolve optional Openverse CC0 / Pixabay photos with Vision QA for hybrid segments
  let episodeTopic = videoId;
  for (const [metaFile, key] of [
    ["brief.json", "topic"],
    ["metadata.json", "title"],
  ] as const) {
    const metaPath = path.join(runDir, metaFile);
    if (existsSync(metaPath)) {
      try {
        const parsedMeta = JSON.parse(readFileSync(metaPath, "utf-8")) as Record<string, unknown>;
        const value = parsedMeta[key];
        if (typeof value === "string" && value.trim()) {
          episodeTopic = value.trim();
          break;
        }
      } catch {
        // Ignore malformed optional metadata file
      }
    }
  }

  const unavailableImageSources = new Set<string>();
  const imageSlugCache = new Map<string, OpenverseImageResult | null>();
  const resolvedImageFiles = new Map<string, string>();
  const openverseImageReport: QaOpenverseImageEntry[] = [];
  let madeUncachedImageCall = false;
  let timelineMutated = false;

  const resolveImageQueryCached = async (
    query: string,
    context: { topic?: string; narration?: string; badgeTop?: string },
  ): Promise<{ slug: string; result: OpenverseImageResult | null }> => {
    const slug = slugifyImageQuery(query);
    if (imageSlugCache.has(slug)) {
      return { slug, result: imageSlugCache.get(slug) ?? null };
    }
    if (madeUncachedImageCall) {
      await new Promise((resolve) => setTimeout(resolve, 1200));
    }
    const result = await fetchOpenverseImage(query, {
      unavailableSources: unavailableImageSources,
      repoRoot: REPO_ROOT,
      context,
    });
    if (!result || result.source === "downloaded") {
      madeUncachedImageCall = true;
    }
    imageSlugCache.set(slug, result);
    return { slug, result };
  };

  for (const segment of timeline.segments) {
    if (!segment.imageQuery) {
      continue;
    }
    const context = {
      topic: episodeTopic,
      narration: segment.narration,
      badgeTop: segment.visualType === "scene_3d" ? segment.props.badgeTop : undefined,
    };

    let usedQuery = segment.imageQuery;
    let fallbackQueryUsed: string | undefined;
    let { slug, result: imgResult } = await resolveImageQueryCached(segment.imageQuery, context);

    if (!imgResult && segment.imageQueryFallback) {
      const fbSlug = slugifyImageQuery(segment.imageQueryFallback);
      if (fbSlug !== slug) {
        console.log(
          `  [Image fallback] "${segment.imageQuery}" missed — trying imageQueryFallback="${segment.imageQueryFallback}"...`,
        );
        const fbResolved = await resolveImageQueryCached(segment.imageQueryFallback, context);
        if (fbResolved.result) {
          slug = fbResolved.slug;
          imgResult = fbResolved.result;
          usedQuery = segment.imageQueryFallback;
          fallbackQueryUsed = segment.imageQueryFallback;
        }
      }
    }

    if (imgResult) {
      segment.imageSrc = `active-run/images/${slug}.jpg`;
      resolvedImageFiles.set(slug, imgResult.filePath);
      timelineMutated = true;
      openverseImageReport.push({
        segmentId: segment.id,
        query: usedQuery,
        status: imgResult.source,
        provider: imgResult.provider,
        imageId: imgResult.id,
        title: imgResult.title,
        license: imgResult.license,
        ...(imgResult.visionScore !== undefined ? { visionScore: imgResult.visionScore } : {}),
        ...(imgResult.visionReason ? { visionReason: imgResult.visionReason } : {}),
        ...(fallbackQueryUsed ? { fallbackQueryUsed } : {}),
      });
    } else {
      delete segment.imageSrc;
      openverseImageReport.push({
        segmentId: segment.id,
        query: segment.imageQuery,
        status: "skipped_or_miss",
      });
    }
  }

  // Post-photo camera guard: if two adjacent segments end up as 3D (including photo fallback)
  // with identical preset & cameraMove, rotate the second segment's cameraMove deterministically.
  const cameraMoveCycle = ["orbit_slow", "zoom_in", "pan_side"] as const;
  for (let idx = 1; idx < timeline.segments.length; idx += 1) {
    const prev = timeline.segments[idx - 1];
    const curr = timeline.segments[idx];
    if (
      prev.visualType === "scene_3d" &&
      curr.visualType === "scene_3d" &&
      !prev.imageSrc &&
      !curr.imageSrc &&
      prev.props.preset === curr.props.preset &&
      prev.props.cameraMove === curr.props.cameraMove
    ) {
      const curIdx = cameraMoveCycle.indexOf(curr.props.cameraMove);
      curr.props.cameraMove = cameraMoveCycle[(curIdx + 1) % cameraMoveCycle.length];
      timelineMutated = true;
      console.log(
        `  [guard] Diversified fallback 3D cameraMove on segment "${curr.id}" to "${curr.props.cameraMove}" (same preset "${curr.props.preset}").`,
      );
    }
  }

  if (openverseImageReport.length > 0) {
    const resolvedImages = openverseImageReport.filter((e) => e.status !== "skipped_or_miss").length;
    console.log(
      `✔ Openverse images summary — resolved=${resolvedImages}/${openverseImageReport.length}` +
        (unavailableImageSources.size > 0
          ? `, unavailableHosts=[${Array.from(unavailableImageSources).sort().join(", ")}]`
          : ""),
    );
  }

  if (timelineMutated) {
    writeFileSync(timelinePath, `${JSON.stringify(timeline, null, 2)}\n`, "utf-8");
  }

  const plan = computeSegmentPlacements(
    timeline.segments,
    getThemeTransitionFrames(timeline.theme),
  );
  const has3DScene = manifest.segments.some((s) => s.visualType === "scene_3d");
  if (has3DScene) {
    console.log("  3D scene detected — enabling --gl=swangle (and --concurrency=2 for video render)");
  }

  // Step (d): Sync runs/<id>/ -> public/active-run/
  console.log("\n[4/6] Syncing artifacts to public/active-run/...");
  const { mediaFileCount, imageFileCount } = syncToPublicActiveRun(
    runDir,
    timelinePath,
    timeline,
    publicActiveRunDir,
    resolvedImageFiles,
  );
  console.log(
    `✔ Synced ${timeline.segments.length} audio file(s), ${mediaFileCount} media file(s), ${imageFileCount} photo card image(s), and timeline.json to ${publicActiveRunDir}`,
  );

  const remotion = resolveRemotionBin(REPO_ROOT);
  const inputProps = JSON.stringify({
    timelineSrc: "active-run/timeline.json",
    timeline: null,
    showSafeZone: safeZone ? true : null,
    mediaAvailability: {},
  });

  mkdirSync(outDir, { recursive: true });
  const bundleDir = mkdtempSync(path.join(os.tmpdir(), "faceless-remotion-bundle-"));

  try {
    console.log("\n[5/6] Bundling Remotion composition...");
    runCommand(
      remotion.cmd,
      [
        ...remotion.prefixArgs,
        "bundle",
        "src/index.ts",
        "--out-dir",
        bundleDir,
        "--public-dir",
        "public",
      ],
      "remotion bundle",
    );

    const ffprobeTool = resolveFfmpegTool("ffprobe", REPO_ROOT);
    const ffmpegTool = resolveFfmpegTool("ffmpeg", REPO_ROOT);
    console.log(`  Using ffprobe=${ffprobeTool.source}, ffmpeg=${ffmpegTool.source}`);

    const baseReport: QaReport = {
      videoId,
      mode,
      dryRun: false,
      showSafeZone: effectiveSafeZone,
      generatedAt: new Date().toISOString(),
      durationSec: Number((plan.effectiveTotalFrames / timeline.fps).toFixed(2)),
      resolution: `${timeline.width}x${timeline.height}`,
      fps: timeline.fps,
      fileSizeMB: 0,
      segmentCount: timeline.segments.length,
      warningCount: lintWarnings.length,
      warnings: lintWarnings,
      manifest: {
        status: manifest.status,
        segmentCount: manifest.segments.length,
        estimatedDurationSec: estimatedSec,
      },
      stockMedia: stockMediaStats,
      visual: {
        openverseImages: openverseImageReport,
        unavailableImageSources: Array.from(unavailableImageSources).sort(),
      },
      timeline: {
        totalDurationInFrames: timeline.totalDurationInFrames,
        effectiveTotalFrames: plan.effectiveTotalFrames,
        totalTransitionOverlap: plan.totalTransitionOverlap,
        boundarySource: timeline.boundarySource,
        fps: timeline.fps,
      },
    };

    if (mode === "still") {
      console.log("\n[6/6] Rendering preview stills...");
      for (const name of readdirSync(outDir)) {
        if (/^preview_seg_\d+\.png$/.test(name)) {
          unlinkSync(path.join(outDir, name));
        }
      }

      const selected = selectPreviewSegments(timeline.segments, 4);
      const stills: StillEntry[] = [];
      let totalBytes = 0;

      for (let idx = 0; idx < selected.length; idx += 1) {
        const { segment, segmentIndex } = selected[idx];
        const placement = plan.placements[segmentIndex];
        const midOffset = Math.floor(segment.durationInFrames / 2);
        const frame = Math.min(
          placement.effectiveStartFrame + segment.durationInFrames - 1,
          placement.effectiveStartFrame + midOffset,
        );
        const fileName = `preview_seg_${String(idx + 1).padStart(2, "0")}.png`;
        const outPath = path.join(outDir, fileName);

        const stillArgs = [
          ...remotion.prefixArgs,
          "still",
          bundleDir,
          "Short9x16",
          outPath,
          `--frame=${frame}`,
          `--props=${inputProps}`,
        ];
        if (has3DScene) {
          stillArgs.push("--gl=swangle");
        }
        runCommand(remotion.cmd, stillArgs, `remotion still ${fileName}`);

        const sizeBytes = statSync(outPath).size;
        totalBytes += sizeBytes;
        const probe = probeMedia(outPath, REPO_ROOT);
        const entry: StillEntry = {
          file: fileName,
          segmentId: segment.id,
          segmentIndex,
          visualType: segment.visualType,
          frame,
          width: probe.width ?? timeline.width,
          height: probe.height ?? timeline.height,
          fileSizeBytes: sizeBytes,
          fileSizeMB: bytesToMB(sizeBytes),
        };
        stills.push(entry);
        console.log(
          `  ✔ ${fileName} (seg #${segmentIndex + 1} ${segment.id}, frame=${frame}, ${entry.fileSizeMB} MB)`,
        );
      }

      baseReport.stills = stills;
      baseReport.fileSizeMB = bytesToMB(totalBytes);
    } else {
      console.log("\n[6/6] Rendering video & mastering audio (-14 LUFS)...");
      const rawPath = path.join(outDir, "raw_short.mp4");
      const masterFileName = `${videoId}_short.mp4`;
      const masterPath = path.join(outDir, masterFileName);

      const renderArgs = [
        ...remotion.prefixArgs,
        "render",
        bundleDir,
        "Short9x16",
        rawPath,
        "--codec=h264",
        "--pixel-format=yuv420p",
        `--props=${inputProps}`,
      ];
      if (has3DScene) {
        renderArgs.push("--gl=swangle", "--concurrency=2");
      }
      runCommand(remotion.cmd, renderArgs, "remotion render");

      if (!existsSync(rawPath) || statSync(rawPath).size === 0) {
        throw new Error(`Rendered raw video is missing or empty: ${rawPath}`);
      }

      const audioAssets = ensureAudioAssets({ repoRoot: REPO_ROOT });
      const effectiveBgmMood = resolveBgmMood(manifest.theme, manifest.bgmMood);
      const bgmSelection = selectBgmTrack({
        repoRoot: REPO_ROOT,
        videoId,
        bgmMood: effectiveBgmMood,
        placeholderPath: audioAssets.bgmPlaceholder,
      });
      const sfxPaths = resolveSfxPaths(REPO_ROOT, audioAssets);

      const sfxCues: SfxCue[] = [];
      const unavailableSources = new Set<string>();
      const openverseReport: QaOpenverseEntry[] = [];
      const slugCache = new Map<string, OpenverseSfxResult | null>();
      let madeUncachedOpenverseCall = false;

      if (timeline.enableSfx) {
        const lastIndex = timeline.segments.length - 1;
        for (let idx = 0; idx < timeline.segments.length; idx += 1) {
          const segment = timeline.segments[idx];
          const placement = plan.placements[idx];
          const startMs = Math.round((placement.effectiveStartFrame / timeline.fps) * 1000);
          const segDurationSec = placement.durationInFrames / timeline.fps;

          if (idx >= 1) {
            sfxCues.push({
              kind: "whoosh",
              path: sfxPaths.whoosh,
              delayMs: Math.max(0, startMs - 60),
              volume: 0.14,
            });
          }

          if (
            segment.visualType === "scene_3d" &&
            (segment.props.badgeTop || segment.props.calloutLabel)
          ) {
            sfxCues.push({
              kind: "pop",
              path: sfxPaths.pop,
              delayMs: startMs + 120,
              volume: 0.1,
            });
          }

          const isBoostedPiston =
            segment.visualType === "scene_3d" &&
            segment.props.preset === "engine_piston" &&
            segment.props.boosted === true;
          if (idx === lastIndex || isBoostedPiston) {
            sfxCues.push({
              kind: "ding",
              path: sfxPaths.ding,
              delayMs: startMs + 100,
              volume: 0.09,
            });
          }

          if (segment.sfxQuery) {
            const slug = slugifySfxQuery(segment.sfxQuery);
            let ovResult: OpenverseSfxResult | null;
            if (slugCache.has(slug)) {
              ovResult = slugCache.get(slug) ?? null;
            } else {
              if (madeUncachedOpenverseCall) {
                await new Promise((resolve) => setTimeout(resolve, 1200));
              }
              ovResult = await fetchOpenverseSfx(segment.sfxQuery, {
                unavailableSources,
                repoRoot: REPO_ROOT,
              });
              if (!ovResult || ovResult.source === "downloaded") {
                madeUncachedOpenverseCall = true;
              }
              slugCache.set(slug, ovResult);
            }

            if (ovResult) {
              const maxDur = Math.max(0.25, Math.min(2.2, segDurationSec - 0.3));
              sfxCues.push({
                kind: "openverse",
                path: ovResult.filePath,
                delayMs: startMs + 200,
                volume: 0.16,
                maxDurationSec: maxDur,
                fadeInSec: 0.05,
                fadeOutSec: 0.25,
              });
              openverseReport.push({
                segmentId: segment.id,
                query: segment.sfxQuery,
                status: ovResult.source,
                provider: ovResult.provider,
                soundId: ovResult.id,
                title: ovResult.title,
                license: ovResult.license,
              });
            } else {
              openverseReport.push({
                segmentId: segment.id,
                query: segment.sfxQuery,
                status: "skipped_or_miss",
              });
            }
          }
        }
      }

      const effectiveDurationSec = plan.effectiveTotalFrames / timeline.fps;

      console.log(
        `  Audio plan — mood=${effectiveBgmMood}, bgm=${bgmSelection.bgmFile ?? "none"}` +
          `${bgmSelection.bgmIsPlaceholder ? " (placeholder)" : ""}, sfxCues=${sfxCues.length}` +
          `, openverse=${openverseReport.filter((e) => e.status !== "skipped_or_miss").length}/${openverseReport.length}`,
      );

      const { loudness, audioMix } = masterAudioMixAndLoudnorm({
        inputPath: rawPath,
        outputPath: masterPath,
        repoRoot: REPO_ROOT,
        bgmPath: bgmSelection.bgmPath,
        bgmFile: bgmSelection.bgmFile,
        bgmIsPlaceholder: bgmSelection.bgmIsPlaceholder,
        bgmVolumeDb: timeline.bgmVolumeDb,
        sfxCues,
        enableSfx: timeline.enableSfx,
        durationSec: effectiveDurationSec,
      });

      unlinkSync(rawPath);
      console.log(
        `  ✔ Mastered ${masterFileName} (${loudness.mode}, ffmpeg=${loudness.ffmpegSource}, bgm=${audioMix.bgmApplied}, sfx=${audioMix.sfxCount}); removed raw_short.mp4`,
      );

      const fileSizeBytes = statSync(masterPath).size;
      const probe = probeMedia(masterPath, REPO_ROOT);

      baseReport.durationSec = probe.durationSec ?? baseReport.durationSec;
      baseReport.resolution = probe.resolution ?? baseReport.resolution;
      baseReport.fps = probe.fps ?? baseReport.fps;
      baseReport.fileSizeMB = bytesToMB(fileSizeBytes);
      baseReport.audio = {
        bgmMood: effectiveBgmMood,
        bgmFile: audioMix.bgmFile,
        bgmIsPlaceholder: audioMix.bgmIsPlaceholder,
        sfxCueCount: audioMix.sfxCount,
        sfxBreakdown: audioMix.sfxBreakdown,
        sidechainDucking: audioMix.sidechainDucking,
        openverse: openverseReport,
        unavailableSfxSources: Array.from(unavailableSources).sort(),
      };
      baseReport.video = {
        file: masterFileName,
        fileSizeBytes,
        fileSizeMB: bytesToMB(fileSizeBytes),
        probe,
        loudness,
        audioMix,
      };
    }

    const reportPath = writeQaReport(outDir, baseReport);
    console.log("\n=== Pipeline Complete ===");
    console.log(
      `  Duration   : ${baseReport.durationSec}s (${plan.effectiveTotalFrames}f, overlap=-${plan.totalTransitionOverlap}f)`,
    );
    console.log(`  Resolution : ${baseReport.resolution}`);
    console.log(`  FPS        : ${baseReport.fps}`);
    console.log(`  Size       : ${baseReport.fileSizeMB} MB`);
    console.log(`  Warnings   : ${baseReport.warningCount}`);
    console.log(`  QA Report  : ${reportPath}`);
    return 0;
  } finally {
    rmSync(bundleDir, { recursive: true, force: true });
  }
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(`✖ ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
