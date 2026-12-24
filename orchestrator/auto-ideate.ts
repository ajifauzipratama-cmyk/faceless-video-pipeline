import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { countWords, estimateManifestMs } from "../src/lib/estimate";
import type { Manifest } from "../src/schema/manifest";
import {
  metadataSchema,
  normalizeMetadataCandidate,
  runCopywriterAgent,
  validateAndGuardManifest,
  type ManifestValidationResult,
  type VideoMetadata,
} from "./agents/agent-copywriter";
import { runCriticAgent, type CriticReview } from "./agents/agent-critic";
import { briefSchema, runResearcherAgent, type Brief } from "./agents/agent-researcher";
import type {
  NeedsAssetEntry,
  PresetsCatalog,
  RssItem,
  TopicHistoryEntry,
  UnmatchedRssIdea,
} from "./agents/types";
import { DEFAULT_GEMINI_MODEL } from "./lib/gemini-client";

type CliOptions = {
  dryRun: boolean;
  autoApprove: boolean;
  topic?: string;
  count: number;
  resumeVideoId?: string;
};

type RssFeedConfig = {
  name: string;
  url: string;
};

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");
const CATALOG_PATH = path.join(REPO_ROOT, "src", "config", "presets-catalog.json");
const RUNS_DIR = path.join(REPO_ROOT, "runs");
const HISTORY_PATH = path.join(RUNS_DIR, "topic-history.json");
const NEEDS_ASSET_PATH = path.join(RUNS_DIR, "needs-asset.json");

const ID_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;
const RSS_TIMEOUT_MS = 10_000;
const TELEGRAM_TIMEOUT_MS = 10_000;
const MAX_ITEMS_PER_FEED = 10;
const MAX_PROGRAMMATIC_REVISIONS = 2;
const MAX_EDITORIAL_REVISIONS = 1;

const RSS_FEEDS: RssFeedConfig[] = [
  { name: "Jalopnik", url: "https://jalopnik.com/rss" },
  { name: "Motor1", url: "https://www.motor1.com/rss/news/all/" },
  { name: "Road & Track", url: "https://www.roadandtrack.com/rss/all.xml/" },
];

function printUsage(): void {
  console.log(
    [
      "Usage: npm run ideate -- [--dry-run] [--auto-approve] [--topic \"<topic>\"] [--count <N>] [--resume <videoId>]",
      "",
      "Options:",
      "  --dry-run             Validate & preview output without writing files or sending Telegram",
      "  --auto-approve        Save manifest & history directly as \"approved\" for autopilot render",
      "  --topic <text>        Force a specific automotive topic instead of RSS/evergreen selection",
      "  --count <N>           Number of draft episodes to generate (default: 1)",
      "  --resume <videoId>    Resume an interrupted run using existing brief/draft artifacts in runs/<videoId>/",
      "  -h, --help            Show this help message",
      "",
      "Environment variables:",
      "  GEMINI_API_KEY         (required) Gemini API key sent via x-goog-api-key header",
      "  GEMINI_MODEL           (optional) Default: gemini-3.5-flash-lite",
      "  GEMINI_FALLBACK_MODEL  (optional) Fallback model tried on 429/503 after retries fail",
      "  AUTO_APPROVE           (optional) Set true/1/yes to enable --auto-approve",
      "  TELEGRAM_BOT_TOKEN     (optional) Bot token for draft/autopilot summary notification",
      "  TELEGRAM_CHAT_ID       (optional) Chat ID for draft/autopilot summary notification",
    ].join("\n"),
  );
}

function parseBool(raw: string, flagName: string): boolean {
  const lowered = raw.toLowerCase();
  if (lowered === "true" || lowered === "1" || lowered === "yes") {
    return true;
  }
  if (lowered === "false" || lowered === "0" || lowered === "no") {
    return false;
  }
  throw new Error(`Invalid boolean value for ${flagName}: "${raw}"`);
}

function parsePositiveInt(raw: string, flagName: string): number {
  const num = Number.parseInt(raw, 10);
  if (!Number.isInteger(num) || num < 1 || num > 10 || String(num) !== raw.trim()) {
    throw new Error(`Invalid integer value for ${flagName}: "${raw}" (expected 1–10)`);
  }
  return num;
}

