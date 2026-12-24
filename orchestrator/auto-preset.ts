import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { VIDEO_FPS, VIDEO_HEIGHT, VIDEO_WIDTH } from "../src/config/video";
import type { NeedsAssetEntry, PresetsCatalog } from "./agents/types";
import { ensureAudioAssets } from "./ensure-audio-assets";
import {
  callGeminiJson,
  DEFAULT_GEMINI_MODEL,
  generateGeminiJsonWithImages,
} from "./lib/gemini-client";
import { resolveFfmpegTool, resolveRemotionBin } from "./lib/media-tools";

type CliOptions = {
  component?: string;
  dryRun: boolean;
};

type PresetFactoryHistoryEntry = {
  slug: string;
  component: string;
  status: "pr_opened" | "failed";
  visionScore?: number;
  prBranch?: string;
  updatedAt: string;
  error?: string;
};

type TargetCandidate = {
  slug: string;
  label: string;
  count: number;
  latestAt: string;
  requests: string[];
};

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

const NEEDS_ASSET_PATH = path.join(REPO_ROOT, "runs", "needs-asset.json");
const HISTORY_PATH = path.join(REPO_ROOT, "runs", "preset-factory-history.json");
const CATALOG_PATH = path.join(REPO_ROOT, "src", "config", "presets-catalog.json");
const MANIFEST_SCHEMA_PATH = path.join(REPO_ROOT, "src", "schema", "manifest.ts");
const SCENE_3D_PATH = path.join(REPO_ROOT, "src", "remotion", "three", "Scene3D.tsx");
const THREE_DIR = path.join(REPO_ROOT, "src", "remotion", "three");
const PUBLIC_ACTIVE_RUN_DIR = path.join(REPO_ROOT, "public", "active-run");

const MAX_TSC_RETRIES = 2;
const MIN_PREVIEW_BYTES = 4096;
const SLUG_RE = /^[a-z][a-z0-9_]{1,39}$/;

const CANONICAL_RULES: Array<{ slug: string; label: string; pattern: RegExp }> = [
  { slug: "planetary_gear", label: "Planetary Gear Set", pattern: /planetary|power split|epicyclic/i },
  { slug: "active_aero_wing", label: "Active Aerodynamic Wing", pattern: /active wing|aerodynamic.*wing|rear wing|spoiler/i },
  { slug: "awd_differential", label: "AWD Differential", pattern: /differential|all-wheel-drive|limited slip|\blsd\b/i },
  { slug: "coilover_suspension", label: "Coilover Suspension", pattern: /suspension|coilover|damper|shock absorber/i },
  { slug: "ev_skateboard_chassis", label: "EV Skateboard Chassis", pattern: /skateboard|ev platform|battery pack/i },
  { slug: "disc_brake", label: "Ventilated Disc Brake", pattern: /disc brake|brake caliper|brake rotor/i },
  { slug: "camshaft_valvetrain", label: "DOHC Camshaft Valvetrain", pattern: /camshaft|valvetrain|dohc|vtec/i },
  { slug: "dual_clutch", label: "Dual-Clutch Pack", pattern: /dual[- ]clutch|\bdct\b|clutch pack/i },
  { slug: "supercharger_roots", label: "Roots Supercharger", pattern: /supercharger|roots blower|twin[- ]screw/i },
  { slug: "electric_motor", label: "Electric Drive Motor", pattern: /electric drive unit|electric motor|stator/i },
  { slug: "rotary_wankel", label: "Rotary Wankel Engine", pattern: /rotary|wankel/i },
  { slug: "speaker_transducer", label: "Electrostatic Speaker Transducer", pattern: /speaker|transducer|acoustics/i },
];

const STOPWORDS = new Set([
  "a",
  "an",
  "and",
  "asset",
  "automotive",
  "car",
  "component",
  "cutaway",
  "device",
  "for",
  "in",
  "mechanism",
  "model",
  "of",
  "system",
  "the",
  "unit",
  "with",
  "3d",
]);

const generatedPresetSchema = z.object({
  componentCode: z.string().min(100),
  catalogEntry: z.object({
    id: z.string().trim().min(2),
    type: z.literal("procedural").default("procedural"),
    label: z.string().trim().min(2).max(60).optional(),
    description: z.string().trim().min(20),
    physicalFacts: z.array(z.string().trim().min(10)).min(2).max(6),
    supportedProps: z.record(z.string(), z.string()).default({
      cameraMove: "orbit_slow | zoom_in | pan_side",
      badgeTop: "short uppercase pill label at top of safe zone",
      badgeBottom: "short uppercase pill label above captions",
      calloutLabel: "optional short pointer annotation inside safe zone",
    }),
    suitableTopics: z.array(z.string().trim().min(4)).min(3).max(10),
    keywords: z.array(z.string().trim().min(2)).max(12).optional(),
  }),
  previewSegment: z.object({
    badgeTop: z.string().trim().min(2).max(32),
    calloutLabel: z.string().trim().min(2).max(28).optional(),
    badgeBottom: z.string().trim().min(2).max(32),
    narration: z.string().trim().min(10).max(140).optional(),
  }),
});

