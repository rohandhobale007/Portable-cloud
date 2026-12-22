import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  ReactNode
} from 'react'
import { FileItem } from '../data/FileItem'
import { useDevices } from './useDevices'
import { useP2P } from '../p2p/useP2P'
import { openLoopbackRangeStream } from '../p2p/range-stream'

export interface IndexedEntry {
  id: string
  deviceId: string
  deviceName: string
  relativePath: string
  parentDir: string
  name: string
  extension: string
  type: FileItem['type']
  sizeBytes: number
  modifiedMs: number
  file: FileItem
}

export interface StorageBreakdown {
  totalBytes: number
  totalFiles: number
  totalFolders: number
  byType: Record<'image' | 'video' | 'audio' | 'document' | 'archive' | 'code' | 'other', { bytes: number; count: number }>
  largestFiles: IndexedEntry[]
  largestFolders: Array<{ relativePath: string; name: string; bytes: number; fileCount: number }>
}

export interface PhotoAlbum {
  id: string
  name: string
  createdAt: number
  photoPaths: string[]
}

export interface NasNotification {
  id: string
  ts: number
  level: 'info' | 'success' | 'warning' | 'error'
  title: string
  read: boolean
}

export interface NasAppIntegration {
  id: 'media-library' | 'thumbnail-service' | 'search-indexer' | 'backup-engine' | 'system-monitor' | 'p2p-relay'
  name: string
  description: string
  enabled: boolean
  category: 'Media' | 'Storage' | 'System' | 'Networking'
}

export type RepeatMode = 'off' | 'all' | 'one'

export interface NasContextType {
  indexEntries: IndexedEntry[]
  indexUpdatedAt: number | null
  searchIndex: (query: string, typeFilter?: FileItem['type'] | 'all') => IndexedEntry[]
  recentSearches: string[]
  recordSearchQuery: (q: string) => void
  clearRecentSearches: () => void
  storageBreakdown: StorageBreakdown
  albums: PhotoAlbum[]
  createAlbum: (name: string) => PhotoAlbum
  renameAlbum: (id: string, name: string) => void
  deleteAlbum: (id: string) => void
  addPhotosToAlbum: (albumId: string, relativePaths: string[]) => void
  removePhotoFromAlbum: (albumId: string, relativePath: string) => void
  notifications: NasNotification[]
  unreadNotificationsCount: number
  pushNotification: (title: string, level?: NasNotification['level']) => void
  markAllNotificationsRead: () => void
  clearNotifications: () => void
  musicQueue: FileItem[]
  currentTrack: FileItem | null
  isPlayingMusic: boolean
  musicCurrentTime: number
  musicDuration: number
  musicVolume: number
  musicMuted: boolean
  musicShuffle: boolean
  musicRepeat: RepeatMode
  playTrackNow: (track: FileItem, playlist?: FileItem[]) => void
  enqueueTrack: (track: FileItem) => void
  removeFromQueue: (path: string) => void
  moveInQueue: (fromIdx: number, toIdx: number) => void
  clearMusicQueue: () => void
  toggleMusicPlayPause: () => void
  playNextTrack: () => void
  playPrevTrack: () => void
  seekMusic: (sec: number) => void
  setMusicVolume: (vol: number) => void
  toggleMusicMute: () => void
  toggleMusicShuffle: () => void
  cycleMusicRepeat: () => void
  integrations: NasAppIntegration[]
  toggleIntegration: (id: NasAppIntegration['id']) => void
  isIntegrationEnabled: (id: NasAppIntegration['id']) => boolean
  openedFileModal: FileItem | null
  setOpenedFileModal: (file: FileItem | null) => void
}

const NasContext = createContext<NasContextType | undefined>(undefined)

const ALBUMS_KEY = 'portable_cloud_photo_albums'
const SEARCHES_KEY = 'portable_cloud_recent_searches'
const INTEGRATIONS_KEY = 'portable_cloud_app_integrations'

