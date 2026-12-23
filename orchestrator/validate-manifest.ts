import { readFileSync } from "node:fs";
import { countWords, estimateManifestMs, estimateSegmentMs } from "../src/lib/estimate";
import { manifestSchema } from "../src/schema/manifest";
import { assertRenderGate, lintManifest } from "./lib/manifest-lint";

function printUsage(): void {
  console.error("Usage: npm run validate -- <path/to/manifest.json> [--gate] [--dry-run]");
}

function main(): number {
  const args = process.argv.slice(2);
  let filePath: string | undefined;
  let checkGate = false;
  let dryRun = false;

  for (const arg of args) {
    if (arg === "--gate") {
      checkGate = true;
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--help" || arg === "-h") {
      printUsage();
      return 0;
    } else if (arg.startsWith("-")) {
      console.error(`✖ Unknown flag: ${arg}`);
      printUsage();
      return 2;
    } else if (!filePath) {
      filePath = arg;
    } else {
      console.error(`✖ Unexpected extra argument: ${arg}`);
      printUsage();
      return 2;
    }
  }

  if (!filePath) {
    printUsage();
    return 2;
  }

  let raw: string;
  try {
    raw = readFileSync(filePath, "utf-8");
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`✖ Failed to read file "${filePath}": ${message}`);
    return 2;
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`✖ Invalid JSON in "${filePath}": ${message}`);
    return 1;
  }

  const result = manifestSchema.safeParse(parsedJson);
  if (!result.success) {
    for (const issue of result.error.issues) {
      const path = issue.path.length > 0 ? issue.path.join(".") : "(root)";
      console.error(`✖ [schema] ${path}: ${issue.message}`);
    }
    console.error(`Result: ${result.error.issues.length} error(s), 0 warning(s)`);
    return 1;
  }

  const manifest = result.data;
  console.log(
    `✔ Schema valid — ${manifest.videoId} (${manifest.segments.length} segments, status: ${manifest.status})`,
  );

  for (const segment of manifest.segments) {
    const words = countWords(segment.narration);
    const sec = (estimateSegmentMs(segment) / 1000).toFixed(1);
    console.log(`  ${segment.id} [${segment.visualType}] ${words} kata, ~${sec}s`);
  }

  const totalSec = (estimateManifestMs(manifest) / 1000).toFixed(1);
  console.log(`  Estimated total: ~${totalSec}s`);

  const issues = lintManifest(manifest);
  let errorCount = 0;
  let warningCount = 0;

  for (const issue of issues) {
    const segLabel = issue.segmentId ? ` [${issue.segmentId}]` : "";
    if (issue.level === "error") {
      errorCount += 1;
      console.error(`✖ [error]${segLabel} ${issue.message}`);
    } else {
      warningCount += 1;
      console.warn(`⚠ [warning]${segLabel} ${issue.message}`);
    }
  }

  if (checkGate) {
    const gate = assertRenderGate(manifest, { dryRun });
    if (gate.ok) {
      console.log(`✔ ${gate.message}`);
    } else {
      errorCount += 1;
      console.error(`✖ [gate] ${gate.message}`);
    }
  } else if (manifest.status !== "approved") {
    console.warn(
      `⚠ Gate 1: status masih "${manifest.status}". Render akan ditolak tanpa status "approved" (kecuali --dry-run).`,
    );
  }

  console.log(`Result: ${errorCount} error(s), ${warningCount} warning(s)`);
  return errorCount > 0 ? 1 : 0;
}

process.exit(main());
