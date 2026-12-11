import { useEffect, useRef, useState, type ReactElement } from 'react'
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  SkipBack,
  SkipForward,
  Maximize2,
  Download,
  RefreshCw,
  Loader2,
  Music
} from 'lucide-react'
import styles from './FileViewer.module.css'

interface MediaPlayerProps {
  kind: 'video' | 'audio'
  src: string
  fileName: string
  fileSize?: string
  streamMode: 'progressive' | 'buffered'
  onCodecError?: (message?: string) => void
  onNetworkError?: (message: string) => void
  onRetry?: () => void
  onDownload?: () => void
  onPrevTrack?: () => void
  onNextTrack?: () => void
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
  kind,
  src,
  fileName,
  fileSize,
  streamMode,
  onCodecError,
  onNetworkError,
  onRetry,
  onDownload,
  onPrevTrack,
  onNextTrack
}: MediaPlayerProps): ReactElement {
  const mediaRef = useRef<HTMLVideoElement & HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState(false)
  const [buffering, setBuffering] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [volume, setVolume] = useState(1)
  const [muted, setMuted] = useState(false)
  const [speedIdx, setSpeedIdx] = useState(1)

  const playbackRate = SPEEDS[speedIdx] ?? 1

  useEffect(() => {
    const el = mediaRef.current
    if (el) el.playbackRate = playbackRate
  }, [playbackRate, src])

  const togglePlay = (): void => {
    const el = mediaRef.current
    if (!el) return
    if (el.paused) {
      void el.play().catch(() => {})
    } else {
      el.pause()
    }
  }

  const handleSeek = (val: number): void => {
    const el = mediaRef.current
    if (!el) return
    el.currentTime = val
    setCurrentTime(val)
  }

  const handleVolumeChange = (val: number): void => {
    const el = mediaRef.current
    setVolume(val)
    setMuted(val === 0)
    if (el) {
      el.volume = val
      el.muted = val === 0
    }
  }

  const toggleMute = (): void => {
    const el = mediaRef.current
    const nextMuted = !muted
    setMuted(nextMuted)
    if (el) el.muted = nextMuted
  }

  const cycleSpeed = (): void => {
    setSpeedIdx((i) => (i + 1) % SPEEDS.length)
  }

  const enterFullscreen = (): void => {
    const el = mediaRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null
    if (!el) return
    if (el.requestFullscreen) {
      void el.requestFullscreen().catch(() => {})
    } else if (el.webkitEnterFullscreen) {
      el.webkitEnterFullscreen()
    }
  }

  const handleMediaError = (el: HTMLMediaElement | null): void => {
    setBuffering(false)
    const code = el?.error?.code
    if (code === 2) {
      if (onNetworkError) {
        onNetworkError('Stream connection was interrupted while reading media bytes. Tap Retry or Download.')
        return
      }
    }
    onCodecError?.('This video format or codec is not supported for browser playback.')
  }

  if (kind === 'audio') {
    return (
      <div className={styles.audioStage}>
        <div className={styles.audioCard}>
          <div className={styles.audioArtwork}>
            <Music size={34} color="var(--accent-blue)" />
          </div>
          <div className={styles.audioMeta}>
            <div className={styles.audioTitle}>{fileName}</div>
            <div className={styles.audioSub}>
              {fileSize ? `${fileSize} · ` : ''}
              {streamMode === 'progressive' ? 'Streaming P2P' : 'Ready'}
            </div>
          </div>

          <audio
            ref={mediaRef}
            src={src}
            preload="metadata"
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onWaiting={() => setBuffering(true)}
            onCanPlay={() => setBuffering(false)}
            onPlaying={() => setBuffering(false)}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
            onError={() => onCodecError?.()}
          />

          <div className={styles.seekRow}>
            <span>{formatTime(currentTime)}</span>
            <input
              type="range"
              className={styles.seekSlider}
              min={0}
              max={duration > 0 ? duration : 1}
              step={0.1}
              value={Math.min(currentTime, duration > 0 ? duration : 1)}
              onChange={(e) => handleSeek(Number(e.target.value))}
              aria-label="Audio timeline"
            />
            <span>{formatTime(duration)}</span>
          </div>

          <div className={styles.audioTransport}>
            <button
              type="button"
              className={styles.pdfControlBtn}
              onClick={cycleSpeed}
              aria-label="Playback speed"
            >
              <span style={{ fontSize: 11, fontWeight: 600 }}>{playbackRate}x</span>
            </button>
            {onPrevTrack && (
              <button type="button" className={styles.pdfControlBtn} onClick={onPrevTrack} aria-label="Previous track">
                <SkipBack size={16} />
              </button>
            )}
            <button type="button" className={styles.playMainBtn} onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play'}>
              {buffering ? <Loader2 size={20} className="spinning" /> : playing ? <Pause size={20} /> : <Play size={20} />}
            </button>
            {onNextTrack && (
              <button type="button" className={styles.pdfControlBtn} onClick={onNextTrack} aria-label="Next track">
                <SkipForward size={16} />
              </button>
            )}
            <button type="button" className={styles.pdfControlBtn} onClick={toggleMute} aria-label="Mute toggle">
              {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
            </button>
          </div>

          <div className={styles.volumeRow}>
            <Volume2 size={14} color="var(--text-tertiary)" />
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              onChange={(e) => handleVolumeChange(Number(e.target.value))}
              className={styles.volumeSlider}
              aria-label="Volume"
            />
            {onDownload && (
              <button type="button" className={styles.pdfControlBtn} onClick={onDownload} aria-label="Download audio">
                <Download size={14} />
              </button>
            )}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className={styles.imageStageWrap}>
      <div className={styles.pdfBanner}>
        <span className={styles.pdfPageLabel} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>
          {streamMode === 'progressive' ? 'Progressive P2P Stream' : 'Buffered Playback'}
          {fileSize ? ` · ${fileSize}` : ''}
          {duration > 0 ? ` · ${formatTime(currentTime)} / ${formatTime(duration)}` : ''}
          {buffering ? ' · Buffering…' : ''}
        </span>
        <div className={styles.pdfControls} style={{ flexShrink: 0 }}>
          <button type="button" className={styles.pdfControlBtn} onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play'}>
            {playing ? <Pause size={14} /> : <Play size={14} />}
          </button>
          <button type="button" className={styles.pdfControlBtn} onClick={toggleMute} aria-label="Mute toggle">
            {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={muted ? 0 : volume}
            onChange={(e) => handleVolumeChange(Number(e.target.value))}
            style={{ width: 54, accentColor: 'var(--accent-blue)' }}
            aria-label="Volume"
          />
          <button type="button" className={styles.pdfControlBtn} onClick={cycleSpeed} title="Playback speed">
            <span style={{ fontSize: 11, fontWeight: 600 }}>{playbackRate}x</span>
          </button>
          <button type="button" className={styles.pdfControlBtn} onClick={enterFullscreen} aria-label="Fullscreen">
            <Maximize2 size={14} />
          </button>
          {onDownload && (
            <button type="button" className={styles.pdfControlBtn} onClick={onDownload} aria-label="Download">
              <Download size={14} />
            </button>
          )}
          {onRetry && (
            <button type="button" className={styles.pdfControlBtn} onClick={onRetry} aria-label="Reload stream">
              <RefreshCw size={14} />
            </button>
          )}
        </div>
      </div>

      <div className={styles.mediaStage} style={{ position: 'relative' }}>
        {buffering && (
          <div className={styles.bufferingPill}>
            <Loader2 size={14} className="spinning" />
            <span>Buffering…</span>
          </div>
        )}
        <video
          ref={mediaRef}
          src={src}
          controls
          playsInline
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
          onError={(e) => handleMediaError(e.currentTarget)}
        />
      </div>

      {duration > 0 && (
        <div
          className={styles.seekRow}
          style={{
            padding: '6px 12px',
            background: 'var(--bg-secondary)',
            borderTop: '1px solid var(--border-secondary)'
          }}
        >
          <span>{formatTime(currentTime)}</span>
          <input
            type="range"
            className={styles.seekSlider}
            min={0}
            max={duration}
            step={0.1}
            value={Math.min(currentTime, duration)}
            onChange={(e) => handleSeek(Number(e.target.value))}
            aria-label="Video timeline"
          />
          <span>{formatTime(duration)}</span>
        </div>
      )}
    </div>
  )
}