function isTruthyEnv(raw: string | undefined): boolean {
  if (!raw) {
    return false;
  }
  const lowered = raw.trim().toLowerCase();
  return lowered === "true" || lowered === "1" || lowered === "yes";
}

function parseArgs(argv: string[]): CliOptions | null {
  let dryRun = false;
  let autoApprove = isTruthyEnv(process.env.AUTO_APPROVE);
  let topic: string | undefined;
  let count = 1;
  let countSpecified = false;
  let resumeVideoId: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      printUsage();
      return null;
    }
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg.startsWith("--dry-run=")) {
      dryRun = parseBool(arg.slice("--dry-run=".length), "--dry-run");
    } else if (arg === "--auto-approve") {
      autoApprove = true;
    } else if (arg.startsWith("--auto-approve=")) {
      autoApprove = parseBool(arg.slice("--auto-approve=".length), "--auto-approve");
    } else if (arg === "--topic") {
      const value = argv[++i];
      if (!value || !value.trim()) {
        throw new Error("Missing value for --topic");
      }
      topic = value.trim();
    } else if (arg.startsWith("--topic=")) {
      const value = arg.slice("--topic=".length).trim();
      if (!value) {
        throw new Error("Missing value for --topic");
      }
      topic = value;
    } else if (arg === "--count") {
      const value = argv[++i];
      if (!value) {
        throw new Error("Missing value for --count");
      }
      count = parsePositiveInt(value, "--count");
      countSpecified = true;
    } else if (arg.startsWith("--count=")) {
      count = parsePositiveInt(arg.slice("--count=".length), "--count");
      countSpecified = true;
    } else if (arg === "--resume") {
      const value = argv[++i];
      if (!value || !value.trim()) {
        throw new Error("Missing value for --resume");
      }
      resumeVideoId = value.trim();
    } else if (arg.startsWith("--resume=")) {
      const value = arg.slice("--resume=".length).trim();
      if (!value) {
        throw new Error("Missing value for --resume");
      }
      resumeVideoId = value;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (resumeVideoId !== undefined) {
    if (!ID_PATTERN.test(resumeVideoId)) {
      throw new Error(
        `Invalid videoId for --resume: "${resumeVideoId}" (must match /^[a-z0-9][a-z0-9_-]*$/)`,
      );
    }
    if (countSpecified && count > 1) {
      throw new Error("--resume cannot be combined with --count > 1.");
    }
  }

  return { dryRun, autoApprove, topic, count, resumeVideoId };
}

function writeGithubOutputs(entries: Record<string, string>): void {
  const outputPath = process.env.GITHUB_OUTPUT?.trim();
  if (!outputPath) {
    return;
  }
  const lines = Object.entries(entries).map(([k, v]) => `${k}=${v}`);
  appendFileSync(outputPath, `${lines.join("\n")}\n`, "utf-8");
}

function readJsonFile<T>(filePath: string): T {
  const raw = readFileSync(filePath, "utf-8");
  return JSON.parse(raw) as T;
}

