import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { countWords, estimateManifestMs } from "../src/lib/estimate";
import { manifestSchema, type Manifest } from "../src/schema/manifest";
import { CLICHE_PHRASES, lintManifest } from "./lib/manifest-lint";

type CliOptions = {
  dryRun: boolean;
  autoApprove: boolean;
  topic?: string;
  count: number;
};

type RssFeedConfig = {
  name: string;
  url: string;
};

type RssItem = {
  source: string;
  title: string;
  link?: string;
};

type CatalogPreset = {
  id: string;
  type: string;
  description: string;
  physicalFacts?: string[];
  supportedProps: Record<string, string>;
  suitableTopics: string[];
};

type PresetsCatalog = {
  version: number;
  description?: string;
  presets: CatalogPreset[];
};

type TopicHistoryEntry = {
  videoId: string;
  topic: string;
  theme?: string;
  status: string;
  presetsUsed: string[];
  createdAt: string;
};

type NeedsAssetEntry = {
  topic: string;
  source: string;
  missingAsset: string;
  discoveredAt: string;
};

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");
const CATALOG_PATH = path.join(REPO_ROOT, "src", "config", "presets-catalog.json");
const RUNS_DIR = path.join(REPO_ROOT, "runs");
const HISTORY_PATH = path.join(RUNS_DIR, "topic-history.json");
const NEEDS_ASSET_PATH = path.join(RUNS_DIR, "needs-asset.json");

const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const DEFAULT_VOICE = "en-US-AndrewNeural";
const DEFAULT_RATE = "+4%";
const DEFAULT_THEME = "bright_explainer" as const;
const MAX_MANIFEST_ATTEMPTS = 3;
const RSS_TIMEOUT_MS = 10_000;
const GEMINI_TIMEOUT_MS = 35_000;
const GEMINI_MAX_ATTEMPTS = 5;
const GEMINI_BACKOFF_SECS = [5, 10, 20, 40] as const;
const GEMINI_JITTER_MAX_SECS = 2;
const GEMINI_RETRY_AFTER_MAX_SECS = 60;
const GEMINI_RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);
const GEMINI_FALLBACK_STATUSES = new Set([429, 503]);
const TELEGRAM_TIMEOUT_MS = 10_000;
const MAX_ITEMS_PER_FEED = 10;

// Estimate helper runs ~2.5 wps while en-US-AndrewNeural at +4% runs faster,
// so keep estimated bounds slightly wider for real ~42–50s Shorts output.
const EST_MIN_TOTAL_MS = 35_000;
const EST_MAX_TOTAL_MS = 60_000;

const RSS_FEEDS: RssFeedConfig[] = [
  { name: "Jalopnik", url: "https://jalopnik.com/rss" },
  { name: "Motor1", url: "https://www.motor1.com/rss/news/all/" },
  { name: "Road & Track", url: "https://www.roadandtrack.com/rss/all.xml/" },
];

const topicSelectionSchema = z.object({
  topic: z.string().trim().min(5),
  angle: z.string().trim().min(5),
  sourceType: z.enum(["rss", "evergreen", "user"]).default("evergreen"),
  sourceName: z.string().trim().optional(),
  slugWords: z.array(z.string().trim().min(1)).min(1).max(3),
  recommendedPresets: z.array(z.string().trim().min(1)).min(1),
  rationale: z.string().trim().min(5),
  unmatchedRssIdeas: z
    .array(
      z.object({
        topic: z.string().trim().min(3),
        source: z.string().trim().min(1),
        missingAsset: z.string().trim().min(3),
      }),
    )
    .max(2)
    .default([]),
});

type TopicSelection = z.infer<typeof topicSelectionSchema>;

