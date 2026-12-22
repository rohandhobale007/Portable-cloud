import { contextBridge, ipcRenderer } from 'electron'

// Custom APIs for renderer
const api = {}
const electron = {
  minimizeWindow: (): void => ipcRenderer.send('window-minimize'),
  toggleMaximizeWindow: (): void => ipcRenderer.send('window-maximize'),
  closeWindow: (): void => ipcRenderer.send('window-close')
}
const deviceApi = {
  scanDevices: (): Promise<unknown[]> => ipcRenderer.invoke('devices:scan'),
  checkMounts: (): Promise<{ changed: boolean }> => ipcRenderer.invoke('devices:check-mounted'),
  scanFiles: (rootPath: string): Promise<unknown[]> => ipcRenderer.invoke('devices:files', rootPath),
  startProgressiveScan: (rootPath: string): Promise<number> => ipcRenderer.invoke('devices:files-start', rootPath),
  cancelProgressiveScan: (scanId: number): Promise<void> => ipcRenderer.invoke('devices:files-cancel', scanId),
  onProgressiveScan: (handler: (payload: { scanId: number; parentPath: string; items: unknown[]; done?: boolean; error?: string }) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: { scanId: number; parentPath: string; items: unknown[]; done?: boolean; error?: string }) => handler(payload)
    ipcRenderer.on('devices:files-progress', listener)
    return () => ipcRenderer.removeListener('devices:files-progress', listener)
  },
  saveLocalCopy: (path: string): Promise<boolean> => ipcRenderer.invoke('files:save-copy', path),
  previewText: (path: string): Promise<string> => ipcRenderer.invoke('files:preview-text', path),
  readWord: (path: string): Promise<string> => ipcRenderer.invoke('files:read-word', path),
  addStorageFolder: (): Promise<{ added: boolean; path?: string; devices: unknown[] }> =>
    ipcRenderer.invoke('storage:add-folder'),
  removeStorageFolder: (rootPath: string): Promise<unknown[]> =>
    ipcRenderer.invoke('storage:remove-folder', rootPath),
  getLanIps: (): Promise<string[]> => ipcRenderer.invoke('system:get-lan-ips'),
  probeVideo: (path: string): Promise<any> => ipcRenderer.invoke('files:video-probe', path),
  probeAudio: (path: string): Promise<any> => ipcRenderer.invoke('files:audio-probe', path),
  getVideoThumbnail: (path: string): Promise<{ mimeType: string; dataBase64: string; cached: boolean } | null> =>
    ipcRenderer.invoke('files:video-thumbnail', path),
  getVideoPreview: (path: string): Promise<{ ffmpegAvailable: boolean; ready: boolean; previewUrl?: string; previewSize?: number; cached?: boolean; error?: string }> =>
    ipcRenderer.invoke('files:video-preview', path),
  getPhotoThumbnail: (path: string, size?: 'sm' | 'md'): Promise<{ mimeType: string; dataBase64: string; cached: boolean } | null> =>
    ipcRenderer.invoke('files:photo-thumbnail', path, size),
  mkdirLocal: (parentDir: string, folderName: string): Promise<{ path: string; name: string }> =>
    ipcRenderer.invoke('files:mkdir', parentDir, folderName),
  renameLocal: (targetPath: string, newName: string): Promise<{ path: string; name: string }> =>
    ipcRenderer.invoke('files:rename', targetPath, newName),
  deleteLocal: (targetPaths: string[]): Promise<{ deletedCount: number }> =>
    ipcRenderer.invoke('files:delete', targetPaths),
  copyOrMoveLocal: (targetPaths: string[], destDir: string, mode: 'copy' | 'move'): Promise<{ processedCount: number }> =>
    ipcRenderer.invoke('files:copy-or-move', targetPaths, destDir, mode),
  pickFolder: (title?: string): Promise<string | null> => ipcRenderer.invoke('dialog:pick-folder', title)
}

const nasApi = {
  getSystemMetrics: (): Promise<any> => ipcRenderer.invoke('system:metrics'),
  loadStorageSnapshots: (): Promise<any[]> => ipcRenderer.invoke('analytics:snapshots-load'),
  recordStorageSnapshot: (snapshot: any): Promise<any[]> => ipcRenderer.invoke('analytics:snapshots-record', snapshot),
  findDuplicates: (rootPath: string): Promise<any> => ipcRenderer.invoke('analytics:find-duplicates', rootPath),
  cancelDuplicates: (): Promise<void> => ipcRenderer.invoke('analytics:cancel-duplicates'),
  onDuplicateProgress: (handler: (p: { pct: number; checkedFiles: number; totalCandidates: number }) => void): (() => void) => {
    const listener = (_evt: Electron.IpcRendererEvent, p: { pct: number; checkedFiles: number; totalCandidates: number }) => handler(p)
    ipcRenderer.on('analytics:duplicates-progress', listener)
    return () => ipcRenderer.removeListener('analytics:duplicates-progress', listener)
  },
  backupHealth: () => ipcRenderer.invoke('backup:health'),
  listBackups: (): Promise<any> => ipcRenderer.invoke('backup:list'),
  createBackupJob: (input: any): Promise<any> => ipcRenderer.invoke('backup:create', input),
  deleteBackupJob: (jobId: string): Promise<void> => ipcRenderer.invoke('backup:delete', jobId),
  runBackupJob: (jobId: string): Promise<any> => ipcRenderer.invoke('backup:run', jobId),
  cancelBackupJob: (jobId: string): Promise<void> => ipcRenderer.invoke('backup:cancel', jobId),
  listBackupFiles: (backupDir: string): Promise<any[]> => ipcRenderer.invoke('backup:list-files', backupDir),
  restoreBackupFiles: (params: any): Promise<any> => ipcRenderer.invoke('backup:restore', params),
  onBackupProgress: (handler: (p: any) => void): (() => void) => {
    const listener = (_evt: Electron.IpcRendererEvent, p: any) => handler(p)
    ipcRenderer.on('backup:progress', listener)
    return () => ipcRenderer.removeListener('backup:progress', listener)
  }
}