function writeJsonFile(filePath: string, data: unknown): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf-8");
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => {
      const num = Number.parseInt(code, 10);
      return Number.isFinite(num) ? String.fromCodePoint(num) : "";
    })
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTagValue(block: string, tagName: string): string | undefined {
  const match = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)</${tagName}>`, "i").exec(block);
  if (!match) {
    return undefined;
  }
  const cleaned = decodeXmlEntities(match[1]);
  return cleaned || undefined;
}

function extractAtomLink(block: string): string | undefined {
  const hrefMatch = /<link\b[^>]*href=["']([^"']+)["'][^>]*>/i.exec(block);
  if (hrefMatch) {
    return decodeXmlEntities(hrefMatch[1]);
  }
  return extractTagValue(block, "link");
}

function parseRssXml(xml: string, source: string, maxItems: number): RssItem[] {
  const items: RssItem[] = [];
  const blockRe = /<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let match: RegExpExecArray | null;

  while ((match = blockRe.exec(xml)) !== null && items.length < maxItems) {
    const block = match[2];
    const title = extractTagValue(block, "title");
    if (!title) {
      continue;
    }
    const link = extractAtomLink(block);
    items.push({ source, title, link });
  }

  return items;
}

async function fetchRssHeadlines(): Promise<RssItem[]> {
  const results: RssItem[] = [];

  for (const feed of RSS_FEEDS) {
    try {
      const response = await fetch(feed.url, {
        headers: {
          "User-Agent": "faceless-video-pipeline/0.1 (RSS ideation bot)",
          Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml",
        },
        signal: AbortSignal.timeout(RSS_TIMEOUT_MS),
      });

      if (!response.ok) {
        console.warn(`⚠ RSS ${feed.name} returned HTTP ${response.status} — skipped.`);
        continue;
      }

      const xml = await response.text();
      const parsed = parseRssXml(xml, feed.name, MAX_ITEMS_PER_FEED);
      console.log(`  RSS ${feed.name}: ${parsed.length} headline(s)`);
      results.push(...parsed);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`⚠ RSS ${feed.name} failed (${msg}) — skipped.`);
    }
  }

  return results;
}

function collectMetadataErrors(
  metadataCheck: ReturnType<typeof metadataSchema.safeParse>,
): string[] {
  if (metadataCheck.success) {
    return [];
  }
  return metadataCheck.error.issues.map((issue) => {
    const fieldPath = issue.path.length > 0 ? issue.path.join(".") : "(root)";
    return `[metadata] ${fieldPath}: ${issue.message}`;
  });
}

function escapeTelegramHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function formatTelegramMessage(
  manifest: Manifest,
  brief: Brief,
  metadata: VideoMetadata,
  criticReview: CriticReview,
  revised: boolean,
  autoApproved: boolean,
): string {
  const hook = manifest.segments[0]?.narration ?? "";
  const segLines = manifest.segments.map((seg, i) => {
    const preset = seg.visualType === "scene_3d" ? seg.props.preset : seg.visualType;
    const visualTag = seg.imageQuery
      ? `PHOTO: "${seg.imageQuery}" | fallback: ${preset}`
      : preset;
    const badge = seg.visualType === "scene_3d" && seg.props.badgeTop ? ` — ${seg.props.badgeTop}` : "";
    return `${i + 1}. <code>${escapeTelegramHtml(seg.id)}</code> [${escapeTelegramHtml(visualTag)}]${escapeTelegramHtml(badge)}`;
  });

  const criticLabel = revised
    ? `${criticReview.score}/10 (revised after critic)`
    : `${criticReview.score}/10 (approved)`;

  const footer = autoApproved
    ? [
        `<b>Autopilot Status:</b>`,
        `Auto-approved and queued for <b>Render Short</b>. You will receive the video once rendering finishes.`,
      ]
    : [
        `<b>Approve &amp; Render:</b>`,
        `1. Edit <code>runs/${escapeTelegramHtml(manifest.videoId)}/manifest.json</code> → set <code>"status": "approved"</code>`,
        `2. Run <b>Render Short</b> workflow in GitHub Actions (<code>video_id=${escapeTelegramHtml(manifest.videoId)}</code>, <code>render_mode=video</code>)`,
      ];

  return [
    autoApproved
      ? `<b>🤖 Autopilot Short Approved &amp; Rendering</b>`
      : `<b>🎬 New Draft Short Ready</b>`,
    `<b>ID:</b> <code>${escapeTelegramHtml(manifest.videoId)}</code>`,
    `<b>Title:</b> ${escapeTelegramHtml(metadata.title)}`,
    `<b>Topic:</b> ${escapeTelegramHtml(brief.topic)}`,
    `<b>Critic:</b> ${escapeTelegramHtml(criticLabel)}`,
    `<b>Hook:</b> "${escapeTelegramHtml(hook)}"`,
    "",
    `<b>Segments (${manifest.segments.length}):</b>`,
    ...segLines,
    "",
    ...footer,
  ].join("\n");
}

async function sendTelegramNotification(
  manifest: Manifest,
  brief: Brief,
  metadata: VideoMetadata,
  criticReview: CriticReview,
  revised: boolean,
  autoApproved: boolean,
): Promise<void> {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (!botToken || !chatId) {
    console.log("  Telegram: skipped (TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID not set)");
    return;
  }

  const endpoint = `https://api.telegram.org/bot${botToken}/sendMessage`;
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: formatTelegramMessage(
          manifest,
          brief,
          metadata,
          criticReview,
          revised,
          autoApproved,
        ),
        parse_mode: "HTML",
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
    });

    if (!response.ok) {
      console.warn(
        `⚠ Telegram notification failed (HTTP ${response.status}) — continuing without failing job.`,
      );
      return;
    }
    console.log(
      autoApproved ? "✔ Telegram autopilot summary sent." : "✔ Telegram draft summary sent.",
    );
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const safeMsg = rawMsg.replaceAll(botToken, "[REDACTED]");
    console.warn(`⚠ Telegram notification error (${safeMsg}) — continuing without failing job.`);
  }
}