function printUsage(): void {
  console.log(
    [
      "Usage: npm run ideate -- [--dry-run] [--auto-approve] [--topic \"<topic>\"] [--count <N>]",
      "",
      "Options:",
      "  --dry-run        Validate & preview output without writing files or sending Telegram",
      "  --auto-approve   Save manifest & history directly as \"approved\" for autopilot render",
      "  --topic <text>   Force a specific automotive topic instead of RSS/evergreen selection",
      "  --count <N>      Number of draft episodes to generate (default: 1)",
      "  -h, --help       Show this help message",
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
    } else if (arg.startsWith("--count=")) {
      count = parsePositiveInt(arg.slice("--count=".length), "--count");
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { dryRun, autoApprove, topic, count };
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

function stripJsonFences(text: string): string {
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenced ? fenced[1].trim() : trimmed;
}

class GeminiApiError extends Error {
  readonly status: number | null;

  constructor(message: string, status: number | null) {
    super(message);
    this.name = "GeminiApiError";
    this.status = status;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeGeminiModel(model: string): string {
  return model.trim().replace(/^models\//i, "") || DEFAULT_GEMINI_MODEL;
}

function parseRetryAfterSeconds(headerValue: string | null): number | null {
  if (!headerValue) {
    return null;
  }
  const trimmed = headerValue.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    return null;
  }
  const seconds = Number.parseFloat(trimmed);
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > GEMINI_RETRY_AFTER_MAX_SECS) {
    return null;
  }
  return seconds;
}

function computeGeminiRetryDelaySec(attempt: number, retryAfterHeader: string | null): number {
  const retryAfterSec = parseRetryAfterSeconds(retryAfterHeader);
  if (retryAfterSec !== null) {
    return retryAfterSec;
  }
  const baseSec = GEMINI_BACKOFF_SECS[Math.min(attempt - 1, GEMINI_BACKOFF_SECS.length - 1)];
  return baseSec + Math.random() * GEMINI_JITTER_MAX_SECS;
}

async function fetchGeminiResponseWithRetry(
  model: string,
  payloadJson: string,
  apiKey: string,
): Promise<Response> {
  const normalizedModel = normalizeGeminiModel(model);
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(normalizedModel)}:generateContent`;

  for (let attempt = 1; attempt <= GEMINI_MAX_ATTEMPTS; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: payloadJson,
        signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const networkErr = new GeminiApiError(
        `Gemini API request failed (model=${normalizedModel}): ${msg}`,
        null,
      );
      if (attempt < GEMINI_MAX_ATTEMPTS) {
        const delaySec = computeGeminiRetryDelaySec(attempt, null);
        console.warn(
          `[Gemini retry ${attempt}/${GEMINI_MAX_ATTEMPTS}] network/timeout (${msg}, model=${normalizedModel}), waiting ${delaySec.toFixed(1)}s...`,
        );
        await sleep(delaySec * 1000);
        continue;
      }
      throw networkErr;
    }

    if (response.ok) {
      return response;
    }

    const bodyText = await response.text().catch(() => "");
    const safeSnippet = bodyText.slice(0, 300).replace(/\s+/g, " ").trim();
    const httpErr = new GeminiApiError(
      `Gemini API returned HTTP ${response.status} (model=${normalizedModel})${safeSnippet ? `: ${safeSnippet}` : ""}`,
      response.status,
    );

    if (!GEMINI_RETRYABLE_STATUSES.has(response.status) || attempt >= GEMINI_MAX_ATTEMPTS) {
      throw httpErr;
    }

    const delaySec = computeGeminiRetryDelaySec(attempt, response.headers.get("retry-after"));
    console.warn(
      `[Gemini retry ${attempt}/${GEMINI_MAX_ATTEMPTS}] HTTP ${response.status} (model=${normalizedModel}), waiting ${delaySec.toFixed(1)}s...`,
    );
    await sleep(delaySec * 1000);
  }

  throw new GeminiApiError(`Gemini API exhausted ${GEMINI_MAX_ATTEMPTS} attempts (model=${normalizedModel})`, null);
}

async function callGeminiJson<T>(
  prompt: string,
  systemInstruction: string,
  apiKey: string,
  model: string,
): Promise<{ parsed: T; rawText: string }> {
  const primaryModel = normalizeGeminiModel(model);
  const payloadJson = JSON.stringify({
    systemInstruction: {
      parts: [{ text: systemInstruction }],
    },
    contents: [
      {
        role: "user",
        parts: [{ text: prompt }],
      },
    ],
    generationConfig: {
      responseMimeType: "application/json",
      temperature: 0.7,
    },
  });

  let response: Response;
  try {
    response = await fetchGeminiResponseWithRetry(primaryModel, payloadJson, apiKey);
  } catch (err) {
    const rawFallback = process.env.GEMINI_FALLBACK_MODEL?.trim() ?? "";
    const fallbackModel = rawFallback ? normalizeGeminiModel(rawFallback) : "";
    const canFallback =
      err instanceof GeminiApiError &&
      err.status !== null &&
      GEMINI_FALLBACK_STATUSES.has(err.status) &&
      fallbackModel.length > 0 &&
      fallbackModel !== primaryModel;

    if (!canFallback) {
      throw err;
    }

    console.warn(
      `[Gemini fallback] Primary model "${primaryModel}" failed with HTTP ${err.status}; retrying with GEMINI_FALLBACK_MODEL="${fallbackModel}"...`,
    );
    response = await fetchGeminiResponseWithRetry(fallbackModel, payloadJson, apiKey);
  }

  const data = (await response.json()) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{ text?: string }>;
      };
      finishReason?: string;
    }>;
  };

  const rawPartText =
    data.candidates?.[0]?.content?.parts
      ?.map((part) => part.text ?? "")
      .join("")
      .trim() ?? "";

  if (!rawPartText) {
    const reason = data.candidates?.[0]?.finishReason ?? "unknown";
    throw new Error(`Gemini API returned empty content (finishReason: ${reason})`);
  }

  const cleaned = stripJsonFences(rawPartText);
  try {
    const parsed = JSON.parse(cleaned) as T;
    return { parsed, rawText: cleaned };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Gemini API returned invalid JSON (${msg}): ${cleaned.slice(0, 240)}`);
  }
}

function buildUniqueVideoId(
  slugWords: string[],
  history: TopicHistoryEntry[],
): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  const d = String(now.getUTCDate()).padStart(2, "0");
  const dateStamp = `${y}${m}${d}`;

  const cleanedWords = slugWords
    .join(" ")
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 3);

  const slug = cleanedWords.length > 0 ? cleanedWords.join("-") : "auto-explainer";
  const baseId = `auto-3d-${dateStamp}-${slug}`;

  const usedIds = new Set(history.map((entry) => entry.videoId));
  let candidate = baseId;
  let suffix = 2;
  while (usedIds.has(candidate) || existsSync(path.join(RUNS_DIR, candidate))) {
    candidate = `${baseId}-${suffix}`;
    suffix += 1;
  }

  return candidate;
}

