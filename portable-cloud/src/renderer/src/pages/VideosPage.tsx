import { useMemo, useState, useEffect, useRef } from 'react'
import { Play, X, Loader2, Film, Download, RefreshCw, Search } from 'lucide-react'
import styles from './VideosPage.module.css'
import { useDevices } from '../context/useDevices'
import { useP2P } from '../p2p/useP2P'
import { useNas } from '../context/NasContext'
import { FileItem, formatFileSize } from '../data/FileItem'
import { openLoopbackRangeStream } from '../p2p/range-stream'
import { checkBrowserVideoSupport, UNSUPPORTED_VIDEO_MESSAGE } from '../p2p/video-support'
import MediaPlayer from '../components/FileViewer/MediaPlayer'

interface VideoEntry {
  id: string
  name: string
  date: string
  size: string
  rawSize: number
  path: string
  folder: string
  ext: string
  url: string
}

interface VideoMetaBadge {
  durationSec?: number
  width?: number
  height?: number
  videoCodec?: string
}

type VideoSort = 'newest' | 'oldest' | 'largest' | 'smallest' | 'name'
type VideoFilter = 'all' | 'recent' | 'large'

function fmtDuration(sec?: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return ''
  const w = Math.floor(sec)
  const h = Math.floor(w / 3600)
  const m = Math.floor((w % 3600) / 60)
  const s = w % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return `${m}:${String(s).padStart(2, '0')}`
}

function findVideos(items: FileItem[], folder = '/'): VideoEntry[] {
  return items.flatMap((file) => [
    ...(file.type === 'video' && file.url && !file.name.startsWith('._')
      ? [
          {
            id: file.id,
            name: file.name,
            date: file.modified,
            size: formatFileSize(file.size),
            rawSize: Number(file.size || 0) || 0,
            path: file.path,
            folder,
            ext: file.name.split('.').pop()?.toLowerCase() || '',
            url: file.url
          }
        ]
      : []),
    ...(file.children ? findVideos(file.children, folder === '/' ? `/${file.name}` : `${folder}/${file.name}`) : [])
  ])
}

function DesktopVideoThumbCard({
  video,
  fetchThumbnail,
  fetchMeta,
  onSelect
}: {
  video: VideoEntry
  fetchThumbnail: (video: VideoEntry, signal?: AbortSignal) => Promise<string | null>
  fetchMeta: (video: VideoEntry) => Promise<VideoMetaBadge | null>
  onSelect: () => void
}): JSX.Element {
  const cardRef = useRef<HTMLButtonElement | null>(null)
  const [thumbUrl, setThumbUrl] = useState<string | null>(null)
  const [meta, setMeta] = useState<VideoMetaBadge | null>(null)
  const requestedRef = useRef(false)

  useEffect(() => {
    const el = cardRef.current
    if (!el || requestedRef.current) return
    const controller = new AbortController()
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && !requestedRef.current) {
          requestedRef.current = true
          observer.disconnect()
          void fetchThumbnail(video, controller.signal).then((url) => {
            if (!controller.signal.aborted && url) setThumbUrl(url)
          })
          void fetchMeta(video).then((m) => {
            if (!controller.signal.aborted && m) setMeta(m)
          })
        }
      },
      { rootMargin: '250px 0px' }
    )
    observer.observe(el)
    return () => {
      observer.disconnect()
      controller.abort()
    }
  }, [video, fetchThumbnail, fetchMeta])

  const durStr = fmtDuration(meta?.durationSec)
  const resStr = meta?.width && meta?.height ? `${meta.width}x${meta.height}` : ''

  return (
    <button ref={cardRef} type="button" className={styles.card} onClick={onSelect}>
      <div className={styles.poster} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', position: 'relative' }}>
        {thumbUrl ? (
          <img
            src={thumbUrl}
            alt={video.name}
            loading="lazy"
            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
          />
        ) : (
          <Film size={28} color="var(--text-tertiary)" />
        )}
        <span className={styles.play}>
          <Play size={20} fill="currentColor" />
        </span>
        {(durStr || resStr) && (
          <span
            style={{
              position: 'absolute',
              right: 8,
              bottom: 8,
              padding: '2px 6px',
              borderRadius: 4,
              background: 'rgba(0,0,0,0.75)',
              color: '#fff',
              fontSize: 10.5,
              fontWeight: 600
            }}
          >
            {[resStr, durStr].filter(Boolean).join(' · ')}
          </span>
        )}
      </div>
      <div className={styles.caption}>
        <strong>{video.name}</strong>
        <span>
          {video.size}
          {meta?.videoCodec ? ` · ${meta.videoCodec.toUpperCase()}` : ''} · {new Date(video.date).toLocaleDateString()}
        </span>
      </div>
    </button>
  )
}

