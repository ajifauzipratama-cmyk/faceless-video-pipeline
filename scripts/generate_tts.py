#!/usr/bin/env python3
"""Generate cached edge-tts audio and timeline.json for a faceless-video-pipeline manifest."""

from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import math
import random
import re
import shutil
import subprocess
import sys
import time
import unicodedata
from pathlib import Path
from typing import Any

FPS = 30
WIDTH = 1080
HEIGHT = 1920
TICKS_PER_MS = 10_000

REPO_ROOT = Path(__file__).resolve().parent.parent
PUBLIC_RUN_DIR = REPO_ROOT / "public" / "active-run"
STATIC_PREFIX = "active-run"

DEFAULT_LANGUAGE = "en"
DEFAULT_VOICE = "en-US-ChristopherNeural"
DEFAULT_RATE = "+0%"
DEFAULT_SHOW_SAFE_ZONE = False
DEFAULT_PAUSE_AFTER_MS = 250
DEFAULT_BGM_VOLUME_DB = -18
DEFAULT_ENABLE_SFX = True

TTS_RETRY_MAX_ATTEMPTS = 5
TTS_RETRY_BACKOFF_SECS = (3.0, 6.0, 12.0, 20.0)
TTS_RETRY_JITTER_MAX_SECS = 1.5
TTS_INTER_SEGMENT_SLEEP_MIN_SECS = 1.5
TTS_INTER_SEGMENT_SLEEP_MAX_SECS = 2.5

PAUSE_BREAK_THRESHOLD_MS = 300
SENTENCE_END_RE = re.compile(r'[.!?]["\'”’)\]]*$')
TRAILING_PUNCT_RE = re.compile(r'([.,!?;:]+["\'”’)\]]*)$')
CORE_WORD_RE = re.compile(r'[^\w]+', re.UNICODE)
SSML_UNSAFE_MARKUP_RE = re.compile(r'[<>*_`#~]+')
WHITESPACE_RE = re.compile(r'\s+')
SPACE_BEFORE_PUNCT_RE = re.compile(r'\s+([,.;:!?])')

VISUAL_TYPES = {
    "title_card",
    "stat_highlight",
    "bullet_list",
    "rev_gauge",
    "spec_compare",
    "media_frame",
    "scene_3d",
}