const fixedCodeResponseSchema = z.object({
  componentCode: z.string().min(100),
});

const visionQaSchema = z.object({
  score: z.number().min(1).max(10),
  summary: z.string().trim().min(5),
  defects: z.array(z.string().trim().min(2)).default([]),
});

function printUsage(): void {
  console.log(
    [
      "Usage: npx tsx orchestrator/auto-preset.ts [--component <name>] [--dry-run]",
      "",
      "Options:",
      "  --component <name>   Force a specific automotive 3D component (e.g. disc_brake, camshaft)",
      "  --dry-run            Select target & print plan without writing files or calling Gemini",
      "  -h, --help           Show this help message",
      "",
      "Environment variables:",
      "  GEMINI_API_KEY       (required unless --dry-run) Gemini API key sent via x-goog-api-key",
      "  GEMINI_CODE_MODEL    (optional) Preferred Gemini model for 3D code generation",
      "  GEMINI_MODEL         (optional) Fallback Gemini model (default: gemini-3.5-flash-lite)",
      "  GEMINI_VISION_MODEL  (optional) Override model for Vision QA preview check",
      "  PRESET_PR_BRANCH     (optional) Branch name recorded in runs/preset-factory-history.json",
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

function parseArgs(argv: string[]): CliOptions | null {
  let component: string | undefined;
  let dryRun = false;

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
    } else if (arg === "--component") {
      const val = argv[++i];
      if (!val || !val.trim()) {
        throw new Error("Missing value for --component");
      }
      component = val.trim();
    } else if (arg.startsWith("--component=")) {
      const val = arg.slice("--component=".length).trim();
      if (!val) {
        throw new Error("Missing value for --component");
      }
      component = val;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { component, dryRun };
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
  return JSON.parse(readFileSync(filePath, "utf-8")) as T;
}

function writeJsonFile(filePath: string, data: unknown): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf-8");
}

function toTitleCase(slug: string): string {
  return slug
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function slugToPascal3D(slug: string): string {
  const base = slug
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
  return base.endsWith("3D") ? base : `${base}3D`;
}

export function canonicalizeMissingAsset(raw: string): { slug: string; label: string } {
  const trimmed = raw.trim();
  for (const rule of CANONICAL_RULES) {
    if (rule.pattern.test(trimmed)) {
      return { slug: rule.slug, label: rule.label };
    }
  }

  const tokens = trimmed
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((tok) => tok.length >= 2 && !STOPWORDS.has(tok))
    .slice(0, 3);

  let slug = tokens.join("_").slice(0, 40).replace(/^_+|_+$/g, "");
  if (!/^[a-z]/.test(slug)) {
    slug = `auto_${slug}`;
  }
  if (!SLUG_RE.test(slug)) {
    throw new Error(`Unable to derive valid snake_case slug from component "${raw}"`);
  }

  return { slug, label: toTitleCase(slug) };
}

function selectTargetsFromNeedsAsset(
  needsAssets: NeedsAssetEntry[],
  catalogIds: Set<string>,
  prOpenedSlugs: Set<string>,
): TargetCandidate[] {
  const map = new Map<string, TargetCandidate>();

  for (const entry of needsAssets) {
    if (!entry.missingAsset?.trim()) {
      continue;
    }
    const { slug, label } = canonicalizeMissingAsset(entry.missingAsset);
    if (catalogIds.has(slug) || prOpenedSlugs.has(slug)) {
      continue;
    }
    const discoveredAt = entry.discoveredAt || "";
    const existing = map.get(slug);
    if (!existing) {
      map.set(slug, {
        slug,
        label,
        count: 1,
        latestAt: discoveredAt,
        requests: [entry.missingAsset.trim()],
      });
    } else {
      existing.count += 1;
      if (discoveredAt > existing.latestAt) {
        existing.latestAt = discoveredAt;
      }
      if (!existing.requests.includes(entry.missingAsset.trim())) {
        existing.requests.push(entry.missingAsset.trim());
      }
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    if (b.count !== a.count) {
      return b.count - a.count;
    }
    return b.latestAt.localeCompare(a.latestAt);
  });
}

function validateComponentCode(code: string, pascalName: string): string[] {
  const errors: string[] = [];

  if (!new RegExp(`export\\s+(?:const|function)\\s+${pascalName}\\b`).test(code)) {
    errors.push(`Missing required named export: "export const ${pascalName}"`);
  }
  if (!/\buseCurrentFrame\b/.test(code)) {
    errors.push(`Component must animate deterministically using useCurrentFrame() from "remotion".`);
  }
  if (/\buseFrame\b/.test(code)) {
    errors.push(`Forbidden non-deterministic hook "useFrame" detected. Use useCurrentFrame() instead.`);
  }
  if (/https?:\/\//i.test(code)) {
    errors.push(`External URL detected inside componentCode — no CDN/external assets allowed.`);
  }
  if (/\b(useLoader|TextureLoader|GLTFLoader|RGBELoader)\b/.test(code)) {
    errors.push(`Forbidden asset loader detected — use primitive Three.js geometries only.`);
  }
  if (/\bfetch\s*\(/.test(code)) {
    errors.push(`Forbidden fetch() call detected inside 3D component.`);
  }
  if (/three\/examples/i.test(code)) {
    errors.push(`Forbidden import from three/examples detected.`);
  }

  const importRe = /^\s*import\s+(?:type\s+)?(?:[\s\S]*?from\s+)?["']([^"']+)["']/gm;
  let match: RegExpExecArray | null;
  while ((match = importRe.exec(code)) !== null) {
    const mod = match[1];
    if (mod !== "react" && mod !== "remotion" && mod !== "three") {
      errors.push(`Disallowed import "${mod}". Only "react", "remotion", and "three" are allowed.`);
    }
  }

  return errors;
}

function patchManifestSchema(original: string, slug: string): string {
  if (original.includes(`"${slug}"`)) {
    return original;
  }
  const anchor = '  "glb_model",';
  if (!original.includes(anchor)) {
    throw new Error(`Anchor '${anchor}' not found in src/schema/manifest.ts`);
  }
  return original.replace(anchor, `  "${slug}",\n${anchor}`);
}

function patchScene3D(original: string, slug: string, pascalName: string): string {
  let updated = original;
  const importLine = `import { ${pascalName} } from "./${pascalName}";`;
  if (!updated.includes(importLine)) {
    const importAnchor = 'import { TurboCutaway3D } from "./TurboCutaway3D";';
    if (!updated.includes(importAnchor)) {
      throw new Error(`Import anchor not found in src/remotion/three/Scene3D.tsx`);
    }
    updated = updated.replace(importAnchor, `${importLine}\n${importAnchor}`);
  }

  if (!updated.includes(`preset === "${slug}"`)) {
    const branchAnchor = '} else if (preset === "glb_model"';
    if (!updated.includes(branchAnchor)) {
      throw new Error(`Branch anchor '${branchAnchor}' not found in src/remotion/three/Scene3D.tsx`);
    }
    const newBranch = `} else if (preset === "${slug}") {\n      sceneNode = <${pascalName} />;\n    ${branchAnchor}`;
    updated = updated.replace(branchAnchor, newBranch);
  }

  return updated;
}

function runTscCheck(): { ok: boolean; output: string } {
  const res = spawnSync("npx", ["tsc", "--noEmit"], {
    cwd: REPO_ROOT,
    encoding: "utf-8",
    maxBuffer: 10 * 1024 * 1024,
  });
  const combined = `${res.stdout ?? ""}\n${res.stderr ?? ""}`.trim();
  return {
    ok: !res.error && res.status === 0,
    output: res.error ? res.error.message : combined,
  };
}

function buildGenerationPrompt(
  target: TargetCandidate,
  pascalName: string,
  gearboxRef: string,
  intercoolerRef: string,
  existingCatalog: PresetsCatalog,
): string {
  return [
    `Create a new stylized procedural 3D explainer component "${pascalName}" (preset id: "${target.slug}") for "${target.label}".`,
    `User/needs-asset context: ${target.requests.join(" | ")}`,
    "",
    "EXISTING CATALOG IDS (do NOT duplicate):",
    JSON.stringify(existingCatalog.presets.map((p) => p.id)),
    "",
    "REFERENCE PRESET 1 (GearboxRatio3D.tsx — follow this exact style & imports):",
    "```tsx",
    gearboxRef.trim(),
    "```",
    "",
    "REFERENCE PRESET 2 (IntercoolerFlow3D.tsx — stylized PBR + animated flow style):",
    "```tsx",
    intercoolerRef.trim(),
    "```",
    "",
    "STRICT COMPONENT RULES:",
    `- Export signature MUST be: \`export const ${pascalName}: React.FC = () => { ... };\` (zero required props).`,
    `- Imports allowed ONLY from "react", "remotion", and optionally "three".`,
    "- ALL animation MUST be deterministic using `useCurrentFrame()` and `useVideoConfig().fps` from \"remotion\". NEVER use `useFrame`.",
    "- Use ONLY primitive Three.js / R3F geometries (`boxGeometry`, `cylinderGeometry`, `torusGeometry`, `sphereGeometry`, `coneGeometry`, `ringGeometry`) with crisp stylized `meshStandardMaterial` colors.",
    "- NO external URLs, NO textures, NO GLB loaders, NO `useLoader`, NO `fetch`, NO `three/examples`.",
    "- Keep polygon counts lightweight for CPU `--gl=swangle` rendering (segments <= 32–40, <= ~80 total meshes).",
    "- Center the assembly around (0, 0, 0) fitting roughly inside x/y/z ∈ [-1.5, 1.5] so it sits cleanly above the podium in `ExplainerStage3D` (`group position={[0, 0.35, 0]}`).",
    "- Strict TypeScript (`strict: true`, `noUnusedLocals: true`): zero unused imports/variables, explicit parameter types.",
    "- Visually unmistakable silhouette from front 3/4 view (`camera={[0, 1.3, 8.6]}`, `lookAt={[0, 0.15, 0]}`): use bold contrasting engineering colors (e.g. orange `#F97316`, blue `#2563EB`, cyan `#0EA5E9`, silver `#CBD5E1`, slate `#334155`, amber `#F59E0B`).",
    "",
    "CATALOG & PREVIEW RULES:",
    `- \`catalogEntry.id\` MUST be "${target.slug}".`,
    "- `catalogEntry.physicalFacts` (2–6 strings) MUST accurately describe ONLY the real geometry, counts, colors, and motions present in `componentCode`.",
    "- `previewSegment`: crisp uppercase `badgeTop` (2–3 words), optional `calloutLabel` (1–3 words), and `badgeBottom` (2–3 words).",
    "",
    "Return ONLY valid JSON matching:",
    JSON.stringify(
      {
        componentCode: `import React from "react";\nimport { useCurrentFrame, useVideoConfig } from "remotion";\n\nexport const ${pascalName}: React.FC = () => {\n  ...\n};\n`,
        catalogEntry: {
          id: target.slug,
          type: "procedural",
          label: target.label,
          description: "Clear 1-2 sentence visual description.",
          physicalFacts: [
            "Verified part count and color fact matching componentCode.",
            "Verified mechanical motion fact matching componentCode.",
          ],
          supportedProps: {
            cameraMove: "orbit_slow | zoom_in | pan_side",
            badgeTop: "short uppercase pill label at top of safe zone",
            badgeBottom: "short uppercase pill label above captions",
            calloutLabel: "optional short pointer annotation inside safe zone",
          },
          suitableTopics: [
            "evergreen explainer topic 1",
            "evergreen explainer topic 2",
            "evergreen explainer topic 3",
          ],
          keywords: ["keyword1", "keyword2", "keyword3"],
        },
        previewSegment: {
          badgeTop: "COMPONENT NAME",
          calloutLabel: "KEY PART",
          badgeBottom: "HOW IT WORKS",
          narration: "Here is how this mechanical system transfers motion and force.",
        },
      },
      null,
      2,
    ),
  ].join("\n");
}

function buildFixPrompt(
  pascalName: string,
  currentCode: string,
  errors: string,
): string {
  return [
    `Fix all TypeScript / static-check errors in \`src/remotion/three/${pascalName}.tsx\`.`,
    "Keep the exact same 3D design and exported symbol `export const " + pascalName + ": React.FC = () => { ... }`.",
    "STRICT RULES: no `useFrame`, no external URLs, no loaders, no unused variables, only imports from `react`, `remotion`, `three`.",
    "",
    "ERRORS TO FIX:",
    errors.slice(0, 4000),
    "",
    "CURRENT COMPONENT CODE:",
    "```tsx",
    currentCode,
    "```",
    "",
    'Return ONLY JSON: { "componentCode": "..." }',
  ].join("\n");
}

function ensurePreviewAudio(audioPath: string): void {
  mkdirSync(path.dirname(audioPath), { recursive: true });
  const ffmpeg = resolveFfmpegTool("ffmpeg", REPO_ROOT);
  const res = spawnSync(
    ffmpeg.cmd,
    [
      ...ffmpeg.prefixArgs,
      "-hide_banner",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "anullsrc=r=44100:cl=stereo",
      "-t",
      "3.0",
      "-c:a",
      "libmp3lame",
      "-b:a",
      "64k",
      audioPath,
    ],
    { encoding: "utf-8" },
  );
  if (!res.error && res.status === 0 && existsSync(audioPath) && statSync(audioPath).size > 0) {
    return;
  }

  // Fallback for Remotion's bundled FFmpeg (which omits lavfi anullsrc)
  const generated = ensureAudioAssets({ repoRoot: REPO_ROOT });
  if (existsSync(generated.bgmPlaceholder)) {
    copyFileSync(generated.bgmPlaceholder, audioPath);
    return;
  }

  throw new Error("Unable to generate preview audio file for Remotion still render.");
}

function buildPreviewTimeline(
  slug: string,
  previewSegment: z.infer<typeof generatedPresetSchema>["previewSegment"],
) {
  const narration =
    previewSegment.narration?.trim() ||
    `Preview of the ${slug.replace(/_/g, " ")} procedural 3D explainer model.`;
  const words = narration.split(/\s+/).filter(Boolean).slice(0, 6);
  const captions = words.map((word, idx) => ({
    text: idx === 0 ? word : ` ${word}`,
    startMs: idx * 420,
    endMs: (idx + 1) * 420,
    timestampMs: idx * 420,
    confidence: 1.0,
  }));

  return {
    version: 1,
    videoId: `preset-preview-${slug}`,
    language: "en",
    voice: "en-US-AndrewNeural",
    rate: "+4%",
    fps: VIDEO_FPS,
    width: VIDEO_WIDTH,
    height: VIDEO_HEIGHT,
    theme: "bright_explainer",
    captionStyle: "outline_yellow",
    showSafeZone: false,
    bgmVolumeDb: -18,
    enableSfx: false,
    boundarySource: "fallback",
    totalDurationInFrames: 90,
    segments: [
      {
        id: "preview",
        narration,
        visualType: "scene_3d",
        props: {
          preset: slug,
          badgeTop: previewSegment.badgeTop,
          ...(previewSegment.calloutLabel ? { calloutLabel: previewSegment.calloutLabel } : {}),
          badgeBottom: previewSegment.badgeBottom,
          cutaway: false,
          cameraMove: "orbit_slow",
          focusSide: "both",
          speedMode: "steady",
          boosted: false,
        },
        pauseAfterMs: 200,
        bgOpacity: 0.35,
        audioPath: "active-run/audio/preview.mp3",
        audioDurationMs: 2800,
        startFrame: 0,
        durationInFrames: 90,
        captionSource: "fallback",
        captions,
      },
    ],
  };
}

function renderPreviewStill(
  slug: string,
  previewSegment: z.infer<typeof generatedPresetSchema>["previewSegment"],
  outPngPath: string,
): void {
  mkdirSync(path.dirname(outPngPath), { recursive: true });
  rmSync(PUBLIC_ACTIVE_RUN_DIR, { recursive: true, force: true });
  ensurePreviewAudio(path.join(PUBLIC_ACTIVE_RUN_DIR, "audio", "preview.mp3"));
  const timeline = buildPreviewTimeline(slug, previewSegment);
  writeJsonFile(path.join(PUBLIC_ACTIVE_RUN_DIR, "timeline.json"), timeline);

  const remotion = resolveRemotionBin(REPO_ROOT);
  const bundleDir = mkdtempSync(path.join(os.tmpdir(), "faceless-preset-preview-"));
  const inputProps = JSON.stringify({
    timelineSrc: "active-run/timeline.json",
    timeline: null,
    showSafeZone: false,
    mediaAvailability: {},
  });

  try {
    const bundleRes = spawnSync(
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
      { cwd: REPO_ROOT, stdio: "inherit" },
    );
    if (bundleRes.error || bundleRes.status !== 0) {
      throw new Error(
        `remotion bundle failed (${bundleRes.error?.message ?? `exit ${bundleRes.status}`})`,
      );
    }

    const stillRes = spawnSync(
      remotion.cmd,
      [
        ...remotion.prefixArgs,
        "still",
        bundleDir,
        "Short9x16",
        outPngPath,
        "--frame=45",
        "--gl=swangle",
        `--props=${inputProps}`,
      ],
      { cwd: REPO_ROOT, stdio: "inherit" },
    );
    if (stillRes.error || stillRes.status !== 0) {
      throw new Error(
        `remotion still failed (${stillRes.error?.message ?? `exit ${stillRes.status}`})`,
      );
    }
  } finally {
    rmSync(bundleDir, { recursive: true, force: true });
  }

  if (!existsSync(outPngPath) || statSync(outPngPath).size <= MIN_PREVIEW_BYTES) {
    throw new Error(`Preview image missing or too small: ${outPngPath}`);
  }
}

function recordHistory(entry: PresetFactoryHistoryEntry): void {
  const existing = existsSync(HISTORY_PATH)
    ? readJsonFile<PresetFactoryHistoryEntry[]>(HISTORY_PATH)
    : [];
  const idx = existing.findIndex((item) => item.slug === entry.slug);
  if (idx >= 0) {
    existing[idx] = entry;
  } else {
    existing.push(entry);
  }
  writeJsonFile(HISTORY_PATH, existing);
}

async function runPresetVisionQa(
  pngPath: string,
  target: TargetCandidate,
  physicalFacts: string[],
  apiKey: string,
): Promise<{ score: number; summary: string; defects: string[] }> {
  const base64 = readFileSync(pngPath).toString("base64");
  const prompt = [
    `Inspect this rendered 9:16 preview frame of a newly generated procedural 3D preset for "${target.label}" (slug: "${target.slug}").`,
    "Intended physical facts:",
    ...physicalFacts.map((f) => `- ${f}`),
    "",
    "Evaluate honestly:",
    "1. Is the 3D model clearly visible, intact, and positioned cleanly above the podium?",
    "2. Is the frame NOT blank, solid white, missing geometry, or severely clipped/cut off?",
    "3. Are parts free from severe overlapping/broken clipping?",
    `4. Is it recognizable as a stylized "${target.label}"?`,
    "",
    'Return ONLY valid JSON: { "score": 1-10, "summary": "1-2 sentences", "defects": ["short defect if any"] }',
  ].join("\n");

  const res = await generateGeminiJsonWithImages<unknown>({
    agentName: "preset-vision-qa",
    prompt,
    images: [{ mimeType: "image/png", dataBase64: base64, label: `3D Preview: ${target.slug}` }],
    systemInstruction:
      "You are a strict 3D graphics QA reviewer. Never inflate scores. Return ONLY valid JSON.",
    apiKey,
    temperature: 0.2,
  });

  const parsed = visionQaSchema.safeParse(res.parsed);
  if (!parsed.success) {
    throw new Error(`Vision QA JSON invalid: ${parsed.error.message}`);
  }
  return parsed.data;
}

async function main(): Promise<number> {
  let options: CliOptions | null;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`✖ ${err instanceof Error ? err.message : String(err)}`);
    printUsage();
    writeGithubOutputs({ created: "false" });
    return 2;
  }

  if (!options) {
    return 0;
  }

  const catalog = readJsonFile<PresetsCatalog>(CATALOG_PATH);
  const catalogIds = new Set(catalog.presets.map((p) => p.id));
  const history = existsSync(HISTORY_PATH)
    ? readJsonFile<PresetFactoryHistoryEntry[]>(HISTORY_PATH)
    : [];
  const prOpenedSlugs = new Set(
    history.filter((h) => h.status === "pr_opened").map((h) => h.slug),
  );

  let target: TargetCandidate;
  if (options.component) {
    const { slug, label } = canonicalizeMissingAsset(options.component);
    if (catalogIds.has(slug)) {
      console.error(`✖ Preset "${slug}" already exists in src/config/presets-catalog.json.`);
      writeGithubOutputs({ created: "false" });
      return 1;
    }
    target = {
      slug,
      label,
      count: 1,
      latestAt: new Date().toISOString(),
      requests: [options.component],
    };
  } else {
    const needsAssets = existsSync(NEEDS_ASSET_PATH)
      ? readJsonFile<NeedsAssetEntry[]>(NEEDS_ASSET_PATH)
      : [];
    const ranked = selectTargetsFromNeedsAsset(needsAssets, catalogIds, prOpenedSlugs);
    if (ranked.length === 0) {
      console.log(
        "No pending new 3D component candidates in runs/needs-asset.json (all already registered or pr_opened).",
      );
      writeGithubOutputs({ created: "false" });
      return 0;
    }
    target = ranked[0];
    console.log(`Candidate ranking from runs/needs-asset.json (${ranked.length} eligible):`);
    ranked.slice(0, 5).forEach((cand, idx) => {
      console.log(`  ${idx + 1}. ${cand.slug} (${cand.label}, count=${cand.count})`);
    });
  }

  const pascalName = slugToPascal3D(target.slug);
  const componentFilePath = path.join(THREE_DIR, `${pascalName}.tsx`);
  const relComponentFile = path.relative(REPO_ROOT, componentFilePath);

  console.log(`\nSelected target:`);
  console.log(`  slug       : ${target.slug}`);
  console.log(`  label      : ${target.label}`);
  console.log(`  component  : ${pascalName} (${relComponentFile})`);
  console.log(`  requests   : ${target.requests.join(" | ")}`);

  if (options.dryRun) {
    console.log("\n[DRY-RUN] Skipping Gemini code generation, file writes, tsc, and render.");
    writeGithubOutputs({ created: "false", slug: target.slug, component: pascalName });
    return 0;
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    console.error("✖ Missing required environment variable: GEMINI_API_KEY.");
    writeGithubOutputs({ created: "false" });
    return 1;
  }

  const codeModel =
    process.env.GEMINI_CODE_MODEL?.trim() ||
    process.env.GEMINI_MODEL?.trim() ||
    DEFAULT_GEMINI_MODEL;

  const gearboxRef = readFileSync(path.join(THREE_DIR, "GearboxRatio3D.tsx"), "utf-8");
  const intercoolerRef = readFileSync(path.join(THREE_DIR, "IntercoolerFlow3D.tsx"), "utf-8");

  console.log(`\n[1/4] Generating ${pascalName} via Gemini (model=${codeModel})...`);
  const genResult = await callGeminiJson<unknown>({
    agentName: "preset-factory",
    prompt: buildGenerationPrompt(target, pascalName, gearboxRef, intercoolerRef, catalog),
    systemInstruction:
      "You are a senior React Three Fiber / Remotion 3D engineer. Produce clean, deterministic, lightweight primitive 3D components with zero external assets and strict TypeScript types. Return ONLY valid JSON.",
    apiKey,
    model: codeModel,
    temperature: 0.35,
  });

  const parsedGen = generatedPresetSchema.safeParse(genResult.parsed);
  if (!parsedGen.success) {
    const errMsg = parsedGen.error.issues
      .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("; ");
    console.error(`✖ Generated preset JSON failed validation: ${errMsg}`);
    recordHistory({
      slug: target.slug,
      component: pascalName,
      status: "failed",
      updatedAt: new Date().toISOString(),
      error: `schema: ${errMsg}`,
    });
    writeGithubOutputs({ created: "false" });
    return 1;
  }

  let componentCode = parsedGen.data.componentCode;
  const normalizedCatalogEntry = {
    ...parsedGen.data.catalogEntry,
    id: target.slug,
    type: "procedural" as const,
    label: parsedGen.data.catalogEntry.label ?? target.label,
  };
  const previewSegment = parsedGen.data.previewSegment;

  // Snapshot original files so we can roll back cleanly if compilation or render fails.
  const origManifestSchema = readFileSync(MANIFEST_SCHEMA_PATH, "utf-8");
  const origScene3D = readFileSync(SCENE_3D_PATH, "utf-8");
  const origCatalogRaw = readFileSync(CATALOG_PATH, "utf-8");

  const rollbackRegistration = (): void => {
    writeFileSync(MANIFEST_SCHEMA_PATH, origManifestSchema, "utf-8");
    writeFileSync(SCENE_3D_PATH, origScene3D, "utf-8");
    writeFileSync(CATALOG_PATH, origCatalogRaw, "utf-8");
    if (existsSync(componentFilePath)) {
      unlinkSync(componentFilePath);
    }
  };

  try {
    console.log("\n[2/4] Registering preset & verifying TypeScript (npx tsc --noEmit)...");
    writeFileSync(componentFilePath, `${componentCode.trim()}\n`, "utf-8");
    writeFileSync(MANIFEST_SCHEMA_PATH, patchManifestSchema(origManifestSchema, target.slug), "utf-8");
    writeFileSync(SCENE_3D_PATH, patchScene3D(origScene3D, target.slug, pascalName), "utf-8");

    const updatedCatalog: PresetsCatalog = {
      ...catalog,
      presets: [...catalog.presets, normalizedCatalogEntry],
    };
    writeJsonFile(CATALOG_PATH, updatedCatalog);

    let verified = false;
    let lastError = "";
    for (let attempt = 0; attempt <= MAX_TSC_RETRIES; attempt += 1) {
      const staticErrors = validateComponentCode(componentCode, pascalName);
      if (staticErrors.length === 0) {
        const tsc = runTscCheck();
        if (tsc.ok) {
          verified = true;
          console.log(`✔ TypeScript & static checks passed (attempt ${attempt + 1}).`);
          break;
        }
        lastError = tsc.output;
      } else {
        lastError = staticErrors.join("\n");
      }

      if (attempt < MAX_TSC_RETRIES) {
        console.warn(
          `  ⚠ Verification failed (attempt ${attempt + 1}/${MAX_TSC_RETRIES + 1}); requesting Gemini fix...`,
        );
        console.warn(lastError.slice(0, 800));
        const fixRes = await callGeminiJson<unknown>({
          agentName: `preset-factory:fix-${attempt + 1}`,
          prompt: buildFixPrompt(pascalName, componentCode, lastError),
          systemInstruction:
            "Fix TypeScript and static-check errors cleanly. Return ONLY valid JSON with componentCode.",
          apiKey,
          model: codeModel,
          temperature: 0.2,
        });
        const parsedFix = fixedCodeResponseSchema.safeParse(fixRes.parsed);
        if (!parsedFix.success) {
          lastError = `Fix response invalid JSON: ${parsedFix.error.message}`;
          continue;
        }
        componentCode = parsedFix.data.componentCode;
        writeFileSync(componentFilePath, `${componentCode.trim()}\n`, "utf-8");
      }
    }

    if (!verified) {
      throw new Error(`TypeScript/static verification failed after retries:\n${lastError.slice(0, 1200)}`);
    }

    // Step 3: Render preview still
    const previewDir = path.join(REPO_ROOT, "runs", `preset-preview-${target.slug}`);
    const previewPngPath = path.join(previewDir, "preview.png");
    const resultJsonPath = path.join(previewDir, "result.json");
    console.log(`\n[3/4] Rendering preview still -> ${path.relative(REPO_ROOT, previewPngPath)}...`);
    renderPreviewStill(target.slug, previewSegment, previewPngPath);
    console.log(`✔ Rendered ${path.relative(REPO_ROOT, previewPngPath)} (${Math.round(statSync(previewPngPath).size / 1024)} KB)`);

    // Step 4: Vision QA
    console.log("\n[4/4] Running Gemini Vision QA on preview.png...");
    let visionScore = 0;
    let summary = "Vision QA unavailable.";
    let defects: string[] = [];
    try {
      const qa = await runPresetVisionQa(
        previewPngPath,
        target,
        normalizedCatalogEntry.physicalFacts,
        apiKey,
      );
      visionScore = qa.score;
      summary = qa.summary;
      defects = qa.defects;
      console.log(`✔ Vision QA: ${visionScore}/10 — ${summary}`);
      if (defects.length > 0) {
        console.log(`  Defects: ${defects.join("; ")}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`⚠ Vision QA failed (${msg}) — continuing so human can review PR preview.`);
      defects = [`Vision QA error: ${msg.slice(0, 200)}`];
    }

    const resultPayload = {
      slug: target.slug,
      component: pascalName,
      label: normalizedCatalogEntry.label,
      componentFile: relComponentFile,
      visionScore,
      summary,
      defects,
      physicalFacts: normalizedCatalogEntry.physicalFacts,
      previewPath: path.relative(REPO_ROOT, previewPngPath),
      generatedAt: new Date().toISOString(),
    };
    writeJsonFile(resultJsonPath, resultPayload);

    recordHistory({
      slug: target.slug,
      component: pascalName,
      status: "pr_opened",
      visionScore,
      ...(process.env.PRESET_PR_BRANCH?.trim()
        ? { prBranch: process.env.PRESET_PR_BRANCH.trim() }
        : {}),
      updatedAt: new Date().toISOString(),
    });

    writeGithubOutputs({
      created: "true",
      slug: target.slug,
      component: pascalName,
      vision_score: String(visionScore),
      preview_dir: path.relative(REPO_ROOT, previewDir),
      preview_path: path.relative(REPO_ROOT, previewPngPath),
      result_path: path.relative(REPO_ROOT, resultJsonPath),
    });

    console.log(`\n✔ Preset factory complete — ready to open PR for ${target.slug} (${pascalName}).`);
    return 0;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`✖ Preset factory failed for "${target.slug}": ${msg}`);
    rollbackRegistration();
    recordHistory({
      slug: target.slug,
      component: pascalName,
      status: "failed",
      updatedAt: new Date().toISOString(),
      error: msg.slice(0, 400),
    });
    writeGithubOutputs({ created: "false" });
    return 1;
  }
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`✖ auto-preset failed: ${msg}`);
    writeGithubOutputs({ created: "false" });
    process.exit(1);
  });
