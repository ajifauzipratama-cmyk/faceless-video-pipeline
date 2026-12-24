# faceless-video-pipeline

Pipeline pembuatan video Short faceless (9:16, `1080x1920`, `30fps`) berbasis **manifest-driven** menggunakan Node.js, TypeScript, React, Remotion, Python (`edge-tts`), dan FFmpeg (`-14 LUFS`).

Seluruh fondasi **Stage 1 (MVP 100% gratis)** sudah lengkap:
- **Stage 1A**: Skema Zod v4, validator anti-slop, Gate 1, dan aturan pipeline.
- **Stage 1B**: Generator audio `edge-tts` idempoten (cache SHA-256 + `WordBoundary` + fallback proporsional) dan sistem visual Remotion 9:16.
- **Stage 1C**: CLI orkestrator terpadu ([`orchestrator/run-stage1.ts`](orchestrator/run-stage1.ts)), normalisasi loudness FFmpeg (`-14 LUFS`), laporan `qa_report.json`, dan workflow GitHub Actions ([`.github/workflows/render-short.yml`](.github/workflows/render-short.yml)).

## Struktur Folder

- `src/config/video.ts` — Konstanta resolusi, FPS, `SAFE_ZONE`, dan estimasi kecepatan bicara.
- `src/schema/manifest.ts` — Skema Zod v4 untuk `manifest.json` (`bullet_list` maksimal 3 item).
- `src/schema/timeline.ts` — Skema Zod v4 untuk `timeline.json`.
- `src/lib/estimate.ts` — Utilitas hitung kata dan estimasi durasi manifest.
- `src/remotion/` — Sistem visual dark minimalist (`tokens.ts`, `fonts.ts`, `ShortVideo.tsx`, `Root.tsx`, `calculate-metadata.ts`, serta komponen `TitleCard`, `StatHighlight`, `BulletList`, `KineticCaption`, `ProgressBar`, `SafeZoneGuide`, `SegmentVisual`).
- `scripts/generate_tts.py` — Generator audio `edge-tts` idempoten + timestamp `WordBoundary` & fallback.
- `scripts/test_generate_tts.py` — Unit test offline untuk hashing, distribusi kata fallback, dan konversi caption.
- `orchestrator/validate-manifest.ts` — CLI validator manifest & Gate 1.
- `orchestrator/run-stage1.ts` — Orkestrator Stage 1 end-to-end (validasi → TTS → sync `public/active-run/` → render `still`/`video` → FFmpeg loudnorm → `qa_report.json`).
- `orchestrator/lib/media-tools.ts` — Helper resolusi FFmpeg/FFprobe (system atau bawaan Remotion), pemilihan segmen preview, normalisasi `-14 LUFS`, dan probe metadata.
- `.github/workflows/render-short.yml` — Workflow manual GitHub Actions (`workflow_dispatch`).
- `runs/sample-01/manifest.json` — Contoh manifest Bahasa Indonesia berstatus `"approved"`.
- `docs/pipeline-rules.md` — Aturan wajib pipeline (manifest-driven, safe zone, animasi deterministik, audio/timeline, Gate 1).
- `docs/setup-log.md` — Catatan versi dependensi dan hasil verifikasi.

## Setup Lokal

```bash
npm install
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
```

## Menjalankan Secara Lokal

Validasi manifest saja (`--dry-run`, tidak memanggil `edge-tts` atau render):

```bash
npx tsx orchestrator/run-stage1.ts --video-id sample-01 --dry-run
```

Render 3–4 gambar preview PNG di tengah tiap segmen dengan overlay safe zone:

```bash
npx tsx orchestrator/run-stage1.ts --video-id sample-01 --mode still --safe-zone
```

Render video final `runs/sample-01/out/sample-01_short.mp4` (H.264 `yuv420p` + normalisasi audio `-14 LUFS`):

```bash
npx tsx orchestrator/run-stage1.ts --video-id sample-01 --mode video
```

Catatan: `run-stage1.ts` otomatis memakai `ffmpeg`/`ffprobe` sistem jika tersedia, atau fallback ke `node_modules/.bin/remotion ffmpeg` / `ffprobe`.

Perintah bantu lain:

```bash
npm run validate -- runs/sample-01/manifest.json --gate
npm run dev
npx tsc --noEmit
PATH="$PWD/.venv/bin:$PATH" npm run test:py
```

## Menjalankan lewat GitHub Actions

1. Pastikan semua perubahan sudah di-commit dan di-push ke GitHub.
2. Buka repository di GitHub → tab **Actions**.
3. Di sidebar kiri, pilih workflow **Render Short (Stage 1)**.
4. Klik tombol **Run workflow**, lalu atur input:
   - `video_id`: nama folder di dalam `runs/` (default: `sample-01`).
   - `render_mode`: pilih `still` (preview cepat PNG) atau `video` (render MP4 final `-14 LUFS`).
   - `dry_run`: centang jika hanya ingin memvalidasi `manifest.json` tanpa memanggil `edge-tts` atau render.
   - `show_safe_zone`: centang untuk menampilkan overlay garis safe zone `9:16` saat preview.
5. Setelah job selesai (batas waktu 15 menit), buka halaman run lalu download artifact **`short-<video_id>-<render_mode>`** (tersimpan 7 hari):
   - Mode `still`: `preview_seg_01.png` … `preview_seg_04.png` + `qa_report.json`.
   - Mode `video`: `<video_id>_short.mp4` + `qa_report.json`.

## Menambah Video Baru di `runs/`

1. Buat folder baru `runs/<video-id>/` (gunakan huruf kecil, angka, `-`, atau `_`).
2. Buat file `runs/<video-id>/manifest.json` (contoh: salin dari `runs/sample-01/manifest.json`), mulai dengan `"status": "draft"`, pastikan `"videoId"` sama dengan nama folder, dan gunakan `visualType`: `title_card`, `stat_highlight`, atau `bullet_list` (maksimal 3 item).
3. Validasi manifest:
   ```bash
   npm run validate -- runs/<video-id>/manifest.json
   ```
4. Perbaiki seluruh error (termasuk batas panjang hook maksimal 18 kata) dan tinjau warning anti-slop.
5. Ubah `"status"` menjadi `"approved"` agar lolos **Gate 1**.
6. Commit dan push **hanya** `runs/<video-id>/manifest.json` (file `audio/`, `out/`, dan `timeline.json` otomatis diabaikan `.gitignore`).
7. Jalankan workflow **Render Short (Stage 1)** dengan `render_mode: still` dan `show_safe_zone: true` terlebih dahulu untuk memeriksa tata letak & safe zone, lalu jalankan ulang dengan `render_mode: video`.

Baca panduan lengkap di [docs/pipeline-rules.md](docs/pipeline-rules.md).