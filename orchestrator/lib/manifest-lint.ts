import { countWords } from "../../src/lib/estimate";
import type { Manifest } from "../../src/schema/manifest";

export const HOOK_MAX_WORDS = 18;
export const SEGMENT_MAX_WORDS = 22;

export const CLICHE_PHRASES = [
  // Bahasa Indonesia
  "di era digital saat ini",
  "dalam video kali ini kita akan membahas",
  "di era modern ini",
  "tanpa basa-basi lagi",
  "pada kesempatan kali ini",
  "seperti yang kita ketahui bersama",
  "tidak dapat dipungkiri",
  "jangan lupa like dan subscribe",
  // English
  "in today's video",
  "let's dive right in",
  "buckle up",
  "without further ado",
  "in this video we're going to",
  "in this video we will",
  "welcome back to the channel",
  "don't forget to like and subscribe",
  "smash that like button",
  "in today's fast-paced world",
] as const;

export type LintIssue = {
  level: "error" | "warning";
  segmentId?: string;
  path: string;
  message: string;
};

export type GateCheckResult = {
  ok: boolean;
  message: string;
};

function normalizeText(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

function collectStringsRecursive(
  value: unknown,
  prefix: string,
  out: Array<{ field: string; text: string }>,
): void {
  if (typeof value === "string") {
    out.push({ field: prefix, text: value });
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      collectStringsRecursive(item, `${prefix}[${index}]`, out);
    });
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, nested] of Object.entries(value)) {
      collectStringsRecursive(nested, `${prefix}.${key}`, out);
    }
  }
}

export function lintManifest(manifest: Manifest): LintIssue[] {
  const issues: LintIssue[] = [];

  manifest.segments.forEach((segment, index) => {
    const words = countWords(segment.narration);

    if (index === 0 && words > HOOK_MAX_WORDS) {
      issues.push({
        level: "error",
        segmentId: segment.id,
        path: `segments[${index}].narration`,
        message: `Hook terlalu panjang: ${words} kata (maksimal ${HOOK_MAX_WORDS} kata)`,
      });
    }

    if (words > SEGMENT_MAX_WORDS) {
      issues.push({
        level: "warning",
        segmentId: segment.id,
        path: `segments[${index}].narration`,
        message: `Segmen melebihi batas rekomendasi: ${words} kata (maksimal ${SEGMENT_MAX_WORDS} kata)`,
      });
    }

    const targets: Array<{ field: string; text: string }> = [
      { field: "narration", text: segment.narration },
    ];
    collectStringsRecursive(segment.props, "props", targets);

    for (const target of targets) {
      const normalized = normalizeText(target.text);
      for (const phrase of CLICHE_PHRASES) {
        if (normalized.includes(phrase)) {
          issues.push({
            level: "warning",
            segmentId: segment.id,
            path: `segments[${index}].${target.field}`,
            message: `Terdeteksi frasa klise "${phrase}" di ${target.field}`,
          });
        }
      }
    }
  });

  return issues;
}

export function assertRenderGate(
  manifest: Pick<Manifest, "status" | "videoId">,
  options: { dryRun?: boolean } = {},
): GateCheckResult {
  if (manifest.status === "approved") {
    return {
      ok: true,
      message: `Gate 1 lolos — "${manifest.videoId}" berstatus "approved"`,
    };
  }

  if (options.dryRun) {
    return {
      ok: true,
      message: `Gate 1 dilewati (--dry-run) — "${manifest.videoId}" masih berstatus "${manifest.status}"`,
    };
  }

  return {
    ok: false,
    message: `Gate 1 ditolak — "${manifest.videoId}" berstatus "${manifest.status}". Ubah ke "approved" atau gunakan --dry-run.`,
  };
}