def load_manifest(path: Path) -> dict[str, Any]:
    """Load manifest JSON, apply defaults, and perform minimal structural checks."""
    if not path.is_file():
        raise ValueError(f"Manifest file not found: {path}")

    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        raise ValueError(f"Invalid JSON in manifest {path}: {exc}") from exc

    if not isinstance(data, dict):
        raise ValueError("Manifest root must be a JSON object")

    video_id = data.get("videoId")
    if not isinstance(video_id, str) or not video_id.strip():
        raise ValueError("Manifest 'videoId' must be a non-empty string")

    raw_segments = data.get("segments")
    if not isinstance(raw_segments, list) or len(raw_segments) == 0:
        raise ValueError(
            "Manifest 'segments' must be a non-empty array. Run `npm run validate` for full checks."
        )

    seen_ids: set[str] = set()
    segments: list[dict[str, Any]] = []
    for idx, seg in enumerate(raw_segments):
        if not isinstance(seg, dict):
            raise ValueError(f"segments[{idx}] must be an object")
        seg_id = seg.get("id")
        if not isinstance(seg_id, str) or not seg_id.strip():
            raise ValueError(f"segments[{idx}].id must be a non-empty string")
        if seg_id in seen_ids:
            raise ValueError(f"Duplicate segment id: {seg_id!r}")
        seen_ids.add(seg_id)

        visual_type = seg.get("visualType")
        if visual_type not in VISUAL_TYPES:
            raise ValueError(
                f"segments[{idx}].visualType {visual_type!r} not in {sorted(VISUAL_TYPES)}"
            )

        narration = seg.get("narration")
        if not isinstance(narration, str) or not narration.strip():
            raise ValueError(f"segments[{idx}].narration must be a non-empty string")

        pause_after = seg.get("pauseAfterMs", DEFAULT_PAUSE_AFTER_MS)
        if not isinstance(pause_after, int) or isinstance(pause_after, bool) or pause_after < 0:
            raise ValueError(f"segments[{idx}].pauseAfterMs must be a non-negative integer")

        seg_entry: dict[str, Any] = {
            "id": seg_id.strip(),
            "narration": narration.strip(),
            "visualType": visual_type,
            "props": seg.get("props", {}),
            "pauseAfterMs": pause_after,
            "bgOpacity": float(seg.get("bgOpacity", 0.35)),
        }
        for opt_key in (
            "bgMediaQuery",
            "bgMediaUrl",
            "bgPexelsQuery",
            "sfxQuery",
            "imageQuery",
            "imageQueryFallback",
        ):
            opt_val = seg.get(opt_key)
            if isinstance(opt_val, str) and opt_val.strip():
                seg_entry[opt_key] = opt_val.strip()
        raw_pills = seg.get("cardPills")
        if isinstance(raw_pills, list):
            card_pills: list[dict[str, str]] = []
            for pill in raw_pills[:2]:
                if not isinstance(pill, dict):
                    continue
                label = pill.get("label")
                if not isinstance(label, str) or not label.strip():
                    continue
                tone = pill.get("tone", "neutral")
                if tone not in ("hot", "cool", "neutral"):
                    tone = "neutral"
                card_pills.append({"label": label.strip(), "tone": tone})
            if card_pills:
                seg_entry["cardPills"] = card_pills
        segments.append(seg_entry)

    status = data.get("status", "draft")
    if status != "approved":
        print(
            f"Warning: manifest status is {status!r} (not 'approved'). "
            "TTS generation is allowed, but Gate 1 will block final rendering.",
            file=sys.stderr,
        )

    run_dir_name = path.resolve().parent.name
    if run_dir_name != video_id:
        print(
            f"Warning: manifest directory name {run_dir_name!r} differs from videoId {video_id!r}.",
            file=sys.stderr,
        )

    bgm_volume_db = data.get("bgmVolumeDb", DEFAULT_BGM_VOLUME_DB)
    if not isinstance(bgm_volume_db, (int, float)) or isinstance(bgm_volume_db, bool):
        bgm_volume_db = DEFAULT_BGM_VOLUME_DB

    theme = data.get("theme") or "dark_telemetry"
    caption_style = data.get("captionStyle") or (
        "outline_yellow" if theme == "bright_explainer" else "pill_dark"
    )

    return {
        "videoId": video_id.strip(),
        "language": data.get("language") or DEFAULT_LANGUAGE,
        "status": status,
        "voice": data.get("voice") or DEFAULT_VOICE,
        "rate": data.get("rate") or DEFAULT_RATE,
        "theme": theme,
        "captionStyle": caption_style,
        "showSafeZone": bool(data.get("showSafeZone", DEFAULT_SHOW_SAFE_ZONE)),
        "bgmVolumeDb": bgm_volume_db,
        "enableSfx": bool(data.get("enableSfx", DEFAULT_ENABLE_SFX)),
        "segments": segments,
    }


def segment_hash(voice: str, rate: str, narration: str) -> str:
    """Return full SHA-256 hex digest for (voice, rate, narration)."""
    payload = json.dumps([voice, rate, narration], ensure_ascii=False).encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