function appendNeedsAsset(ideas: UnmatchedRssIdea[]): number {
  if (ideas.length === 0) {
    return 0;
  }
  const existing = existsSync(NEEDS_ASSET_PATH)
    ? readJsonFile<NeedsAssetEntry[]>(NEEDS_ASSET_PATH)
    : [];
  const seenTopics = new Set(existing.map((e) => e.topic.toLowerCase().trim()));
  const nowIso = new Date().toISOString();

  let added = 0;
  for (const idea of ideas.slice(0, 2)) {
    const key = idea.topic.toLowerCase().trim();
    if (seenTopics.has(key)) {
      continue;
    }
    existing.push({
      topic: idea.topic,
      source: idea.source,
      missingAsset: idea.missingAsset,
      discoveredAt: nowIso,
    });
    seenTopics.add(key);
    added += 1;
  }

  if (added > 0) {
    writeJsonFile(NEEDS_ASSET_PATH, existing);
  }
  return added;
}

function upsertHistoryEntry(history: TopicHistoryEntry[], entry: TopicHistoryEntry): void {
  const existingIdx = history.findIndex((item) => item.videoId === entry.videoId);
  if (existingIdx >= 0) {
    history[existingIdx] = entry;
  } else {
    history.push(entry);
  }
}

async function generateOneEpisode(
  options: CliOptions,
  catalog: PresetsCatalog,
  allowedPresets: Set<string>,
  rssItems: RssItem[],
  history: TopicHistoryEntry[],
  apiKey: string,
  model: string,
  episodeIndex: number,
): Promise<{ ok: boolean; videoId?: string }> {
  const modeLabel = options.resumeVideoId ? `, resume=${options.resumeVideoId}` : "";
  console.log(
    `\n=== Ideating episode ${episodeIndex + 1}/${options.count} (model=${model}, dryRun=${options.dryRun}, autoApprove=${options.autoApprove}${modeLabel}) ===`,
  );

  // ---------------------------------------------------------------------------
  // Stage 1/3: Researcher (produces brief.json)
  // ---------------------------------------------------------------------------
  let brief: Brief;
  let unmatchedRssIdeas: UnmatchedRssIdea[] = [];

  if (options.resumeVideoId) {
    const briefPath = path.join(RUNS_DIR, options.resumeVideoId, "brief.json");
    if (!existsSync(briefPath)) {
      throw new Error(
        `Cannot resume "${options.resumeVideoId}": missing ${path.relative(REPO_ROOT, briefPath)}`,
      );
    }
    brief = briefSchema.parse(readJsonFile<unknown>(briefPath));
    if (brief.videoId !== options.resumeVideoId) {
      throw new Error(
        `Brief videoId mismatch in ${path.relative(REPO_ROOT, briefPath)}: expected "${options.resumeVideoId}", got "${brief.videoId}"`,
      );
    }
    console.log(`  [1/3 Researcher] Skipped (loaded ${path.relative(REPO_ROOT, briefPath)})`);
  } else {
    console.log("  [1/3 Researcher] Selecting topic and building brief...");
    const researcherResult = await runResearcherAgent({
      rssItems,
      topicHistory: history,
      catalog,
      allowedPresets,
      runsDir: RUNS_DIR,
      forcedTopic: episodeIndex === 0 ? options.topic : undefined,
      apiKey,
      model,
    });
    brief = researcherResult.brief;
    unmatchedRssIdeas = researcherResult.unmatchedRssIdeas;

    if (!options.dryRun) {
      const briefPath = path.join(RUNS_DIR, brief.videoId, "brief.json");
      writeJsonFile(briefPath, brief);
      console.log(`  ✔ Wrote ${path.relative(REPO_ROOT, briefPath)}`);
      if (unmatchedRssIdeas.length > 0) {
        const added = appendNeedsAsset(unmatchedRssIdeas);
        if (added > 0) {
          console.log(
            `  ✔ Appended ${added} idea(s) to ${path.relative(REPO_ROOT, NEEDS_ASSET_PATH)}`,
          );
        }
      }
    }
  }

  console.log(`  Topic          : ${brief.topic}`);
  console.log(`  Video ID       : ${brief.videoId}`);
  console.log(`  Target presets : ${brief.targetPresets.join(", ")}`);
  if (brief.sourceHeadline) {
    console.log(`  Source         : ${brief.sourceHeadline}`);
  }
  if (unmatchedRssIdeas.length > 0) {
    console.log(`  Needs-asset    : ${unmatchedRssIdeas.length} RSS idea(s) captured`);
  }

  const runDir = path.join(RUNS_DIR, brief.videoId);
  const draftManifestPath = path.join(runDir, "draft-manifest.json");
  const metadataPath = path.join(runDir, "metadata.json");
  const criticReviewPath = path.join(runDir, "critic-review.json");
  const manifestPath = path.join(runDir, "manifest.json");

  const allowSinglePreset = brief.targetPresets.length === 1;
  const collectValidationErrors = (
    manifestCheck: ManifestValidationResult,
    metadataCheck: ReturnType<typeof metadataSchema.safeParse>,
  ): string[] => [
    ...(manifestCheck.ok ? [] : manifestCheck.errors),
    ...collectMetadataErrors(metadataCheck),
  ];

  // ---------------------------------------------------------------------------
  // Stage 2/3: Copywriter (produces draft-manifest.json & metadata.json)
  // ---------------------------------------------------------------------------
  let currentRawManifest: unknown;
  let currentRawMetadata: unknown;
  let currentManifestCheck: ManifestValidationResult;
  let currentMetadataCheck: ReturnType<typeof metadataSchema.safeParse>;

  const persistDraftFiles = (): void => {
    if (options.dryRun) {
      return;
    }
    if (currentRawManifest && typeof currentRawManifest === "object") {
      writeJsonFile(draftManifestPath, currentRawManifest);
      console.log(`  ✔ Saved ${path.relative(REPO_ROOT, draftManifestPath)}`);
    }
    if (currentMetadataCheck.success) {
      writeJsonFile(metadataPath, currentMetadataCheck.data);
      console.log(`  ✔ Saved ${path.relative(REPO_ROOT, metadataPath)}`);
    }
  };

  if (options.resumeVideoId && existsSync(draftManifestPath) && existsSync(metadataPath)) {
    currentRawManifest = readJsonFile<unknown>(draftManifestPath);
    const loadedMetadata = readJsonFile<unknown>(metadataPath);
    currentRawMetadata = normalizeMetadataCandidate(loadedMetadata);
    currentManifestCheck = validateAndGuardManifest(
      currentRawManifest,
      brief.videoId,
      allowedPresets,
      { allowSinglePreset },
    );
    currentMetadataCheck = metadataSchema.safeParse(currentRawMetadata);
    console.log(
      `  [2/3 Copywriter] Skipped (loaded ${path.relative(REPO_ROOT, draftManifestPath)} & ${path.relative(REPO_ROOT, metadataPath)})`,
    );
  } else {
    console.log("  [2/3 Copywriter] Drafting manifest and YouTube Shorts metadata...");
    const draftResult = await runCopywriterAgent({
      brief,
      catalog,
      allowedPresets,
      apiKey,
      model,
    });
    currentRawManifest = draftResult.manifestCheck.ok
      ? draftResult.manifestCheck.manifest
      : draftResult.rawManifest;
    currentRawMetadata = draftResult.metadataCheck.success
      ? draftResult.metadataCheck.data
      : draftResult.rawMetadata;
    currentManifestCheck = draftResult.manifestCheck;
    currentMetadataCheck = draftResult.metadataCheck;
    persistDraftFiles();
  }

  for (const warning of currentManifestCheck.warnings) {
    console.warn(`  ⚠ ${warning}`);
  }

  // Run programmatic validation & repairs BEFORE calling Critic (max 2 programmatic revisions).
  let programmaticRevisionsUsed = 0;
  let validationErrors = collectValidationErrors(currentManifestCheck, currentMetadataCheck);

  while (validationErrors.length > 0 && programmaticRevisionsUsed < MAX_PROGRAMMATIC_REVISIONS) {
    programmaticRevisionsUsed += 1;
    console.log(
      `  [Programmatic Revision ${programmaticRevisionsUsed}/${MAX_PROGRAMMATIC_REVISIONS}] Fixing ${validationErrors.length} validation error(s) before Critic...`,
    );
    for (const err of validationErrors) {
      console.log(`    - ${err}`);
    }

    const fixResult = await runCopywriterAgent({
      brief,
      catalog,
      allowedPresets,
      apiKey,
      model,
      revisionFeedback: {
        validationErrors,
        previousDraft: {
          manifest: currentRawManifest,
          metadata: currentRawMetadata,
        },
      },
    });

    currentRawManifest = fixResult.manifestCheck.ok
      ? fixResult.manifestCheck.manifest
      : fixResult.rawManifest;
    currentRawMetadata = fixResult.metadataCheck.success
      ? fixResult.metadataCheck.data
      : fixResult.rawMetadata;
    currentManifestCheck = fixResult.manifestCheck;
    currentMetadataCheck = fixResult.metadataCheck;
    persistDraftFiles();

    validationErrors = collectValidationErrors(currentManifestCheck, currentMetadataCheck);
  }

  if (validationErrors.length > 0 || !currentManifestCheck.ok || !currentMetadataCheck.success) {
    console.error(
      `✖ Programmatic validation still failed for "${brief.videoId}" after ${programmaticRevisionsUsed} revision(s); aborting before Critic. Final manifest.json was NOT written.`,
    );
    for (const err of validationErrors) {
      console.error(`    - ${err}`);
    }
    return { ok: false };
  }

  // ---------------------------------------------------------------------------
  // Stage 3/3: Critic Review (receives programmatically validated draft)
  // ---------------------------------------------------------------------------
  console.log("  [3/3 Critic] Auditing accuracy, physicalFacts, labels, and flow...");
  const criticReview = await runCriticAgent({
    brief,
    draftManifest: currentManifestCheck.manifest,
    catalog,
    apiKey,
    model,
  });

  if (!options.dryRun) {
    writeJsonFile(criticReviewPath, criticReview);
    console.log(`  ✔ Wrote ${path.relative(REPO_ROOT, criticReviewPath)}`);
  }

  const criticalCount = criticReview.issues.filter((i) => i.severity === "critical").length;
  const minorCount = criticReview.issues.filter((i) => i.severity === "minor").length;
  console.log(
    `  Critic result  : approved=${criticReview.approved}, score=${criticReview.score}/10 (${criticalCount} critical, ${minorCount} minor)`,
  );
  for (const issue of criticReview.issues) {
    console.log(
      `    - [${issue.severity}]${issue.segmentId ? ` (${issue.segmentId})` : ""} ${issue.problem}`,
    );
  }

  // ---------------------------------------------------------------------------
  // Optional editorial revision pass (at most 1 re-call for Critic issues)
  // ---------------------------------------------------------------------------
  let revised = false;
  if (!criticReview.approved && MAX_EDITORIAL_REVISIONS > 0) {
    revised = true;
    console.log(
      `  [Editorial Revision 1/${MAX_EDITORIAL_REVISIONS}] Re-running Copywriter to fix ${criticalCount} critical Critic issue(s)...`,
    );

    const revisedResult = await runCopywriterAgent({
      brief,
      catalog,
      allowedPresets,
      apiKey,
      model,
      revisionFeedback: {
        criticIssues: criticReview.issues,
        previousDraft: {
          manifest: currentRawManifest,
          metadata: currentRawMetadata,
        },
      },
    });

    currentRawManifest = revisedResult.manifestCheck.ok
      ? revisedResult.manifestCheck.manifest
      : revisedResult.rawManifest;
    currentRawMetadata = revisedResult.metadataCheck.success
      ? revisedResult.metadataCheck.data
      : revisedResult.rawMetadata;
    currentManifestCheck = revisedResult.manifestCheck;
    currentMetadataCheck = revisedResult.metadataCheck;
    persistDraftFiles();

    // If the editorial rewrite introduced programmatic errors, spend remaining programmatic budget.
    validationErrors = collectValidationErrors(currentManifestCheck, currentMetadataCheck);
    while (validationErrors.length > 0 && programmaticRevisionsUsed < MAX_PROGRAMMATIC_REVISIONS) {
      programmaticRevisionsUsed += 1;
      console.log(
        `  [Programmatic Revision ${programmaticRevisionsUsed}/${MAX_PROGRAMMATIC_REVISIONS}] Repairing ${validationErrors.length} error(s) introduced by editorial rewrite...`,
      );
      for (const err of validationErrors) {
        console.log(`    - ${err}`);
      }

      const repairResult = await runCopywriterAgent({
        brief,
        catalog,
        allowedPresets,
        apiKey,
        model,
        revisionFeedback: {
          validationErrors,
          previousDraft: {
            manifest: currentRawManifest,
            metadata: currentRawMetadata,
          },
        },
      });

      currentRawManifest = repairResult.manifestCheck.ok
        ? repairResult.manifestCheck.manifest
        : repairResult.rawManifest;
      currentRawMetadata = repairResult.metadataCheck.success
        ? repairResult.metadataCheck.data
        : repairResult.rawMetadata;
      currentManifestCheck = repairResult.manifestCheck;
      currentMetadataCheck = repairResult.metadataCheck;
      persistDraftFiles();

      validationErrors = collectValidationErrors(currentManifestCheck, currentMetadataCheck);
    }
  }

  // ---------------------------------------------------------------------------
  // Final validation & Stage 5A programmatic guards
  // ---------------------------------------------------------------------------
  const finalManifestCheck = currentManifestCheck.ok
    ? validateAndGuardManifest(currentManifestCheck.manifest, brief.videoId, allowedPresets, {
        allowSinglePreset,
      })
    : currentManifestCheck;
  const finalMetadataCheck = currentMetadataCheck;

  const finalErrors = collectValidationErrors(finalManifestCheck, finalMetadataCheck);

  if (finalErrors.length > 0 || !finalManifestCheck.ok || !finalMetadataCheck.success) {
    console.error(
      `✖ Final validation failed for "${brief.videoId}" (${finalErrors.length} error(s)). Final manifest.json was NOT written.`,
    );
    for (const err of finalErrors) {
      console.error(`    - ${err}`);
    }
    return { ok: false };
  }

  const validatedManifest = finalManifestCheck.manifest;
  const metadata = finalMetadataCheck.data;

  const presetsUsed = Array.from(
    new Set(
      validatedManifest.segments
        .filter((s) => s.visualType === "scene_3d")
        .map((s) => s.props.preset),
    ),
  );
  const estSec = (estimateManifestMs(validatedManifest) / 1000).toFixed(1);

  console.log(
    `✔ Manifest valid — ${validatedManifest.videoId} (${validatedManifest.segments.length} segments, ~${estSec}s est, presets: ${presetsUsed.join(", ")})`,
  );
  console.log(`✔ Metadata valid — "${metadata.title}" (${metadata.hashtags.join(" ")})`);

  if (options.dryRun) {
    console.log("  [dry-run] Skipping file writes and Telegram notification.");
    console.log(`  [dry-run] Title  : ${metadata.title}`);
    console.log(`  [dry-run] Critic : ${criticReview.score}/10 (revised=${revised})`);
    for (const seg of validatedManifest.segments) {
      const preset = seg.visualType === "scene_3d" ? seg.props.preset : seg.visualType;
      const visualTag = seg.imageQuery
        ? `PHOTO: "${seg.imageQuery}" | fallback: ${preset}`
        : preset;
      console.log(`    - ${seg.id} [${visualTag}] (${countWords(seg.narration)}w): "${seg.narration}"`);
    }
    upsertHistoryEntry(history, {
      videoId: validatedManifest.videoId,
      topic: brief.topic,
      theme: validatedManifest.theme,
      status: validatedManifest.status,
      presetsUsed,
      createdAt: new Date().toISOString(),
    });
    return { ok: true, videoId: validatedManifest.videoId };
  }

  const finalStatus: Manifest["status"] = options.autoApprove ? "approved" : "draft";
  const finalManifest: Manifest = { ...validatedManifest, status: finalStatus };

  writeJsonFile(manifestPath, finalManifest);
  console.log(`✔ Wrote ${path.relative(REPO_ROOT, manifestPath)} (status: ${finalStatus})`);

  const historyEntry: TopicHistoryEntry = {
    videoId: finalManifest.videoId,
    topic: brief.topic,
    theme: finalManifest.theme,
    status: finalStatus,
    presetsUsed,
    createdAt: new Date().toISOString(),
  };
  upsertHistoryEntry(history, historyEntry);
  writeJsonFile(HISTORY_PATH, history);
  console.log(`✔ Updated ${path.relative(REPO_ROOT, HISTORY_PATH)} (status: ${finalStatus})`);

  await sendTelegramNotification(
    finalManifest,
    brief,
    metadata,
    criticReview,
    revised,
    options.autoApprove,
  );
  return { ok: true, videoId: finalManifest.videoId };
}