function buildTopicSelectionPrompt(
  catalog: PresetsCatalog,
  history: TopicHistoryEntry[],
  rssItems: RssItem[],
  forcedTopic?: string,
): string {
  const catalogSummary = catalog.presets.map((p) => ({
    id: p.id,
    description: p.description,
    physicalFacts: p.physicalFacts ?? [],
    suitableTopics: p.suitableTopics,
  }));

  const historySummary = history.map((h) => ({
    videoId: h.videoId,
    topic: h.topic,
  }));

  const rssList = rssItems.slice(0, 30).map((item) => `[${item.source}] ${item.title}`);

  const forcedSection = forcedTopic
    ? [
        `USER-FORCED TOPIC: "${forcedTopic}"`,
        "You MUST use this exact topic (sourceType: \"user\"), adapting it into a crisp \"How/Why X Works\" 3D explainer angle using ONLY the catalog presets below.",
      ].join("\n")
    : [
        `RECENT AUTOMOTIVE RSS HEADLINES (${rssList.length} items):`,
        rssList.length > 0 ? rssList.map((line) => `- ${line}`).join("\n") : "- (none fetched)",
        "",
        "RULES:",
        "1. Prefer an RSS headline ONLY if it clearly inspires an educational \"How/Why X Works\" automotive explainer that can be strongly visualized using our 4 current 3D presets.",
        "2. Prefer topics that naturally involve at least 2 distinct 3D presets for strong visual variety (or if 1 preset is best, plan contrasting camera angles).",
        "3. Do NOT pick topics already covered or too close to PREVIOUSLY COVERED TOPICS.",
        "4. If NO RSS headline fits our current 4 3D presets, put up to 2 most interesting unmatched RSS ideas into unmatchedRssIdeas (with topic, source, missingAsset describing the 3D preset we would need), and choose 1 fresh evergreen automotive explainer topic that fits our current 3D presets.",
      ].join("\n");

  return [
    "Select ONE English YouTube Shorts automotive explainer topic (~42-50 seconds) locked strictly to our existing 3D preset catalog.",
    "",
    "AVAILABLE 3D PRESETS CATALOG:",
    JSON.stringify(catalogSummary, null, 2),
    "",
    "PREVIOUSLY COVERED TOPICS (DO NOT REPEAT):",
    JSON.stringify(historySummary, null, 2),
    "",
    forcedSection,
    "",
    "Return JSON strictly matching this shape:",
    JSON.stringify(
      {
        topic: "Clear title, e.g. Why Turbo Lag Happens (and How Engineers Fix It)",
        angle: "1-sentence educational takeaway for viewers",
        sourceType: forcedTopic ? "user" : "rss | evergreen",
        sourceName: "Optional RSS outlet name or 'evergreen'",
        slugWords: ["three", "short", "words"],
        recommendedPresets: ["turbo_cutaway", "engine_piston"],
        rationale: "1 sentence explaining why these presets visually explain this topic",
        unmatchedRssIdeas: [
          {
            topic: "Example headline topic needing a missing asset",
            source: "Jalopnik",
            missingAsset: "e.g. EV battery pack / dual-clutch gearbox cutaway",
          },
        ],
      },
      null,
      2,
    ),
  ].join("\n");
}

