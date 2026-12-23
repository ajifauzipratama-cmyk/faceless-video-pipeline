# Aturan Pipeline (`faceless-video-pipeline`)

Dokumen ini menetapkan aturan inti Stage 1 agar setiap video Short dihasilkan secara konsisten, terstruktur, dan deterministik.

## 1. Prinsip Manifest-Driven

- Semua teks narasi, judul/konten visual, urutan segmen, suara (`voice`), kecepatan bicara (`rate`), dan jeda (`pauseAfterMs`) **wajib** berasal dari `runs/<videoId>/manifest.json`.
- Pada Stage 1B, durasi aktual tiap segmen, frame awal, dan caption kata-per-kata **wajib** berasal dari `timeline.json` hasil `scripts/generate_tts.py`.
- Komponen Remotion hanya menerima `props` — **dilarang** melakukan hardcode teks, angka statistik, daftar poin, atau durasi/jumlah frame di dalam komponen.
- Setiap perubahan isi video cukup dilakukan lewat `manifest.json` tanpa mengubah kode React/Remotion.

## 2. Format Output Stage 1

- Resolusi: `1080x1920` (rasio aspek `9:16` vertikal)
- Frame rate: `30 fps`
- Konstanta terpusat berada di [`src/config/video.ts`](../src/config/video.ts) dan dire-export oleh [`src/remotion/tokens.ts`](../src/remotion/tokens.ts).

## 3. Safe Zone 9:16

Agar elemen penting tidak tertutup UI YouTube Shorts, Instagram Reels, atau TikTok, semua teks utama, angka, badge, dan kartu wajib berada di dalam area aman berikut:

| Sisi | Margin Minimum |
| --- | --- |
| Atas | `220px` |
| Bawah | `340px` |
| Kiri | `60px` |
| Kanan | `60px` |

- Gunakan konstanta `SAFE_ZONE` dari [`src/config/video.ts`](../src/config/video.ts) / [`src/remotion/tokens.ts`](../src/remotion/tokens.ts).
- Set `"showSafeZone": true` di `manifest.json` (atau override props pada Remotion Studio/CLI) untuk menampilkan overlay `SafeZoneGuide` semi-transparan.
- Latar belakang penuh (full-bleed) boleh mengisi seluruh kanvas `1080x1920`, tetapi konten penting dan caption tidak boleh melewati batas safe zone.

## 4. Animasi Remotion Deterministik

Setiap render di mesin lokal maupun GitHub Actions harus menghasilkan frame yang identik untuk input yang sama.

**Wajib digunakan:**
- `useCurrentFrame()` dan `useVideoConfig()` sebagai satu-satunya sumber waktu animasi.
- `interpolate()` dengan `extrapolateLeft: "clamp"` dan `extrapolateRight: "clamp"`.
- `spring()` dari Remotion untuk transisi berbasis fisika yang deterministik.
- `random(seed)` dari Remotion jika membutuhkan nilai pseudo-acak.

**Dilarang:**
- CSS `transition`, `animation`, atau `@keyframes`.
- `Math.random()`, `Date.now()`, `performance.now()`.
- Timer browser seperti `setTimeout`, `setInterval`, atau `requestAnimationFrame`.
- Animasi berbasis React state yang berubah tidak sinkron dengan nomor frame.

## 5. Audio & Timeline (Stage 1B)

