import { spawnSync } from "node:child_process";
import { existsSync, statSync, unlinkSync } from "node:fs";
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

export type AudioMixSummary = {
  bgmApplied: boolean;
  sidechainDucking: boolean;
  sfxApplied: boolean;
  sfxCount: number;
  bgmVolumeDb: number;
};

export type AudioMasterResult = {
  loudness: LoudnessResult;
  audioMix: AudioMixSummary;
};

export type MasterAudioOptions = {
  inputPath: string;
  outputPath: string;
  repoRoot: string;
  bgmPath?: string;
  bgmVolumeDb: number;
  sfxPath?: string;
  enableSfx: boolean;
  transitionTimesSec: number[];
  durationSec: number;
};

const TARGET_I = -14;
const TARGET_TP = -1.5;
const TARGET_LRA = 11;
const MAX_RECOMMENDED_BGM_BYTES = 5 * 1024 * 1024;

let cachedFilterSetKey: string | null = null;
let cachedFilterSet: Set<string> | null = null;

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

export function getFfmpegFilterSet(ffmpeg: FfmpegToolSpec): Set<string> {
  const key = `${ffmpeg.cmd}|${ffmpeg.prefixArgs.join(" ")}`;
  if (cachedFilterSet && cachedFilterSetKey === key) {
    return cachedFilterSet;
  }

  const res = spawnSync(ffmpeg.cmd, [...ffmpeg.prefixArgs, "-hide_banner", "-filters"], {
    encoding: "utf-8",
    maxBuffer: 10 * 1024 * 1024,
  });

  const filters = new Set<string>();
  const text = `${res.stdout ?? ""}\n${res.stderr ?? ""}`;
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*[TS.]{3}\s+([a-zA-Z0-9_]+)\s+/);
    if (match) {
      filters.add(match[1]);
    }
  }

  cachedFilterSetKey = key;
  cachedFilterSet = filters;
  return filters;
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
  videoInputPath: string,
  outputPath: string,
  repoRoot: string,
  audioInputPath?: string,
): LoudnessResult {
  const ffmpeg = resolveFfmpegTool("ffmpeg", repoRoot);
  const measureInput = audioInputPath ?? videoInputPath;

  const pass1Args = [
    ...ffmpeg.prefixArgs,
    "-hide_banner",
    "-i",
    measureInput,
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

  const pass2Args = [...ffmpeg.prefixArgs, "-hide_banner", "-y", "-i", videoInputPath];
  if (audioInputPath) {
    pass2Args.push("-i", audioInputPath, "-map", "0:v:0", "-map", "1:a:0");
  }
  pass2Args.push(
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
  );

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

export function masterAudioMixAndLoudnorm(options: MasterAudioOptions): AudioMasterResult {
  const {
    inputPath,
    outputPath,
    repoRoot,
    bgmPath,
    bgmVolumeDb,
    sfxPath,
    enableSfx,
    transitionTimesSec,
    durationSec,
  } = options;

  const hasBgm = Boolean(bgmPath && existsSync(bgmPath));
  const hasSfx = Boolean(
    enableSfx && sfxPath && existsSync(sfxPath) && transitionTimesSec.length > 0,
  );

  if (!hasBgm) {
    console.log(
      `  [info] Optional BGM not found (${bgmPath ?? "unset"}); continuing with VO only.`,
    );
  } else if (bgmPath && statSync(bgmPath).size > MAX_RECOMMENDED_BGM_BYTES) {
    console.warn(
      `  [warn] BGM file exceeds 5 MB (${(statSync(bgmPath).size / (1024 * 1024)).toFixed(2)} MB): ${bgmPath}`,
    );
  }

  if (!enableSfx) {
    console.log("  [info] SFX disabled by manifest (enableSfx=false).");
  } else if (!hasSfx) {
    console.log(
      `  [info] Optional SFX not applied (${sfxPath && existsSync(sfxPath) ? "no transitions" : `${sfxPath ?? "unset"} not found`}).`,
    );
  }

  if (!hasBgm && !hasSfx) {
    const loudness = normalizeAudioLoudness(inputPath, outputPath, repoRoot);
    return {
      loudness,
      audioMix: {
        bgmApplied: false,
        sidechainDucking: false,
        sfxApplied: false,
        sfxCount: 0,
        bgmVolumeDb,
      },
    };
  }

  const ffmpeg = resolveFfmpegTool("ffmpeg", repoRoot);
  const filters = getFfmpegFilterSet(ffmpeg);
  const supportsSidechain = filters.has("sidechaincompress") && filters.has("asplit");

  const tempWav = path.join(path.dirname(outputPath), ".tmp_audio_mix.wav");
  const args = [...ffmpeg.prefixArgs, "-hide_banner", "-y", "-i", inputPath];
  const filterParts: string[] = [];
  const mixInputs: string[] = [];
  const safeDuration = Math.max(0.5, durationSec);

  let nextInputIdx = 1;
  let sidechainDucking = false;

  if (hasBgm && bgmPath) {
    const bgmIdx = nextInputIdx++;
    args.push("-stream_loop", "-1", "-i", bgmPath);

    filterParts.push(
      `[${bgmIdx}:a]aformat=sample_rates=48000:channel_layouts=stereo,` +
        `atrim=0:${safeDuration.toFixed(3)},asetpts=PTS-STARTPTS,volume=${bgmVolumeDb}dB[bgm_base]`,
    );

    if (supportsSidechain) {
      sidechainDucking = true;
      filterParts.push(
        `[0:a]aformat=sample_rates=48000:channel_layouts=stereo,asplit=2[vo_main][vo_sc]`,
      );
      filterParts.push(
        `[bgm_base][vo_sc]sidechaincompress=threshold=0.03:ratio=6:attack=20:release=250[bgm_ready]`,
      );
      mixInputs.push("[vo_main]", "[bgm_ready]");
    } else {
      console.log(
        "  [info] FFmpeg lacks sidechaincompress/asplit; mixing BGM with static volume attenuation.",
      );
      filterParts.push(`[0:a]aformat=sample_rates=48000:channel_layouts=stereo[vo_main]`);
      mixInputs.push("[vo_main]", "[bgm_base]");
    }
  } else {
    filterParts.push(`[0:a]aformat=sample_rates=48000:channel_layouts=stereo[vo_main]`);
    mixInputs.push("[vo_main]");
  }

  let sfxCount = 0;
  if (hasSfx && sfxPath) {
    for (let i = 0; i < transitionTimesSec.length; i += 1) {
      const sfxIdx = nextInputIdx++;
      const delayMs = Math.max(0, Math.round(transitionTimesSec[i] * 1000));
      args.push("-i", sfxPath);
      filterParts.push(
        `[${sfxIdx}:a]aformat=sample_rates=48000:channel_layouts=stereo,` +
          `volume=-14dB,adelay=${delayMs}|${delayMs}[sfx_${i}]`,
      );
      mixInputs.push(`[sfx_${i}]`);
      sfxCount += 1;
    }
  }

  filterParts.push(
    `${mixInputs.join("")}amix=inputs=${mixInputs.length}:duration=first:dropout_transition=0:normalize=0,` +
      `atrim=0:${safeDuration.toFixed(3)}[mixed]`,
  );

  args.push(
    "-filter_complex",
    filterParts.join(";"),
    "-map",
    "[mixed]",
    "-c:a",
    "pcm_s16le",
    "-ar",
    "48000",
    "-ac",
    "2",
    tempWav,
  );

  try {
    const mixRes = spawnSync(ffmpeg.cmd, args, {
      encoding: "utf-8",
      maxBuffer: 20 * 1024 * 1024,
    });
    if (mixRes.error) {
      throw new Error(`Failed to execute ffmpeg audio mix: ${mixRes.error.message}`);
    }
    if (mixRes.status !== 0) {
      throw new Error(
        `FFmpeg audio mix failed (exit ${mixRes.status}): ${(mixRes.stderr || "").trim().slice(-1200)}`,
      );
    }

    const loudness = normalizeAudioLoudness(inputPath, outputPath, repoRoot, tempWav);
    return {
      loudness,
      audioMix: {
        bgmApplied: hasBgm,
        sidechainDucking,
        sfxApplied: sfxCount > 0,
        sfxCount,
        bgmVolumeDb,
      },
    };
  } finally {
    if (existsSync(tempWav)) {
      unlinkSync(tempWav);
    }
  }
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
