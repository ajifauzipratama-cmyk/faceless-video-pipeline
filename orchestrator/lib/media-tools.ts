import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import path from "node:path";

export type CommandSpec = {
  cmd: string;
  prefixArgs: string[];
};

export type FfmpegToolSpec = CommandSpec & {
  source: "system" | "remotion";
};

export type MediaProbeResult = {
  durationSec: number | null;
  width: number | null;
  height: number | null;
  resolution: string | null;
  fps: number | null;
  videoCodec: string | null;
  pixelFormat: string | null;
  audioCodec: string | null;
  audioSampleRateHz: number | null;
};

export type LoudnessMeasurements = {
  input_i?: number | null;
  input_tp?: number | null;
  input_lra?: number | null;
  input_thresh?: number | null;
  output_i?: number | null;
  output_tp?: number | null;
  output_lra?: number | null;
  output_thresh?: number | null;
  target_offset?: number | null;
};

export type LoudnessResult = {
  mode: "two-pass" | "single-pass";
  ffmpegSource: "system" | "remotion";
  targetI: number;
  targetTP: number;
  targetLRA: number;
  measuredInput: LoudnessMeasurements | null;
  measuredOutput: LoudnessMeasurements | null;
};

const TARGET_I = -14;
const TARGET_TP = -1.5;
const TARGET_LRA = 11;

export function resolveRemotionBin(repoRoot: string): CommandSpec {
  const binName = process.platform === "win32" ? "remotion.cmd" : "remotion";
  const localBin = path.join(repoRoot, "node_modules", ".bin", binName);
  if (existsSync(localBin)) {
    return { cmd: localBin, prefixArgs: [] };
  }
  return { cmd: "npx", prefixArgs: ["remotion"] };
}

export function resolveFfmpegTool(
  tool: "ffmpeg" | "ffprobe",
  repoRoot: string,
): FfmpegToolSpec {
  const probe = spawnSync(tool, ["-version"], { stdio: "ignore" });
  if (probe.error == null && probe.status === 0) {
    return { cmd: tool, prefixArgs: [], source: "system" };
  }
  const remotion = resolveRemotionBin(repoRoot);
  return {
    cmd: remotion.cmd,
    prefixArgs: [...remotion.prefixArgs, tool],
    source: "remotion",
  };
}

export function selectPreviewSegments<T extends { visualType: string }>(
  segments: T[],
  maxCount = 4,
): Array<{ segment: T; segmentIndex: number }> {
  if (segments.length === 0 || maxCount <= 0) {
    return [];
  }
  if (segments.length <= maxCount) {
    return segments.map((segment, segmentIndex) => ({ segment, segmentIndex }));
  }

  const selected = new Set<number>();
  selected.add(0);
  if (maxCount > 1) {
    selected.add(segments.length - 1);
  }

  const seenVisualTypes = new Set<string>();
  for (const idx of selected) {
    seenVisualTypes.add(segments[idx].visualType);
  }

  for (let i = 1; i < segments.length - 1 && selected.size < maxCount; i += 1) {
    const vt = segments[i].visualType;
    if (!seenVisualTypes.has(vt)) {
      selected.add(i);
      seenVisualTypes.add(vt);
    }
  }

  const middleCount = segments.length - 2;
  if (selected.size < maxCount && middleCount > 0) {
    const remaining = maxCount - selected.size;
    for (let slot = 1; slot <= remaining; slot += 1) {
      const candidate = Math.round((slot * (segments.length - 1)) / (remaining + 1));
      if (candidate > 0 && candidate < segments.length - 1) {
        selected.add(candidate);
      }
    }
    for (let i = 1; i < segments.length - 1 && selected.size < maxCount; i += 1) {
      selected.add(i);
    }
  }

  return Array.from(selected)
    .sort((a, b) => a - b)
    .map((segmentIndex) => ({
      segment: segments[segmentIndex],
      segmentIndex,
    }));
}

export function extractLastJsonObject(text: string): Record<string, unknown> | null {
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;
  let lastBlock: string | null = null;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      if (depth === 0) {
        start = i;
      }
      depth += 1;
    } else if (ch === "}" && depth > 0) {
      depth -= 1;
      if (depth === 0 && start !== -1) {
        lastBlock = text.slice(start, i + 1);
        start = -1;
      }
    }
  }

  if (!lastBlock) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(lastBlock);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function pickMeasurements(json: Record<string, unknown> | null): LoudnessMeasurements | null {
  if (!json) {
    return null;
  }
  return {
    input_i: toFiniteNumber(json.input_i),
    input_tp: toFiniteNumber(json.input_tp),
    input_lra: toFiniteNumber(json.input_lra),
    input_thresh: toFiniteNumber(json.input_thresh),
    output_i: toFiniteNumber(json.output_i),
    output_tp: toFiniteNumber(json.output_tp),
    output_lra: toFiniteNumber(json.output_lra),
    output_thresh: toFiniteNumber(json.output_thresh),
    target_offset: toFiniteNumber(json.target_offset),
  };
}

