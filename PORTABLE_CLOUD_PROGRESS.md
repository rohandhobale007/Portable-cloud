# Portable Cloud progress

## Active instruction

The latest engineering mission supersedes the earlier UI redesign request. Preserve the current two-role UI and prioritize media performance and global access. Work one verified phase at a time.

## Current phase

DEPLOYMENT COMPLETE — PHYSICAL CROSS-NETWORK VERIFICATION PENDING.
Cloudflare Worker (`https://relay-signal.rohandhobale603.workers.dev`) and Vercel Hobby web viewer (`https://mobile-view-azure.vercel.app`) are deployed on free-tier infrastructure, and `portable-cloud` is built against both production URLs. Paid Cloudflare Realtime/TURN was intentionally omitted (no payment card), so direct STUN P2P works on permissive NATs/same Wi-Fi while strict symmetric NATs or carrier-grade 4G/5G NATs may fail with a clear connection error.

## Changes in this phase

- Preserved free STUN defaults (`stun:stun.cloudflare.com:3478`, `stun:stun.l.google.com:19302`) and modular `/turn-credentials` fallback (`turnActive: false`, `turnReason: 'turn_not_configured'`) across `worker`, `portable-cloud`, and `mobile-view`.
- Fixed `portable-cloud/src/renderer/src/p2p/P2PContext.tsx` so failed/timed-out direct P2P connections call `cleanupConnections()` before setting `errorText`, unblocking `UserConnectPage` for immediate retry instead of leaving `busy`/`isOnline` stuck.
- Added smart H.264 8-bit 4:2:0 fast-path remuxing (`-c:v copy -c:a copy|aac -movflags +faststart`) in `portable-cloud/src/main/host-service.ts` before falling back to full `libx264` transcoding, plus drive-disconnect FFmpeg cancellation (`cancelMediaJobsForRoot`).
- Added `.heif`/`.avif` classification and `._*` AppleDouble filtering in `hostListDirectory` and `scanDevice`, expanded `getLocalMimeType()`, eliminated per-hit `readdir` temp-cleanup overhead on warm photo thumbnail hits, and silenced benign unmount races in `files:photo-thumbnail`.
- Added `portable-cloud/tests/media-pipeline.test.cjs` covering H.264+PCM MOV remuxing, HEVC MOV transcoding, cache reuse & mtime invalidation, TIFF/WebP/corrupt photo thumbnails, and AppleDouble filtering.

## Verification

- PASSED Worker syntax & unit tests (`worker`: `12/12`, including `/turn-credentials` STUN-only fallback when TURN secrets are absent).
- PASSED desktop unit & media/performance/ICE tests (`portable-cloud`: `12/12`).
- PASSED Electron live acceptance walkthrough (`portable-cloud/tests/desktop-smoke.cjs` exit `0`, including `104,873,984`-byte direct WebRTC transfer without TURN).
- PASSED desktop typecheck & production build (`portable-cloud`) and mobile typecheck & production build (`mobile-view`).
- NOT TESTED physical camera `A001_11042052_C929.mov` on physical USB drive inside interactive user session.
- BLOCKED / NOT TESTED physical separate-network Wi-Fi -> 4G/5G TURN relay verification (TURN credentials intentionally omitted; Worker & public viewer not yet deployed).

## Earlier implementation history

Earlier work added backup scheduling and recovery, serialized backup persistence, restore validation, collision checks, search refresh and folder navigation, organization review, storage health, request approval, bounded text preview IPC, photo zoom and URL cleanup, deferred mobile PDF/ZIP imports, and bundled FFmpeg/FFprobe packaging. These changes preceded the current scope. Older NAS source files remain present. Their presence does not imply they are active in the current role-based UI.

An earlier NSIS build succeeded and included FFmpeg/FFprobe and a license file. That installer predates the newest sources. Clean-machine installation, upgrade, uninstall and distribution licensing review remain unverified.

## Next work

1. Adapt desktop-smoke.cjs to the current role UI and verify media stays open across two device refresh intervals.
2. Add measured photo-format and video compatibility/cache tests using supplied camera fixtures.
3. Verify optimized remote preview protocols and TURN behavior.
4. Refresh installer and final acceptance report after functional phases pass.

## Workspace notes

The initial checkpoint is e165458. Many subsequent working-tree changes were already present at the start of this mission. Preserve them. Do not assume the older passing desktop walkthrough covers the current files.

Final baseline collection confirms PASSED desktop production build including typechecks and PASSED mobile production build. Mobile retains a bundle-size warning and a third-party annotation warning. The focused media dependency change is IMPLEMENTED — NOT TESTED interactively.
