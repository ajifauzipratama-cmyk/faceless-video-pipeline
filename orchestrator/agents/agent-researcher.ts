import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { callGeminiJson } from "../lib/gemini-client";
import {
  unmatchedRssIdeaSchema,
  type PresetsCatalog,
  type RssItem,
  type TopicHistoryEntry,
  type UnmatchedRssIdea,
} from "./types";

const idPattern = /^[a-z0-9][a-z0-9_-]*$/;

export const briefSchema = z
  .object({
    videoId: z.string().regex(idPattern, "videoId must be a valid lowercase slug"),
    topic: z.string().trim().min(5),
    angle: z.string().trim().min(5),
    targetPresets: z.array(z.string().trim().min(1)).min(1),
    keyFacts: z.array(z.string().trim().min(5)).min(2).max(6),
    hookIdea: z.string().trim().min(5),
    ctaQuestion: z.string().trim().min(5),
    sourceHeadline: z.string().trim().min(1).optional(),
  })
  .strict();

export type Brief = z.infer<typeof briefSchema>;

function createResearcherResponseSchema(minPresets: number) {
  return z.object({
    topic: z.string().trim().min(5),
    angle: z.string().trim().min(5),
    slugWords: z.array(z.string().trim().min(1)).min(1).max(3),
    targetPresets: z.array(z.string().trim().min(1)).min(minPresets),
    keyFacts: z.array(z.string().trim().min(5)).min(2).max(6),
    hookIdea: z.string().trim().min(5),
    ctaQuestion: z.string().trim().min(5),
    sourceHeadline: z.string().trim().nullable().optional(),
    unmatchedRssIdeas: z.array(unmatchedRssIdeaSchema).max(2).default([]),
  });
}

export type RunResearcherInput = {
  rssItems: RssItem[];
  topicHistory: TopicHistoryEntry[];
  catalog: PresetsCatalog;
  allowedPresets: Set<string>;
  runsDir: string;
  forcedTopic?: string;
  apiKey: string;
  model: string;
};

export type RunResearcherOutput = {
  brief: Brief;
  unmatchedRssIdeas: UnmatchedRssIdea[];
};

export type CombinedHistoryEntry = {
  videoId: string;
  topic: string;
  slug: string;
};

export type CombinedHistory = {
  historyEntries: CombinedHistoryEntry[];
  existingVideoIds: Set<string>;
  existingSlugs: Set<string>;
};

export function extractSlugFromVideoId(videoId: string): string {
  return videoId
    .trim()
    .toLowerCase()
    .replace(/^auto-3d-\d{8}-/, "")
    .replace(/-\d+$/, "");
}

