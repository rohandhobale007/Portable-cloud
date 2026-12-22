# 13 — Product Vision & Future Roadmap

## Existing Capabilities vs. Unimplemented Ideas

- **What Exists Today (Verified):**
  - Two-role Electron Windows app (**Hoster** & **User**) + Vercel-hosted responsive browser viewer (`mobile-view`) + Cloudflare Worker/DO signaling (`worker`).
  - Zero-storage signaling, role-bound HMAC-SHA256 room auth, X25519 + AES-256-GCM E2E encryption, SHA-256 integrity verification, free STUN direct P2P, FFmpeg/FFprobe photo & video preview pipeline, and progressive directory indexing.
- **Historical Ideas Not Implemented (Do Not Treat as Existing):**
  - 1-to-4 cut-through chunk forwarding tree (`guidelines.md`).
  - Full NAS operating-system suite (`BackupCenter`, `SystemMonitor`, `AppsPage`, `NetworkCenter`) — deprecated from active two-role UI.

---

## Recommended Engineering Roadmap

### Short-Term (Stability & Polish)
1. **Optional Free/Self-Hosted TURN Provider:** Add coturn or Cloudflare Realtime TURN credentials (`TURN_KEY_ID` + `TURN_API_TOKEN`) when available so symmetric-NAT and strict 4G/5G connections succeed reliably without code changes.
2. **Progressive Fragmented-MP4 / HLS Streaming for Unsupported Codecs:** Stream `libx264` transcode output incrementally instead of waiting for full `.preview.mp4` completion on multi-gigabyte HEVC/ProRes videos.
3. **Desktop Remote `.docx` Parity & Cleanup:** Port `jszip` remote `.docx` preview to desktop User mode, fix `[BrowseProtocol] [object Object]` log formatting, and archive/remove the 6 unreferenced legacy NAS page files if no longer needed.

### Medium-Term (Product & Cross-Platform)
4. **Pure-JS QR Decoder Fallback:** Bundle a lightweight JS QR decoder fallback in `QrScannerModal.tsx` for iOS Safari / Firefox browsers lacking `BarcodeDetector`.
5. **Cloudflare Edge Rate Limiting & Signed Installer:** Add Cloudflare WAF/Rate-Limiting rules in front of `/create-room` and `/resolve-code`, and code-sign the Windows NSIS installer (`PortableCloud-1.0.0-setup.exe`).
6. **macOS / Linux Packaging Verification:** Test `electron-builder --mac` and `--linux` builds and bundle FFmpeg/FFprobe for non-Windows targets in `package-media.cjs`.
