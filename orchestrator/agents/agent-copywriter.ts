import { z } from "zod";
import { countWords, estimateManifestMs } from "../../src/lib/estimate";
import { manifestSchema, type Manifest } from "../../src/schema/manifest";
import { callGeminiJson } from "../lib/gemini-client";
import { CLICHE_PHRASES, lintManifest } from "../lib/manifest-lint";
import type { CriticIssue } from "./agent-critic";
import type { Brief } from "./agent-researcher";
import {
  CARD_PILL_COOL_RE,
  CARD_PILL_HOT_RE,
  DEFAULT_RATE,
  DEFAULT_THEME,
  DEFAULT_VOICE,
  findCodeLeakMatch,
  type PresetsCatalog,
} from "./types";

// Estimate helper runs ~2.5 wps while en-US-AndrewNeural at +4% runs faster,
// so keep estimated bounds slightly wider for real ~42–50s Shorts output.
const EST_MIN_TOTAL_MS = 35_000;
const EST_MAX_TOTAL_MS = 60_000;
const CAMERA_MOVE_CYCLE = ["orbit_slow", "zoom_in", "pan_side"] as const;
const MAX_SFX_QUERIES_PER_VIDEO = 4;
const FORBIDDEN_NARRATION_CHARS_RE = /[&%°=+<>×→—–*_`#~]/;
const NON_ASCII_RE = /[^\x20-\x7E]/;

export const metadataSchema = z
  .object({
    title: z.string().trim().min(5).max(70),
    description: z.string().trim().min(10).max(500),
    hashtags: z
      .array(z.string().trim().regex(/^#[A-Za-z0-9_]+$/, "Each hashtag must start with #"))
      .min(3)
      .max(5)
      .refine(
        (tags) => tags.some((tag) => tag.toLowerCase() === "#shorts"),
        "hashtags must include #shorts",
      ),
    pinnedComment: z.string().trim().min(5).max(240),
  })
  .strict();

export type VideoMetadata = z.infer<typeof metadataSchema>;

export type ValidateManifestOptions = {
  allowSinglePreset?: boolean;
};

export type ManifestValidationResult =
  | { ok: true; manifest: Manifest; warnings: string[] }
  | { ok: false; errors: string[]; warnings: string[] };

export type CopywriterRevisionFeedback = {
  criticIssues?: CriticIssue[];
  validationErrors?: string[];
  previousDraft?: {
    manifest: unknown;
    metadata?: unknown;
  };
};

export type RunCopywriterInput = {
  brief: Brief;
  catalog: PresetsCatalog;
  allowedPresets: Set<string>;
  apiKey: string;
  model: string;
  revisionFeedback?: CopywriterRevisionFeedback;
};

export type RunCopywriterOutput = {
  rawManifest: unknown;
  rawMetadata: unknown;
  rawText: string;
  manifestCheck: ManifestValidationResult;
  metadataCheck: ReturnType<typeof metadataSchema.safeParse>;
};

export function normalizeMetadataCandidate(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return raw;
  }
  const obj = raw as Record<string, unknown>;
  const normalized: Record<string, unknown> = { ...obj };

  if (typeof obj.title === "string") {
    let title = obj.title.replace(/\s+/g, " ").trim();
    if (title.length > 65) {
      const sliced = title.slice(0, 65);
      const lastSpace = sliced.lastIndexOf(" ");
      title = (lastSpace > 40 ? sliced.slice(0, lastSpace) : sliced).trim();
      console.log(`  [guard] Trimmed metadata.title to ${title.length} chars (<= 65).`);
    }
    normalized.title = title;
  }

  if (Array.isArray(obj.hashtags)) {
    const seen = new Set<string>();
    const tags: string[] = [];
    for (const item of obj.hashtags) {
      if (typeof item !== "string") {
        continue;
      }
      const cleanedBody = item.trim().replace(/^#+/, "").replace(/[^A-Za-z0-9_]+/g, "");
      if (!cleanedBody) {
        continue;
      }
      const tag = `#${cleanedBody}`;
      const key = tag.toLowerCase();
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      tags.push(tag);
    }

    if (!seen.has("#shorts")) {
      if (tags.length >= 5) {
        tags[4] = "#shorts";
      } else {
        tags.push("#shorts");
      }
      console.log(`  [guard] Ensured "#shorts" is included in metadata.hashtags.`);
    }

    normalized.hashtags = tags.slice(0, 5);
  }

  return normalized;
}