function tryReadJsonObject(filePath: string): Record<string, unknown> | null {
  if (!existsSync(filePath)) {
    return null;
  }
  try {
    const raw = JSON.parse(readFileSync(filePath, "utf-8")) as unknown;
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      return raw as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

function extractFallbackTopic(runDir: string, manifestObj: Record<string, unknown>): string {
  const briefObj = tryReadJsonObject(path.join(runDir, "brief.json"));
  if (briefObj && typeof briefObj.topic === "string" && briefObj.topic.trim()) {
    return briefObj.topic.trim();
  }

  const metadataObj = tryReadJsonObject(path.join(runDir, "metadata.json"));
  if (metadataObj && typeof metadataObj.title === "string" && metadataObj.title.trim()) {
    return metadataObj.title.trim();
  }

  const segments = Array.isArray(manifestObj.segments) ? manifestObj.segments : [];
  const firstSeg =
    segments[0] && typeof segments[0] === "object" && !Array.isArray(segments[0])
      ? (segments[0] as Record<string, unknown>)
      : null;

  if (firstSeg) {
    const props =
      firstSeg.props && typeof firstSeg.props === "object" && !Array.isArray(firstSeg.props)
        ? (firstSeg.props as Record<string, unknown>)
        : null;
    if (props && typeof props.title === "string" && props.title.trim()) {
      return props.title.trim();
    }
    if (typeof firstSeg.narration === "string" && firstSeg.narration.trim()) {
      return firstSeg.narration.trim();
    }
  }

  return "";
}

export function collectCombinedHistory(
  topicHistory: TopicHistoryEntry[],
  runsDir: string,
): CombinedHistory {
  const entryMap = new Map<string, CombinedHistoryEntry>();
  const existingVideoIds = new Set<string>();
  const existingSlugs = new Set<string>();

  for (const item of topicHistory) {
    const videoId = item.videoId.trim();
    if (!videoId) {
      continue;
    }
    const slug = extractSlugFromVideoId(videoId);
    entryMap.set(videoId, {
      videoId,
      topic: item.topic.trim(),
      slug,
    });
    existingVideoIds.add(videoId);
    if (slug) {
      existingSlugs.add(slug);
    }
  }

  if (existsSync(runsDir)) {
    const entries = readdirSync(runsDir, { withFileTypes: true });
    for (const dirent of entries) {
      if (!dirent.isDirectory()) {
        continue;
      }
      const runDir = path.join(runsDir, dirent.name);
      const manifestObj = tryReadJsonObject(path.join(runDir, "manifest.json"));
      if (!manifestObj) {
        continue;
      }

      const dirName = dirent.name.trim();
      const videoId =
        typeof manifestObj.videoId === "string" && manifestObj.videoId.trim()
          ? manifestObj.videoId.trim()
          : dirName;

      const dirSlug = extractSlugFromVideoId(dirName);
      const idSlug = extractSlugFromVideoId(videoId);
      existingVideoIds.add(dirName);
      existingVideoIds.add(videoId);
      if (dirSlug) {
        existingSlugs.add(dirSlug);
      }
      if (idSlug) {
        existingSlugs.add(idSlug);
      }

      const fallbackTopic = extractFallbackTopic(runDir, manifestObj);
      const existing = entryMap.get(videoId);
      if (!existing) {
        entryMap.set(videoId, {
          videoId,
          topic: fallbackTopic || videoId,
          slug: idSlug,
        });
      } else if (!existing.topic && fallbackTopic) {
        existing.topic = fallbackTopic;
      }
    }
  }

  return {
    historyEntries: Array.from(entryMap.values()),
    existingVideoIds,
    existingSlugs,
  };
}

export function buildBaseVideoId(slugWords: string[]): { baseId: string; slug: string } {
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
  return {
    baseId: `auto-3d-${dateStamp}-${slug}`,
    slug,
  };
}

export function buildUniqueVideoId(
  slugWords: string[],
  history: TopicHistoryEntry[],
  runsDir: string,
): string {
  const { baseId } = buildBaseVideoId(slugWords);
  const usedIds = new Set(history.map((entry) => entry.videoId));
  let candidate = baseId;
  let suffix = 2;
  while (usedIds.has(candidate) || existsSync(path.join(runsDir, candidate))) {
    candidate = `${baseId}-${suffix}`;
    suffix += 1;
  }

  return candidate;
}

function buildResearcherPrompt(
  catalog: PresetsCatalog,
  historyEntries: CombinedHistoryEntry[],
  forbiddenSlugs: Set<string>,
  rssItems: RssItem[],
  minPresets: number,
  forcedTopic?: string,
  retryReason?: string,
): string {
  const catalogSummary = catalog.presets.map((p) => ({
    id: p.id,
    description: p.description,
    physicalFacts: p.physicalFacts ?? [],
    suitableTopics: p.suitableTopics,
  }));

  const historySummary = historyEntries.map((h) => ({
    videoId: h.videoId,
    topic: h.topic,
  }));

  const rssList = rssItems.slice(0, 30).map((item) => `[${item.source}] ${item.title}`);

  const forcedSection = forcedTopic
    ? [
        `USER-FORCED TOPIC: "${forcedTopic}"`,
        "You MUST use this exact topic, adapting it into a crisp \"How/Why X Works\" 3D explainer angle using ONLY the catalog presets below.",
        "Select at least 1 genuinely relevant preset (2+ if naturally applicable).",
        "Set sourceHeadline to the forced topic string or null if not from RSS.",
      ].join("\n")
    : [
        `RECENT AUTOMOTIVE RSS HEADLINES (${rssList.length} items):`,
        rssList.length > 0 ? rssList.map((line) => `- ${line}`).join("\n") : "- (none fetched)",
        "",
        "RULES:",
        "1. Prefer an RSS headline ONLY if it clearly inspires an educational \"How/Why X Works\" automotive explainer that can be strongly visualized using our current 3D presets.",
        `2. REQUIRED: Select at least ${minPresets} genuinely relevant distinct 3D presets in targetPresets for strong visual variety.`,
        "3. Choose a brand-new core automotive concept that is SUBSTANTIALLY DIFFERENT from ALL entries in PREVIOUSLY COVERED TOPICS (NOT a rewording, slight twist, or repeat angle on an existing episode).",
        `4. FORBIDDEN SLUGS (do NOT produce slugWords that form any of these): ${Array.from(forbiddenSlugs).sort().join(", ") || "(none)"}`,
        "5. If NO RSS headline fits our current 3D presets, record up to 2 most interesting unmatched RSS ideas in unmatchedRssIdeas (with topic, source, missingAsset describing the 3D preset needed), and choose 1 fresh evergreen automotive explainer topic that fits at least 2 current 3D presets (set sourceHeadline to null).",
        "6. Every item in keyFacts MUST be technically accurate and strictly consistent with the preset physicalFacts (never invent contradicting tooth counts, blade counts, cylinder counts, colors, or airflow directions).",
      ].join("\n");

  const retrySection = retryReason
    ? [
        "",
        "PREVIOUS SELECTION REJECTED — TRY AGAIN:",
        `- ${retryReason}`,
        "Pick a completely different automotive angle/concept and distinct slugWords.",
      ].join("\n")
    : "";

  return [
    "Select ONE English YouTube Shorts automotive explainer brief (~42-50 seconds) locked strictly to our existing 3D preset catalog.",
    "",
    "AVAILABLE 3D PRESETS CATALOG:",
    JSON.stringify(catalogSummary, null, 2),
    "",
    "PREVIOUSLY COVERED TOPICS (DO NOT REPEAT OR REWORD):",
    JSON.stringify(historySummary, null, 2),
    "",
    forcedSection,
    retrySection,
    "",
    "Return JSON strictly matching this shape:",
    JSON.stringify(
      {
        topic: "Clear title, e.g. Why Turbo Lag Happens (and How Engineers Fix It)",
        angle: "1-sentence educational takeaway for viewers",
        slugWords: ["three", "short", "words"],
        targetPresets: ["turbo_cutaway", "engine_piston"],
        keyFacts: [
          "Accurate mechanical fact #1 aligned with preset physicalFacts",
          "Accurate mechanical fact #2 aligned with preset physicalFacts",
          "Accurate mechanical fact #3 (2 to 6 items total)",
        ],
        hookIdea: "Punchy opening hook concept under 16 words",
        ctaQuestion: "Short comment-provoking debate question for the ending",
        sourceHeadline: forcedTopic ? forcedTopic : null,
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

export async function runResearcherAgent(
  input: RunResearcherInput,
): Promise<RunResearcherOutput> {
  const { rssItems, topicHistory, catalog, allowedPresets, runsDir, forcedTopic, apiKey, model } =
    input;

  const isAutoMode = !forcedTopic;
  const minPresets = isAutoMode ? 2 : 1;
  const maxAttempts = isAutoMode ? 2 : 1;
  const responseSchema = createResearcherResponseSchema(minPresets);

  const combined = collectCombinedHistory(topicHistory, runsDir);
  const forbiddenSlugs = new Set<string>(combined.existingSlugs);

  let retryReason: string | undefined;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const prompt = buildResearcherPrompt(
      catalog,
      combined.historyEntries,
      forbiddenSlugs,
      rssItems,
      minPresets,
      forcedTopic,
      retryReason,
    );

    const result = await callGeminiJson<unknown>({
      agentName: attempt > 1 ? "researcher:retry" : "researcher",
      prompt,
      systemInstruction:
        "You are an automotive YouTube Shorts researcher. Choose fresh, non-duplicate, mechanically accurate explainer topics that map cleanly to the available 3D presets. Return ONLY valid JSON matching the requested schema.",
      apiKey,
      model,
      temperature: 0.7,
    });

    const parsed = responseSchema.safeParse(result.parsed);
    if (!parsed.success) {
      const msg = parsed.error.issues
        .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
        .join("; ");
      if (attempt < maxAttempts) {
        console.warn(`  [Researcher] Output invalid (${msg}); retrying topic selection (1/1)...`);
        retryReason = `Previous output failed validation (${msg}). Ensure targetPresets has at least ${minPresets} distinct preset IDs.`;
        continue;
      }
      throw new Error(`Researcher output failed validation: ${msg}`);
    }

    const raw = parsed.data;
    const filteredPresets = Array.from(
      new Set(raw.targetPresets.filter((p) => allowedPresets.has(p))),
    );
    if (filteredPresets.length < minPresets) {
      const msg = `Researcher returned only ${filteredPresets.length} allowed preset(s) (got: ${raw.targetPresets.join(", ")}; required: >= ${minPresets}; allowed: ${Array.from(allowedPresets).join(", ")})`;
      if (attempt < maxAttempts) {
        console.warn(`  [Researcher] ${msg}; retrying topic selection (1/1)...`);
        retryReason = `targetPresets must contain at least ${minPresets} distinct valid catalog preset IDs from: ${Array.from(allowedPresets).join(", ")}.`;
        continue;
      }
      throw new Error(msg);
    }

    const { baseId, slug } = buildBaseVideoId(raw.slugWords);
    const isDuplicateSlug =
      combined.existingVideoIds.has(baseId) ||
      existsSync(path.join(runsDir, baseId)) ||
      combined.existingSlugs.has(slug);

    if (isAutoMode && isDuplicateSlug) {
      forbiddenSlugs.add(slug);
      if (attempt < maxAttempts) {
        console.warn(
          `  [Researcher] Duplicate base slug "${slug}" detected (already exists in runs/history); retrying topic selection (1/1)...`,
        );
        retryReason = `Your chosen slug "${slug}" duplicates an existing episode in runs/history. Pick a completely different automotive topic and different slugWords.`;
        continue;
      }
      throw new Error(
        `Researcher produced duplicate topic slug "${slug}" even after retry; aborting to prevent duplicate episode.`,
      );
    }

    const videoId = isAutoMode
      ? baseId
      : buildUniqueVideoId(raw.slugWords, topicHistory, runsDir);
    const normalizedHeadline = raw.sourceHeadline?.trim() || undefined;

    const brief = briefSchema.parse({
      videoId,
      topic: raw.topic,
      angle: raw.angle,
      targetPresets: filteredPresets,
      keyFacts: raw.keyFacts,
      hookIdea: raw.hookIdea,
      ctaQuestion: raw.ctaQuestion,
      ...(normalizedHeadline ? { sourceHeadline: normalizedHeadline } : {}),
    });

    if (isAutoMode && brief.targetPresets.length < 2) {
      throw new Error(
        `Auto-mode brief must include at least 2 targetPresets (got ${brief.targetPresets.length}).`,
      );
    }

    return {
      brief,
      unmatchedRssIdeas: raw.unmatchedRssIdeas,
    };
  }

  throw new Error("Researcher exhausted attempts without producing a valid brief.");
}
