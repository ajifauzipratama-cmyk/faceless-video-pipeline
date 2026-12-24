import { existsSync } from "node:fs";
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

const researcherRawResponseSchema = z.object({
  topic: z.string().trim().min(5),
  angle: z.string().trim().min(5),
  slugWords: z.array(z.string().trim().min(1)).min(1).max(3),
  targetPresets: z.array(z.string().trim().min(1)).min(1),
  keyFacts: z.array(z.string().trim().min(5)).min(2).max(6),
  hookIdea: z.string().trim().min(5),
  ctaQuestion: z.string().trim().min(5),
  sourceHeadline: z.string().trim().nullable().optional(),
  unmatchedRssIdeas: z.array(unmatchedRssIdeaSchema).max(2).default([]),
});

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

export function buildUniqueVideoId(
  slugWords: string[],
  history: TopicHistoryEntry[],
  runsDir: string,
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
  while (usedIds.has(candidate) || existsSync(path.join(runsDir, candidate))) {
    candidate = `${baseId}-${suffix}`;
    suffix += 1;
  }

  return candidate;
}

function buildResearcherPrompt(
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
        "You MUST use this exact topic, adapting it into a crisp \"How/Why X Works\" 3D explainer angle using ONLY the catalog presets below.",
        "Set sourceHeadline to the forced topic string or null if not from RSS.",
      ].join("\n")
    : [
        `RECENT AUTOMOTIVE RSS HEADLINES (${rssList.length} items):`,
        rssList.length > 0 ? rssList.map((line) => `- ${line}`).join("\n") : "- (none fetched)",
        "",
        "RULES:",
        "1. Prefer an RSS headline ONLY if it clearly inspires an educational \"How/Why X Works\" automotive explainer that can be strongly visualized using our current 3D presets.",
        "2. Strongly prefer topics that naturally involve at least 2 distinct 3D presets for visual variety (1 preset is acceptable only if the topic is exceptionally focused and camera moves can vary).",
        "3. Do NOT pick topics already covered or too close to PREVIOUSLY COVERED TOPICS.",
        "4. If NO RSS headline fits our current 3D presets, record up to 2 most interesting unmatched RSS ideas in unmatchedRssIdeas (with topic, source, missingAsset describing the 3D preset needed), and choose 1 fresh evergreen automotive explainer topic that fits our current 3D presets (set sourceHeadline to null).",
        "5. Every item in keyFacts MUST be technically accurate and strictly consistent with the preset physicalFacts (never invent contradicting tooth counts, blade counts, cylinder counts, colors, or airflow directions).",
      ].join("\n");

  return [
    "Select ONE English YouTube Shorts automotive explainer brief (~42-50 seconds) locked strictly to our existing 3D preset catalog.",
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

  const prompt = buildResearcherPrompt(catalog, topicHistory, rssItems, forcedTopic);
  const result = await callGeminiJson<unknown>({
    agentName: "researcher",
    prompt,
    systemInstruction:
      "You are an automotive YouTube Shorts researcher. Choose fresh, mechanically accurate explainer topics that map cleanly to the available 3D presets. Return ONLY valid JSON matching the requested schema.",
    apiKey,
    model,
    temperature: 0.7,
  });

  const parsed = researcherRawResponseSchema.safeParse(result.parsed);
  if (!parsed.success) {
    throw new Error(
      `Researcher output failed validation: ${parsed.error.issues
        .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
        .join("; ")}`,
    );
  }

  const raw = parsed.data;
  const filteredPresets = Array.from(
    new Set(raw.targetPresets.filter((p) => allowedPresets.has(p))),
  );
  if (filteredPresets.length === 0) {
    throw new Error(
      `Researcher returned no allowed presets (got: ${raw.targetPresets.join(", ")}; allowed: ${Array.from(allowedPresets).join(", ")})`,
    );
  }

  const videoId = buildUniqueVideoId(raw.slugWords, topicHistory, runsDir);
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

  return {
    brief,
    unmatchedRssIdeas: raw.unmatchedRssIdeas,
  };
}
