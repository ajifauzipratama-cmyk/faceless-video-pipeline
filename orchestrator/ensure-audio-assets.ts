import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  getFfmpegFilterSet,
  resolveFfmpegTool,
  type FfmpegToolSpec,
} from "./lib/media-tools";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_REPO_ROOT = path.resolve(__dirname, "..");

const SAMPLE_RATE = 44_100;
const CHANNELS = 2;
const MP3_BITRATE = "128k";

export type GeneratedAudioAssets = {
  whoosh: string;
  pop: string;
  ding: string;
  bgmPlaceholder: string;
  generatedDir: string;
  generatedCount: number;
  cachedCount: number;
  method: "ffmpeg-lavfi" | "pcm-fallback" | "mixed" | "cached";
};

type AssetKey = "whoosh" | "pop" | "ding" | "bgmPlaceholder";

const ASSET_FILES: Record<AssetKey, string> = {
  whoosh: "whoosh.mp3",
  pop: "pop.mp3",
  ding: "ding.mp3",
  bgmPlaceholder: "bgm_placeholder.mp3",
};

function isValidAudioFile(filePath: string): boolean {
  return existsSync(filePath) && statSync(filePath).size > 0;
}

function runFfmpeg(
  ffmpeg: FfmpegToolSpec,
  args: string[],
  label: string,
  input?: Buffer,
): void {
  const res = spawnSync(ffmpeg.cmd, [...ffmpeg.prefixArgs, ...args], {
    input,
    encoding: "utf-8",
    maxBuffer: 20 * 1024 * 1024,
  });

  if (res.error) {
    throw new Error(`FFmpeg failed to start for ${label}: ${res.error.message}`);
  }
  if (res.status !== 0) {
    const stderr = (res.stderr || "").trim().slice(-1500);
    throw new Error(`FFmpeg failed for ${label} (exit ${res.status}): ${stderr}`);
  }
}

function generateWithLavfi(
  ffmpeg: FfmpegToolSpec,
  filters: Set<string>,
  key: AssetKey,
  outPath: string,
): void {
  const encodeArgs = [
    "-ar",
    String(SAMPLE_RATE),
    "-ac",
    String(CHANNELS),
    "-c:a",
    "libmp3lame",
    "-b:a",
    MP3_BITRATE,
    outPath,
  ];

  if (key === "whoosh") {
    runFfmpeg(
      ffmpeg,
      [
        "-hide_banner",
        "-y",
        "-f",
        "lavfi",
        "-i",
        `anoisesrc=c=pink:d=0.35:r=${SAMPLE_RATE}`,
        "-af",
        "bandpass=f=680:width_type=h:w=900,lowpass=f=1800,afade=t=in:st=0:d=0.14,afade=t=out:st=0.16:d=0.19,volume=0.85",
        ...encodeArgs,
      ],
      "whoosh.mp3",
    );
    return;
  }

  if (key === "pop") {
    const sourceExpr = filters.has("aevalsrc")
      ? `aevalsrc=0.65*sin(2*PI*(460+180*t/0.12)*t):s=${SAMPLE_RATE}:d=0.12`
      : `sine=f=540:d=0.12:r=${SAMPLE_RATE}`;
    runFfmpeg(
      ffmpeg,
      [
        "-hide_banner",
        "-y",
        "-f",
        "lavfi",
        "-i",
        sourceExpr,
        "-af",
        "afade=t=in:st=0:d=0.008,afade=t=out:st=0.04:d=0.08,volume=0.8",
        ...encodeArgs,
      ],
      "pop.mp3",
    );
    return;
  }

  if (key === "ding") {
    runFfmpeg(
      ffmpeg,
      [
        "-hide_banner",
        "-y",
        "-f",
        "lavfi",
        "-i",
        `sine=f=880:d=0.28:r=${SAMPLE_RATE}`,
        "-f",
        "lavfi",
        "-i",
        `sine=f=1320:d=0.28:r=${SAMPLE_RATE}`,
        "-filter_complex",
        "[0:a]volume=0.5[a0];[1:a]volume=0.25[a1];[a0][a1]amix=inputs=2:duration=first:normalize=0,afade=t=in:st=0:d=0.008,afade=t=out:st=0.03:d=0.25[out]",
        "-map",
        "[out]",
        ...encodeArgs,
      ],
      "ding.mp3",
    );
    return;
  }

  // bgm_placeholder.mp3 — warm calm 4-voice chord pad (16s seamless loop)
  runFfmpeg(
    ffmpeg,
    [
      "-hide_banner",
      "-y",
      "-f",
      "lavfi",
      "-i",
      `sine=f=130.81:d=16:r=${SAMPLE_RATE}`,
      "-f",
      "lavfi",
      "-i",
      `sine=f=196.00:d=16:r=${SAMPLE_RATE}`,
      "-f",
      "lavfi",
      "-i",
      `sine=f=246.94:d=16:r=${SAMPLE_RATE}`,
      "-f",
      "lavfi",
      "-i",
      `sine=f=293.66:d=16:r=${SAMPLE_RATE}`,
      "-filter_complex",
      "[0:a]volume=0.24[v0];[1:a]volume=0.18[v1];[2:a]volume=0.14[v2];[3:a]volume=0.11[v3];" +
        "[v0][v1][v2][v3]amix=inputs=4:duration=first:normalize=0,lowpass=f=650," +
        "afade=t=in:st=0:d=0.8,afade=t=out:st=15.2:d=0.8[out]",
      "-map",
      "[out]",
      ...encodeArgs,
    ],
    "bgm_placeholder.mp3",
  );
}

