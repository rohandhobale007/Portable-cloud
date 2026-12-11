# Portable Cloud — Testing & Verification Guide

## 1. Automated Verification Suites

### Worker Unit & Signaling Tests (`worker/`)
```powershell
cd worker
node --check src/index.js
node --check src/room.js
node --check src/directory.js
npm test
```
Covers:
- Room creation, separate `hostToken` and `viewerToken` role enforcement
- Short-code registration, persistence across DO reloads, & resolution (`PC-XXXX-XXXX`)
- Expiry, `HOST_OFFLINE`, `REVOKED` distinction and `neverExpire` / `/extend-room` transitions
- Immediate room close / revocation (`POST /close`)
- Unauthenticated & malformed signaling rejection
- Host reconnect 10-second grace window (`temporary: true` `peer-left`, viewer join allowed during grace period, conflicting concurrent active host blocked)

### Desktop TypeScript & Vite/Electron Build (`portable-cloud/`)
```powershell
cd portable-cloud
npm run typecheck
npm run build
```

### Mobile Viewer TypeScript & Vite Build (`mobile-view/`)
```powershell
cd mobile-view
npm run typecheck
npm run build
```

---

## 2. Manual End-to-End & Physical Device Test Matrix

These scenarios require real local devices and separate physical networks:

| Test Scenario | How to Verify | Expected Outcome |
|---|---|---|
| **Same Wi-Fi QR Join** | Start Wrangler + Desktop + Mobile Vite (`--host`). Click **Make Storage LIVE**, scan QR on phone. | Viewer auto-joins without typing code, displays drive files, URL fragment cleared. |
| **Short Code Join** | Open viewer on second device, enter `PC-XXXX-XXXX`. | Resolves room and negotiates X25519 + WebRTC DataChannel. |
| **USB Unplug During LIVE** | Unplug USB drive while LIVE or transferring files. | Desktop pauses within ~2s, cancels active transfers, notifies viewer. Different USB on same letter is blocked from auto-restoring. |
| **Folder & File Search + Previews** | Search across current folder & entire drive, sort, preview JPG/PNG/SVG/MP4/PDF/TXT. | PDF renders canvas pages with zoom; large videos prompt direct download cleanly. |
| **SHA-256 Integrity & Large Download** | Download 100 MB+ file on Desktop & Android/iOS browser. | Byte count + SHA-256 verified before completion; cancel leaves zero partial artifacts. |
| **Cross-Network (Wi-Fi -> Mobile 5G)** | Deploy Worker (with `TURN_KEY_ID` + `TURN_API_TOKEN`) + HTTPS viewer. Connect from phone on cellular data. | Connects via `Direct P2P` or `TURN Relayed` (visible under Settings -> Diagnostics). |
| **Never Expire & Stop Sharing** | Start session with `No Expiry`, verify timer reads `No expiry — Active until stopped`, then click **Stop Sharing**. | Rejoin fails immediately after revocation. |