function buildManifestPrompt(
  videoId: string,
  selection: TopicSelection,
  catalog: PresetsCatalog,
  previousAttempt?: { rawText: string; errors: string[] },
): string {
  const retrySection = previousAttempt
    ? [
        "",
        "PREVIOUS ATTEMPT FAILED VALIDATION. FIX EVERY ERROR BELOW:",
        previousAttempt.errors.map((e) => `- ${e}`).join("\n"),
        "",
        "PREVIOUS JSON OUTPUT:",
        previousAttempt.rawText,
      ].join("\n")
    : "";

  return [
    `Write a complete Stage 3B manifest.json for videoId "${videoId}".`,
    "",
    "SELECTED TOPIC:",
    JSON.stringify(selection, null, 2),
    "",
    "ALLOWED 3D PRESETS WITH VERIFIED physicalFacts (USE ONLY THESE EXACT preset IDs — NO glb_model, NO invented presets):",
    JSON.stringify(catalog.presets, null, 2),
    "",
    "STRICT ROOT FIELDS (MUST MATCH EXACTLY):",
    JSON.stringify(
      {
        videoId,
        language: "en",
        status: "draft",
        voice: DEFAULT_VOICE,
        rate: DEFAULT_RATE,
        theme: DEFAULT_THEME,
        showSafeZone: false,
        bgmMood: "upbeat | tech | chill (choose best fit)",
        bgmVolumeDb: -18,
        enableSfx: true,
      },
      null,
      2,
    ),
    "",
    "BGM MOOD RULE:",
    "- Always set \"bgmMood\" to one of: \"upbeat\" (bright, lively explainers), \"tech\" (precision mechanics, engineering, turbo/RPM telemetry), or \"chill\" (calm, analytical explainers). Do NOT omit it or use \"none\".",
    "",
    "PHYSICAL ACCURACY & LABEL RULES (CRITICAL):",
    "- STRICTLY OBEY every preset's physicalFacts above. NEVER invent tooth counts, blade counts, cylinder counts, colors, or airflow directions that contradict physicalFacts (for example, gearbox_ratio has an 8-tooth orange driver gear and a 24-tooth blue driven gear — NEVER call it a 10-tooth or 30-tooth gear).",
    "- Technical labels (badgeTop, calloutLabel, badgeBottom) MUST match the exact mechanical direction narrated (e.g., small 8-tooth gear driving large 24-tooth gear is \"SPEED REDUCTION\" / \"TORQUE MULTIPLIER\", NEVER \"SPEED MULTIPLIER\" or \"TRIPLE RPM\").",
    "",
    "VISUAL VARIETY & SFX RULES:",
    "- Avoid repeating the same preset more than 2 consecutive segments (hard maximum 3 consecutive ONLY if the topic truly requires it; 4+ consecutive identical presets will be rejected). Never force an irrelevant preset just for variety.",
    "- Whenever 2 or more consecutive segments share the same preset, you MUST assign a different cameraMove (orbit_slow | zoom_in | pan_side) to each consecutive segment.",
    "- Optional segment-level \"sfxQuery\" (1–3 simple lowercase English words, max 40 chars, e.g. \"engine rev\", \"car engine\", \"air hiss\", \"metal click\", \"gear shift\", \"turbo whistle\"): include on AT MOST 3–4 key segments per video (NOT every segment, to keep audio clean).",
    "",
    "SEGMENT & WRITING RULES:",
    "- Write 8 or 9 segments (~42–50 seconds real TTS total at rate +4%).",
    "- EVERY segment must use \"visualType\": \"scene_3d\" and a valid \"props.preset\" from the catalog above.",
    "- Segment ids must be unique lowercase slugs matching /^[a-z0-9][a-z0-9_-]*$/ (e.g. \"hook\", \"problem\", \"stage-1\", ..., \"cta\").",
    "- Narration length: 10 to 18 words per segment (hook segment MUST be <= 16 words). Never exceed 20 words.",
    "- STRICT TTS SAFETY (plain spoken English ASCII ONLY): Every segment's narration must contain ONLY plain ASCII letters, numbers, spaces, and basic punctuation (. , ! ? ' \" - : ;). STRICTLY FORBIDDEN in narration: symbols (&, %, °, =, +, <, >, ×, →, —, –), markdown (**, *, _, `, #, ~), and emojis. Always spell symbols out as spoken words (\"and\", \"percent\", \"degrees\", \"equals\", \"plus\", \"times\", \"to\").",
    "- Use crisp sentence punctuation (periods, commas, question marks) so word-level captions break cleanly.",
    "- pauseAfterMs: between 150 and 240 (last segment may use 220–300).",
    "- Zero AI fluff or clichés! Banned phrases include:",
    `  ${CLICHE_PHRASES.join(", ")}`,
    "- Vary preset, cameraMove (orbit_slow | zoom_in | pan_side), focusSide (both | hot | cold | shaft — mainly for turbo_cutaway), speedMode (steady | spool_up — for turbo_cutaway), boosted (boolean — for engine_piston), badgeTop (short uppercase 2–4 words), badgeBottom (short uppercase 2–4 words), and optional calloutLabel (short uppercase 1–3 words).",
    "- Do NOT include extra unknown keys (Zod .strict() is enabled).",
    "- Segment 1 must be a punchy visual hook. Final segment must be a short comment-provoking question/debate.",
    "- Return ONLY the raw JSON object matching the manifest schema.",
    retrySection,
  ].join("\n");
}

