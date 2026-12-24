import { z } from "zod";
import { callGeminiJson } from "../lib/gemini-client";
import type { Brief } from "./agent-researcher";
import { findCodeLeakMatch, type PresetsCatalog } from "./types";

export const criticIssueSchema = z
  .object({
    segmentId: z.string().trim().min(1).optional(),
    severity: z.enum(["critical", "minor"]),
    problem: z.string().trim().min(5),
    fix: z.string().trim().min(5),
  })
  .strict();

export const criticReviewSchema = z
  .object({
    approved: z.boolean(),
    score: z.number().min(1).max(10),
    issues: z.array(criticIssueSchema).default([]),
  })
  .strict();

export type CriticIssue = z.infer<typeof criticIssueSchema>;
export type CriticReview = z.infer<typeof criticReviewSchema>;

export type RunCriticInput = {
  brief: Brief;
  draftManifest: unknown;
  catalog: PresetsCatalog;
  validationErrors?: string[];
  apiKey: string;
  model: string;
};

type MaxPresetRun = {
  preset: string;
  length: number;
  segmentId?: string;
};

function findMaxConsecutivePresetRun(draftManifest: unknown): MaxPresetRun {
  if (!draftManifest || typeof draftManifest !== "object" || Array.isArray(draftManifest)) {
    return { preset: "", length: 0 };
  }
  const obj = draftManifest as Record<string, unknown>;
  const segments = Array.isArray(obj.segments) ? obj.segments : [];

  let curPreset = "";
  let curLength = 0;
  let maxPreset = "";
  let maxLength = 0;
  let maxSegmentId: string | undefined;

  for (const seg of segments) {
    if (!seg || typeof seg !== "object" || Array.isArray(seg)) {
      curPreset = "";
      curLength = 0;
      continue;
    }
    const segObj = seg as Record<string, unknown>;
    if (segObj.visualType !== "scene_3d") {
      curPreset = "";
      curLength = 0;
      continue;
    }
    const props =
      segObj.props && typeof segObj.props === "object" && !Array.isArray(segObj.props)
        ? (segObj.props as Record<string, unknown>)
        : null;
    const preset = props && typeof props.preset === "string" ? props.preset : "";
    if (!preset) {
      curPreset = "";
      curLength = 0;
      continue;
    }

    const hasImage = typeof segObj.imageQuery === "string" && segObj.imageQuery.trim().length > 0;
    if (hasImage) {
      curPreset = "";
      curLength = 0;
      continue;
    }

    if (preset === curPreset) {
      curLength += 1;
    } else {
      curPreset = preset;
      curLength = 1;
    }

    if (curLength > maxLength) {
      maxLength = curLength;
      maxPreset = curPreset;
      maxSegmentId = typeof segObj.id === "string" && segObj.id.trim() ? segObj.id.trim() : undefined;
    }
  }

  return { preset: maxPreset, length: maxLength, segmentId: maxSegmentId };
}

