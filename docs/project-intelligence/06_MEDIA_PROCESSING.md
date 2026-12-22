# 06 — Media Processing Pipeline

## 1. Media Pipeline Overview

```mermaid
flowchart TB
    SRC["Source File on Mounted Drive (validateSafePath)"] --> TYPE{"File Type"}

    TYPE -->|"Image (jpg, png, webp, gif, bmp, svg, heic, heif, avif, tif, tiff)"| IMG["hostGetPhotoThumbnailPath()"]
    IMG -->|"sm (360px, q=6) / md (1280px, q=4)"| CACHE_P["userData/thumb-cache/<sha256>.jpg<br/>(Max 800 files / 256 MiB)"]
    CACHE_P -->|"Local"| PF_IMG["portable-file://local/?path=...&thumb=sm|md"]
    CACHE_P -->|"Remote P2P"| P2P_IMG["BrowseProtocol: photo-thumb -> photo-thumb-res (base64 JPEG)"]

    TYPE -->|"Video (mp4, mov, mkv, avi, webm, m4v, mpeg)"| VID_T["hostGetVideoThumbnail()<br/>(FFmpeg -ss 2 -> fallback -ss 0, 360px JPEG)"]
    TYPE -->|"Video Playback"| PROBE["hostProbeVideo() -> FFprobe JSON (.vmeta.json cache)"]
    PROBE --> CHECK["checkBrowserVideoSupport()<br/>(canPlayType, MediaSource, pixFmt, PCM audio)"]
    CHECK -->|"Supported"| STREAM["Direct Stream:<br/>Local: portable-file:// (HTTP 206)<br/>Desktop Remote: 127.0.0.1:0 Loopback (HTTP 206)<br/>Mobile HTTPS: stream-sw.js (HTTP 206, <=4 MB ranges)"]
    CHECK -->|"Unsupported or onCodecError"| PREVIEW["hostGetOrCreateVideoPreview()"]
    PREVIEW -->|"videoCodec === h264 & 8-bit 4:2:0"| REMUX["Fast-Path Remux:<br/>-c:v copy + (-c:a copy | aac 128k) +faststart"]
    PREVIEW -->|"HEVC / ProRes / 10-bit / Remux Fail"| XCODE["libx264 Fallback:<br/>scale<=1280, yuv420p, veryfast crf 24, aac 128k, +faststart"]
    REMUX --> CACHE_V["userData/video-preview-cache/<sha256>.preview.mp4<br/>(Max 20 files / 2 GiB)"]
    XCODE --> CACHE_V
```

All FFmpeg/FFprobe work runs through `withMediaSlot()` (`MAX_MEDIA_JOBS = 2` in `portable-cloud/src/main/host-service.ts`), using `mediaTool()` (`process.resourcesPath/media-tools/{ffmpeg,ffprobe}.exe` in packaged Windows builds via `portable-cloud/build/package-media.cjs`, falling back to `PATH`).

---

## 2. Images (`host-service.ts`, `main/index.ts`, `Photo.ts`, `PhotoCard.tsx`, `Lightbox.tsx`)

- **Classified Extensions (`classifyFile` & `scanDevice`):** `.jpg`, `.jpeg`, `.png`, `.gif`, `.webp`, `.bmp`, `.heic`, `.heif`, `.avif`, `.tif`, `.tiff`, `.svg`. AppleDouble `._*` files are filtered out in both `scanDevice()` and `hostListDirectory()`.
- **Thumbnail Generation & Caching (`hostGetPhotoThumbnailPath`):**
  - Sizes: `'sm'` (`scale='min(360,iw)':-2`, `-q:v 6`) for grids; `'md'` (`scale='min(1280,iw)':-2`, `-q:v 4`) for Lightbox previews.
  - Cache key: `sha256('${MEDIA_CACHE_VERSION}:pthumb:${safeFile}:${s.size}:${Math.floor(s.mtimeMs)}:${size}')` (`MEDIA_CACHE_VERSION = 'media-cache-v2'`).
  - Deduplication: `inflightPhotoThumbs` Map prevents duplicate FFmpeg runs for the same key.
  - Atomic writes via `.tmp.jpg` + `rename`; max output `512 KiB`; `pruneFileCacheBySuffix()` bounds cache to `800` files / `256 MiB`.
  - Background pre-warmer in `portable-cloud/src/renderer/src/context/NasContext.tsx` pre-generates `sm` thumbnails sequentially (1 at a time, 90 ms yield, max 160 items).
- **Large & Special Formats:**
  - `TIFF`, `WebP`, `PNG`, `JPEG` thumbnailing is verified via `media-pipeline.test.cjs` (corrupt inputs return `null` cleanly).
  - `HEIC`/`HEIF`/`AVIF` are classified as `'image'` and have MIME entries in `getLocalMimeType()`, though decoding depends on FFmpeg decoder support and Chromium/Safari native support; if a Lightbox image fails to load, `Lightbox.tsx` shows a Download Original fallback.