export function normalizeAudioLoudness(
  inputPath: string,
  outputPath: string,
  repoRoot: string,
): LoudnessResult {
  const ffmpeg = resolveFfmpegTool("ffmpeg", repoRoot);

  const pass1Args = [
    ...ffmpeg.prefixArgs,
    "-hide_banner",
    "-i",
    inputPath,
    "-af",
    `loudnorm=I=${TARGET_I}:TP=${TARGET_TP}:LRA=${TARGET_LRA}:print_format=json`,
    "-f",
    "null",
    "-",
  ];

  const pass1 = spawnSync(ffmpeg.cmd, pass1Args, {
    encoding: "utf-8",
    maxBuffer: 20 * 1024 * 1024,
  });

  const pass1Json = pass1.status === 0 ? extractLastJsonObject(pass1.stderr || "") : null;
  const measuredInput = pickMeasurements(pass1Json);

  const canTwoPass =
    measuredInput !== null &&
    measuredInput.input_i !== null &&
    measuredInput.input_tp !== null &&
    measuredInput.input_lra !== null &&
    measuredInput.input_thresh !== null &&
    measuredInput.target_offset !== null;

  const filter = canTwoPass
    ? `loudnorm=I=${TARGET_I}:TP=${TARGET_TP}:LRA=${TARGET_LRA}` +
      `:measured_I=${measuredInput.input_i}` +
      `:measured_TP=${measuredInput.input_tp}` +
      `:measured_LRA=${measuredInput.input_lra}` +
      `:measured_thresh=${measuredInput.input_thresh}` +
      `:offset=${measuredInput.target_offset}` +
      `:linear=true:print_format=json`
    : `loudnorm=I=${TARGET_I}:TP=${TARGET_TP}:LRA=${TARGET_LRA}:print_format=json`;

  const pass2Args = [
    ...ffmpeg.prefixArgs,
    "-hide_banner",
    "-y",
    "-i",
    inputPath,
    "-c:v",
    "copy",
    "-af",
    filter,
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-ar",
    "48000",
    "-movflags",
    "+faststart",
    outputPath,
  ];

  const pass2 = spawnSync(ffmpeg.cmd, pass2Args, {
    encoding: "utf-8",
    maxBuffer: 20 * 1024 * 1024,
  });

  if (pass2.error) {
    throw new Error(`Failed to execute ffmpeg: ${pass2.error.message}`);
  }
  if (pass2.status !== 0) {
    throw new Error(
      `FFmpeg loudnorm failed (exit ${pass2.status}): ${(pass2.stderr || "").trim().slice(-1200)}`,
    );
  }
  if (!existsSync(outputPath) || statSync(outputPath).size === 0) {
    throw new Error(`FFmpeg loudnorm produced empty or missing output: ${outputPath}`);
  }

  const pass2Json = extractLastJsonObject(pass2.stderr || "");
  const measuredOutput = pickMeasurements(pass2Json);

  return {
    mode: canTwoPass ? "two-pass" : "single-pass",
    ffmpegSource: ffmpeg.source,
    targetI: TARGET_I,
    targetTP: TARGET_TP,
    targetLRA: TARGET_LRA,
    measuredInput,
    measuredOutput,
  };
}

function parseFrameRate(raw: unknown): number | null {
  if (typeof raw !== "string" || !raw.includes("/")) {
    return null;
  }
  const [numStr, denStr] = raw.split("/");
  const num = Number.parseFloat(numStr);
  const den = Number.parseFloat(denStr);
  if (!Number.isFinite(num) || !Number.isFinite(den) || den <= 0) {
    return null;
  }
  return Number((num / den).toFixed(2));
}

export function probeMedia(filePath: string, repoRoot: string): MediaProbeResult {
  const ffprobe = resolveFfmpegTool("ffprobe", repoRoot);
  const result = spawnSync(
    ffprobe.cmd,
    [
      ...ffprobe.prefixArgs,
      "-v",
      "error",
      "-print_format",
      "json",
      "-show_format",
      "-show_streams",
      filePath,
    ],
    {
      encoding: "utf-8",
      maxBuffer: 10 * 1024 * 1024,
    },
  );

  if (result.error) {
    throw new Error(`Failed to execute ffprobe: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`ffprobe failed (exit ${result.status}): ${(result.stderr || "").trim()}`);
  }

  const parsed = JSON.parse(result.stdout || "{}") as {
    format?: { duration?: string };
    streams?: Array<Record<string, unknown>>;
  };

  const streams = parsed.streams ?? [];
  const videoStream = streams.find((s) => s.codec_type === "video");
  const audioStream = streams.find((s) => s.codec_type === "audio");

  const durationRaw = toFiniteNumber(parsed.format?.duration);
  const durationSec = durationRaw !== null ? Number(durationRaw.toFixed(2)) : null;

  const width = videoStream ? toFiniteNumber(videoStream.width) : null;
  const height = videoStream ? toFiniteNumber(videoStream.height) : null;
  const resolution = width !== null && height !== null ? `${width}x${height}` : null;

  const fps = videoStream
    ? (parseFrameRate(videoStream.avg_frame_rate) ?? parseFrameRate(videoStream.r_frame_rate))
    : null;

  const videoCodec =
    videoStream && typeof videoStream.codec_name === "string" ? videoStream.codec_name : null;
  const pixelFormat =
    videoStream && typeof videoStream.pix_fmt === "string" ? videoStream.pix_fmt : null;
  const audioCodec =
    audioStream && typeof audioStream.codec_name === "string" ? audioStream.codec_name : null;
  const audioSampleRateHz = audioStream ? toFiniteNumber(audioStream.sample_rate) : null;

  return {
    durationSec,
    width,
    height,
    resolution,
    fps,
    videoCodec,
    pixelFormat,
    audioCodec,
    audioSampleRateHz,
  };
}
