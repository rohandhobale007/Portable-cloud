# Portable Cloud engineering audit

Reviewed 11 December 2026 against the current working tree.

## Architecture

- Electron main process in portable-cloud/src/main/index.ts discovers storage, validates local access, serves media with byte ranges, and registers IPC.
- portable-cloud/src/main/host-service.ts handles containment, metadata, bounded FFmpeg execution, thumbnails, compatible previews and file operations.
- portable-cloud/src/preload exposes the typed desktop bridge.
- DeviceContext stores selected drives and cached file trees. Photos, Videos and FileViewer consume local media URLs or encrypted remote requests.
- Desktop and mobile p2p directories contain authentication, browse protocols, encrypted chunk transfer, signaling and peer management.
- worker/src/index.js routes room creation and TURN requests. Room and Directory Durable Objects persist session and short-code state.
- Current Layout uses hoster/user roles. Older NAS pages remain on disk. This differs from the earlier checkpoint and walkthrough.

## Baseline evidence

Desktop and mobile typechecks passed. Worker tests passed 11/11, including authenticated TURN payload normalization, expiry and revocation. Production builds are recorded in PORTABLE_CLOUD_PROGRESS.md.
Earlier Electron acceptance exercised a previous UI revision with 10,000 files, WAV playback, MP4 seeking, TXT preview and a 100 MiB direct data-channel transfer. That result does not establish acceptance of the current UI or production connectivity.

## Bottlenecks and gaps

1. Device discovery refreshes drive objects every ten seconds. Media effects subscribed to the object and could reset playback or refetch images. The focused fix uses drive identity for these effects.
2. DeviceContext now publishes first-level and recursive directory batches through a bounded, cancellable scan. Physical disconnect/reconnect behavior still needs interactive verification.
3. Compatible video previews currently finish a whole FFmpeg conversion before returning. The pipeline always encodes H.264/AAC at up to 1280 pixels. Audio-only remux and progressive output need investigation.
4. Photo thumbnails and small/medium conversion now exist. HEIC/TIFF, corrupt input, cancellation and actual timing remain unverified.
5. Media preview caches now include an encoding-policy version, bounded file/byte eviction, duplicate-job protection, and stale temporary-file cleanup. Free-space-triggered eviction is still a follow-up.
6. ICE restart and relay policy exist in both peers implementations. A live TURN test and network-change test remain necessary.
7. Many files changed outside this focused phase. Existing changes have been preserved. The old desktop-smoke runner assumes 18 sidebar items and needs adaptation to the current role UI.
8. No supplied camera MOV or 754 MB MP4 has been located or benchmarked.
9. Production public viewer origin, deployed Worker, and usable TURN credentials have not been established by this audit.

## Implementation order

Finish the current playback refresh regression check, then implement progressive indexing, measure local thumbnail/video behavior, improve remote previews, validate global connection setup, and complete security and release regression checks.

## Deployment prerequisites

Use an actual public HTTPS Worker URL and viewer origin. Configure ROOM_SECRET, TURN_KEY_ID and TURN_API_TOKEN through Wrangler secrets. Desktop requires VITE_CLOUDFLARE_SIGNALING_URL and VITE_PUBLIC_VIEWER_URL. Mobile requires VITE_CLOUDFLARE_SIGNALING_URL.

From worker run npm install, then npx wrangler secret put ROOM_SECRET, npx wrangler secret put TURN_KEY_ID, npx wrangler secret put TURN_API_TOKEN, and npx wrangler deploy. Build mobile-view with npm run build and publish dist to an HTTPS static host. Build desktop with the deployed origins configured. Verify /health, join using the public link, transfer a file, test a relay path, and confirm Stop Sharing blocks access.

No deployment was performed. Credential values must stay out of reports and Git.