---

## 3. Videos (`host-service.ts`, `video-support.ts`, `VideosPage.tsx`, `FileViewer.tsx`, `MediaPlayer.tsx`)

- **Probing (`hostProbeVideo`):** Runs `ffprobe -v quiet -print_format json -show_format -show_streams` (`6000 ms` timeout) and caches `.vmeta.json` (`container`, `videoCodec`, `videoProfile`, `audioCodec`, `pixFmt`, `durationSec`, `width`, `height`, `fps`).
- **Codec & Compatibility Detection (`video-support.ts` on desktop & mobile):**
  - Inspects `pixFmt` (`10le`/`10be`/`12le`/`12be`/`422`/`444`) and audio codecs (`pcm_u8`, `pcm_s16le`, `pcm_s16be`, `pcm_s24le`, `pcm_s24be`, `pcm_s32le`, `pcm_f32le`, `twos`, `sowt`, `alaw`, `mulaw`), plus `HTMLMediaElement.canPlayType()` and container checks.
  - Both upfront compatibility rejection and `<video>` runtime `MEDIA_ERR_SRC_NOT_SUPPORTED` / `MEDIA_ERR_DECODE` (`onCodecError`) automatically trigger preview generation (`forcePreview`).
- **Remuxing & Transcoding (`hostGetOrCreateVideoPreview`):**
  - Cache key: `sha256('${MEDIA_CACHE_VERSION}:vpreview:${safeFile}:${s.size}:${Math.floor(s.mtimeMs)}')`. Deduplicated via `inflightPreviewJobs`, pruned at `20` files / `2 GiB`.
  - **Fast-path remux:** If `videoCodec === 'h264'` and `pixFmt` is `yuv420p` / `yuvj420p` / undefined, runs `-c:v copy` (audio `copy` if `aac`, else `-c:a aac -b:a 128k -ac 2`) with `-movflags +faststart` (`180s` timeout).
  - **Transcode fallback:** `libx264 -preset veryfast -crf 24 -pix_fmt yuv420p -vf "scale='min(1280,iw)':-2" -c:a aac -b:a 128k -ac 2 -movflags +faststart` (`600s` timeout).
- **Progressive Playback, Seeking & Cancellation:**
  - **Local Desktop:** `portable-file://` parses `Range: bytes=...` (`2 MiB` slice cap, `HTTP 206` / `416`).
  - **Remote Desktop:** `ensureStreamServer()` (`127.0.0.1:0` authenticated by `streamToken`) serves `HTTP 206` slices fetched via `BrowseProtocol.getFileRange()` (`<= 4 MiB` verified chunks).
  - **Remote Mobile:** On HTTPS, `stream-sw.js` intercepts `/__p2p_stream__/*` via `MessageChannel` (`video-stream.ts`: `512 KiB` aligned reads, `MAX_CACHE_SEGMENTS = 8`); on plain HTTP LAN, falls back to buffered `Blob` up to `getMobileMemoryLimitBytes()` (`64 MB` default).
  - **Drive Disconnect Cancellation:** `activeMediaControllers` tracks `AbortController` per active FFmpeg job; `cancelMediaJobsForRoot(rootPath)` aborts jobs and unlinks `.tmp.mp4` when a drive unmounts.

---

## 4. Audio & Documents

- **Audio:** Classified extensions `.mp3`, `.wav`, `.aac`, `.flac`, `.ogg`, `.m4a`. Desktop plays locally via `NasContext`'s persistent `<audio>` engine + mini-player (`MusicPage.tsx`) and `hostProbeAudio()` metadata; mobile plays via `MediaPlayer` (`kind="audio"`) inside `FileViewer.tsx` (using `stream-sw.js` progressive streaming on HTTPS or bounded `Blob` on HTTP). Note: `audio-probe` is local IPC only (`files:audio-probe`), not exposed over `BrowseProtocol`.
- **Documents:**
  - **PDF:** Desktop `FileViewer.tsx` embeds `<iframe src={mediaUrl}>`; Mobile `PdfPreview.tsx` uses `pdfjs-dist` (`<canvas>` pagination + zoom `75%–200%`).
  - **Word (`.docx`):** Desktop local uses main-process `yauzl` (`readWordDocument()`, up to 20 MB `word/document.xml`) + `DOMParser`; desktop remote shows a Download prompt; mobile uses dynamic `jszip` + `DOMParser`.
  - **Text / Code / SVG:** Text/code sliced to `300,000` chars (desktop) or `512 KB` (mobile); SVGs sanitized via `sanitizeSvg()`; unsupported formats (including `.zip`) show a Download fallback.
