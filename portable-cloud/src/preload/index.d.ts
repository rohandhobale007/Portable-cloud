declare global {
  interface Window {
    electron: {
      minimizeWindow: () => void
      toggleMaximizeWindow: () => void
      closeWindow: () => void
    }
    api: unknown
    deviceApi: {
      scanDevices: () => Promise<{
        id: string; name: string; type: 'usb' | 'ssd' | 'hdd'; status: 'online' | 'offline'; capacity: string; used: string; freeCapacity?: string; usedPercent: number; rootPath: string; serial?: string; filesystem?: string; lastScannedAt?: string; removable: boolean; customFolder?: boolean; health?: string;
        files: import('../renderer/src/data/FileItem').FileItem[]
      }[]>
      checkMounts?: () => Promise<{ changed: boolean }>
      scanFiles: (rootPath: string) => Promise<import('../renderer/src/data/FileItem').FileItem[]>
      startProgressiveScan?: (rootPath: string) => Promise<number>
      cancelProgressiveScan?: (scanId: number) => Promise<void>
      onProgressiveScan?: (handler: (payload: { scanId: number; parentPath: string; items: import('../renderer/src/data/FileItem').FileItem[]; done?: boolean; error?: string }) => void) => () => void
      saveLocalCopy: (path: string) => Promise<boolean>
      previewText: (path: string) => Promise<string>
      readWord: (path: string) => Promise<string>
      addStorageFolder: () => Promise<{ added: boolean; path?: string; devices: unknown[] }>
      removeStorageFolder: (rootPath: string) => Promise<unknown[]>
      getLanIps?: () => Promise<string[]>
      probeVideo?: (path: string) => Promise<{
        ffprobeAvailable: boolean; container?: string; videoCodec?: string; videoProfile?: string; audioCodec?: string; durationSec?: number; width?: number; height?: number; fps?: number; error?: string
      } | null>
      probeAudio?: (path: string) => Promise<{
        ffprobeAvailable: boolean; title?: string; artist?: string; album?: string; durationSec?: number; codec?: string; bitrateBps?: number; error?: string
      } | null>
      getVideoThumbnail?: (path: string) => Promise<{ mimeType: string; dataBase64: string; cached: boolean } | null>
      getVideoPreview?: (path: string) => Promise<{ ffmpegAvailable: boolean; ready: boolean; previewUrl?: string; previewSize?: number; cached?: boolean; error?: string }>
      getPhotoThumbnail?: (path: string, size?: 'sm' | 'md') => Promise<{ mimeType: string; dataBase64: string; cached: boolean } | null>
      mkdirLocal?: (parentDir: string, folderName: string) => Promise<{ path: string; name: string }>
      renameLocal?: (targetPath: string, newName: string) => Promise<{ path: string; name: string }>
      deleteLocal?: (targetPaths: string[]) => Promise<{ deletedCount: number }>
      copyOrMoveLocal?: (targetPaths: string[], destDir: string, mode: 'copy' | 'move') => Promise<{ processedCount: number }>
      pickFolder?: (title?: string) => Promise<string | null>
    }
    nasApi?: {
      getSystemMetrics: () => Promise<{
        cpuPercent: number | null; memoryUsedBytes: number; memoryTotalBytes: number; memoryPercent: number;
        appRssBytes: number; appHeapUsedBytes: number; uptimeSec: number; activeMediaJobs: number;
        diskReadBps: number | null; diskWriteBps: number | null; ffprobeAvailable: boolean
      }>
      loadStorageSnapshots: () => Promise<Array<{ ts: string; driveId: string; driveName: string; usedPercent: number; totalBytes: number; usedBytes: number; freeBytes: number }>>
      recordStorageSnapshot: (snapshot: { driveId: string; driveName: string; usedPercent: number; totalBytes: number; usedBytes: number; freeBytes: number }) => Promise<any[]>
      findDuplicates: (rootPath: string) => Promise<{ groups: Array<{ sha256: string; size: number; wastedBytes: number; files: Array<{ path: string; relativePath: string; name: string; modified: string }> }>; cancelled: boolean; totalFilesScanned: number }>
      cancelDuplicates: () => Promise<void>
      onDuplicateProgress: (handler: (p: { pct: number; checkedFiles: number; totalCandidates: number }) => void) => () => void
      backupHealth: () => Promise<Array<{name: string; available: boolean; failed: boolean}>>
      listBackups: () => Promise<{ jobs: any[]; history: any[] }>
      createBackupJob: (input: { name: string; sourceDir: string; destDir: string; schedule: 'manual' | 'hourly' | 'daily'; includePatterns?: string[]; excludePatterns?: string[] }) => Promise<any>
      deleteBackupJob: (jobId: string) => Promise<void>
      runBackupJob: (jobId: string) => Promise<any>
      cancelBackupJob: (jobId: string) => Promise<void>
      listBackupFiles: (backupDir: string) => Promise<Array<{ relPath: string; size: number; modified: string }>>
      restoreBackupFiles: (params: { backupDir: string; relPaths: string[]; restoreDestDir: string; overwriteExisting: boolean }) => Promise<{ restored: number; conflicts: string[]; errors: string[] }>
      onBackupProgress: (handler: (p: { jobId: string; phase: string; currentFile?: string; filesProcessed: number; totalFiles: number; bytesCopied: number }) => void) => () => void
    }
    p2pApi: {
      hostListDirectory: (dirPath: string, allowedRoot?: string) => Promise<import('../renderer/src/data/FileItem').FileItem[]>
      hostReadChunk: (filePath: string, offset: number, length: number, allowedRoot?: string, usePreview?: boolean) => Promise<{ dataBase64: string; bytesRead: number }>
      hostFileMeta: (filePath: string, allowedRoot?: string, offset?: number, length?: number, usePreview?: boolean) => Promise<{ size: number; totalSize: number; offset: number; modified: string; name: string; sha256: string }>
      hostVideoProbe?: (filePath: string, allowedRoot?: string) => Promise<{
        ffprobeAvailable: boolean; container?: string; videoCodec?: string; videoProfile?: string; audioCodec?: string; pixFmt?: string; durationSec?: number; width?: number; height?: number; error?: string
      }>
      hostVideoThumbnail?: (filePath: string, allowedRoot?: string) => Promise<{ mimeType: 'image/jpeg'; dataBase64: string; cached: boolean } | null>
      hostVideoPreview?: (filePath: string, allowedRoot?: string) => Promise<{ ffmpegAvailable: boolean; ready: boolean; previewSize?: number; mimeType?: 'video/mp4'; cached?: boolean; error?: string }>
      hostPhotoThumbnail?: (filePath: string, allowedRoot?: string, size?: 'sm' | 'md') => Promise<{ mimeType: 'image/jpeg'; dataBase64: string; cached: boolean } | null>
      openStreamProxyUrl?: (mimeType: string, totalSize: number, fileName: string) => Promise<{ streamId: string; url: string }>
      closeStreamProxy?: (streamId: string) => Promise<void>
      onStreamRangeRequest?: (handler: (req: { reqId: string; streamId: string; start: number; end: number }) => void) => () => void
      sendStreamRangeResponse?: (reqId: string, payload: { dataBase64?: string; error?: string }) => void
      viewerInitSave: (transferId: string, fileName: string, totalBytes: number, sha256?: string) => Promise<{ savePath: string }>
      viewerWriteChunk: (transferId: string, chunkBase64: string) => Promise<{ bytesWritten: number }>
      viewerConfigureSave: (transferId: string, totalBytes: number, sha256: string) => Promise<void>
      viewerFinalizeSave: (transferId: string) => Promise<{ finalPath: string; verified: boolean }>
      viewerCancelSave: (transferId: string) => Promise<void>
      viewerOpenDownloaded: (filePath: string) => Promise<void>
    }
  }
}

export {}