def sanitize_tts_text(text: str) -> str:
    """Clean narration text before sending to edge-tts without mutating manifest.json."""
    # 1. Normalize curly quotes and dashes
    cleaned = (
        text.replace("\u201c", '"')
        .replace("\u201d", '"')
        .replace("\u201e", '"')
        .replace("\u2018", "'")
        .replace("\u2019", "'")
        .replace("\u201a", "'")
        .replace("\u2014", ", ")
        .replace("\u2013", ", ")
    )

    # 2. Convert common symbols into spoken English words (temperature units first)
    cleaned = re.sub(r"°\s*[Ff]\b", " degrees Fahrenheit", cleaned)
    cleaned = re.sub(r"°\s*[Cc]\b", " degrees Celsius", cleaned)
    symbol_replacements = (
        ("°", " degrees"),
        ("&", " and "),
        ("%", " percent"),
        ("=", " equals "),
        ("+", " plus "),
        ("→", " to "),
        ("×", " times "),
    )
    for sym, spoken in symbol_replacements:
        cleaned = cleaned.replace(sym, spoken)

    # 3. Strip XML/markdown characters prone to SSML issues
    cleaned = SSML_UNSAFE_MARKUP_RE.sub("", cleaned)

    # 4. Drop emojis/pictographs and control/invisible/zero-width Unicode characters
    filtered_chars: list[str] = []
    for ch in cleaned:
        code = ord(ch)
        if ch in (" ", "\t", "\n", "\r"):
            filtered_chars.append(" ")
            continue
        # Remove variation selectors and emoji ranges explicitly
        if (
            0xFE00 <= code <= 0xFE0F
            or 0x1F000 <= code <= 0x1FAFF
            or 0x2600 <= code <= 0x27BF
            or 0x200B <= code <= 0x200F
            or 0x202A <= code <= 0x202E
            or 0x2060 <= code <= 0x206F
            or code == 0xFEFF
        ):
            continue
        cat = unicodedata.category(ch)
        if cat in ("Cc", "Cf", "Cs", "Co", "Cn", "So"):
            continue
        filtered_chars.append(ch)

    cleaned = "".join(filtered_chars)
    cleaned = WHITESPACE_RE.sub(" ", cleaned).strip()
    cleaned = SPACE_BEFORE_PUNCT_RE.sub(r"\1", cleaned)
    return cleaned


async def synthesize(
    text: str,
    voice: str,
    rate: str | None,
    boundary: str | None,
    out_path: Path,
) -> list[dict[str, Any]]:
    """Call edge-tts and write MP3 atomically via .mp3.tmp, returning non-audio boundary events."""
    import edge_tts

    kwargs: dict[str, Any] = {}
    if rate is not None:
        kwargs["rate"] = rate
    if boundary is not None:
        kwargs["boundary"] = boundary

    try:
        communicate = edge_tts.Communicate(text, voice, **kwargs)
    except TypeError:
        # Older edge-tts versions do not accept the `boundary` parameter.
        kwargs.pop("boundary", None)
        communicate = edge_tts.Communicate(text, voice, **kwargs)

    tmp_path = out_path.with_suffix(".mp3.tmp")
    events: list[dict[str, Any]] = []
    try:
        with tmp_path.open("wb") as handle:
            async for chunk in communicate.stream():
                chunk_type = chunk.get("type")
                if chunk_type == "audio":
                    handle.write(chunk["data"])
                else:
                    events.append(
                        {
                            "type": chunk_type,
                            "offset": chunk.get("offset", 0),
                            "duration": chunk.get("duration", 0),
                            "text": chunk.get("text", ""),
                        }
                    )
        if not tmp_path.exists() or tmp_path.stat().st_size == 0:
            raise RuntimeError("edge-tts produced an empty audio file")
        tmp_path.replace(out_path)
    except Exception:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)
        raise

    return events