const p2pApi = {
  hostListDirectory: (dirPath: string, allowedRoot?: string): Promise<any[]> => ipcRenderer.invoke('host:list-directory', dirPath, allowedRoot),
  hostReadChunk: (filePath: string, offset: number, length: number, allowedRoot?: string, usePreview?: boolean): Promise<{ dataBase64: string; bytesRead: number }> =>
    ipcRenderer.invoke('host:read-chunk', filePath, offset, length, allowedRoot, usePreview),
  hostFileMeta: (filePath: string, allowedRoot?: string, offset?: number, length?: number, usePreview?: boolean): Promise<{ size: number; totalSize: number; offset: number; modified: string; name: string; sha256: string }> =>
    ipcRenderer.invoke('host:file-meta', filePath, allowedRoot, offset, length, usePreview),
  hostVideoProbe: (filePath: string, allowedRoot?: string): Promise<{ ffprobeAvailable: boolean; container?: string; videoCodec?: string; videoProfile?: string; audioCodec?: string; pixFmt?: string; durationSec?: number; width?: number; height?: number; error?: string }> =>
    ipcRenderer.invoke('host:video-probe', filePath, allowedRoot),
  hostVideoThumbnail: (filePath: string, allowedRoot?: string): Promise<{ mimeType: 'image/jpeg'; dataBase64: string; cached: boolean } | null> =>
    ipcRenderer.invoke('host:video-thumbnail', filePath, allowedRoot),
  hostVideoPreview: (filePath: string, allowedRoot?: string): Promise<{ ffmpegAvailable: boolean; ready: boolean; previewSize?: number; mimeType?: 'video/mp4'; cached?: boolean; error?: string }> =>
    ipcRenderer.invoke('host:video-preview', filePath, allowedRoot),
  hostPhotoThumbnail: (filePath: string, allowedRoot?: string, size?: 'sm' | 'md'): Promise<{ mimeType: 'image/jpeg'; dataBase64: string; cached: boolean } | null> =>
    ipcRenderer.invoke('host:photo-thumbnail', filePath, allowedRoot, size),
  openStreamProxyUrl: (mimeType: string, totalSize: number, fileName: string): Promise<{ streamId: string; url: string }> =>
    ipcRenderer.invoke('p2p:open-stream-proxy', mimeType, totalSize, fileName),
  closeStreamProxy: (streamId: string): Promise<void> =>
    ipcRenderer.invoke('p2p:close-stream-proxy', streamId),
  onStreamRangeRequest: (
    handler: (req: { reqId: string; streamId: string; start: number; end: number }) => void
  ): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, req: { reqId: string; streamId: string; start: number; end: number }) =>
      handler(req)
    ipcRenderer.on('p2p:stream-range-request', listener)
    return () => ipcRenderer.removeListener('p2p:stream-range-request', listener)
  },
  sendStreamRangeResponse: (reqId: string, payload: { dataBase64?: string; error?: string }): void => {
    ipcRenderer.send('p2p:stream-range-response', reqId, payload)
  },
  viewerInitSave: (transferId: string, fileName: string, totalBytes: number, sha256?: string): Promise<{ savePath: string }> =>
    ipcRenderer.invoke('viewer:init-save', transferId, fileName, totalBytes, sha256),
  viewerWriteChunk: (transferId: string, chunkBase64: string): Promise<{ bytesWritten: number }> =>
    ipcRenderer.invoke('viewer:write-chunk', transferId, chunkBase64),
  viewerConfigureSave: (transferId: string, totalBytes: number, sha256: string): Promise<void> =>
    ipcRenderer.invoke('viewer:configure-save', transferId, totalBytes, sha256),
  viewerFinalizeSave: (transferId: string): Promise<{ finalPath: string; verified: boolean }> =>
    ipcRenderer.invoke('viewer:finalize-save', transferId),
  viewerCancelSave: (transferId: string): Promise<void> =>
    ipcRenderer.invoke('viewer:cancel-save', transferId),
  viewerOpenDownloaded: (filePath: string): Promise<void> =>
    ipcRenderer.invoke('viewer:open-downloaded', filePath)
}

// Use `contextBridge` APIs to expose Electron APIs to
// renderer only if context isolation is enabled, otherwise
// just add to the DOM global.
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electron)
    contextBridge.exposeInMainWorld('api', api)
    contextBridge.exposeInMainWorld('deviceApi', deviceApi)
    contextBridge.exposeInMainWorld('p2pApi', p2pApi)
    contextBridge.exposeInMainWorld('nasApi', nasApi)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electron
  // @ts-ignore (define in dts)
  window.api = api
  // @ts-ignore (define in dts)
  window.deviceApi = deviceApi
  // @ts-ignore (define in dts)
  window.p2pApi = p2pApi
  // @ts-ignore (define in dts)
  window.nasApi = nasApi
}