const CAMERA_MOVE_CYCLE = ["orbit_slow", "zoom_in", "pan_side"] as const;
const MAX_SFX_QUERIES_PER_VIDEO = 4;
const FORBIDDEN_NARRATION_CHARS_RE = /[&%°=+<>×→—–*_`#~]/;
const NON_ASCII_RE = /[^\x20-\x7E]/;

function validateGeneratedManifest(
  candidate: unknown,
  expectedVideoId: string,
  allowedPresets: Set<string>,
): { ok: true; manifest: Manifest } | { ok: false; errors: string[] } {
  const parsed = manifestSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((issue) => {
        const fieldPath = issue.path.length > 0 ? issue.path.join(".") : "(root)";
        return `[schema] ${fieldPath}: ${issue.message}`;
      }),
    };
  }

  const manifest = parsed.data;
  const errors: string[] = [];

  if (manifest.videoId !== expectedVideoId) {
    errors.push(`videoId must be "${expectedVideoId}", got "${manifest.videoId}".`);
  }
  if (manifest.language !== "en") {
    errors.push(`language must be "en", got "${manifest.language}".`);
  }
  if (manifest.status !== "draft") {
    errors.push(`status must be "draft", got "${manifest.status}".`);
  }
  if (manifest.voice !== DEFAULT_VOICE) {
    errors.push(`voice must be "${DEFAULT_VOICE}", got "${manifest.voice}".`);
  }
  if (manifest.rate !== DEFAULT_RATE) {
    errors.push(`rate must be "${DEFAULT_RATE}", got "${manifest.rate}".`);
  }
  if (manifest.theme !== DEFAULT_THEME) {
    errors.push(`theme must be "${DEFAULT_THEME}", got "${manifest.theme}".`);
  }
  if (manifest.showSafeZone !== false) {
    errors.push(`showSafeZone must be false.`);
  }
  if (
    manifest.bgmMood !== "upbeat" &&
    manifest.bgmMood !== "tech" &&
    manifest.bgmMood !== "chill"
  ) {
    errors.push(
      `bgmMood must be explicitly set to "upbeat", "tech", or "chill", got "${manifest.bgmMood ?? "missing"}".`,
    );
  }

  if (manifest.segments.length < 8 || manifest.segments.length > 9) {
    errors.push(`segments length must be 8 or 9, got ${manifest.segments.length}.`);
  }

  const cameraMoves = new Set<string>();
  const presetsUsed = new Set<string>();

  // Programmatic variety & SFX hygiene adjustments (avoid wasting Gemini retries)
  let runPreset = "";
  let runStartIdx = 0;
  let runLength = 0;
  let sfxQueryCount = 0;

  manifest.segments.forEach((seg, idx) => {
    const words = countWords(seg.narration);
    if (idx === 0 && words > 16) {
      errors.push(`segments[0] ("${seg.id}") hook has ${words} words (keep <= 16).`);
    }
    if (words < 7 || words > 20) {
      errors.push(`segments[${idx}] ("${seg.id}") has ${words} words (must be 7–20 words).`);
    }
    if (FORBIDDEN_NARRATION_CHARS_RE.test(seg.narration)) {
      errors.push(
        `segments[${idx}] ("${seg.id}") narration contains forbidden symbol or markdown characters; spell them out in plain English words.`,
      );
    }
    if (NON_ASCII_RE.test(seg.narration)) {
      errors.push(
        `segments[${idx}] ("${seg.id}") narration contains non-ASCII characters (curly quotes, dashes, symbols, or emoji); use plain ASCII only.`,
      );
    }
    if (seg.visualType !== "scene_3d") {
      errors.push(
        `segments[${idx}] ("${seg.id}") must use visualType "scene_3d", got "${seg.visualType}".`,
      );
      runPreset = "";
      runLength = 0;
      return;
    }
    if (!allowedPresets.has(seg.props.preset)) {
      errors.push(
        `segments[${idx}] ("${seg.id}") uses disallowed preset "${seg.props.preset}". Allowed: ${Array.from(allowedPresets).join(", ")}.`,
      );
    }

    // Track consecutive identical preset runs
    if (seg.props.preset === runPreset) {
      runLength += 1;
      const prevSeg = manifest.segments[idx - 1];
      if (
        prevSeg &&
        prevSeg.visualType === "scene_3d" &&
        prevSeg.props.cameraMove === seg.props.cameraMove
      ) {
        const curIdx = CAMERA_MOVE_CYCLE.indexOf(seg.props.cameraMove);
        seg.props.cameraMove = CAMERA_MOVE_CYCLE[(curIdx + 1) % CAMERA_MOVE_CYCLE.length];
        console.log(
          `  [guard] Diversified cameraMove on segment #${idx + 1} ("${seg.id}") to "${seg.props.cameraMove}" (same preset "${seg.props.preset}").`,
        );
      }
      if (runLength === 4) {
        errors.push(
          `Too many consecutive segments (${runStartIdx}..${idx}) use the same preset "${seg.props.preset}". Vary presets or keep consecutive identical presets <= 3.`,
        );
      }
    } else {
      runPreset = seg.props.preset;
      runStartIdx = idx;
      runLength = 1;
    }

    // Cap sfxQuery to first 4 segments
    if (seg.sfxQuery) {
      sfxQueryCount += 1;
      if (sfxQueryCount > MAX_SFX_QUERIES_PER_VIDEO) {
        delete seg.sfxQuery;
        console.log(
          `  [guard] Trimmed extra sfxQuery on segment #${idx + 1} ("${seg.id}") to keep <= ${MAX_SFX_QUERIES_PER_VIDEO} per video.`,
        );
      }
    }

    presetsUsed.add(seg.props.preset);
    cameraMoves.add(seg.props.cameraMove);
  });

  if (cameraMoves.size < 2) {
    errors.push(`Use at least 2 distinct cameraMove values across segments for visual variety.`);
  }

  const estMs = estimateManifestMs(manifest);
  if (estMs < EST_MIN_TOTAL_MS || estMs > EST_MAX_TOTAL_MS) {
    errors.push(
      `Estimated duration is ${(estMs / 1000).toFixed(1)}s; target 42–50s actual (estimated 35–60s).`,
    );
  }

  const lintIssues = lintManifest(manifest);
  for (const issue of lintIssues) {
    errors.push(`[lint:${issue.level}] ${issue.segmentId ?? "(root)"}: ${issue.message}`);
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true, manifest };
}

function escapeTelegramHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function formatTelegramMessage(
  manifest: Manifest,
  selection: TopicSelection,
  autoApproved: boolean,
): string {
  const hook = manifest.segments[0]?.narration ?? "";
  const segLines = manifest.segments.map((seg, i) => {
    const preset = seg.visualType === "scene_3d" ? seg.props.preset : seg.visualType;
    const badge = seg.visualType === "scene_3d" && seg.props.badgeTop ? ` — ${seg.props.badgeTop}` : "";
    return `${i + 1}. <code>${escapeTelegramHtml(seg.id)}</code> [${escapeTelegramHtml(preset)}]${escapeTelegramHtml(badge)}`;
  });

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
    `<b>Topic:</b> ${escapeTelegramHtml(selection.topic)}`,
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
  selection: TopicSelection,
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
        text: formatTelegramMessage(manifest, selection, autoApproved),
        parse_mode: "HTML",
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
    });

    if (!response.ok) {
      console.warn(`⚠ Telegram notification failed (HTTP ${response.status}) — continuing without failing job.`);
      return;
    }
    console.log(
      autoApproved
        ? "✔ Telegram autopilot summary sent."
        : "✔ Telegram draft summary sent.",
    );
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const safeMsg = rawMsg.replaceAll(botToken, "[REDACTED]");
    console.warn(`⚠ Telegram notification error (${safeMsg}) — continuing without failing job.`);
  }
}