/**
 * Deterministic stereo Float32 waveform synthesis used only when the available
 * FFmpeg binary lacks lavfi audio generators/filters (e.g. Remotion's bundled build).
 */
function synthesizeStereoPcm(key: AssetKey): Buffer {
  const durationSec =
    key === "whoosh" ? 0.35 : key === "pop" ? 0.12 : key === "ding" ? 0.28 : 16.0;
  const totalFrames = Math.round(durationSec * SAMPLE_RATE);
  const floats = new Float32Array(totalFrames * CHANNELS);

  if (key === "whoosh") {
    // Seeded LCG + Paul Kellet pink-noise approximation + simple bandpass/lowpass & smooth fade
    let seed = 0x13579bdf;
    const nextNoise = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return (seed / 0xffffffff) * 2 - 1;
    };

    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;
    let lpState = 0;
    let hpState = 0;
    const lpAlpha = 0.22; // ~1.8kHz lowpass at 44.1kHz
    const hpAlpha = 0.965; // gentle highpass removing sub-rumble

    for (let i = 0; i < totalFrames; i += 1) {
      const t = i / SAMPLE_RATE;
      const white = nextNoise();
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.969 * b2 + white * 0.153852;
      b3 = 0.8665 * b3 + white * 0.3104856;
      b4 = 0.55 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.016898;
      const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
      b6 = white * 0.115926;

      lpState += lpAlpha * (pink - lpState);
      const hpOut = lpState - hpState;
      hpState += (1 - hpAlpha) * hpOut;

      const fadeIn = Math.min(1, t / 0.14);
      const fadeOut = t <= 0.16 ? 1 : Math.max(0, 1 - (t - 0.16) / 0.19);
      const sample = Math.max(-0.95, Math.min(0.95, hpOut * fadeIn * fadeOut * 0.85));

      floats[i * 2] = sample;
      floats[i * 2 + 1] = sample;
    }
  } else if (key === "pop") {
    let phase = 0;
    for (let i = 0; i < totalFrames; i += 1) {
      const t = i / SAMPLE_RATE;
      const freq = 460 + (180 * t) / durationSec;
      phase += (2 * Math.PI * freq) / SAMPLE_RATE;
      const fadeIn = Math.min(1, t / 0.008);
      const fadeOut = t <= 0.04 ? 1 : Math.max(0, 1 - (t - 0.04) / 0.08);
      const sample = Math.sin(phase) * 0.52 * fadeIn * fadeOut;
      floats[i * 2] = sample;
      floats[i * 2 + 1] = sample;
    }
  } else if (key === "ding") {
    for (let i = 0; i < totalFrames; i += 1) {
      const t = i / SAMPLE_RATE;
      const fadeIn = Math.min(1, t / 0.008);
      const fadeOut = t <= 0.03 ? 1 : Math.max(0, 1 - (t - 0.03) / 0.25);
      const tone =
        Math.sin(2 * Math.PI * 880 * t) * 0.5 + Math.sin(2 * Math.PI * 1320 * t) * 0.25;
      const sample = tone * fadeIn * fadeOut;
      floats[i * 2] = sample;
      floats[i * 2 + 1] = sample;
    }
  } else {
    // bgm_placeholder.mp3 — warm ambient chord pad (16s), one-pole lowpass ~650Hz
    const voices = [
      { freq: 130.81, gain: 0.24 },
      { freq: 196.0, gain: 0.18 },
      { freq: 246.94, gain: 0.14 },
      { freq: 293.66, gain: 0.11 },
    ];
    const lpAlpha = 1 - Math.exp((-2 * Math.PI * 650) / SAMPLE_RATE);
    let lpL = 0;
    let lpR = 0;

    for (let i = 0; i < totalFrames; i += 1) {
      const t = i / SAMPLE_RATE;
      const swell = 0.88 + 0.12 * Math.sin((2 * Math.PI * t) / 8.0);
      let sumL = 0;
      let sumR = 0;
      for (let v = 0; v < voices.length; v += 1) {
        const { freq, gain } = voices[v];
        const detune = (v % 2 === 0 ? 1 : -1) * 0.18;
        sumL += Math.sin(2 * Math.PI * (freq + detune) * t) * gain;
        sumR += Math.sin(2 * Math.PI * (freq - detune) * t) * gain;
      }

      lpL += lpAlpha * (sumL * swell - lpL);
      lpR += lpAlpha * (sumR * swell - lpR);

      const fadeIn = Math.min(1, t / 0.8);
      const fadeOut = t <= 15.2 ? 1 : Math.max(0, 1 - (t - 15.2) / 0.8);
      const env = fadeIn * fadeOut * 0.72;

      floats[i * 2] = lpL * env;
      floats[i * 2 + 1] = lpR * env;
    }
  }

  return Buffer.from(floats.buffer);
}

