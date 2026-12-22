import { useMemo, useState, useEffect, useRef, type ReactElement } from 'react'
import { Play, X, Loader2, Download, Film, Search, RefreshCw } from 'lucide-react'
import styles from './VideosPage.module.css'
import { useDevices } from '../context/DeviceContext'
import { useP2P } from '../context/P2PContext'
import { FileItem, formatFileSize } from '../data/FileItem'
import { getMobileMemoryLimitBytes } from '../p2p/config'
import { createProgressiveStreamUrl, supportsServiceWorkerStreaming } from '../p2p/video-stream'
import { checkBrowserVideoSupport, UNSUPPORTED_VIDEO_MESSAGE } from '../p2p/video-support'
import MediaPlayer from '../components/FileViewer/MediaPlayer'

interface VideoEntry {
  id: string
  name: string
  date: string
  size: string
  rawSize: number
  path: string
}

type VideoSort = 'newest' | 'oldest' | 'largest' | 'name'

function findVideos(items: FileItem[]): VideoEntry[] {
  return items.flatMap((file) => [
    ...(file.type === 'video' && !file.name.startsWith('._')
      ? [
          {
            id: file.id,
            name: file.name,
            date: file.modified,
            size: formatFileSize(file.size),
            rawSize: Number(file.size || 0) || 0,
            path: file.path
          }
        ]
      : []),
    ...(file.children ? findVideos(file.children) : [])
  ])
}

function VideoThumbCard({
  video,
  fetchThumbnail,
  onSelect
}: {
  video: VideoEntry
  fetchThumbnail: (path: string, signal?: AbortSignal) => Promise<string | null>
  onSelect: () => void
}): ReactElement {
  const cardRef = useRef<HTMLButtonElement | null>(null)
  const [thumbUrl, setThumbUrl] = useState<string | null>(null)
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
          void fetchThumbnail(video.path, controller.signal).then((url) => {
            if (!controller.signal.aborted && url) setThumbUrl(url)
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
  }, [video.path, fetchThumbnail])

  return (
    <button ref={cardRef} type="button" className={styles.card} onClick={onSelect}>
      <div className={styles.poster} style={{ overflow: 'hidden' }}>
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
          <Play size={18} fill="currentColor" />
        </span>
      </div>
      <div className={styles.caption}>
        <strong>{video.name}</strong>
        <span>
          {video.size} · {new Date(video.date).toLocaleDateString()}
        </span>
      </div>
    </button>
  )
}