const DEFAULT_INTEGRATIONS: NasAppIntegration[] = [
  {
    id: 'media-library',
    name: 'Media Library & Photos/Videos/Music',
    description: 'Organizes photos by timeline, extracts video/audio codecs via FFprobe, and enables direct audio streaming.',
    enabled: true,
    category: 'Media'
  },
  {
    id: 'thumbnail-service',
    name: 'Local Thumbnail Generator (FFmpeg)',
    description: 'Extracts and disk-caches bounded JPEG thumbnails for videos locally without transferring full media files.',
    enabled: true,
    category: 'Media'
  },
  {
    id: 'search-indexer',
    name: 'Incremental Drive Search Indexer',
    description: 'Maintains a drive-scoped in-memory metadata index so Ctrl+K searches respond immediately without re-walking drives.',
    enabled: true,
    category: 'Storage'
  },
  {
    id: 'backup-engine',
    name: 'Incremental Backup & Verify Service',
    description: 'Copies changed files to backup targets with post-copy SHA-256 verification and selective restore.',
    enabled: true,
    category: 'Storage'
  },
  {
    id: 'system-monitor',
    name: 'Host System & Disk Monitor',
    description: 'Polls host OS CPU utilization, RAM, Electron process RSS, and active media jobs cleanly.',
    enabled: true,
    category: 'System'
  },
  {
    id: 'p2p-relay',
    name: 'WebRTC P2P & TURN Diagnostics',
    description: 'Monitors signaling reachability, ICE candidates, Direct vs Relayed paths, and outbound encrypted throughput.',
    enabled: true,
    category: 'Networking'
  }
]

function getExt(name: string): string {
  const idx = name.lastIndexOf('.')
  return idx > 0 ? name.slice(idx + 1).toLowerCase() : ''
}

