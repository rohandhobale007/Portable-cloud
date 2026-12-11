# Portable Cloud — Project Context and Engineering Review

Reviewed: 2026-12-11

## What the project is

Portable Cloud turns storage attached to a desktop computer into a remotely browsable private file source. The desktop app is the host and file server, a browser/mobile app is a viewer, and a Cloudflare Worker with a Durable Object brokers room membership and WebRTC signaling. File contents are intended to travel peer to peer over encrypted WebRTC data channels; the Worker relays connection metadata and does not store the files. Python is an optional drive-scanning helper on Windows, not the main application runtime; the apps and networking are primarily TypeScript/JavaScript.

## Repository map

- `portable-cloud/`: Electron, React and TypeScript desktop host/viewer.
- `mobile-view/`: standalone React/TypeScript browser viewer; viewer only.
- `worker/`: Cloudflare Worker and Durable Object signaling service.
- `guidelines.md`, `implementation-plan.md`: earlier design and scope notes.
- `PROJECT_CONTEXT.md`: this architecture, implementation and status snapshot.

Each product has its own package manifest and run/build commands. Dependency folders and generated Electron output are present; source under `src/` is the basis of this review. This workspace is not a Git checkout, so a diff against a clean baseline was unavailable.

## Architecture and data flow

1. Desktop discovers mounted/removable storage and lets the user choose a share root.
2. It creates a room with a random room ID and AES room key. The share code carries the room ID/key and a signed, expiring Worker ticket; the key remains client-side.
3. Clients present the ticket to Worker signaling and exchange peer/SDP/ICE metadata through the room Durable Object. TURN credentials are requested when configured; otherwise clients use STUN fallbacks.
4. Desktop and viewer establish a `browse` WebRTC data channel. The viewer proves room-key possession before host drive metadata and file operations are accepted.
5. The host resolves virtual paths beneath the selected drive root, reads files in chunks and encrypts chunks with AES-GCM. Viewers verify transfer shape and SHA-256 before completing a save or preview.

## Implemented features

### Desktop

- Electron desktop UI with Files, Photos, Videos and Settings views, theme controls, drive selection, room creation/join and remote-drive browsing.
- Mounted/removable drive discovery, using a Python scanner on Windows with native fallback logic; basic capacity/usage and file classification.
- Local directory scanning with depth/item bounds and filtering; protected `portable-file://` access and preview checks.
- WebRTC signaling, peer management, room-key authentication, encrypted chunk transfer, metadata/hash calculation, progress and cancellation.
- Host IPC path containment using canonical filesystem paths and exact shared-root checks.
- Viewer disk-backed download sink using temporary files, expected-size/hash checks and finalization into Downloads.

### Mobile viewer

- Responsive viewer UI with Connect, Files, Photos, Videos and Settings; configurable signaling URL and room-code entry.
- WebRTC signaling and encrypted browsing/downloads with authentication, sequence/size/hash checks, progress, cancellation and timeout handling.
- Streaming download sink uses File System Access API where available, with OPFS staging fallback. In-memory preview/fallback downloads have a configurable 16–512 MB limit (64 MB default); browser storage quotas and support vary.

### Worker

- Health, room creation, WebSocket signaling and optional TURN-credential endpoints.
- HMAC-signed, expiring tickets bind room ID and a commitment to the room key; room and TURN access require valid tickets and roles.
- Durable Object assigns host/viewer roles, caps sockets at five, routes signaling, and closes the room when its host disconnects.
- Worker Node tests cover ticket issuance/validation and room access cases. No KV/R2/D1 file storage is configured.

## Security and integrity work in this upgrade

- Room signaling and TURN credential endpoints now reject missing, invalid, expired or mismatched tickets. `ROOM_SECRET` is required; the Worker fails closed without it.
- Host authenticates viewers on the data channel before exposing drives or servicing file requests. Host drive metadata is sent P2P after authentication instead of through Worker signaling.
- File transfer validates chunk ordering/count/byte size and SHA-256; desktop save finalization also checks configured expected metadata.
- Canonical realpath checks confine local file access and P2P operations to mounted storage and the selected share root, including symlink escape prevention.
- Electron renderer preferences disable Node integration, enable context isolation and sandboxing.

## Status and limits

This is an MVP/active prototype. The core architecture and source features are substantially implemented, but actual end-to-end operation is not yet proven by these checks. Local package builds and Worker unit tests can validate compilation and ticket logic; they do not prove live desktop/mobile connectivity or deployment behavior.

Known remaining work/risk:

- `/create-room` needs Cloudflare edge rate limiting before public deployment.
- `ROOM_SECRET`, optional TURN credentials, Worker deployment, and client signaling URLs must be configured for real use. No deployed or cross-network TURN session has been verified.
- No live desktop-to-mobile or desktop-to-desktop session was tested in this review; mobile browser streaming APIs and OPFS quota behavior vary.
- Multi-viewer tree forwarding, re-parenting and recovery described in the older design notes are not implemented; host connects directly to viewers and is limited by the room socket cap.
- Cross-platform packaged builds, scanner behavior, malformed-frame fuzzing, concurrency and denial-of-service behavior need additional validation.

## Verification performed for this upgrade

- Worker: `npm test` (Node built-in runner), six tests passed.
- Worker: `npx wrangler deploy --dry-run` completed successfully (Wrangler warns that the installed v3 line is out of date).
- Desktop: `npm run build` passed, including Node/renderer TypeScript checks and Electron Vite production bundles.
- Mobile: `npm run build` passed; Vite warns that the minified JavaScript bundle exceeds 500 kB.
- No deployed Worker, live P2P session, TURN relay, or cross-device transfer was exercised.

## Development commands

- Desktop: `cd portable-cloud`; `npm run dev`; `npm run build` (typechecks and bundles).
- Mobile: `cd mobile-view`; `npm run dev`; `npm run build`.
- Worker: `cd worker`; `npm test`; `npm run dev`; `npm run deploy` after Cloudflare configuration.

Python is optional where native drive scanner fallback works. Live online use requires a deployed/configured Worker and appropriate secrets.

## Key implementation files

- Desktop networking: `portable-cloud/src/renderer/src/p2p/` (`P2PContext.tsx`, `signaling.ts`, `browse-protocol.ts`, `crypto.ts`, `room-code.ts`).
- Desktop file boundary: `portable-cloud/src/main/` (`index.ts`, `host-service.ts`, `viewer-sink.ts`) and `portable-cloud/src/preload/`.
- Mobile networking: `mobile-view/src/p2p/` and `mobile-view/src/context/P2PContext.tsx`.
- Worker: `worker/src/index.js`, `worker/src/room.js`, `worker/src/index.test.js`, `worker/wrangler.toml`.