function VideosPage(): JSX.Element {
  const { activeDevice, isLoadingFiles } = useDevices()
  const { getRemoteFileBlob, getRemoteFileRange, probeRemoteVideo, prepareRemoteVideoPreview, getRemoteVideoThumbnail, downloadRemoteFile, pushToast } = useP2P()
  const { isIntegrationEnabled } = useNas()

  const allVideos = useMemo(() => findVideos(activeDevice?.files ?? []), [activeDevice?.files])
  const folders = useMemo(() => Array.from(new Set(allVideos.map((v) => v.folder))).sort(), [allVideos])
  const formats = useMemo(() => Array.from(new Set(allVideos.map((v) => v.ext).filter(Boolean))).sort(), [allVideos])

  const [searchQuery, setSearchQuery] = useState('')
  const [filterMode, setFilterMode] = useState<VideoFilter>('all')
  const [folderFilter, setFolderFilter] = useState('all')
  const [formatFilter, setFormatFilter] = useState('all')
  const [sortBy, setSortBy] = useState<VideoSort>('newest')
  const [active, setActive] = useState<VideoEntry | null>(null)
  const [videoSrcUrl, setVideoSrcUrl] = useState<string | null>(null)
  const [streamMode, setStreamMode] = useState<'progressive' | 'local' | 'buffered'>('local')
  const [loadingProgress, setLoadingProgress] = useState<number | null>(null)
  const [preparingLabel, setPreparingLabel] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [forcePreview, setForcePreview] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [downloading, setDownloading] = useState(false)
  const localThumbCacheRef = useRef<Map<string, string | null>>(new Map())
  const localMetaCacheRef = useRef<Map<string, VideoMetaBadge | null>>(new Map())
  const thumbsEnabled = isIntegrationEnabled('thumbnail-service')

  const isRemote = Boolean(active?.url.startsWith('webrtc:') || activeDevice?.source === 'remote')

  const videos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const recentCutoff = Date.now() - 14 * 24 * 60 * 60 * 1000
    const filtered = allVideos.filter((v) => {
      if (filterMode === 'recent' && (Date.parse(v.date) || 0) < recentCutoff) return false
      if (filterMode === 'large' && v.rawSize < 50 * 1024 * 1024) return false
      if (folderFilter !== 'all' && v.folder !== folderFilter) return false
      if (formatFilter !== 'all' && v.ext !== formatFilter) return false
      if (q && !v.name.toLowerCase().includes(q)) return false
      return true
    })
    filtered.sort((a, b) => {
      if (sortBy === 'oldest') return (Date.parse(a.date) || 0) - (Date.parse(b.date) || 0)
      if (sortBy === 'largest') return b.rawSize - a.rawSize
      if (sortBy === 'smallest') return a.rawSize - b.rawSize
      if (sortBy === 'name') return a.name.localeCompare(b.name, undefined, { numeric: true })
      return (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0)
    })
    return filtered
  }, [allVideos, searchQuery, filterMode, folderFilter, formatFilter, sortBy])

  const fetchThumbnail = useMemo(() => {
    return async (video: VideoEntry, signal?: AbortSignal): Promise<string | null> => {
      if (!activeDevice || !thumbsEnabled) return null
      if (activeDevice.source === 'remote' || video.url.startsWith('webrtc:')) {
        return getRemoteVideoThumbnail(activeDevice, video.path, signal)
      }
      if (localThumbCacheRef.current.has(video.path)) {
        return localThumbCacheRef.current.get(video.path) ?? null
      }
      const res = await window.deviceApi.getVideoThumbnail?.(video.path).catch(() => null)
      const dataUrl = res?.dataBase64 ? `data:${res.mimeType || 'image/jpeg'};base64,${res.dataBase64}` : null
      localThumbCacheRef.current.set(video.path, dataUrl)
      return dataUrl
    }
  }, [activeDevice?.id, getRemoteVideoThumbnail, thumbsEnabled])

  const fetchMeta = useMemo(() => {
    return async (video: VideoEntry): Promise<VideoMetaBadge | null> => {
      if (!activeDevice || activeDevice.source === 'remote' || video.url.startsWith('webrtc:')) return null
      if (localMetaCacheRef.current.has(video.path)) return localMetaCacheRef.current.get(video.path) ?? null
      const probe = await window.deviceApi.probeVideo?.(video.path).catch(() => null)
      const badge: VideoMetaBadge | null = probe?.ffprobeAvailable
        ? { durationSec: probe.durationSec, width: probe.width, height: probe.height, videoCodec: probe.videoCodec }
        : null
      localMetaCacheRef.current.set(video.path, badge)
      return badge
    }
  }, [activeDevice?.id])

  const handleDownloadActive = async (): Promise<void> => {
    if (!active || !activeDevice || !isRemote || downloading) return
    setDownloading(true)
    try {
      await downloadRemoteFile(activeDevice, {
        id: active.id,
        name: active.name,
        type: 'video',
        size: String(active.rawSize),
        modified: active.date,
        path: active.path,
        url: active.url
      })
      pushToast(`Saved "${active.name}"`, 'success')
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Download failed', 'error')
    } finally {
      setDownloading(false)
    }
  }

  useEffect(() => {
    setVideoSrcUrl(null)
    setErrorMsg(null)
    setPreparingLabel(null)

    if (!active || !activeDevice) {
      setLoadingProgress(null)
      return
    }

    const abortCtrl = new AbortController()
    let objectUrl: string | null = null
    let closeLoopbackStream: (() => void) | null = null

    const loadVideo = async (): Promise<void> => {
      setPreparingLabel('Checking format & codec support…')

      if (!isRemote) {
        const probe = await (window.deviceApi.probeVideo ? window.deviceApi.probeVideo(active.path).catch(() => null) : Promise.resolve(null))
        if (abortCtrl.signal.aborted) return
        const support = checkBrowserVideoSupport(active.name, probe)
        if (!support.supported || forcePreview) {
          setPreparingLabel('Converting preview for browser playback…')
          const preview = await window.deviceApi.getVideoPreview?.(active.path).catch(() => null)
          if (abortCtrl.signal.aborted) return
          setPreparingLabel(null)
          if (preview?.ready && preview.previewUrl) {
            setForcePreview(true)
            setStreamMode('local')
            setVideoSrcUrl(preview.previewUrl)
            return
          }
          setErrorMsg(preview?.error || support.reason || UNSUPPORTED_VIDEO_MESSAGE)
          return
        }
        setPreparingLabel(null)
        setStreamMode('local')
        setVideoSrcUrl(active.url)
        return
      }

      const probe = await probeRemoteVideo(activeDevice, active.path).catch(() => null)
      if (abortCtrl.signal.aborted) return
      const support = checkBrowserVideoSupport(active.name, probe)
      let playbackMime = support.playbackMimeType
      let targetSize = active.rawSize
      let usePreview = false

      if (!support.supported || forcePreview) {
        setPreparingLabel('Preparing compatible preview on host…')
        const preview = await prepareRemoteVideoPreview(activeDevice, active.path).catch(() => null)
        if (abortCtrl.signal.aborted) return
        if (!preview?.ready || !preview.previewSize) {
          setPreparingLabel(null)
          setErrorMsg(preview?.error || support.reason || UNSUPPORTED_VIDEO_MESSAGE)
          return
        }
        setForcePreview(true)
        playbackMime = 'video/mp4'
        targetSize = preview.previewSize
        usePreview = true
      }

      setPreparingLabel('Starting progressive P2P stream…')
      const stream = await openLoopbackRangeStream({
        fileName: usePreview ? `${active.name}.preview.mp4` : active.name,
        mimeType: playbackMime,
        totalSize: targetSize,
        fetchRange: (offset, length, sig) =>
          getRemoteFileRange(activeDevice, active.path, offset, length, playbackMime, sig, usePreview)
      })
      if (abortCtrl.signal.aborted) {
        stream?.cleanup()
        return
      }
      if (stream) {
        closeLoopbackStream = stream.cleanup
        setStreamMode('progressive')
        setPreparingLabel(null)
        setVideoSrcUrl(stream.url)
        return
      }

      setPreparingLabel(null)
      setLoadingProgress(0)
      setStreamMode('buffered')
      const blob = await getRemoteFileBlob(
        activeDevice,
        active.path,
        playbackMime,
        (p) => {
          if (!abortCtrl.signal.aborted) setLoadingProgress(p)
        },
        abortCtrl.signal,
        usePreview
      )
      if (!abortCtrl.signal.aborted) {
        objectUrl = URL.createObjectURL(blob)
        setVideoSrcUrl(objectUrl)
        setLoadingProgress(null)
      }
    }

    void loadVideo().catch((err) => {
      if (!abortCtrl.signal.aborted && err?.message !== 'Transfer cancelled') {
        setPreparingLabel(null)
        setLoadingProgress(null)
        setErrorMsg(err?.message || 'Failed to stream video')
      }
    })

    return () => {
      abortCtrl.abort()
      closeLoopbackStream?.()
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl)
      }
    }
  }, [active?.id, isRemote, activeDevice?.id, reloadKey, forcePreview, getRemoteFileBlob, getRemoteFileRange, probeRemoteVideo, prepareRemoteVideoPreview])

  return (
    <div>
      <header className={styles.header} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <h1 className={styles.title}>
          Videos <span>{videos.length} videos</span>
        </h1>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, height: 30, padding: '0 10px', borderRadius: 'var(--radius-md)', background: 'var(--bg-secondary)', border: '1px solid var(--border-primary)' }}>
            <Search size={13} color="var(--text-tertiary)" />
            <input
              type="text"
              placeholder="Search videos…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{ width: 130, fontSize: 12, color: 'var(--text-primary)', background: 'transparent', border: 'none', outline: 'none' }}
            />
          </div>
          <select value={filterMode} onChange={(e) => setFilterMode(e.target.value as VideoFilter)} style={{ height: 30, padding: '0 8px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-primary)', background: 'var(--bg-secondary)', color: 'var(--text-primary)', fontSize: 12 }}>
            <option value="all">All Videos</option>
            <option value="recent">Recently Added</option>
            <option value="large">Large (&gt; 50 MB)</option>
          </select>
          {folders.length > 1 && (
            <select value={folderFilter} onChange={(e) => setFolderFilter(e.target.value)} style={{ height: 30, padding: '0 8px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-primary)', background: 'var(--bg-secondary)', color: 'var(--text-primary)', fontSize: 12 }}>
              <option value="all">All Folders</option>
              {folders.map((f) => <option key={f} value={f}>{f}</option>)}
            </select>
          )}
          {formats.length > 1 && (
            <select value={formatFilter} onChange={(e) => setFormatFilter(e.target.value)} style={{ height: 30, padding: '0 8px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-primary)', background: 'var(--bg-secondary)', color: 'var(--text-primary)', fontSize: 12 }}>
              <option value="all">All Formats</option>
              {formats.map((ext) => <option key={ext} value={ext}>.{ext}</option>)}
            </select>
          )}
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as VideoSort)}
            aria-label="Sort videos"
            style={{ height: 30, padding: '0 8px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-primary)', background: 'var(--bg-secondary)', color: 'var(--text-primary)', fontSize: 12 }}
          >
            <option value="newest">Newest</option>
            <option value="oldest">Oldest</option>
            <option value="largest">Largest</option>
            <option value="smallest">Smallest</option>
            <option value="name">Name A–Z</option>
          </select>
        </div>
      </header>

      {isLoadingFiles && videos.length === 0 ? (
        <div className={styles.grid}>
          {Array.from({ length: 6 }, (_, index) => (
            <div className={`${styles.cardSkeleton} ${styles.skeleton}`} key={index} />
          ))}
        </div>
      ) : (
        videos.length === 0 && (
          <div className={styles.empty}>
            {searchQuery ? `No videos matching "${searchQuery}".` : 'No videos matched the active filter.'}
          </div>
        )
      )}

      <div className={styles.grid}>
        {videos.map((video) => (
          <DesktopVideoThumbCard
            key={video.id}
            video={video}
            fetchThumbnail={fetchThumbnail}
            fetchMeta={fetchMeta}
            onSelect={() => {
              setForcePreview(false)
              setActive(video)
            }}
          />
        ))}
      </div>

      {active && (
        <div className={styles.backdrop} onClick={() => setActive(null)}>
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: 'min(940px, 92vw)',
              height: 'min(700px, 86vh)',
              background: 'var(--bg-primary)',
              borderRadius: 'var(--radius-lg)',
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
              boxShadow: '0 24px 80px rgba(0,0,0,0.45)'
            }}
          >
            <div
              style={{
                height: 48,
                padding: '0 14px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                borderBottom: '1px solid var(--border-primary)'
              }}
            >
              <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {active.name} · {active.size}
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {isRemote && (
                  <button
                    type="button"
                    onClick={() => void handleDownloadActive()}
                    disabled={downloading}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      padding: '5px 10px',
                      borderRadius: 'var(--radius-sm)',
                      fontSize: 12,
                      background: 'var(--bg-tertiary)',
                      color: 'var(--text-primary)',
                      border: '1px solid var(--border-primary)',
                      cursor: 'pointer'
                    }}
                  >
                    <Download size={13} />
                    <span>{downloading ? 'Downloading…' : 'Download'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActive(null)}
                  aria-label="Close video"
                  style={{
                    width: 32,
                    height: 32,
                    display: 'grid',
                    placeItems: 'center',
                    borderRadius: 'var(--radius-md)',
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--text-secondary)',
                    cursor: 'pointer'
                  }}
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            {errorMsg ? (
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24, textAlign: 'center', color: 'var(--text-secondary)' }}>
                <span>{errorMsg}</span>
                <div style={{ display: 'flex', gap: 10 }}>
                  <button
                    type="button"
                    onClick={() => setReloadKey((k) => k + 1)}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '7px 14px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-primary)', background: 'var(--bg-secondary)', color: 'var(--text-primary)', cursor: 'pointer' }}
                  >
                    <RefreshCw size={13} /> Retry
                  </button>
                  {isRemote && (
                    <button
                      type="button"
                      onClick={() => void handleDownloadActive()}
                      disabled={downloading}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '7px 14px', borderRadius: 'var(--radius-md)', border: 'none', background: '#3b82f6', color: '#fff', fontWeight: 600, cursor: 'pointer' }}
                    >
                      <Download size={13} /> Download ({active.size})
                    </button>
                  )}
                </div>
              </div>
            ) : preparingLabel || (loadingProgress !== null && !videoSrcUrl) ? (
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, color: 'var(--text-secondary)' }}>
                <Loader2 size={28} className="spinning" />
                <span>{preparingLabel || `Preparing video stream… ${Math.round((loadingProgress || 0) * 100)}%`}</span>
              </div>
            ) : (
              videoSrcUrl && (
                <MediaPlayer
                  src={videoSrcUrl}
                  fileName={active.name}
                  fileSize={active.size}
                  streamMode={streamMode}
                  onCodecError={(msg) => {
                    if (!forcePreview) {
                      setForcePreview(true)
                      setVideoSrcUrl(null)
                      setReloadKey((k) => k + 1)
                    } else {
                      setErrorMsg(msg)
                    }
                  }}
                  onNetworkError={(msg) => setErrorMsg(msg)}
                  onRetry={() => setReloadKey((k) => k + 1)}
                  onDownload={isRemote ? () => void handleDownloadActive() : undefined}
                />
              )
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export default VideosPage
