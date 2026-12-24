import { z } from "zod";
import { callGeminiJson } from "../lib/gemini-client";
import type { Brief } from "./agent-researcher";
import type { PresetsCatalog } from "./types";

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
  apiKey: string;
  model: string;
};

function buildCriticPrompt(
  brief: Brief,
  draftManifest: unknown,
  catalog: PresetsCatalog,
): string {
  const catalogFacts = catalog.presets.map((p) => ({
    id: p.id,
    description: p.description,
    physicalFacts: p.physicalFacts ?? [],
    supportedProps: p.supportedProps,
  }));

  return [
    "You are a strict automotive engineering reviewer auditing a draft 3D explainer Shorts manifest before rendering.",
    "",
    "TOPIC BRIEF:",
    JSON.stringify(brief, null, 2),
    "",
    "VERIFIED 3D PRESET PHYSICAL FACTS:",
    JSON.stringify(catalogFacts, null, 2),
    "",
    "DRAFT MANIFEST TO REVIEW:",
    JSON.stringify(draftManifest, null, 2),
    "",
    "EVALUATE OBJECTIVELY ACROSS 4 CRITERIA:",
    "(a) Automotive physics & mechanics accuracy: Are all cause-and-effect claims scientifically correct?",
    "(b) physicalFacts alignment: Do ALL narrated counts, colors, directions, and parts match the exact 3D preset physicalFacts (e.g., gearbox_ratio has 8-tooth orange pinion and 24-tooth blue gear, turbo_cutaway has 9 blades per wheel and hot side on left, intercooler_flow flows left-to-right hot-to-cold)?",
    "(c) UI label direction vs narration: Do badgeTop, calloutLabel, and badgeBottom accurately match the narrated mechanical direction (e.g., small gear driving large gear MUST be SPEED REDUCTION / TORQUE MULTIPLIER, NEVER SPEED MULTIPLIER or TRIPLE RPM)?",
    "(d) Narrative flow & preset transitions: Does the story progress logically from hook to CTA, and is every preset choice relevant to what is being narrated (no jarring/forced jumps to unrelated presets)?",
    "",
    "SEVERITY RULES:",
    "- Use severity \"critical\" ONLY for factual/physics errors, contradictions with physicalFacts, backwards/misleading UI labels, or completely irrelevant preset choices.",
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

function normalizeCriticResponse(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return raw;
  }
  const obj = raw as Record<string, unknown>;
  const rawIssues = Array.isArray(obj.issues) ? obj.issues : [];
  const normalizedIssues = rawIssues.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return item;
    }
    const issueObj = { ...(item as Record<string, unknown>) };
    if (issueObj.segmentId === null || issueObj.segmentId === "") {
      delete issueObj.segmentId;
    }
    return issueObj;
  });

  const hasCritical = normalizedIssues.some(
    (item) =>
      item &&
      typeof item === "object" &&
      (item as Record<string, unknown>).severity === "critical",
  );

  const rawScore = typeof obj.score === "number" && Number.isFinite(obj.score) ? obj.score : 5;
  const clampedScore = Math.max(1, Math.min(10, rawScore));

  // Enforce consistency: approved is false iff there is at least one critical issue.
  return {
    approved: !hasCritical,
    score: clampedScore,
    issues: normalizedIssues,
  };
}

export async function runCriticAgent(input: RunCriticInput): Promise<CriticReview> {
  const { brief, draftManifest, catalog, apiKey, model } = input;
  const prompt = buildCriticPrompt(brief, draftManifest, catalog);

  const result = await callGeminiJson<unknown>({
    agentName: "critic",
    prompt,
    systemInstruction:
      "You are an objective technical automotive critic. Check mechanics, preset physicalFacts, UI label accuracy, and narrative flow. Return ONLY valid JSON matching the requested schema.",
    apiKey,
    model,
    temperature: 0.25,
  });

  const normalized = normalizeCriticResponse(result.parsed);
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