export function NasProvider({ children }: { children: ReactNode }): JSX.Element {
  const { activeDevice } = useDevices()
  const { getRemoteFileRange, getRemoteFileBlob, toasts } = useP2P()

  const [recentSearches, setRecentSearches] = useState<string[]>(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem(SEARCHES_KEY) || '[]')
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  })

  const [albums, setAlbums] = useState<PhotoAlbum[]>(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem(ALBUMS_KEY) || '[]')
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  })

  const [integrations, setIntegrations] = useState<NasAppIntegration[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(INTEGRATIONS_KEY) || '{}') as Record<string, boolean>
      return DEFAULT_INTEGRATIONS.map((item) => ({
        ...item,
        enabled: typeof saved[item.id] === 'boolean' ? saved[item.id] : item.enabled
      }))
    } catch {
      return DEFAULT_INTEGRATIONS
    }
  })

  const [notifications, setNotifications] = useState<NasNotification[]>([])
  const seenToastIdsRef = useRef<Set<string>>(new Set())
  const [openedFileModal, setOpenedFileModal] = useState<FileItem | null>(null)

  const pushNotification = useCallback((title: string, level: NasNotification['level'] = 'info') => {
    setNotifications((prev) => {
      if (prev[0] && prev[0].title === title && Date.now() - prev[0].ts < 2500) return prev
      return [
        { id: `n_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, ts: Date.now(), level, title, read: false },
        ...prev
      ].slice(0, 60)
    })
  }, [])

  useEffect(() => {
    for (const t of toasts) {
      if (!seenToastIdsRef.current.has(t.id)) {
        seenToastIdsRef.current.add(t.id)
        pushNotification(t.message, t.level)
      }
    }
  }, [toasts, pushNotification])

  const markAllNotificationsRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })))
  }, [])

  const clearNotifications = useCallback(() => {
    setNotifications([])
  }, [])

  const unreadNotificationsCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  )

  const isIntegrationEnabled = useCallback(
    (id: NasAppIntegration['id']) => integrations.find((i) => i.id === id)?.enabled ?? true,
    [integrations]
  )

  const toggleIntegration = useCallback((id: NasAppIntegration['id']) => {
    setIntegrations((prev) => {
      const next = prev.map((item) => (item.id === id ? { ...item, enabled: !item.enabled } : item))
      const map: Record<string, boolean> = {}
      for (const i of next) map[i.id] = i.enabled
      try {
        localStorage.setItem(INTEGRATIONS_KEY, JSON.stringify(map))
      } catch {
        // ignore
      }
      return next
    })
  }, [])

  // Build incremental drive index + real storage breakdown
  const indexerEnabled = isIntegrationEnabled('search-indexer')
  const indexedDriveId = activeDevice?.id
  const indexedDriveName = activeDevice?.name ?? ''
  const indexedFiles = activeDevice?.files
  const { indexEntries, storageBreakdown, indexUpdatedAt } = useMemo(() => {
    const entries: IndexedEntry[] = []
    const byType: StorageBreakdown['byType'] = {
      image: { bytes: 0, count: 0 },
      video: { bytes: 0, count: 0 },
      audio: { bytes: 0, count: 0 },
      document: { bytes: 0, count: 0 },
      archive: { bytes: 0, count: 0 },
      code: { bytes: 0, count: 0 },
      other: { bytes: 0, count: 0 }
    }
    const folderTotals = new Map<string, { relativePath: string; name: string; bytes: number; fileCount: number }>()
    let totalBytes = 0
    let totalFiles = 0
    let totalFolders = 0

    if (indexedDriveId && indexerEnabled) {
      const walk = (items: FileItem[], parents: string[]): number => {
        let dirBytes = 0
        for (const item of items) {
          const relPath = parents.length > 0 ? `/${parents.join('/')}/${item.name}` : `/${item.name}`
          const parentDir = parents.length > 0 ? `/${parents.join('/')}` : '/'
          const sizeBytes = item.type === 'folder' ? 0 : Math.max(0, Number(item.size || 0) || 0)
          const modMs = Date.parse(item.modified || '') || 0

          entries.push({
            id: `${indexedDriveId}:${relPath}`,
            deviceId: indexedDriveId,
            deviceName: indexedDriveName,
            relativePath: relPath,
            parentDir,
            name: item.name,
            extension: item.type === 'folder' ? '' : getExt(item.name),
            type: item.type,
            sizeBytes,
            modifiedMs: modMs,
            file: item
          })

          if (item.type === 'folder') {
            totalFolders += 1
            const before = totalFiles
            const subBytes = item.children ? walk(item.children, [...parents, item.name]) : 0
            dirBytes += subBytes
            folderTotals.set(relPath, {
              relativePath: relPath,
              name: item.name,
              bytes: subBytes,
              fileCount: totalFiles - before
            })
          } else {
            totalFiles += 1
            totalBytes += sizeBytes
            dirBytes += sizeBytes
            const cat = item.type in byType ? (item.type as keyof StorageBreakdown['byType']) : 'other'
            byType[cat].bytes += sizeBytes
            byType[cat].count += 1
          }
        }
        return dirBytes
      }

      walk(indexedFiles ?? [], [])
    }

    const largestFiles = entries
      .filter((e) => e.type !== 'folder')
      .sort((a, b) => b.sizeBytes - a.sizeBytes)
      .slice(0, 15)

    const largestFolders = Array.from(folderTotals.values())
      .sort((a, b) => b.bytes - a.bytes)
      .slice(0, 12)

    return {
      indexEntries: entries,
      indexUpdatedAt: indexedDriveId && indexedFiles ? Date.now() : null,
      storageBreakdown: {
        totalBytes,
        totalFiles,
        totalFolders,
        byType,
        largestFiles,
        largestFolders
      }
    }
  }, [indexedDriveId, indexedDriveName, indexedFiles, indexerEnabled])

  const searchIndex = useCallback(
    (query: string, typeFilter: FileItem['type'] | 'all' = 'all'): IndexedEntry[] => {
      const q = query.trim().toLowerCase()
      return indexEntries.filter((entry) => {
        if (typeFilter !== 'all' && entry.type !== typeFilter) return false
        if (!q) return true
        return (
          entry.name.toLowerCase().includes(q) ||
          entry.extension.includes(q) ||
          entry.relativePath.toLowerCase().includes(q)
        )
      })
    },
    [indexEntries]
  )

  const recordSearchQuery = useCallback((q: string) => {
    const clean = q.trim()
    if (!clean) return
    setRecentSearches((prev) => {
      const next = [clean, ...prev.filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(0, 8)
      try {
        localStorage.setItem(SEARCHES_KEY, JSON.stringify(next))
      } catch {
        // ignore
      }
      return next
    })
  }, [])

  const clearRecentSearches = useCallback(() => {
    setRecentSearches([])
    try {
      localStorage.removeItem(SEARCHES_KEY)
    } catch {
      // ignore
    }
  }, [])

  // Albums metadata persistence (never deletes underlying files)
  const persistAlbums = (next: PhotoAlbum[]): void => {
    setAlbums(next)
    try {
      localStorage.setItem(ALBUMS_KEY, JSON.stringify(next))
    } catch {
      // ignore
    }
  }

  const createAlbum = useCallback((name: string): PhotoAlbum => {
    const created: PhotoAlbum = {
      id: `alb_${Date.now().toString(36)}`,
      name: name.trim() || 'Untitled Album',
      createdAt: Date.now(),
      photoPaths: []
    }
    setAlbums((prev) => {
      const next = [created, ...prev]
      try {
        localStorage.setItem(ALBUMS_KEY, JSON.stringify(next))
      } catch {
        // ignore
      }
      return next
    })
    return created
  }, [])

  const renameAlbum = useCallback((id: string, name: string) => {
    const trimmed = name.trim()
    if (!trimmed) return
    setAlbums((prev) => {
      const next = prev.map((a) => (a.id === id ? { ...a, name: trimmed } : a))
      try {
        localStorage.setItem(ALBUMS_KEY, JSON.stringify(next))
      } catch {
        // ignore
      }
      return next
    })
  }, [])

  const deleteAlbum = useCallback((id: string) => {
    setAlbums((prev) => {
      const next = prev.filter((a) => a.id !== id)
      try {
        localStorage.setItem(ALBUMS_KEY, JSON.stringify(next))
      } catch {
        // ignore
      }
      return next
    })
  }, [])

  const addPhotosToAlbum = useCallback((albumId: string, relativePaths: string[]) => {
    setAlbums((prev) => {
      const next = prev.map((a) => {
        if (a.id !== albumId) return a
        const merged = Array.from(new Set([...a.photoPaths, ...relativePaths]))
        return { ...a, photoPaths: merged }
      })
      try {
        localStorage.setItem(ALBUMS_KEY, JSON.stringify(next))
      } catch {
        // ignore
      }
      return next
    })
  }, [])

  const removePhotoFromAlbum = useCallback((albumId: string, relativePath: string) => {
    setAlbums((prev) => {
      const next = prev.map((a) =>
        a.id === albumId ? { ...a, photoPaths: a.photoPaths.filter((p) => p !== relativePath) } : a
      )
      try {
        localStorage.setItem(ALBUMS_KEY, JSON.stringify(next))
      } catch {
        // ignore
      }
      return next
    })
  }, [])

  // Persistent Music Player Engine (streaming local portable-file:// or remote 127.0.0.1 HTTP 206 loopback proxy)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const streamCleanupRef = useRef<(() => void) | null>(null)
  const [musicQueue, setMusicQueue] = useState<FileItem[]>([])
  const [currentTrack, setCurrentTrack] = useState<FileItem | null>(null)
  const [isPlayingMusic, setIsPlayingMusic] = useState(false)
  const [musicCurrentTime, setMusicCurrentTime] = useState(0)
  const [musicDuration, setMusicDuration] = useState(0)
  const [musicVolume, setMusicVolumeState] = useState(0.85)
  const [musicMuted, setMusicMuted] = useState(false)
  const [musicShuffle, setMusicShuffle] = useState(false)
  const [musicRepeat, setMusicRepeat] = useState<RepeatMode>('off')
  const playNextRef = useRef<() => void>(() => {})

  useEffect(() => {
    const audio = new Audio()
    audio.preload = 'metadata'
    audio.volume = musicVolume
    audioRef.current = audio

    const onPlay = (): void => setIsPlayingMusic(true)
    const onPause = (): void => setIsPlayingMusic(false)
    const onTime = (): void => setMusicCurrentTime(audio.currentTime || 0)
    const onMeta = (): void => setMusicDuration(Number.isFinite(audio.duration) ? audio.duration : 0)
    const onEnded = (): void => playNextRef.current()

    audio.addEventListener('play', onPlay)
    audio.addEventListener('pause', onPause)
    audio.addEventListener('timeupdate', onTime)
    audio.addEventListener('loadedmetadata', onMeta)
    audio.addEventListener('ended', onEnded)

    return () => {
      audio.pause()
      audio.src = ''
      streamCleanupRef.current?.()
      audio.removeEventListener('play', onPlay)
      audio.removeEventListener('pause', onPause)
      audio.removeEventListener('timeupdate', onTime)
      audio.removeEventListener('loadedmetadata', onMeta)
      audio.removeEventListener('ended', onEnded)
    }
  }, [])

  const loadAndPlayTrack = useCallback(
    async (track: FileItem) => {
      const audio = audioRef.current
      if (!audio) return
      streamCleanupRef.current?.()
      streamCleanupRef.current = null
      setMusicCurrentTime(0)
      setMusicDuration(0)
      setCurrentTrack(track)

      const isRemote = Boolean(track.url?.startsWith('webrtc:') || activeDevice?.source === 'remote')
      const ext = getExt(track.name)
      const mime = ext === 'mp3' ? 'audio/mpeg' : ext === 'wav' ? 'audio/wav' : ext === 'ogg' ? 'audio/ogg' : 'audio/mp4'

      if (!isRemote && track.url) {
        audio.src = track.url
        await audio.play().catch(() => {})
        return
      }

      if (!activeDevice) return
      const size = Number(track.size || 0) || 0
      const stream = await openLoopbackRangeStream({
        fileName: track.name,
        mimeType: mime,
        totalSize: size,
        fetchRange: (offset, length, sig) =>
          getRemoteFileRange(activeDevice, track.path, offset, length, mime, sig)
      })
      if (stream) {
        streamCleanupRef.current = stream.cleanup
        audio.src = stream.url
        await audio.play().catch(() => {})
        return
      }
      const blob = await getRemoteFileBlob(activeDevice, track.path, mime)
      const objUrl = URL.createObjectURL(blob)
      streamCleanupRef.current = () => URL.revokeObjectURL(objUrl)
      audio.src = objUrl
      await audio.play().catch(() => {})
    },
    [activeDevice, getRemoteFileBlob, getRemoteFileRange]
  )

  const playTrackNow = useCallback(
    (track: FileItem, playlist?: FileItem[]) => {
      if (playlist && playlist.length > 0) {
        setMusicQueue(playlist)
      } else {
        setMusicQueue((prev) => (prev.some((t) => t.path === track.path) ? prev : [...prev, track]))
      }
      void loadAndPlayTrack(track)
    },
    [loadAndPlayTrack]
  )

  const enqueueTrack = useCallback((track: FileItem) => {
    setMusicQueue((prev) => (prev.some((t) => t.path === track.path) ? prev : [...prev, track]))
  }, [])

  const removeFromQueue = useCallback((path: string) => {
    setMusicQueue((prev) => prev.filter((t) => t.path !== path))
  }, [])

  const moveInQueue = useCallback((fromIdx: number, toIdx: number) => {
    setMusicQueue((prev) => {
      if (fromIdx < 0 || toIdx < 0 || fromIdx >= prev.length || toIdx >= prev.length) return prev
      const copy = [...prev]
      const [moved] = copy.splice(fromIdx, 1)
      copy.splice(toIdx, 0, moved)
      return copy
    })
  }, [])

  const clearMusicQueue = useCallback(() => {
    setMusicQueue([])
  }, [])

  const toggleMusicPlayPause = useCallback(() => {
    const audio = audioRef.current
    if (!audio || !currentTrack) return
    if (audio.paused) void audio.play().catch(() => {})
    else audio.pause()
  }, [currentTrack])

  const playNextTrack = useCallback(() => {
    const audio = audioRef.current
    if (musicRepeat === 'one' && currentTrack && audio) {
      audio.currentTime = 0
      void audio.play().catch(() => {})
      return
    }
    if (musicQueue.length === 0) return
    if (musicShuffle && musicQueue.length > 1) {
      const idx = Math.floor(Math.random() * musicQueue.length)
      void loadAndPlayTrack(musicQueue[idx])
      return
    }
    const curIdx = currentTrack ? musicQueue.findIndex((t) => t.path === currentTrack.path) : -1
    if (curIdx + 1 < musicQueue.length) {
      void loadAndPlayTrack(musicQueue[curIdx + 1])
    } else if (musicRepeat === 'all' && musicQueue.length > 0) {
      void loadAndPlayTrack(musicQueue[0])
    } else {
      setIsPlayingMusic(false)
    }
  }, [currentTrack, loadAndPlayTrack, musicQueue, musicRepeat, musicShuffle])

  playNextRef.current = playNextTrack

  const playPrevTrack = useCallback(() => {
    const audio = audioRef.current
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0
      return
    }
    if (musicQueue.length === 0) return
    const curIdx = currentTrack ? musicQueue.findIndex((t) => t.path === currentTrack.path) : 0
    const prevIdx = curIdx > 0 ? curIdx - 1 : musicRepeat === 'all' ? musicQueue.length - 1 : 0
    void loadAndPlayTrack(musicQueue[prevIdx])
  }, [currentTrack, loadAndPlayTrack, musicQueue, musicRepeat])

  const seekMusic = useCallback((sec: number) => {
    if (audioRef.current) {
      audioRef.current.currentTime = sec
      setMusicCurrentTime(sec)
    }
  }, [])

  const setMusicVolume = useCallback((vol: number) => {
    const clamped = Math.max(0, Math.min(1, vol))
    setMusicVolumeState(clamped)
    setMusicMuted(clamped === 0)
    if (audioRef.current) {
      audioRef.current.volume = clamped
      audioRef.current.muted = clamped === 0
    }
  }, [])

  const toggleMusicMute = useCallback(() => {
    setMusicMuted((m) => {
      const next = !m
      if (audioRef.current) audioRef.current.muted = next
      return next
    })
  }, [])

  const toggleMusicShuffle = useCallback(() => setMusicShuffle((v) => !v), [])
  const cycleMusicRepeat = useCallback(
    () => setMusicRepeat((r) => (r === 'off' ? 'all' : r === 'all' ? 'one' : 'off')),
    []
  )

  void persistAlbums

  // Gentle background thumbnail pre-warmer for locally connected drives (bounded, 1 at a time, cached on disk)
  useEffect(() => {
    const thumbEnabled = integrations.find((i) => i.id === 'thumbnail-service')?.enabled ?? true
    if (!thumbEnabled || !activeDevice || activeDevice.source === 'remote') return
    const mediaQueue = indexEntries
      .filter((e) => e.deviceId === activeDevice.id && (e.type === 'image' || e.type === 'video') && !e.name.startsWith('._'))
      .slice(0, 160)
    if (mediaQueue.length === 0) return

    let cancelled = false
    let timerId = 0

    const runWarm = async (): Promise<void> => {
      for (const entry of mediaQueue) {
        if (cancelled) return
        if (entry.type === 'image') {
          await window.deviceApi.getPhotoThumbnail?.(entry.file.path, 'sm').catch(() => null)
        } else if (entry.type === 'video') {
          await window.deviceApi.getVideoThumbnail?.(entry.file.path).catch(() => null)
        }
        if (cancelled) return
        await new Promise<void>((r) => {
          timerId = window.setTimeout(r, 90)
        })
      }
    }

    const startTimer = window.setTimeout(() => void runWarm(), 600)
    return () => {
      cancelled = true
      window.clearTimeout(startTimer)
      if (timerId) window.clearTimeout(timerId)
    }
  }, [activeDevice, indexEntries, integrations])

  return (
    <NasContext.Provider
      value={{
        indexEntries,
        indexUpdatedAt,
        searchIndex,
        recentSearches,
        recordSearchQuery,
        clearRecentSearches,
        storageBreakdown,
        albums,
        createAlbum,
        renameAlbum,
        deleteAlbum,
        addPhotosToAlbum,
        removePhotoFromAlbum,
        notifications,
        unreadNotificationsCount,
        pushNotification,
        markAllNotificationsRead,
        clearNotifications,
        musicQueue,
        currentTrack,
        isPlayingMusic,
        musicCurrentTime,
        musicDuration,
        musicVolume,
        musicMuted,
        musicShuffle,
        musicRepeat,
        playTrackNow,
        enqueueTrack,
        removeFromQueue,
        moveInQueue,
        clearMusicQueue,
        toggleMusicPlayPause,
        playNextTrack,
        playPrevTrack,
        seekMusic,
        setMusicVolume,
        toggleMusicMute,
        toggleMusicShuffle,
        cycleMusicRepeat,
        integrations,
        toggleIntegration,
        isIntegrationEnabled,
        openedFileModal,
        setOpenedFileModal
      }}
    >
      {children}
    </NasContext.Provider>
  )
}

export function useNas(): NasContextType {
  const ctx = useContext(NasContext)
  if (!ctx) throw new Error('useNas must be used within NasProvider')
  return ctx
}