async function main(): Promise<number> {
  let options: CliOptions | null;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`✖ ${msg}`);
    printUsage();
    writeGithubOutputs({ created: "false" });
    return 2;
  }

  if (!options) {
    return 0;
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    console.error(
      "✖ Missing required environment variable: GEMINI_API_KEY. Set it via GitHub Secrets or your shell environment before running npm run ideate.",
    );
    writeGithubOutputs({ created: "false" });
    return 1;
  }

  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;

  const catalog = readJsonFile<PresetsCatalog>(CATALOG_PATH);
  const allowedPresets = new Set(catalog.presets.map((p) => p.id));
  if (allowedPresets.size === 0) {
    console.error(`✖ No presets registered in ${CATALOG_PATH}`);
    writeGithubOutputs({ created: "false" });
    return 1;
  }

  const history = existsSync(HISTORY_PATH)
    ? readJsonFile<TopicHistoryEntry[]>(HISTORY_PATH)
    : [];

  let rssItems: RssItem[] = [];
  if (!options.resumeVideoId && (!options.topic || options.count > 1)) {
    console.log("Fetching automotive RSS headlines...");
    rssItems = await fetchRssHeadlines();
  }

  let succeeded = 0;
  let lastVideoId: string | undefined;
  for (let i = 0; i < options.count; i += 1) {
    const result = await generateOneEpisode(
      options,
      catalog,
      allowedPresets,
      rssItems,
      history,
      apiKey,
      model,
      i,
    );
    if (result.ok) {
      succeeded += 1;
      lastVideoId = result.videoId;
    } else {
      writeGithubOutputs({ created: "false" });
      return 1;
    }
  }

  if (!options.dryRun && lastVideoId) {
    writeGithubOutputs({ video_id: lastVideoId, created: "true" });
  } else {
    writeGithubOutputs({ created: "false" });
  }

  const label = options.autoApprove && !options.dryRun ? "approved" : "draft";
  console.log(`\nDone — generated ${succeeded}/${options.count} ${label} episode(s).`);
  return 0;
}

main()
  .then((code) => {
    process.exit(code);
  })
  .catch((err) => {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`✖ auto-ideate failed: ${msg}`);
    writeGithubOutputs({ created: "false" });
    process.exit(1);
  });