const MAX_IMAGE_QUERIES_PER_VIDEO = 3;

export function validateAndGuardManifest(
  candidate: unknown,
  expectedVideoId: string,
  allowedPresets: Set<string>,
  options?: ValidateManifestOptions,
): ManifestValidationResult {
  const allowSinglePreset = options?.allowSinglePreset ?? false;
  const parsed = manifestSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((issue) => {
        const fieldPath = issue.path.length > 0 ? issue.path.join(".") : "(root)";
        return `[schema] ${fieldPath}: ${issue.message}`;
      }),
      warnings: [],
    };
  }

  const manifest = parsed.data;
  const errors: string[] = [];
  const warnings: string[] = [];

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

  // Programmatic variety, hybrid photo, & SFX hygiene adjustments
  let runPreset = "";
  let runStartIdx = 0;
  let runLength = 0;
  let sfxQueryCount = 0;
  let imageQueryCount = 0;
  let prevHasImage = false;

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
      prevHasImage = false;
      return;
    }
    if (!allowedPresets.has(seg.props.preset)) {
      errors.push(
        `segments[${idx}] ("${seg.id}") uses disallowed preset "${seg.props.preset}". Allowed: ${Array.from(allowedPresets).join(", ")}.`,
      );
    }

    // Anti-leak denylist: forbid 3D shader/material/code/animation-curve terms in viewer-facing copy
    const leakChecks: Array<[string, string | undefined]> = [
      ["narration", seg.narration],
      ["props.badgeTop", seg.props.badgeTop],
      ["props.calloutLabel", seg.props.calloutLabel],
      ["props.badgeBottom", seg.props.badgeBottom],
    ];
    if (seg.cardPills) {
      seg.cardPills.forEach((pill, pIdx) => {
        leakChecks.push([`cardPills[${pIdx}].label`, pill.label]);
      });
    }
    for (const [fieldName, value] of leakChecks) {
      if (!value) {
        continue;
      }
      const leaked = findCodeLeakMatch(value);
      if (leaked) {
        errors.push(
          `segments[${idx}] ("${seg.id}") ${fieldName} leaks internal 3D/code term "${leaked}". Use real-world automotive engineering language instead.`,
        );
      }
    }

    // Hybrid 70:30 guards: max 3 imageQuery, never 2 consecutive imageQuery
    let hasValidImage = Boolean(seg.imageQuery);
    if (hasValidImage && prevHasImage) {
      delete seg.imageQuery;
      delete seg.imageQueryFallback;
      delete seg.cardPills;
      hasValidImage = false;
      console.log(
        `  [guard] Removed consecutive imageQuery on segment #${idx + 1} ("${seg.id}") — photo cards must alternate with 3D.`,
      );
    } else if (hasValidImage) {
      imageQueryCount += 1;
      if (imageQueryCount > MAX_IMAGE_QUERIES_PER_VIDEO) {
        delete seg.imageQuery;
        delete seg.imageQueryFallback;
        delete seg.cardPills;
        hasValidImage = false;
        console.log(
          `  [guard] Trimmed extra imageQuery on segment #${idx + 1} ("${seg.id}") to keep <= ${MAX_IMAGE_QUERIES_PER_VIDEO} per video.`,
        );
      }
    }
    prevHasImage = hasValidImage;

    // Auto-normalize cardPills tone based on semantic keywords
    if (seg.cardPills && seg.cardPills.length > 0) {
      for (const pill of seg.cardPills) {
        const expectedTone = CARD_PILL_HOT_RE.test(pill.label)
          ? "hot"
          : CARD_PILL_COOL_RE.test(pill.label)
            ? "cool"
            : null;
        if (expectedTone && pill.tone !== expectedTone) {
          console.log(
            `  [guard] Normalized cardPill "${pill.label}" tone on segment #${idx + 1} ("${seg.id}"): "${pill.tone}" -> "${expectedTone}".`,
          );
          pill.tone = expectedTone;
        }
      }
    }

    // Photo cards act as a visual break and reset the consecutive 3D preset counter.
    if (hasValidImage) {
      runPreset = "";
      runStartIdx = idx;
      runLength = 0;
    } else if (seg.props.preset === runPreset) {
      runLength += 1;
      const prevSeg = manifest.segments[idx - 1];
      if (
        prevSeg &&
        prevSeg.visualType === "scene_3d" &&
        !prevSeg.imageQuery &&
        prevSeg.props.cameraMove === seg.props.cameraMove
      ) {
        const curIdx = CAMERA_MOVE_CYCLE.indexOf(seg.props.cameraMove);
        seg.props.cameraMove = CAMERA_MOVE_CYCLE[(curIdx + 1) % CAMERA_MOVE_CYCLE.length];
        console.log(
          `  [guard] Diversified cameraMove on segment #${idx + 1} ("${seg.id}") to "${seg.props.cameraMove}" (same preset "${seg.props.preset}").`,
        );
      }
      if (runLength === 4) {
        if (allowSinglePreset) {
          const warnMsg = `Segments ${runStartIdx}..${idx} reuse "${seg.props.preset}" (allowed for single-preset brief; cameraMove diversified).`;
          warnings.push(warnMsg);
          console.log(`  [guard:warn] ${warnMsg}`);
        } else {
          errors.push(
            `Too many consecutive segments (${runStartIdx}..${idx}) use the same preset "${seg.props.preset}". Vary presets or keep consecutive identical presets <= 3.`,
          );
        }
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
    return { ok: false, errors, warnings };
  }

  return { ok: true, manifest, warnings };
}