def synthesize_with_retry(
    seg_id: str,
    raw_text: str,
    clean_text: str,
    voice: str,
    rate: str,
    boundary: str,
    out_path: Path,
) -> tuple[list[dict[str, Any]], bool]:
    """Synthesize audio with 5 retries + exponential backoff/jitter, then 1 fallback without rate/boundary."""
    last_exc: Exception | None = None

    for attempt in range(1, TTS_RETRY_MAX_ATTEMPTS + 1):
        try:
            events = asyncio.run(synthesize(clean_text, voice, rate, boundary, out_path))
            if not out_path.is_file() or out_path.stat().st_size == 0:
                raise RuntimeError("edge-tts produced an empty audio file")
            return events, False
        except Exception as exc:
            last_exc = exc
            print(
                f"  [TTS retry {attempt}/{TTS_RETRY_MAX_ATTEMPTS}] segment='{seg_id}' "
                f"voice='{voice}' rate='{rate}' boundary='{boundary}' error={exc}\n"
                f"    raw_text   = {raw_text!r}\n"
                f"    clean_text = {clean_text!r}",
                file=sys.stderr,
                flush=True,
            )
            if attempt < TTS_RETRY_MAX_ATTEMPTS:
                base_delay = TTS_RETRY_BACKOFF_SECS[
                    min(attempt - 1, len(TTS_RETRY_BACKOFF_SECS) - 1)
                ]
                delay = base_delay + random.uniform(0.0, TTS_RETRY_JITTER_MAX_SECS)
                print(
                    f"    waiting {delay:.2f}s before retry...",
                    file=sys.stderr,
                    flush=True,
                )
                time.sleep(delay)

    # Final single fallback on the same voice without rate (+0%) or explicit boundary
    fallback_delay = 3.0 + random.uniform(0.0, TTS_RETRY_JITTER_MAX_SECS)
    print(
        f"  [TTS fallback] segment='{seg_id}' failed {TTS_RETRY_MAX_ATTEMPTS} times; "
        f"waiting {fallback_delay:.2f}s then retrying once with same voice='{voice}' "
        "and default rate (+0%) / no boundary param.",
        file=sys.stderr,
        flush=True,
    )
    time.sleep(fallback_delay)
    try:
        events = asyncio.run(synthesize(clean_text, voice, None, None, out_path))
        if not out_path.is_file() or out_path.stat().st_size == 0:
            raise RuntimeError("edge-tts fallback produced an empty audio file")
        return events, True
    except Exception as exc:
        print(
            f"  [TTS fallback FAILED] segment='{seg_id}' voice='{voice}' error={exc}\n"
            f"    raw_text   = {raw_text!r}\n"
            f"    clean_text = {clean_text!r}",
            file=sys.stderr,
            flush=True,
        )
        raise exc from last_exc


def get_duration_ms(path: Path) -> int:
    """Read MP3 duration in milliseconds via mutagen, with ffprobe as fallback."""
    mutagen_error: Exception | None = None
    try:
        from mutagen.mp3 import MP3

        return round(MP3(str(path)).info.length * 1000)
    except Exception as exc:
        mutagen_error = exc

    ffprobe = shutil.which("ffprobe")
    if ffprobe:
        result = subprocess.run(
            [
                ffprobe,
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                str(path),
            ],
            capture_output=True,
            text=True,
            check=True,
        )
        return round(float(result.stdout.strip()) * 1000)

    raise RuntimeError(
        f"Failed to read audio duration for {path} with mutagen ({mutagen_error}) "
        "and ffprobe is not available."
    )


def _normalize_word_core(word: str) -> str:
    return CORE_WORD_RE.sub("", word.lower())


def restore_punctuation(word_texts: list[str], narration: str) -> list[str]:
    """Re-attach trailing punctuation from narration tokens onto WordBoundary tokens."""
    if not word_texts or not narration.strip():
        return list(word_texts)

    narr_tokens = narration.split()
    narr_cores = [_normalize_word_core(tok) for tok in narr_tokens]
    cursor = 0
    restored: list[str] = []

    for word in word_texts:
        stripped = word.strip()
        if TRAILING_PUNCT_RE.search(stripped):
            restored.append(stripped)
            target_core = _normalize_word_core(stripped)
            for look in range(cursor, min(cursor + 3, len(narr_tokens))):
                if target_core and narr_cores[look] == target_core:
                    cursor = look + 1
                    break
            continue

        target_core = _normalize_word_core(stripped)
        matched_punct = ""
        if target_core:
            for look in range(cursor, min(cursor + 3, len(narr_tokens))):
                if narr_cores[look] == target_core:
                    match = TRAILING_PUNCT_RE.search(narr_tokens[look])
                    if match:
                        matched_punct = match.group(1)
                    cursor = look + 1
                    break
        restored.append(f"{stripped}{matched_punct}")

    return restored


