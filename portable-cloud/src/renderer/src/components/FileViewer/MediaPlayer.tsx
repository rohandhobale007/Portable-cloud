import { useEffect, useRef, useState } from 'react'
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize2,
  Download,
  RefreshCw,
  Loader2
} from 'lucide-react'
import styles from './FileViewer.module.css'
import { UNSUPPORTED_VIDEO_MESSAGE } from '../../p2p/video-support'

interface MediaPlayerProps {
  src: string
  fileName: string
  fileSize?: string
  streamMode: 'progressive' | 'local' | 'buffered'
  onCodecError?: (message: string) => void
  onNetworkError?: (message: string) => void
  onRetry?: () => void
  onDownload?: () => void
}

const SPEEDS = [0.75, 1, 1.25, 1.5, 2]

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00'
  const whole = Math.floor(sec)
  const h = Math.floor(whole / 3600)
  const m = Math.floor((whole % 3600) / 60)
  const s = whole % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return `${m}:${String(s).padStart(2, '0')}`
}

export default function MediaPlayer({
  src,
  fileName,
  fileSize,
  streamMode,
  onCodecError,
  onNetworkError,
  onRetry,
  onDownload
}: MediaPlayerProps): JSX.Element {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [playing, setPlaying] = useState(false)
  const [buffering, setBuffering] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [volume, setVolume] = useState(1)
  const [muted, setMuted] = useState(false)
  const [speedIdx, setSpeedIdx] = useState(1)

  const playbackRate = SPEEDS[speedIdx] ?? 1

  useEffect(() => {
    const el = videoRef.current
    if (el) el.playbackRate = playbackRate
  }, [playbackRate, src])

  const togglePlay = (): void => {
    const el = videoRef.current
    if (!el) return
    if (el.paused) {
      void el.play().catch(() => {})
    } else {
      el.pause()
    }
  }

  const handleSeek = (val: number): void => {
    const el = videoRef.current
    if (!el) return
    el.currentTime = val
    setCurrentTime(val)
  }

  const handleVolumeChange = (val: number): void => {
    const el = videoRef.current
    setVolume(val)
    setMuted(val === 0)
    if (el) {
      el.volume = val
      el.muted = val === 0
    }
  }

  const toggleMute = (): void => {
    const el = videoRef.current
    const nextMuted = !muted
    setMuted(nextMuted)
    if (el) el.muted = nextMuted
  }

  const cycleSpeed = (): void => {
    setSpeedIdx((i) => (i + 1) % SPEEDS.length)
  }

  const enterFullscreen = (): void => {
    const el = videoRef.current
    if (!el) return
    if (el.requestFullscreen) {
      void el.requestFullscreen().catch(() => {})
    }
  }

  return (
    <div className={styles.imageWrap}>
      <div className={styles.imageBar}>
        <div className={styles.barGroup} style={{ minWidth: 0 }}>
          <span className={styles.barText} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {streamMode === 'progressive'
              ? 'Progressive P2P Stream'
              : streamMode === 'local'
              ? 'Local Storage Stream'
              : 'Buffered Playback'}
            {fileSize ? ` · ${fileSize}` : ''}
            {duration > 0 ? ` · ${formatTime(currentTime)} / ${formatTime(duration)}` : ''}
            {buffering ? ' · Buffering…' : ''}
          </span>
        </div>
        <div className={styles.barGroup}>
          <button type="button" className={styles.barBtn} onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play'} title={fileName}>
            {playing ? <Pause size={13} /> : <Play size={13} />}
          </button>
          <button type="button" className={styles.barBtn} onClick={toggleMute} aria-label="Toggle mute">
            {muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={muted ? 0 : volume}
            onChange={(e) => handleVolumeChange(Number(e.target.value))}
            style={{ width: 64, accentColor: '#3b82f6' }}
            aria-label="Volume"
          />
          <button type="button" className={styles.barBtn} onClick={cycleSpeed} title="Playback speed" style={{ width: 'auto', padding: '0 6px' }}>
            <span style={{ fontSize: 11, fontWeight: 600 }}>{playbackRate}x</span>
          </button>
          <button type="button" className={styles.barBtn} onClick={enterFullscreen} aria-label="Fullscreen">
            <Maximize2 size={13} />
          </button>
          {onDownload && (
            <button type="button" className={styles.barBtn} onClick={onDownload} aria-label="Download video">
              <Download size={13} />
            </button>
          )}
          {onRetry && (
            <button type="button" className={styles.barBtn} onClick={onRetry} aria-label="Reload stream">
              <RefreshCw size={13} />
            </button>
          )}
        </div>
      </div>

      <div className={styles.mediaStage} style={{ position: 'relative' }}>
        {buffering && (
          <div
            style={{
              position: 'absolute',
              top: 14,
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 4,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '5px 12px',
              borderRadius: 999,
              background: 'rgba(15, 23, 42, 0.85)',
              color: '#fff',
              fontSize: 12
            }}
          >
            <Loader2 size={14} className="spinning" />
            <span>Buffering…</span>
          </div>
        )}
        <video
          ref={videoRef}
          src={src}
          controls
          preload="metadata"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onWaiting={() => setBuffering(true)}
          onSeeking={() => setBuffering(true)}
          onSeeked={() => setBuffering(false)}
          onCanPlay={() => setBuffering(false)}
          onPlaying={() => setBuffering(false)}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
          onError={(e) => {
            setBuffering(false)
            const code = e.currentTarget.error?.code
            if (code === 2 && onNetworkError) {
              onNetworkError('Stream connection was interrupted while reading video data. Try Retry or Save to Disk.')
              return
            }
            onCodecError?.(UNSUPPORTED_VIDEO_MESSAGE)
          }}
        />
      </div>

      {duration > 0 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '6px 12px',
            background: 'var(--bg-secondary)',
            borderTop: '1px solid var(--border-secondary)',
            fontSize: 11,
            color: 'var(--text-secondary)'
          }}
        >
          <span>{formatTime(currentTime)}</span>
          <input
            type="range"
            min={0}
            max={duration}
            step={0.1}
            value={Math.min(currentTime, duration)}
            onChange={(e) => handleSeek(Number(e.target.value))}
            style={{ flex: 1, accentColor: '#3b82f6' }}
            aria-label="Video timeline"
          />
          <span>{formatTime(duration)}</span>
        </div>
      )}
    </div>
  )
}