function buildCriticPrompt(
  brief: Brief,
  draftManifest: unknown,
  catalog: PresetsCatalog,
  validationErrors?: string[],
): string {
  const catalogFacts = catalog.presets.map((p) => ({
    id: p.id,
    description: p.description,
    physicalFacts: p.physicalFacts ?? [],
    supportedProps: p.supportedProps,
  }));

  const validationSection =
    validationErrors && validationErrors.length > 0
      ? [
          "",
          "PROGRAMMATIC VALIDATION ERRORS ALREADY DETECTED:",
          ...validationErrors.map((err) => `- ${err}`),
        ].join("\n")
      : "";

  return [
    "You are a strict automotive engineering reviewer auditing a draft hybrid 3D + real-photo explainer Shorts manifest before rendering.",
    "",
    `TOPIC BRIEF (targetPresets count = ${brief.targetPresets.length}):`,
    JSON.stringify(brief, null, 2),
    "",
    "VERIFIED 3D PRESET PHYSICAL FACTS:",
    JSON.stringify(catalogFacts, null, 2),
    "",
    "DRAFT MANIFEST TO REVIEW:",
    JSON.stringify(draftManifest, null, 2),
    validationSection,
    "",
    "EVALUATE OBJECTIVELY ACROSS 5 CRITERIA:",
    "(a) Automotive physics & mechanics accuracy: Are all cause-and-effect claims scientifically correct?",
    "(b) physicalFacts alignment: Do ALL narrated counts, colors, directions, and parts match the exact 3D preset physicalFacts (e.g., gearbox_ratio has 8-tooth orange pinion and 24-tooth blue gear, turbo_cutaway has 9 blades per wheel and hot side on left, intercooler_flow flows left-to-right hot-to-cold)?",
    "(c) UI label direction vs narration: Do badgeTop, calloutLabel, badgeBottom, and cardPills accurately match the narrated mechanical direction (e.g., small gear driving large gear MUST be SPEED REDUCTION / TORQUE MULTIPLIER, NEVER SPEED MULTIPLIER or TRIPLE RPM)?",
    "(d) Narrative flow & preset transitions: Does the story progress logically from hook to CTA, and is every preset choice relevant to what is being narrated (no jarring/forced jumps to unrelated presets)?",
    "(e) Hybrid 70:30 photo integration: Are 2–3 segments using concrete, photographable imageQuery terms (NOT abstract words like 'thermodynamics' or 'massive horsepower') that match the narration, with NO 2 consecutive photo segments and a valid fallback 3D preset on every photo segment?",
    "",
    "STRICT SCORING & APPROVAL PROHIBITIONS:",
    "- You are FORBIDDEN from giving score 10/10 OR approved: true if ANY of the following occur:",
    "  1. On a topic with >= 2 targetPresets, 4 or more consecutive 3D-only segments use the same preset (mark severity: \"critical\", approved: false, score <= 6).",
    "  2. Any preset transition feels forced or unrelated to what the segment narrates (mark severity: \"critical\", approved: false, score <= 7).",
    "  3. Narration is overly repetitive across segments, repeating the same idea without advancing the explanation (mark severity: \"critical\" if multiple segments stall, otherwise at least severity: \"minor\" and score <= 8).",
    "  4. An imageQuery is abstract/unphotographable, irrelevant to narration, or placed on 2 consecutive segments (mark severity: \"critical\" if clearly broken/irrelevant, otherwise \"minor\").",
    "  5. ANY narration, badgeTop, calloutLabel, badgeBottom, or cardPill leaks internal 3D/code/animation-curve/material terms (e.g., \"cubic ramp\", \"ramp delay\", \"spool_up\", \"transparent cylinder\", \"bright cyan\", \"metallic gray\", \"three yellow rings\", \"shader\", \"mesh\", \"keyway\", \"rev/s\", or hex codes). ALWAYS mark severity: \"critical\", approved: false, score <= 6.",
    "- Calibrate strictly: reserve 9.5–10/10 ONLY when the hook, pacing, hybrid 3D/photo variety, technical accuracy, and title/labels are genuinely sharp with zero stiff repetition or flaws. NEVER give 10/10 if issues is non-empty.",
    "",
    "SEVERITY RULES:",
    "- Use severity \"critical\" for factual/physics errors, contradictions with physicalFacts, code/3D-material term leaks, backwards/misleading UI labels, 4+ consecutive identical 3D presets on a multi-preset topic, forced/irrelevant preset jumps, unphotographable/irrelevant imageQuery, or severely repetitive narration.",
    "- Use severity \"minor\" for small phrasing, pacing, or polish suggestions.",
    "- Set approved to false IF AND ONLY IF there is at least one \"critical\" issue.",
    "- Score from 1 to 10 (integer or 0.5 step; 9–10 = accurate and ready to ship, <= 7 if critical issues exist).",
    "",
    "Return ONLY valid JSON strictly matching this shape:",
    JSON.stringify(
      {
        approved: true,
        score: 9,
        issues: [
          {
            segmentId: "optional-segment-id",
            severity: "minor",
            problem: "Concise description of the issue",
            fix: "Concrete actionable fix for the copywriter",
          },
        ],
      },
      null,
      2,
    ),
  ].join("\n");
}

function findCodeLeaksInManifest(
  draftManifest: unknown,
): Array<{ segmentId?: string; field: string; match: string }> {
  if (!draftManifest || typeof draftManifest !== "object" || Array.isArray(draftManifest)) {
    return [];
  }
  const obj = draftManifest as Record<string, unknown>;
  const segments = Array.isArray(obj.segments) ? obj.segments : [];
  const findings: Array<{ segmentId?: string; field: string; match: string }> = [];

  for (const seg of segments) {
    if (!seg || typeof seg !== "object" || Array.isArray(seg)) {
      continue;
    }
    const segObj = seg as Record<string, unknown>;
    const segmentId =
      typeof segObj.id === "string" && segObj.id.trim() ? segObj.id.trim() : undefined;
    const props =
      segObj.props && typeof segObj.props === "object" && !Array.isArray(segObj.props)
        ? (segObj.props as Record<string, unknown>)
        : {};
    const fields: Array<[string, unknown]> = [
      ["narration", segObj.narration],
      ["props.badgeTop", props.badgeTop],
      ["props.calloutLabel", props.calloutLabel],
      ["props.badgeBottom", props.badgeBottom],
    ];
    if (Array.isArray(segObj.cardPills)) {
      segObj.cardPills.forEach((pill, pIdx) => {
        if (pill && typeof pill === "object" && !Array.isArray(pill)) {
          fields.push([`cardPills[${pIdx}].label`, (pill as Record<string, unknown>).label]);
        }
      });
    }

    for (const [field, value] of fields) {
      if (typeof value !== "string" || !value.trim()) {
        continue;
      }
      const match = findCodeLeakMatch(value);
      if (match) {
        findings.push({ segmentId, field, match });
      }
    }
  }

  return findings;
}

