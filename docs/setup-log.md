# Setup Log — Stage 1 Foundation

- **Tanggal**: `2026-12-23`
- **Node / npm**: `v22.23.5` / `12.2.2`
- **Referensi template**: `remotion-dev/template-tiktok` (tanpa `Config.setRspack(true)` pada `remotion.config.ts`)

## Dependensi Terpasang (`npm ls --depth=0`)

```text
faceless-video-pipeline@0.1.0
├── @remotion/captions@4.0.551
├── @remotion/cli@4.0.551
├── @types/node@22.20.8
├── @types/react@19.3.0
├── @types/web@0.0.166
├── react-dom@19.3.1
├── react@19.3.1
├── remotion@4.0.551
├── tsx@4.23.16
├── typescript@5.9.3
└── zod@4.6.7
```

Catatan install: `npm install` menampilkan peringatan npm 12 bahwa script postinstall `esbuild@0.28.1` tidak diizinkan oleh `allowScripts`; 0 vulnerabilities.

## Pemasangan `remotion-dev/skills`

- **Perintah dicoba**:
  ```bash
  timeout 180 npx -y skills add remotion-dev/skills -y < /dev/null
  ```
- **Hasil**: Berhasil (`EXIT=0`), **tidak perlu fallback** salin manual ke `.agent/skills/remotion/`.
- **Lokasi terpasang**: `.agents/skills/` (disertai `skills-lock.json` di root repo).
- **Daftar skill terpasang (14)**:
  - `remotion-best-practices`
  - `remotion-captions`
  - `remotion-create`
  - `remotion-docs`
  - `remotion-elements`
  - `remotion-interactivity`
  - `remotion-license`
  - `remotion-maps`
  - `remotion-markup`
  - `remotion-multimedia`
  - `remotion-render`
  - `remotion-saas`
  - `remotion-studio`
  - `remotion-upgrade`
- **Catatan audit keamanan dari CLI `skills`**: Beberapa skill ditandai Medium/High oleh scanner Snyk (laporan CLI di `skills.sh`); tinjau konten skill sebelum menggunakannya sebagai instruksi otomatis.

---

## Stage 1B — Audio `edge-tts` & Sistem Visual Remotion

- **Python**: `3.12.16` (venv lokal di `.venv/`, diabaikan git)
- **Dependensi Python (`requirements.txt`)**:
  - `edge-tts==7.4.2`
  - `mutagen==1.48.1` (`ffprobe`/`ffmpeg` tidak terpasang di VM; `mutagen` dipakai sebagai pembaca durasi MP3 utama, `ffprobe` sebagai fallback opsional)
- **Dependensi Node tambahan**: `@remotion/google-fonts@4.0.551` (`Inter` + `JetBrains Mono`)
- **Catatan API Remotion 4.0.551**: Menggunakan `Html5Audio` (karena `Audio` dari `remotion` berstatus deprecated).
- **Hasil uji `edge-tts` (`id-ID-ArdiNeural`, `rate=+0%`) pada `runs/sample-01/manifest.json`**:
  - **`boundary="WordBoundary"`**: **Berhasil menghasilkan `WordBoundary` asli** untuk seluruh 5 segmen (`13`, `17`, `16`, `16`, `15` kata — cocok persis dengan jumlah kata narasi).
  - Total durasi: `1079` frame (`35.97s` pada `30 fps`).
  - Rincian per segmen:
    - `hook`: `6.17s` (`198f`, `WordBoundary`, 13 kata)
    - `stat-switching`: `6.41s` (`202f`, `WordBoundary`, 17 kata)
    - `system-steps`: `8.02s` (`248f`, `WordBoundary`, 16 kata)
    - `stat-focus-block`: `5.83s` (`183f`, `WordBoundary`, 16 kata)
    - `cta`: `7.66s` (`248f`, `WordBoundary`, 15 kata)
  - **Cache idempoten**: run kedua mencatat `5× HIT` dengan hash SHA-256 `timeline.json` identik (`204cbcc0301e353ab7261adaf85a988ee5655c240e260c69b348ec0e08aa1c60`).
  - **Uji fallback**: `--boundary SentenceBoundary` memicu regenerasi ke `captionSource=fallback` (distribusi proporsional per karakter, monotonik, `confidence: null`), lalu dikembalikan ke mode default `WordBoundary`.

---

## Stage 1C — Orkestrator CLI, FFmpeg `-14 LUFS`, & GitHub Actions

- **File baru**:
  - `orchestrator/lib/media-tools.ts` (resolusi FFmpeg/FFprobe sistem dengan fallback otomatis ke bawaan Remotion `node_modules/.bin/remotion ffmpeg|ffprobe`, pemilihan segmen preview, normalisasi loudnorm `-14 LUFS` / `-1.5 TP` / `11 LRA`, probe metadata).
  - `orchestrator/run-stage1.ts` (`--video-id`, `--mode still|video`, `--dry-run`, `--safe-zone`).
  - `.github/workflows/render-short.yml` (`workflow_dispatch`, Node 20, Python 3.11, FFmpeg + libs headless browser, cache `node_modules/.remotion` setelah `npm ci`, artifact `short-<video_id>-<render_mode>` retention 7 hari, `timeout-minutes: 15`).
- **Hasil verifikasi**:
  - YAML check (`.github/workflows/render-short.yml`): **valid** (`ruby Psych`).
  - `npx tsc --noEmit`: **`EXIT=0`**.
  - `--dry-run` (`sample-01`): **`EXIT=0`**, melewati TTS & render, menulis `runs/sample-01/out/qa_report.json` (`estimatedDurationSec: 32.6`, 5 segmen, 0 warning).
  - `--mode still --safe-zone`: **`EXIT=0`**, menghasilkan `preview_seg_01.png` … `preview_seg_04.png` (segmen 1, 2, 3, 5) + `qa_report.json` (`2.85 MB`, `1080x1920`, `30 fps`, `35.97s`).
  - `--mode video`: **`EXIT=0`**, menghasilkan `runs/sample-01/out/master_short.mp4` (`2.85 MB`, `1080x1920`, `30 fps`, `h264`, `yuv420p`, `aac`, `48000 Hz`, `36s`), `raw_short.mp4` terhapus otomatis, loudnorm via FFmpeg bawaan Remotion: `input_i: -17.49` → `output_i: -14.16 LUFS`, `output_tp: -2.51`, `output_lra: 3.4` (fallback `single-pass` aktif mulus; di GitHub Actions akan memakai FFmpeg sistem).