def distribute_words(
    words: list[str],
    start_ms: float,
    end_ms: float,
) -> list[tuple[str, int, int]]:
    """Distribute [start_ms, end_ms] proportionally by character length."""
    cleaned = [w for w in words if w.strip()]
    if not cleaned:
        return []

    span_start = float(start_ms)
    span_end = max(span_start, float(end_ms))
    total_span = span_end - span_start
    total_chars = sum(len(w) for w in cleaned)
    if total_chars <= 0:
        return []

    results: list[tuple[str, int, int]] = []
    cursor = span_start
    end_int = round(span_end)

    for idx, word in enumerate(cleaned):
        word_start = round(cursor)
        if idx == len(cleaned) - 1:
            word_end = end_int
        else:
            cursor += total_span * (len(word) / total_chars)
            word_end = round(cursor)
        if word_end < word_start:
            word_end = word_start
        results.append((word, word_start, word_end))

    return results


def _format_caption_entries(
    raw_entries: list[tuple[str, int, int, float | None]],
    audio_ms: int,
) -> list[dict[str, Any]]:
    """Clamp timestamps, enforce monotonicity, apply spacing, and set pageBreakAfter flags."""
    captions: list[dict[str, Any]] = []
    prev_start = 0
    max_ms = max(0, int(audio_ms))

    for idx, (word, start_ms, end_ms, confidence) in enumerate(raw_entries):
        s = max(prev_start, min(max_ms, int(start_ms)))
        e = max(s, min(max_ms, int(end_ms)))
        prev_start = s
        text = word if idx == 0 else f" {word}"
        captions.append(
            {
                "text": text,
                "startMs": s,
                "endMs": e,
                "timestampMs": s,
                "confidence": confidence,
            }
        )

    for idx, cap in enumerate(captions):
        word_text = cap["text"].strip()
        is_sentence_end = bool(SENTENCE_END_RE.search(word_text))
        is_long_pause = (
            idx + 1 < len(captions)
            and (captions[idx + 1]["startMs"] - cap["endMs"]) > PAUSE_BREAK_THRESHOLD_MS
        )
        if is_sentence_end or is_long_pause:
            cap["pageBreakAfter"] = True

    return captions


def build_captions(
    events: list[dict[str, Any]],
    narration: str,
    audio_ms: int,
) -> tuple[list[dict[str, Any]], str]:
    """Convert edge-tts boundary events into @remotion/captions Caption entries."""
    word_events = [
        ev for ev in events if ev.get("type") == "WordBoundary" and str(ev.get("text", "")).strip()
    ]
    if word_events:
        raw_texts = [str(ev["text"]).strip() for ev in word_events]
        punctuated_texts = restore_punctuation(raw_texts, narration)
        raw_entries: list[tuple[str, int, int, float | None]] = []
        for ev, word_text in zip(word_events, punctuated_texts):
            offset_ticks = float(ev.get("offset", 0))
            duration_ticks = float(ev.get("duration", 0))
            start_ms = round(offset_ticks / TICKS_PER_MS)
            end_ms = round((offset_ticks + duration_ticks) / TICKS_PER_MS)
            raw_entries.append((word_text, start_ms, end_ms, 1.0))
        return _format_caption_entries(raw_entries, audio_ms), "WordBoundary"

    sentence_events = [
        ev
        for ev in events
        if ev.get("type") == "SentenceBoundary" and str(ev.get("text", "")).strip()
    ]
    if sentence_events:
        raw_entries = []
        for ev in sentence_events:
            offset_ms = float(ev.get("offset", 0)) / TICKS_PER_MS
            duration_ms = float(ev.get("duration", 0)) / TICKS_PER_MS
            words = str(ev["text"]).split()
            for word, s, e in distribute_words(words, offset_ms, offset_ms + duration_ms):
                raw_entries.append((word, s, e, None))
        if raw_entries:
            return _format_caption_entries(raw_entries, audio_ms), "fallback"

    fallback_entries = [
        (word, s, e, None) for word, s, e in distribute_words(narration.split(), 0, audio_ms)
    ]
    return _format_caption_entries(fallback_entries, audio_ms), "fallback"