function appendNeedsAsset(ideas: TopicSelection["unmatchedRssIdeas"]): number {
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
  console.log(
    `\n=== Ideating episode ${episodeIndex + 1}/${options.count} (model=${model}, dryRun=${options.dryRun}, autoApprove=${options.autoApprove}) ===`,
  );

  const selectionPrompt = buildTopicSelectionPrompt(
    catalog,
    history,
    rssItems,
    episodeIndex === 0 ? options.topic : undefined,
  );

  const selectionResult = await callGeminiJson<unknown>(
    selectionPrompt,
    "You are an automotive YouTube Shorts producer. Return ONLY valid JSON matching the requested schema.",
    apiKey,
    model,
  );

  const parsedSelection = topicSelectionSchema.safeParse(selectionResult.parsed);
  if (!parsedSelection.success) {
    throw new Error(
      `Topic selection JSON failed validation: ${parsedSelection.error.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; ")}`,
    );
  }

  const selection = parsedSelection.data;
  const videoId = buildUniqueVideoId(selection.slugWords, history);

  console.log(`  Selected topic : ${selection.topic}`);
  console.log(`  Video ID       : ${videoId}`);
  console.log(`  Source type    : ${selection.sourceType}`);
  console.log(`  Presets target : ${selection.recommendedPresets.join(", ")}`);
  if (selection.unmatchedRssIdeas.length > 0) {
    console.log(`  Needs-asset    : ${selection.unmatchedRssIdeas.length} RSS idea(s) captured`);
  }

  let validatedManifest: Manifest | null = null;
  let lastAttempt: { rawText: string; errors: string[] } | undefined;

  for (let attempt = 1; attempt <= MAX_MANIFEST_ATTEMPTS; attempt += 1) {
    console.log(`  Generating manifest (attempt ${attempt}/${MAX_MANIFEST_ATTEMPTS})...`);
    const manifestPrompt = buildManifestPrompt(videoId, selection, catalog, lastAttempt);
    const result = await callGeminiJson<unknown>(
      manifestPrompt,
      "You are a precise Remotion manifest writer. Output ONLY valid JSON matching the exact schema with zero markdown fences and zero unknown properties.",
      apiKey,
      model,
    );

    const check = validateGeneratedManifest(result.parsed, videoId, allowedPresets);
    if (check.ok) {
      validatedManifest = check.manifest;
      break;
    }

    console.warn(`  ⚠ Validation failed (${check.errors.length} issue(s)):`);
    for (const e of check.errors) {
      console.warn(`    - ${e}`);
    }
    lastAttempt = { rawText: result.rawText, errors: check.errors };
  }

  if (!validatedManifest) {
    console.error(
      `✖ Failed to produce a valid manifest for "${videoId}" after ${MAX_MANIFEST_ATTEMPTS} attempts. No files written.`,
    );
    return { ok: false };
  }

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

  if (options.dryRun) {
    console.log("  [dry-run] Skipping file writes and Telegram notification.");
    for (const seg of validatedManifest.segments) {
      const preset = seg.visualType === "scene_3d" ? seg.props.preset : seg.visualType;
      console.log(`    - ${seg.id} [${preset}] (${countWords(seg.narration)}w): "${seg.narration}"`);
    }
    history.push({
      videoId: validatedManifest.videoId,
      topic: selection.topic,
      theme: validatedManifest.theme,
      status: validatedManifest.status,
      presetsUsed,
      createdAt: new Date().toISOString(),
    });
    return { ok: true, videoId: validatedManifest.videoId };
  }

  const finalStatus: Manifest["status"] = options.autoApprove ? "approved" : "draft";
  const finalManifest: Manifest = { ...validatedManifest, status: finalStatus };

  const manifestPath = path.join(RUNS_DIR, finalManifest.videoId, "manifest.json");
  writeJsonFile(manifestPath, finalManifest);
  console.log(`✔ Wrote ${path.relative(REPO_ROOT, manifestPath)} (status: ${finalStatus})`);

  const historyEntry: TopicHistoryEntry = {
    videoId: finalManifest.videoId,
    topic: selection.topic,
    theme: finalManifest.theme,
    status: finalStatus,
    presetsUsed,
    createdAt: new Date().toISOString(),
  };
  history.push(historyEntry);
  writeJsonFile(HISTORY_PATH, history);
  console.log(`✔ Updated ${path.relative(REPO_ROOT, HISTORY_PATH)} (status: ${finalStatus})`);

  if (selection.unmatchedRssIdeas.length > 0) {
    const added = appendNeedsAsset(selection.unmatchedRssIdeas);
    if (added > 0) {
      console.log(`✔ Appended ${added} idea(s) to ${path.relative(REPO_ROOT, NEEDS_ASSET_PATH)}`);
    }
  }

  await sendTelegramNotification(finalManifest, selection, options.autoApprove);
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
  if (!options.topic || options.count > 1) {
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