function generateWithPcmFallback(
  ffmpeg: FfmpegToolSpec,
  key: AssetKey,
  outPath: string,
): void {
  const pcm = synthesizeStereoPcm(key);
  runFfmpeg(
    ffmpeg,
    [
      "-hide_banner",
      "-y",
      "-f",
      "f32le",
      "-ar",
      String(SAMPLE_RATE),
      "-ac",
      String(CHANNELS),
      "-i",
      "pipe:0",
      "-c:a",
      "libmp3lame",
      "-b:a",
      MP3_BITRATE,
      outPath,
    ],
    ASSET_FILES[key],
    pcm,
  );
}

export function ensureAudioAssets(
  options: { force?: boolean; repoRoot?: string } = {},
): GeneratedAudioAssets {
  const force = options.force === true;
  const repoRoot = options.repoRoot ?? DEFAULT_REPO_ROOT;
  const generatedDir = path.join(repoRoot, "assets", "audio", "generated");
  mkdirSync(generatedDir, { recursive: true });

  const paths: Record<AssetKey, string> = {
    whoosh: path.join(generatedDir, ASSET_FILES.whoosh),
    pop: path.join(generatedDir, ASSET_FILES.pop),
    ding: path.join(generatedDir, ASSET_FILES.ding),
    bgmPlaceholder: path.join(generatedDir, ASSET_FILES.bgmPlaceholder),
  };

  const keys: AssetKey[] = ["whoosh", "pop", "ding", "bgmPlaceholder"];
  const missingKeys = keys.filter((key) => force || !isValidAudioFile(paths[key]));

  if (missingKeys.length === 0) {
    return {
      ...paths,
      generatedDir,
      generatedCount: 0,
      cachedCount: keys.length,
      method: "cached",
    };
  }

  const ffmpeg = resolveFfmpegTool("ffmpeg", repoRoot);
  const filters = getFfmpegFilterSet(ffmpeg);
  const supportsFullLavfi =
    filters.has("anoisesrc") &&
    filters.has("bandpass") &&
    filters.has("lowpass") &&
    filters.has("afade") &&
    filters.has("sine") &&
    filters.has("amix");

  if (!supportsFullLavfi) {
    console.log(
      `  [info] FFmpeg (${ffmpeg.source}) lacks lavfi audio synthesis filters; using deterministic PCM synthesis + libmp3lame encoding.`,
    );
  }

  let usedLavfi = false;
  let usedFallback = false;

  for (const key of missingKeys) {
    const outPath = paths[key];
    if (supportsFullLavfi) {
      generateWithLavfi(ffmpeg, filters, key, outPath);
      usedLavfi = true;
    } else {
      generateWithPcmFallback(ffmpeg, key, outPath);
      usedFallback = true;
    }

    if (!isValidAudioFile(outPath)) {
      throw new Error(`Generated audio file is missing or empty: ${outPath}`);
    }
  }

  const method =
    usedLavfi && usedFallback ? "mixed" : usedLavfi ? "ffmpeg-lavfi" : "pcm-fallback";

  return {
    ...paths,
    generatedDir,
    generatedCount: missingKeys.length,
    cachedCount: keys.length - missingKeys.length,
    method,
  };
}

function isDirectCliExecution(): boolean {
  if (!process.argv[1]) {
    return false;
  }
  return path.resolve(process.argv[1]) === path.resolve(__filename);
}

if (isDirectCliExecution()) {
  const args = process.argv.slice(2);
  let force = false;
  for (const arg of args) {
    if (arg === "--force") {
      force = true;
    } else if (arg === "--help" || arg === "-h") {
      console.log("Usage: npx tsx orchestrator/ensure-audio-assets.ts [--force]");
      process.exit(0);
    } else {
      console.error(`✖ Unknown argument: ${arg}`);
      process.exit(2);
    }
  }

  try {
    const result = ensureAudioAssets({ force });
    console.log(
      `✔ Audio assets ready (${result.method}, generated=${result.generatedCount}, cached=${result.cachedCount}) in ${result.generatedDir}`,
    );
    for (const [label, filePath] of [
      ["whoosh", result.whoosh],
      ["pop", result.pop],
      ["ding", result.ding],
      ["bgm_placeholder", result.bgmPlaceholder],
    ] as const) {
      const sizeBytes = statSync(filePath).size;
      console.log(`  - ${label}: ${path.basename(filePath)} (${sizeBytes} bytes)`);
    }
  } catch (err) {
    console.error(`✖ ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
