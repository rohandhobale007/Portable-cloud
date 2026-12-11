# Portable Cloud — Troubleshooting Guide

## 1. "Room authorization is not configured" (HTTP 503)
- **Cause:** `worker/` cannot read `ROOM_SECRET`.
- **Fix:** Ensure `worker/.dev.vars` exists inside `worker/` with:
  ```env
  ROOM_SECRET="<64-hex-char-or-random-secret>"
  ```
  Restart Wrangler (`cd worker && npm run dev`). For deployed Workers, run `npx wrangler secret put ROOM_SECRET`.

## 2. "Failed to fetch" when Clicking Make Storage LIVE
- **Cause:** Desktop app cannot reach the signaling Worker endpoint or port `8787` is stopped.
- **Fix:** Confirm Wrangler is running on `http://127.0.0.1:8787` (or check **Settings -> Advanced Network & Diagnostics -> Signaling Server URL**). In production builds, ensure `VITE_CLOUDFLARE_SIGNALING_URL` was set before running `npm run build`.

## 3. Phone Cannot Open QR Link (ERR_CONNECTION_REFUSED)
- **Cause:** QR points to `http://localhost:5173` instead of the host laptop's LAN IP, or `mobile-view` was started without `--host`.
- **Fix:**
  1. Start the viewer with `cd mobile-view && npm run dev` (`vite --host` binds all interfaces).
  2. Connect your phone and laptop to the same Wi-Fi (or deploy over HTTPS and set `VITE_PUBLIC_VIEWER_URL` in desktop Settings).
  3. On Windows Firewall prompts, allow Node/Electron on Private networks.

## 4. Connection Hangs or Fails on Mobile Data / Different Wi-Fi
- **Cause:** Symmetric NAT or carrier firewall blocks direct P2P UDP hole punching.
- **Fix:** Configure Cloudflare Realtime TURN secrets on the Worker (`TURN_KEY_ID` and `TURN_API_TOKEN`), verify `turnConfigured: true` on `/health`, and inspect **Settings -> Advanced Network & Diagnostics** to verify `TURN Relayed` connectivity.

## 5. Large File Preview or Download Fails on Mobile
- **Cause:** Browser storage quota reached or in-memory Blob fallback limit exceeded (e.g. HTTP LAN origin where `showSaveFilePicker` and OPFS are disabled by browser secure-context rules, or iOS Safari background suspension).
- **Fix:**
  - Keep the viewer tab in the foreground during large transfers on iOS Safari.
  - Use HTTPS for production deployments so OPFS disk staging and `showSaveFilePicker` are available.
  - Adjust **Settings -> Downloads & Browser Storage -> In-memory preview & fallback download limit** if downloading larger files over HTTP LAN.

## 6. Storage Device Disconnected Banner Appears
- **Cause:** The USB drive or folder was unplugged, renamed, or replaced with a different device carrying a different volume serial number at the same drive letter.
- **Fix:** Reconnect the original storage device and click **Rescan** in Home (or start a fresh LIVE session if switching to a new drive).