def cleanup_stale_files(audio_dir: Path, seg_id: str, keep_stem: str) -> None:
    """Remove old cached files for the same segment id whose hash stem no longer matches."""
    prefix = f"{seg_id}_"
    for candidate in audio_dir.iterdir():
        if not candidate.is_file():
            continue
        if candidate.name.startswith(prefix) and candidate.stem != keep_stem:
            candidate.unlink(missing_ok=True)


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Generate cached edge-tts audio and timeline.json for Remotion."
    )
    parser.add_argument(
        "--manifest",
        required=True,
        type=Path,
        help="Path to runs/<id>/manifest.json",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Ignore existing cache and regenerate all audio files.",
    )
    parser.add_argument(
        "--boundary",
        choices=["WordBoundary", "SentenceBoundary"],
        default="WordBoundary",
        help="Boundary mode passed to edge-tts (default: WordBoundary).",
    )
    parser.add_argument(
        "--no-publish",
        action="store_true",
        help="Skip copying audio, media, and timeline.json to public/active-run/.",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    manifest_path = args.manifest.resolve()

    try:
        manifest = load_manifest(manifest_path)
    except ValueError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    run_dir = manifest_path.parent
    audio_dir = run_dir / "audio"
    audio_dir.mkdir(parents=True, exist_ok=True)

    voice = manifest["voice"]
    rate = manifest["rate"]
    boundary_requested = args.boundary

    timeline_segments: list[dict[str, Any]] = []
    sources_seen: set[str] = set()
    cursor_frame = 0
    referenced_mp3s: list[Path] = []

    print(
        f"Generating TTS for {manifest['videoId']} "
        f"({len(manifest['segments'])} segments, voice={voice}, rate={rate}, boundary={boundary_requested})"
    )

    segments = manifest["segments"]
    for idx, seg in enumerate(segments):
        seg_id = seg["id"]
        narration = seg["narration"]
        clean_narration = sanitize_tts_text(narration)
        if not clean_narration:
            print(
                f"Error: segment '{seg_id}' narration became empty after sanitization. "
                f"raw_text={narration!r}",
                file=sys.stderr,
                flush=True,
            )
            return 1
        pause_after_ms = seg["pauseAfterMs"]

        full_hash = segment_hash(voice, rate, clean_narration)
        hash8 = full_hash[:8]
        stem = f"{seg_id}_{hash8}"
        mp3_path = audio_dir / f"{stem}.mp3"
        sidecar_path = audio_dir / f"{stem}.json"

        cache_hit = False
        used_fallback = False
        sidecar: dict[str, Any] | None = None
        if not args.force and mp3_path.is_file() and sidecar_path.is_file():
            try:
                candidate = json.loads(sidecar_path.read_text(encoding="utf-8"))
                if (
                    candidate.get("hash") == full_hash
                    and candidate.get("boundaryRequested") == boundary_requested
                ):
                    sidecar = candidate
                    cache_hit = True
            except (json.JSONDecodeError, OSError):
                cache_hit = False

        if cache_hit and sidecar is not None:
            events = sidecar.get("events", [])
            audio_duration_ms = int(sidecar.get("audioDurationMs") or get_duration_ms(mp3_path))
            status_label = "HIT"
        else:
            try:
                events, used_fallback = synthesize_with_retry(
                    seg_id=seg_id,
                    raw_text=narration,
                    clean_text=clean_narration,
                    voice=voice,
                    rate=rate,
                    boundary=boundary_requested,
                    out_path=mp3_path,
                )
            except Exception as exc:
                print(
                    f"Error synthesizing segment '{seg_id}' via edge-tts: {exc}\n"
                    f"  raw_text   = {narration!r}\n"
                    f"  clean_text = {clean_narration!r}",
                    file=sys.stderr,
                    flush=True,
                )
                return 1

            try:
                audio_duration_ms = get_duration_ms(mp3_path)
            except Exception as exc:
                print(
                    f"Error reading audio duration for '{seg_id}': {exc}",
                    file=sys.stderr,
                    flush=True,
                )
                return 1

            sidecar = {
                "hash": full_hash,
                "voice": voice,
                "rate": "+0%" if used_fallback else rate,
                "narration": narration,
                "cleanNarration": clean_narration,
                "boundaryRequested": boundary_requested,
                "usedDefaultRateFallback": used_fallback,
                "audioDurationMs": audio_duration_ms,
                "events": events,
            }
            sidecar_path.write_text(
                json.dumps(sidecar, indent=2, ensure_ascii=False) + "\n",
                encoding="utf-8",
            )
            status_label = "FBK" if used_fallback else "MISS"

            if idx + 1 < len(segments):
                pace_delay = random.uniform(
                    TTS_INTER_SEGMENT_SLEEP_MIN_SECS,
                    TTS_INTER_SEGMENT_SLEEP_MAX_SECS,
                )
                time.sleep(pace_delay)

        cleanup_stale_files(audio_dir, seg_id, stem)

        captions, caption_source = build_captions(events, clean_narration, audio_duration_ms)
        sources_seen.add(caption_source)

        duration_in_frames = max(
            1, math.ceil(((audio_duration_ms + pause_after_ms) / 1000.0) * FPS)
        )
        start_frame = cursor_frame
        cursor_frame += duration_in_frames

        referenced_mp3s.append(mp3_path)

        timeline_seg: dict[str, Any] = {
            "id": seg_id,
            "narration": narration,
            "visualType": seg["visualType"],
            "props": seg["props"],
            "pauseAfterMs": pause_after_ms,
            "bgOpacity": seg.get("bgOpacity", 0.35),
            "audioPath": f"{STATIC_PREFIX}/audio/{mp3_path.name}",
            "audioDurationMs": audio_duration_ms,
            "startFrame": start_frame,
            "durationInFrames": duration_in_frames,
            "captionSource": caption_source,
            "captions": captions,
        }
        for opt_key in (
            "bgMediaQuery",
            "bgMediaUrl",
            "bgPexelsQuery",
            "sfxQuery",
            "imageQuery",
            "imageQueryFallback",
            "cardPills",
        ):
            if opt_key in seg:
                timeline_seg[opt_key] = seg[opt_key]
        timeline_segments.append(timeline_seg)

        print(
            f"  {seg_id:<18} {status_label:<4} {audio_duration_ms / 1000:5.2f}s  "
            f"{duration_in_frames:4d}f  {caption_source:<12} {len(captions):2d} words",
            flush=True,
        )

    if sources_seen == {"WordBoundary"}:
        boundary_source = "WordBoundary"
    elif sources_seen == {"fallback"}:
        boundary_source = "fallback"
    else:
        boundary_source = "mixed"

    timeline = {
        "version": 1,
        "videoId": manifest["videoId"],
        "language": manifest["language"],
        "voice": voice,
        "rate": rate,
        "fps": FPS,
        "width": WIDTH,
        "height": HEIGHT,
        "theme": manifest["theme"],
        "captionStyle": manifest["captionStyle"],
        "showSafeZone": manifest["showSafeZone"],
        "bgmVolumeDb": manifest["bgmVolumeDb"],
        "enableSfx": manifest["enableSfx"],
        "boundarySource": boundary_source,
        "totalDurationInFrames": cursor_frame,
        "segments": timeline_segments,
    }

    timeline_json = json.dumps(timeline, indent=2, ensure_ascii=False) + "\n"
    timeline_path = run_dir / "timeline.json"
    timeline_path.write_text(timeline_json, encoding="utf-8")

    published_note = "skipped (--no-publish)"
    if not args.no_publish:
        shutil.rmtree(PUBLIC_RUN_DIR, ignore_errors=True)
        public_audio_dir = PUBLIC_RUN_DIR / "audio"
        public_audio_dir.mkdir(parents=True, exist_ok=True)
        for mp3 in referenced_mp3s:
            shutil.copy2(mp3, public_audio_dir / mp3.name)
        media_dir = run_dir / "media"
        if media_dir.is_dir():
            public_media_dir = PUBLIC_RUN_DIR / "media"
            shutil.copytree(media_dir, public_media_dir, dirs_exist_ok=True)
        (PUBLIC_RUN_DIR / "timeline.json").write_text(timeline_json, encoding="utf-8")
        published_note = str(PUBLIC_RUN_DIR)

    print(
        f"Done — boundarySource={boundary_source}, "
        f"totalDurationInFrames={cursor_frame} ({cursor_frame / FPS:.2f}s)"
    )
    print(f"  timeline: {timeline_path}")
    print(f"  published: {published_note}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