export function normalizeCriticResponse(
  raw: unknown,
  brief: Brief,
  draftManifest: unknown,
): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return raw;
  }
  const obj = raw as Record<string, unknown>;
  const rawIssues = Array.isArray(obj.issues) ? obj.issues : [];
  const normalizedIssues: Array<Record<string, unknown>> = rawIssues
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item)))
    .map((item) => {
      const issueObj = { ...item };
      if (issueObj.segmentId === null || issueObj.segmentId === "") {
        delete issueObj.segmentId;
      }
      return issueObj;
    });

  let score = typeof obj.score === "number" && Number.isFinite(obj.score) ? obj.score : 5;
  score = Math.max(1, Math.min(10, score));

  // Safety net 1: forbid approved:true or high scores when >=4 consecutive identical presets appear on multi-preset topics.
  const maxRun = findMaxConsecutivePresetRun(draftManifest);
  if (brief.targetPresets.length >= 2 && maxRun.length >= 4) {
    const alreadyFlagged = normalizedIssues.some(
      (issue) =>
        issue.severity === "critical" &&
        typeof issue.problem === "string" &&
        /consecutive|repeat|same preset/i.test(issue.problem),
    );
    if (!alreadyFlagged) {
      normalizedIssues.push({
        ...(maxRun.segmentId ? { segmentId: maxRun.segmentId } : {}),
        severity: "critical",
        problem: `${maxRun.length} consecutive segments use the same preset "${maxRun.preset}" on a multi-preset topic.`,
        fix: "Alternate to another relevant preset from brief.targetPresets so at most 2-3 consecutive segments share one preset.",
      });
    }
    score = Math.min(score, 6);
  }

  // Safety net 2: block internal 3D/code/shader terms leaked into viewer-facing copy.
  const codeLeaks = findCodeLeaksInManifest(draftManifest);
  if (codeLeaks.length > 0) {
    for (const leak of codeLeaks) {
      const alreadyFlagged = normalizedIssues.some(
        (issue) =>
          issue.severity === "critical" &&
          typeof issue.problem === "string" &&
          issue.problem.toLowerCase().includes(leak.match.toLowerCase()),
      );
      if (!alreadyFlagged) {
        normalizedIssues.push({
          ...(leak.segmentId ? { segmentId: leak.segmentId } : {}),
          severity: "critical",
          problem: `${leak.field} leaks internal 3D/code term "${leak.match}".`,
          fix: "Rewrite using natural real-world automotive engineering language without shader, color, or animation-curve jargon.",
        });
      }
    }
    score = Math.min(score, 6);
  }

  const hasCritical = normalizedIssues.some((issue) => issue.severity === "critical");
  if (hasCritical) {
    score = Math.min(score, 7);
  } else if (normalizedIssues.length > 0 && score >= 10) {
    score = 9;
  }

  // Enforce consistency: approved is false iff there is at least one critical issue.
  return {
    approved: !hasCritical,
    score,
    issues: normalizedIssues,
  };
}

export async function runCriticAgent(input: RunCriticInput): Promise<CriticReview> {
  const { brief, draftManifest, catalog, validationErrors, apiKey, model } = input;
  const prompt = buildCriticPrompt(brief, draftManifest, catalog, validationErrors);

  const result = await callGeminiJson<unknown>({
    agentName: "critic",
    prompt,
    systemInstruction:
      "You are an objective technical automotive critic. Check mechanics, preset physicalFacts, UI label accuracy, preset transitions, and repetition. Never inflate scores. Return ONLY valid JSON matching the requested schema.",
    apiKey,
    model,
    temperature: 0.25,
  });

  const normalized = normalizeCriticResponse(result.parsed, brief, draftManifest);
  const parsed = criticReviewSchema.safeParse(normalized);
  if (!parsed.success) {
    throw new Error(
      `Critic output failed validation: ${parsed.error.issues
        .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
        .join("; ")}`,
    );
  }

  return parsed.data;
}