function VideosPage(): ReactElement {
  const { activeDevice, isLoadingFiles } = useDevices()
  const { getRemoteFileBlob, getRemoteFileRange, probeRemoteVideo, prepareRemoteVideoPreview, getRemoteVideoThumbnail, downloadRemoteFile } = useP2P()

  const allVideos = useMemo(() => findVideos(activeDevice?.files ?? []), [activeDevice?.files])
  const [searchQuery, setSearchQuery] = useState('')
  const [sortBy, setSortBy] = useState<VideoSort>('newest')
  const [active, setActive] = useState<VideoEntry | null>(null)
  const [videoSrcUrl, setVideoSrcUrl] = useState<string | null>(null)
  const [streamMode, setStreamMode] = useState<'progressive' | 'buffered'>('buffered')
  const [loadingProgress, setLoadingProgress] = useState<number | null>(null)
  const [preparingLabel, setPreparingLabel] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [forcePreview, setForcePreview] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [downloadBusy, setDownloadBusy] = useState(false)

  const videos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const filtered = q ? allVideos.filter((v) => v.name.toLowerCase().includes(q)) : [...allVideos]
    filtered.sort((a, b) => {
      if (sortBy === 'oldest') return (Date.parse(a.date) || 0) - (Date.parse(b.date) || 0)
      if (sortBy === 'largest') return b.rawSize - a.rawSize
      if (sortBy === 'name') return a.name.localeCompare(b.name, undefined, { numeric: true })
      return (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0)
    })
    return filtered
  }, [allVideos, searchQuery, sortBy])

  const fetchThumb = useMemo(() => {
    return (path: string, signal?: AbortSignal) => {
      if (!activeDevice) return Promise.resolve(null)
      return getRemoteVideoThumbnail(activeDevice, path, signal)
    }
  }, [activeDevice, getRemoteVideoThumbnail])

  const triggerDownload = (video: VideoEntry): void => {
    if (!activeDevice || downloadBusy) return
    setDownloadBusy(true)
    void downloadRemoteFile(activeDevice, {
      id: video.id,
      name: video.name,
      type: 'video',
      size: String(video.rawSize),
      modified: video.date,
      path: video.path
    })
      .catch((err) => {
        setErrorMsg(err instanceof Error ? err.message : 'Download failed')
      })
      .finally(() => {
        window.setTimeout(() => setDownloadBusy(false), 800)
      })
  }

  useEffect(() => {
    setVideoSrcUrl(null)
    setErrorMsg(null)
    setPreparingLabel(null)

    if (!active || !activeDevice) {
      setLoadingProgress(null)
      return
    }

    const controller = new AbortController()
    let objectUrl: string | null = null
    let streamCleanup: (() => void) | null = null
    const limitBytes = getMobileMemoryLimitBytes()

    const loadVideo = async (): Promise<void> => {
      setPreparingLabel('Checking format & codec support…')
      const probe = await probeRemoteVideo(activeDevice, active.path).catch(() => null)
      if (controller.signal.aborted) return

      const support = checkBrowserVideoSupport(active.name, probe)
      let playbackMime = support.playbackMimeType
      let targetSize = active.rawSize
      let usePreview = false

      if (!support.supported || forcePreview) {
        setPreparingLabel('Preparing compatible preview on host…')
        const preview = await prepareRemoteVideoPreview(activeDevice, active.path).catch(() => null)
        if (controller.signal.aborted) return
        if (!preview?.ready || !preview.previewSize) {
          setPreparingLabel(null)
          setLoadingProgress(null)
          setErrorMsg(preview?.error || support.reason || UNSUPPORTED_VIDEO_MESSAGE)
          return
        }
        setForcePreview(true)
        playbackMime = 'video/mp4'
        targetSize = preview.previewSize
        usePreview = true
      }

      if (targetSize > 0 && supportsServiceWorkerStreaming()) {
        setPreparingLabel('Starting progressive P2P stream…')
        const stream = await createProgressiveStreamUrl({
          fileName: usePreview ? `${active.name}.preview.mp4` : active.name,
          mimeType: playbackMime,
          totalSize: targetSize,
          fetchRange: (offset, length, sig) =>
            getRemoteFileRange(activeDevice, active.path, offset, length, playbackMime, sig, usePreview),
          onError: (err) => {
            if (!controller.signal.aborted && err.message !== 'Transfer cancelled') {
              setErrorMsg(err.message)
            }
          }
        })
        if (controller.signal.aborted) {
          stream?.cleanup()
          return
        }
        if (stream) {
          streamCleanup = stream.cleanup
          setStreamMode('progressive')
          setPreparingLabel(null)
          setLoadingProgress(null)
          setVideoSrcUrl(stream.url)
          return
        }
      }

      if (targetSize > limitBytes) {
        setPreparingLabel(null)
        setLoadingProgress(null)
        setErrorMsg(
          `This video (${active.size}) exceeds the ${Math.round(limitBytes / (1024 * 1024))} MB in-browser buffer limit and Service Worker progressive streaming is unavailable on plain HTTP origins. Open via HTTPS or download the file directly.`
        )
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
          if (!controller.signal.aborted) setLoadingProgress(p)
        },
        controller.signal,
        usePreview
      )
      if (!controller.signal.aborted) {
        objectUrl = URL.createObjectURL(blob)
        setVideoSrcUrl(objectUrl)
        setLoadingProgress(null)
      }
    }

    void loadVideo().catch((err) => {
      if (!controller.signal.aborted && err?.message !== 'Transfer cancelled') {
        setPreparingLabel(null)
        setLoadingProgress(null)
        setErrorMsg(err?.message || 'Failed to stream remote video')
      }
    })

    return () => {
      controller.abort()
      streamCleanup?.()
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl)
      }
    }
  }, [active?.id, activeDevice, reloadKey, forcePreview, getRemoteFileBlob, getRemoteFileRange, probeRemoteVideo, prepareRemoteVideoPreview])

  return (
    <div>
      <header className={styles.header}>
        <h1 className={styles.title}>
          Videos <span>{videos.length}</span>
        </h1>
        <select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as VideoSort)}
          aria-label="Sort videos"
          style={{
            height: 32,
            padding: '0 8px',
            borderRadius: 'var(--radius-md)',
            border: '1px solid var(--border-primary)',
            background: 'var(--bg-secondary)',
            color: 'var(--text-primary)',
            fontSize: 12
          }}
        >
          <option value="newest">Newest</option>
          <option value="oldest">Oldest</option>
          <option value="largest">Largest</option>
          <option value="name">Name A–Z</option>
        </select>
      </header>

      {allVideos.length > 0 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            height: 36,
            padding: '0 12px',
            borderRadius: 'var(--radius-md)',
            background: 'var(--bg-secondary)',
            border: '1px solid var(--border-secondary)',
            marginBottom: 12
          }}
        >
          <Search size={14} color="var(--text-tertiary)" />
          <input
            type="text"
            placeholder="Search videos…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            style={{ flex: 1, minWidth: 0, fontSize: 13, color: 'var(--text-primary)', background: 'transparent' }}
          />
          {searchQuery && (
            <button type="button" onClick={() => setSearchQuery('')} aria-label="Clear search" style={{ color: 'var(--text-tertiary)' }}>
              <X size={14} />
            </button>
          )}
        </div>
      )}

      {isLoadingFiles && videos.length === 0 ? (
        <div className={styles.grid}>
          {Array.from({ length: 6 }, (_, index) => (
            <div className={`${styles.cardSkeleton} ${styles.skeleton}`} key={index} />
          ))}
        </div>
      ) : (
        videos.length === 0 && (
          <div className={styles.empty}>
            {searchQuery ? `No videos matching "${searchQuery}".` : 'No videos found on this remote drive.'}
          </div>
        )
      )}

      <div className={styles.grid}>
        {videos.map((video) => (
          <VideoThumbCard
            key={video.id}
            video={video}
            fetchThumbnail={fetchThumb}
            onSelect={() => {
              setForcePreview(false)
              setActive(video)
            }}
          />
        ))}
      </div>

      {active && (
        <div className={styles.backdrop} onClick={() => setActive(null)}>
          <div className={styles.playerTop} onClick={(e) => e.stopPropagation()}>
            <span className={styles.videoTitle}>
              {active.name} · {active.size}
            </span>
            <div className={styles.playerActions}>
              {activeDevice && (
                <button
                  type="button"
                  className={styles.circleBtn}
                  onClick={() => triggerDownload(active)}
                  disabled={downloadBusy}
                  aria-label="Download video"
                >
                  <Download size={18} />
                </button>
              )}
              <button
                type="button"
                className={styles.circleBtn}
                onClick={() => setActive(null)}
                aria-label="Close video"
              >
                <X size={20} />
              </button>
            </div>
          </div>

          <div className={styles.playerStage} onClick={(e) => e.stopPropagation()}>
            {errorMsg ? (
              <div className={styles.playerStatus} style={{ flexDirection: 'column', gap: 12, textAlign: 'center', padding: 20 }}>
                <span>{errorMsg}</span>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
                  <button
                    type="button"
                    onClick={() => setReloadKey((k) => k + 1)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: '8px 14px',
                      borderRadius: 'var(--radius-md)',
                      background: 'rgba(255,255,255,0.14)',
                      color: '#fff',
                      fontWeight: 600,
                      fontSize: 13
                    }}
                  >
                    <RefreshCw size={14} /> Retry
                  </button>
                  {activeDevice && (
                    <button
                      type="button"
                      onClick={() => triggerDownload(active)}
                      disabled={downloadBusy}
                      style={{
                        padding: '8px 14px',
                        borderRadius: 'var(--radius-md)',
                        background: 'var(--accent-blue)',
                        color: '#fff',
                        fontWeight: 600,
                        fontSize: 13
                      }}
                    >
                      Download Video ({active.size})
                    </button>
                  )}
                </div>
              </div>
            ) : preparingLabel ? (
              <div className={styles.playerStatus}>
                <Loader2 size={30} className="spinning" />
                <span>{preparingLabel}</span>
              </div>
            ) : loadingProgress !== null && !videoSrcUrl ? (
              <div className={styles.playerStatus}>
                <Loader2 size={30} className="spinning" />
                <span>Preparing video stream… {Math.round(loadingProgress * 100)}%</span>
              </div>
            ) : (
              videoSrcUrl && (
                <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column' }}>
                  <MediaPlayer
                    kind="video"
                    src={videoSrcUrl}
                    fileName={active.name}
                    fileSize={active.size}
                    streamMode={streamMode}
                    onCodecError={() => {
                      if (!forcePreview) {
                        setForcePreview(true)
                        setVideoSrcUrl(null)
                        setReloadKey((k) => k + 1)
                      } else {
                        setErrorMsg(UNSUPPORTED_VIDEO_MESSAGE)
                      }
                    }}
                    onNetworkError={(msg) => setErrorMsg(msg)}
                    onRetry={() => setReloadKey((k) => k + 1)}
                    onDownload={() => triggerDownload(active)}
                  />
                </div>
              )
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export default VideosPage
