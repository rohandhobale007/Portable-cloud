export interface MobileDownloadSink {
  readonly mode: 'fsa' | 'opfs'
  configure(expectedSizeBytes: number): Promise<void>
  write(chunk: Uint8Array): Promise<void>
  commit(fileName: string): Promise<void>
  abort(): Promise<void>
}

interface WritableFileStreamLike {
  write(data: Uint8Array | ArrayBuffer): Promise<void>
  close(): Promise<void>
  abort(reason?: unknown): Promise<void>
}

interface FileHandleLike {
  createWritable?: () => Promise<WritableFileStreamLike>
  getFile?: () => Promise<File>
}

interface OpfsDirLike {
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandleLike>
  removeEntry(name: string): Promise<void>
  keys?: () => AsyncIterable<string>
}

const OPFS_TEMP_PREFIX = 'pcloud_tmp_'

function triggerBrowserDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  anchor.style.display = 'none'
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  window.setTimeout(() => URL.revokeObjectURL(url), 10000)
}

export function supportsSaveFilePicker(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    typeof (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker === 'function'
  )
}

export async function cleanupStaleOpfsTempFiles(): Promise<void> {
  try {
    const storage = navigator.storage as unknown as { getDirectory?: () => Promise<OpfsDirLike> } | undefined
    if (!storage?.getDirectory || !window.isSecureContext) return
    const root = await storage.getDirectory()
    if (typeof root.keys !== 'function') return
    for await (const name of root.keys()) {
      if (name.startsWith(OPFS_TEMP_PREFIX)) {
        await root.removeEntry(name).catch(() => {})
      }
    }
  } catch {
    // OPFS unavailable or restricted
  }
}

export async function tryCreatePickerSink(suggestedName: string): Promise<MobileDownloadSink | 'cancelled' | null> {
  if (!supportsSaveFilePicker()) return null
  const picker = (window as unknown as {
    showSaveFilePicker: (options?: { suggestedName?: string }) => Promise<FileHandleLike>
  }).showSaveFilePicker

  let handle: FileHandleLike
  try {
    handle = await picker({ suggestedName })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return 'cancelled'
    }
    return null
  }

  if (typeof handle.createWritable !== 'function') return null
  const writable = await handle.createWritable()
  let closed = false

  return {
    mode: 'fsa',
    async configure() {
      // OS picker already targets user disk
    },
    async write(chunk: Uint8Array) {
      const copy = new Uint8Array(chunk.byteLength)
      copy.set(chunk)
      await writable.write(copy)
    },
    async commit() {
      if (closed) return
      closed = true
      await writable.close()
    },
    async abort() {
      if (closed) return
      closed = true
      await writable.abort().catch(() => {})
    }
  }
}

export async function tryCreateOpfsSink(): Promise<MobileDownloadSink | null> {
  if (typeof window === 'undefined' || !window.isSecureContext) return null
  const storage = navigator.storage as unknown as {
    getDirectory?: () => Promise<OpfsDirLike>
    estimate?: () => Promise<{ quota?: number; usage?: number }>
  } | undefined
  if (!storage?.getDirectory) return null

  let root: OpfsDirLike
  try {
    root = await storage.getDirectory()
  } catch {
    return null
  }

  const tempName = `${OPFS_TEMP_PREFIX}${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
  let handle: FileHandleLike
  try {
    handle = await root.getFileHandle(tempName, { create: true })
    if (typeof handle.createWritable !== 'function' || typeof handle.getFile !== 'function') {
      await root.removeEntry(tempName).catch(() => {})
      return null
    }
  } catch {
    return null
  }

  let writable: WritableFileStreamLike
  try {
    writable = await handle.createWritable()
  } catch {
    await root.removeEntry(tempName).catch(() => {})
    return null
  }

  let settled = false
  return {
    mode: 'opfs',
    async configure(expectedSizeBytes: number) {
      if (typeof storage.estimate === 'function') {
        try {
          const est = await storage.estimate()
          if (typeof est.quota === 'number' && typeof est.usage === 'number') {
            const available = Math.max(0, est.quota - est.usage)
            if (expectedSizeBytes > available) {
              throw new Error(
                `Insufficient browser storage quota for this file (${Math.ceil(expectedSizeBytes / (1024 * 1024))} MB needed, ${Math.floor(available / (1024 * 1024))} MB available).`
              )
            }
          }
        } catch (err) {
          if (err instanceof Error && err.message.includes('storage quota')) {
            throw err
          }
        }
      }
    },
    async write(chunk: Uint8Array) {
      const copy = new Uint8Array(chunk.byteLength)
      copy.set(chunk)
      await writable.write(copy)
    },
    async commit(fileName: string) {
      if (settled) return
      settled = true
      await writable.close()
      const file = await handle.getFile!()
      triggerBrowserDownload(file, fileName)
      window.setTimeout(() => {
        void root.removeEntry(tempName).catch(() => {})
      }, 15000)
    },
    async abort() {
      if (settled) return
      settled = true
      await writable.abort().catch(() => {})
      await root.removeEntry(tempName).catch(() => {})
    }
  }
}