function buildCopywriterPrompt(
  brief: Brief,
  catalog: PresetsCatalog,
  revisionFeedback?: CopywriterRevisionFeedback,
): string {
  const isSinglePreset = brief.targetPresets.length === 1;
  const varietyRule = isSinglePreset
    ? `- This brief targets a single preset ("${brief.targetPresets[0]}"), so reusing it across consecutive segments is allowed. Keep visuals dynamic by varying cameraMove (orbit_slow | zoom_in | pan_side), cutaway/focusSide/speedMode/boosted, and labels across every segment.`
    : `- Use at least 2 distinct presets from brief.targetPresets (${brief.targetPresets.join(", ")}). Aim for at most 2 consecutive segments with the same preset (hard maximum 3 consecutive; 4+ consecutive identical presets will be REJECTED). Never force an irrelevant preset just for variety.`;

  const feedbackLines: string[] = [];
  if (revisionFeedback) {
    if (revisionFeedback.criticIssues && revisionFeedback.criticIssues.length > 0) {
      feedbackLines.push(
        "CRITIC ISSUES TO FIX:",
        ...revisionFeedback.criticIssues.map(
          (issue) =>
            `- [${issue.severity}]${issue.segmentId ? ` (${issue.segmentId})` : ""} ${issue.problem} -> FIX: ${issue.fix}`,
        ),
      );
    }
    if (revisionFeedback.validationErrors && revisionFeedback.validationErrors.length > 0) {
      if (feedbackLines.length > 0) {
        feedbackLines.push("");
      }
      feedbackLines.push(
        "SCHEMA / GUARD VALIDATION ERRORS TO FIX:",
        ...revisionFeedback.validationErrors.map((err) => `- ${err}`),
      );
    }
  }

  const revisionSection = revisionFeedback
    ? [
        "",
        "REVISION REQUIRED — FIX EVERY ISSUE BELOW WHILE KEEPING EVERYTHING ELSE STRONG:",
        ...feedbackLines,
        ...(revisionFeedback.previousDraft
          ? [
              "",
              "PREVIOUS DRAFT JSON:",
              JSON.stringify(revisionFeedback.previousDraft, null, 2),
            ]
          : []),
      ].join("\n")
    : "";

  return [
    `Write a complete Stage 3B manifest AND YouTube Shorts metadata for videoId "${brief.videoId}".`,
    "",
    "TOPIC BRIEF:",
    JSON.stringify(brief, null, 2),
    "",
    "ALLOWED 3D PRESETS WITH VERIFIED physicalFacts (USE ONLY THESE EXACT preset IDs — NO glb_model, NO invented presets):",
    JSON.stringify(catalog.presets, null, 2),
    "",
    "STRICT MANIFEST ROOT FIELDS (MUST MATCH EXACTLY):",
    JSON.stringify(
      {
        videoId: brief.videoId,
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
    "PHYSICAL ACCURACY, ANTI-LEAK & LABEL RULES (CRITICAL):",
    "- physicalFacts above are BEHIND-THE-SCENES consistency guardrails so counts, ratios, and airflow directions never contradict the 3D animation — they are NOT script copy to read aloud.",
    "- STRICTLY FORBIDDEN in narration, badgeTop, calloutLabel, badgeBottom, and cardPills: code terms, animation curves, shaders, hex codes, or artificial 3D material colors such as \"cubic ramp\", \"ramp delay\", \"spool_up\", \"spool up curve\", \"keyway\", \"transparent cylinder\", \"bright cyan\", \"cyan compressor\", \"orange exhaust valve\", \"metallic gray\", \"three yellow rings\", \"mesh\", \"shader\", \"preset\", \"camera move\", \"rev/s\", or \"#...\". Always speak in natural real-world automotive engineering language.",
    "- NEVER invent tooth counts, blade counts, cylinder counts, colors, or airflow directions that contradict physicalFacts (for example, gearbox_ratio has an 8-tooth orange driver gear and a 24-tooth blue driven gear — NEVER call it a 10-tooth or 30-tooth gear).",
    "- Technical labels (badgeTop, calloutLabel, badgeBottom) MUST match the exact mechanical direction narrated (e.g., small 8-tooth gear driving large 24-tooth gear is \"SPEED REDUCTION\" / \"TORQUE MULTIPLIER\", NEVER \"SPEED MULTIPLIER\" or \"TRIPLE RPM\").",
    "",
    "VISUAL VARIETY, HYBRID 70:30 PHOTO & SFX RULES:",
    varietyRule,
    "- HYBRID 70:30 FORMAT (REQUIRED on 8–9 segment videos): Include \"imageQuery\" on 2 to 3 key segments (~25–35% of the video) to display a real-world CC0/stock photo card floating over the podium:",
    "  * Strongly recommended: Segment 1 (hook) uses a concrete real-world photo as a scroll-stopper, plus 1–2 cutaway moments mid-story (or final CTA if fitting).",
    "  * NEVER put \"imageQuery\" on 2 consecutive segments — photo segments MUST alternate with 3D segments.",
    "  * Every segment with \"imageQuery\" MUST STILL include a relevant \"props.preset\" as an automatic 3D fallback if the photo fails to download or fails Vision QA.",
    "  * \"imageQuery\" must be 2–5 concrete, photographable English words (max 60 chars, e.g. \"turbocharger car engine bay\", \"aluminum car intercooler\", \"manual car gear shifter\", \"car piston cylinder\"). FORBIDDEN: abstract concepts like \"thermodynamics\", \"massive horsepower\", or \"speed reduction\".",
    "  * REQUIRED WITH imageQuery: Always also provide \"imageQueryFallback\" (2–3 broader, easier-to-find English words, max 60 chars, e.g. \"car engine bay\", \"car turbocharger\", \"sports car engine\").",
    "  * Optional \"cardPills\" (array of 0–2 items, ONLY on segments with \"imageQuery\" when genuinely useful): { \"label\": \"SHORT LABEL\", \"tone\": \"hot\" | \"cool\" | \"neutral\" } where label is 1–2 words (max 16 chars).",
    "    - tone MUST be \"hot\" for heat/pressure/power/combustion/boost concepts (HOT, BOOST, HEAT, EXHAUST, FIRE, PRESSURE, COMBUSTION, TURBO).",
    "    - tone MUST be \"cool\" for cold/intake/dense/airflow concepts (COOL, COLD, INTAKE, DENSE, CHILL, INTERCOOLER).",
    "- Whenever 2 or more consecutive 3D-only segments share the same preset, you MUST assign a different cameraMove (orbit_slow | zoom_in | pan_side) to each consecutive segment.",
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
    "- Do NOT include extra unknown keys inside manifest (Zod .strict() is enabled).",
    "- Segment 1 must be a punchy visual hook inspired by brief.hookIdea. Final segment must be a short comment-provoking question/debate inspired by brief.ctaQuestion.",
    "",
    "YOUTUBE SHORTS METADATA RULES:",
    "- title: short, punchy, curiosity-driven, <= 65 characters, NO fake clickbait, and MUST use DIFFERENT phrasing from brief.topic (do NOT copy brief.topic verbatim).",
    "- description: 1–2 crisp sentences summarizing what the viewer learns.",
    "- hashtags: 3 to 5 relevant hashtags (each starting with #), MUST include #shorts.",
    "- pinnedComment: short engaging question aligned with the final CTA to spark comments.",
    "",
    "Return ONLY a single raw JSON object with this exact top-level shape:",
    JSON.stringify(
      {
        manifest: { videoId: brief.videoId, "...": "full manifest object" },
        metadata: {
          title: "Short punchy title under 70 chars",
          description: "Concise 1-2 sentence video summary.",
          hashtags: ["#cars", "#engineering", "#automotive", "#shorts"],
          pinnedComment: "Short question to spark debate in comments?",
        },
      },
      null,
      2,
    ),
    revisionSection,
  ].join("\n");
}

export async function runCopywriterAgent(
  input: RunCopywriterInput,
): Promise<RunCopywriterOutput> {
  const { brief, catalog, allowedPresets, apiKey, model, revisionFeedback } = input;
  const prompt = buildCopywriterPrompt(brief, catalog, revisionFeedback);
  const agentName = revisionFeedback ? "copywriter:revision" : "copywriter";

  const result = await callGeminiJson<unknown>({
    agentName,
    prompt,
    systemInstruction:
      "You are a precise automotive scriptwriter and Remotion manifest author. Output ONLY valid JSON matching the requested { manifest, metadata } shape with zero markdown fences and zero unknown properties.",
    apiKey,
    model,
    temperature: revisionFeedback ? 0.45 : 0.65,
  });

  const envelope =
    result.parsed && typeof result.parsed === "object" && !Array.isArray(result.parsed)
      ? (result.parsed as Record<string, unknown>)
      : {};

  const rawManifest = envelope.manifest;
  const rawMetadata = envelope.metadata;

  const manifestCheck = validateAndGuardManifest(rawManifest, brief.videoId, allowedPresets, {
    allowSinglePreset: brief.targetPresets.length === 1,
  });
  const normalizedMetadata = normalizeMetadataCandidate(rawMetadata);
  const metadataCheck = metadataSchema.safeParse(normalizedMetadata);

  return {
    rawManifest,
    rawMetadata: normalizedMetadata,
    rawText: result.rawText,
    manifestCheck,
    metadataCheck,
  };
}