- `timeline.json` adalah satu-satunya sumber durasi (`totalDurationInFrames`, `startFrame`, `durationInFrames`) untuk komposisi Remotion `Short9x16` melalui `calculateMetadata`.
- Cache audio dihitung dari SHA-256 `(voice, rate, narration)` dan disimpan sebagai `runs/<id>/audio/<segmentId>_<hash8>.mp3` beserta sidecar `<segmentId>_<hash8>.json` agar bersifat idempoten.
- `scripts/generate_tts.py` secara eksplisit meminta `boundary="WordBoundary"` ke `edge-tts`. Jika versi `edge-tts` atau voice tidak mengembalikan `WordBoundary` (hanya `SentenceBoundary` atau kosong), pipeline otomatis memakai fallback distribusi durasi proporsional berdasarkan panjang karakter.
- Semua caption disimpan dalam format `Caption` yang kompatibel dengan `@remotion/captions` (`text`, `startMs`, `endMs`, `timestampMs`, `confidence`) dengan timestamp **relatif terhadap awal segmen**.
- Audio dan `timeline.json` aktif disalin ke `public/active-run/` (diabaikan git) agar dapat dibaca Remotion melalui `staticFile()`.
- Gunakan komponen `Html5Audio` dari `remotion` (menggantikan `Audio` yang sudah deprecated).
- Komponen `bullet_list` dibatasi maksimal `3` item (konsisten antara skema Zod dan UI).

## 6. Gate 1 (Persetujuan sebelum Render)

- Pipeline render **wajib menolak** proses render jika field `status` pada `manifest.json` bukan `"approved"`.
- Pengecualian hanya berlaku saat flag `--dry-run` diaktifkan (untuk pengujian dan validasi tanpa render final).
- Validasi Gate 1 dilakukan lewat flag `--gate`:
  ```bash
  npm run validate -- runs/sample-01/manifest.json --gate
  ```
- Implementasi bersama berada di fungsi `assertRenderGate()` pada [`orchestrator/lib/manifest-lint.ts`](../orchestrator/lib/manifest-lint.ts).

## 7. Aturan Linter Anti-Slop Dasar

Validator (`npm run validate`) menerapkan pemeriksaan berikut terhadap isi `manifest.json`:

| Aturan | Tingkat | Ambang / Detail |
| --- | --- | --- |
| Panjang hook (`segments[0]`) | **Error** | Maksimal `18` kata |
| Panjang segmen narasi | **Warning** | Maksimal `22` kata per segmen |
| Frasa klise | **Warning** | Diperiksa pada `narration` dan semua string di `props` |

Daftar frasa klise yang dideteksi (case-insensitive, spasi dinormalisasi):
- `"di era digital saat ini"`
- `"dalam video kali ini kita akan membahas"`
- `"di era modern ini"`
- `"tanpa basa-basi lagi"`
- `"pada kesempatan kali ini"`
- `"seperti yang kita ketahui bersama"`
- `"tidak dapat dipungkiri"`
- `"jangan lupa like dan subscribe"`

## 8. Pembaruan Stage 2A (Dark Telemetry, Transisi, & Audio Opsional)

- **Default Bahasa & Suara**: `language: "en"`, `voice: "en-US-ChristopherNeural"` (manifest Bahasa Indonesia seperti `runs/sample-01/manifest.json` tetap didukung selama mencantumkan `language`/`voice` eksplisit).
- **`visualType` tambahan**: `rev_gauge`, `spec_compare` (2–4 metrik), dan `media_frame` (membaca file lokal opsional dari `runs/<id>/media/` → `public/active-run/media/`, dengan fallback elegan jika file tidak ada).
- **Caption**: Wajib pindah halaman setelah tanda baca akhir kalimat (`.`, `!`, `?`) atau jeda > `300ms`, maksimal `4` kata per halaman.
- **Transisi**: Menggunakan `<TransitionSeries>` (`10` frame overlap via `springTiming`); durasi akhir di `calculateMetadata` dikurangi overlap agar tidak ada frame kosong.
- **Audio Opsional**: `assets/audio/bgm.mp3` (default `-18 dB`, `sidechaincompress` otomatis saat FFmpeg mendukung) dan `assets/audio/sfx_whoosh.mp3` (sekitar `-14 dB` di titik transisi saat `enableSfx: true`). Jika file tidak ada, pipeline tetap berjalan normal dengan VO saja.
- **Anti-slop English**: Linter turut mendeteksi frasa klise bahasa Inggris (`"in today's video"`, `"let's dive right in"`, `"buckle up"`, `"without further ado"`, dll.) secara rekursif pada `narration` dan `props`.
