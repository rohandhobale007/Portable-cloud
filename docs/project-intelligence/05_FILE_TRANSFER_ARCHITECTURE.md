# 05 — Complete File Transfer Architecture

## 1. End-to-End File Transfer Data Flow

Files are **never** uploaded to Cloudflare or Vercel. Every byte travels from the host's mounted drive through Electron IPC, gets encrypted chunk-by-chunk with AES-256-GCM, and flows over `RTCDataChannel` directly to the viewer's verified download sink.

```mermaid
sequenceDiagram
    participant UI as Viewer UI (mobile-view / User role)
    participant BP_V as Viewer BrowseProtocol
    participant DC as RTCDataChannel ("browse")
    participant BP_H as Host BrowseProtocol
    participant IPC as Electron Main (host-service.ts)
    participant USB as Physical USB Drive

    UI->>BP_V: downloadFile / getFileBlob / getFileRange
    BP_V->>DC: { t: "file-get", reqId, deviceId, path, offset?, length? }
    DC->>BP_H: JSON control frame
    BP_H->>IPC: hostGetFileMeta(path) (validateSafePath + SHA-256 for full download)
    IPC->>USB: stat() + streaming SHA-256 read
    USB-->>IPC: size, modified, sha256
    BP_H-->>DC: { t: "file-preparing", reqId } (4s keepalive if hashing large file)
    BP_H->>DC: { t: "file-start", reqId, size, totalChunks, chunkSize: 16384, noncePrefix, sha256 }

    loop seq = 0 .. totalChunks - 1
        BP_H->>IPC: hostReadFileChunk(path, offset, 16384)
        IPC->>USB: pread 16 KiB slice
        USB-->>BP_H: plaintext bytes
        BP_H->>BP_H: AES-256-GCM encrypt (IV=noncePrefix|reqId|seq, AAD=seq)
        BP_H->>DC: sendWithBackpressure(binaryFrame: [reqId][seq][ciphertext+tag])
        Note over DC: Pause if bufferedAmount > 2 MiB until bufferedamountlow (512 KiB)
        DC-->>BP_V: ArrayBuffer binary frame
        BP_V->>BP_V: Decrypt + verify strict seq === nextSeq + update IncrementalSha256
        BP_V->>UI: Write to sink (Desktop temp / FSA / OPFS / Blob) + update progress
    end

    BP_H->>DC: { t: "file-end", reqId, sha256 }
    BP_V->>BP_V: Verify nextSeq === totalChunks && receivedBytes === size && digestHex === sha256
    BP_V-->>UI: Finalize file (rename to Downloads / trigger download) or abort & unlink on mismatch
```

---

## 2. Protocol & Framing Details (`browse-protocol.ts`)

- **Constants:**
  - `CHUNK_SIZE = 16384` (16 KiB plaintext per chunk).
  - `TRANSFER_TIMEOUT_MS = 30000` (30s inactivity timeout; refreshed by `file-preparing` every 4s during pre-transfer SHA-256 hashing and by each received chunk).
  - `LS_TIMEOUT_MS = 20000` (20s timeout for directory listings; large listings split into `ls-res-part` chunks within `safeLimit` up to `MAX_LS_PARTS = 4096` / `24 MiB`).
- **Binary Chunk Layout:**
  - Bytes `0..3`: `reqId` (uint32 big-endian)
  - Bytes `4..7`: `seq` (uint32 big-endian, must match `incoming.nextSeq` strictly)
  - Bytes `8..N`: AES-256-GCM ciphertext + 16-byte authentication tag.
- **Backpressure (`peers.ts`: `sendWithBackpressure`):**
  - `dc.bufferedAmountLowThreshold = 524288` (512 KiB).
  - Before sending a frame, loops while `dc.bufferedAmount > 2097152` (2 MiB), awaiting `'bufferedamountlow'` (with `15000 ms` timeout and `'close'`/`'error'` abort).
  - Validates JSON control frames against `pc.sctp.maxMessageSize` (default `65536` bytes).
- **Cancellation & Disconnect Cleanup:**
  - Viewer sends `{ t: 'file-cancel', reqId }` and aborts its local sink/temp file.
  - Host checks `ActiveHostTransfer.cancelled` before each chunk loop iteration and cleans up on `onDataChannelClose`.

---

## 3. Viewer Download Sinks & Memory Management

### Desktop Viewer (`portable-cloud/src/main/viewer-sink.ts`)
1. `viewer:init-save` sanitizes `fileName`, verifies destination inside `app.getPath('downloads')`, opens a `WriteStream` to `temp/pcloud_<uuid>_<safeName>`, and initializes Node `crypto.createHash('sha256')`.
2. `viewer:configure-save` locks `totalExpectedBytes` and `sha256Expected` before chunks arrive.
3. `viewer:write-chunk` enforces `configured === true`, byte ceiling, stream `drain` backpressure, and updates SHA-256.
4. `viewer:finalize-save` closes the stream, verifies exact byte count + SHA-256, and moves temp → `Downloads` (`rename` with `EXDEV` `copyFile` + `rename` fallback). Failure/cancel unlinks the temp file.

### Mobile / Browser Viewer (`mobile-view/src/p2p/disk-sink.ts` & `browse-protocol.ts`)
1. **File System Access API (`tryCreatePickerSink`):** On HTTPS Chromium desktop/Android browsers supporting `window.showSaveFilePicker()`, streams decrypted chunks directly to disk (`FileSystemWritableFileStream`).
2. **OPFS Staging Fallback (`tryCreateOpfsSink`):** On HTTPS browsers without `showSaveFilePicker()` (e.g., iOS Safari / Firefox), checks `navigator.storage.estimate()` quota and writes chunks to an Origin Private File System temp file (`pcloud_tmp_*`), then triggers browser download via `handle.getFile()` and deletes the temp file 15s later.
3. **Bounded In-Memory Blob Fallback:** On plain HTTP origins (where `isSecureContext === false`) or browsers without OPFS, chunks collect in memory up to `getMobileMemoryLimitBytes()` (`DEFAULT_MOBILE_MEMORY_LIMIT_MB = 64` MB, configurable `16–512` MB in Settings). Files exceeding that limit are rejected cleanly in `file-start` with guidance to use HTTPS or a supported browser.
