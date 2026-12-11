import { useEffect, useMemo, useState } from 'react'
import {
  Music,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Shuffle,
  Repeat,
  Volume2,
  VolumeX,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  Search
} from 'lucide-react'
import { useNas } from '../context/NasContext'
import { useDevices } from '../context/useDevices'
import { formatFileSize } from '../data/FileItem'
import styles from './NasPages.module.css'

interface AudioMeta {
  title?: string
  artist?: string
  album?: string
  durationSec?: number
  codec?: string
}

function fmtSec(sec?: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '--:--'
  const w = Math.floor(sec)
  const m = Math.floor(w / 60)
  const s = w % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

export default function MusicPage(): JSX.Element {
  const { activeDevice } = useDevices()
  const {
    indexEntries,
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
    cycleMusicRepeat
  } = useNas()

  const [query, setQuery] = useState('')
  const [tagsByPath, setTagsByPath] = useState<Record<string, AudioMeta>>({})

  const allTracks = useMemo(() => indexEntries.filter((e) => e.type === 'audio'), [indexEntries])

  const filteredTracks = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return allTracks
    return allTracks.filter((t) => {
      const meta = tagsByPath[t.file.path]
      return (
        t.name.toLowerCase().includes(q) ||
        (meta?.artist || '').toLowerCase().includes(q) ||
        (meta?.album || '').toLowerCase().includes(q) ||
        (meta?.title || '').toLowerCase().includes(q)
      )
    })
  }, [allTracks, query, tagsByPath])

  // Incrementally probe visible local audio tags (up to first 40 tracks per render pass) without blocking UI
  useEffect(() => {
    if (!activeDevice || activeDevice.source === 'remote' || !window.deviceApi.probeAudio) return
    let cancelled = false
    const toProbe = filteredTracks.slice(0, 40).filter((t) => !tagsByPath[t.file.path])
    if (toProbe.length === 0) return

    void (async () => {
      for (const item of toProbe) {
        if (cancelled) break
        const meta = await window.deviceApi.probeAudio?.(item.file.path).catch(() => null)
        if (!cancelled && meta && meta.ffprobeAvailable) {
          setTagsByPath((prev) => ({
            ...prev,
            [item.file.path]: {
              title: meta.title,
              artist: meta.artist,
              album: meta.album,
              durationSec: meta.durationSec,
              codec: meta.codec
            }
          }))
        }
      }
    })()

    return () => {
      cancelled = true
    }
  }, [activeDevice, filteredTracks, tagsByPath])

  const activeTags = currentTrack ? tagsByPath[currentTrack.path] : undefined

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.titleBlock}>
          <h1 className={styles.title}>Portable Cloud Music ({filteredTracks.length})</h1>
          <span className={styles.subtitle}>
            Streams directly from {activeDevice?.name || 'mounted storage'} with queue, shuffle, repeat, and ID3 tag reading
          </span>
        </div>
        <div className={styles.headerActions}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Search size={13} color="var(--text-tertiary)" />
            <input
              type="text"
              className={styles.input}
              placeholder="Search tracks, artist, album…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          {filteredTracks.length > 0 && (
            <button
              type="button"
              className={`${styles.btn} ${styles.btnPrimary}`}
              onClick={() =>
                playTrackNow(
                  filteredTracks[0].file,
                  filteredTracks.map((t) => t.file)
                )
              }
            >
              <Play size={13} /> Play All
            </button>
          )}
        </div>
      </header>

      {/* Player Deck */}
      <section className={styles.card}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 200, flex: 1 }}>
            <div
              style={{
                width: 46,
                height: 46,
                borderRadius: 'var(--radius-md)',
                background: 'var(--accent-blue-soft)',
                color: 'var(--accent-blue)',
                display: 'grid',
                placeItems: 'center',
                flexShrink: 0
              }}
            >
              <Music size={22} />
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 600, fontSize: 13.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {activeTags?.title || currentTrack?.name || 'No track selected'}
              </div>
              <div className={styles.statMeta}>
                {currentTrack
                  ? `${activeTags?.artist || 'Unknown Artist'}${activeTags?.album ? ` · ${activeTags.album}` : ''}`
                  : 'Click any track below to start streaming'}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              className={styles.btn}
              onClick={toggleMusicShuffle}
              style={musicShuffle ? { borderColor: 'var(--accent-blue)', color: 'var(--accent-blue)' } : undefined}
              title="Shuffle"
            >
              <Shuffle size={14} />
            </button>
            <button type="button" className={styles.btn} onClick={playPrevTrack} aria-label="Previous track">
              <SkipBack size={14} />
            </button>
            <button type="button" className={`${styles.btn} ${styles.btnPrimary}`} onClick={toggleMusicPlayPause} aria-label={isPlayingMusic ? 'Pause' : 'Play'}>
              {isPlayingMusic ? <Pause size={15} /> : <Play size={15} />}
            </button>
            <button type="button" className={styles.btn} onClick={playNextTrack} aria-label="Next track">
              <SkipForward size={14} />
            </button>
            <button
              type="button"
              className={styles.btn}
              onClick={cycleMusicRepeat}
              style={musicRepeat !== 'off' ? { borderColor: 'var(--accent-blue)', color: 'var(--accent-blue)' } : undefined}
              title={`Repeat: ${musicRepeat}`}
            >
              <Repeat size={14} />
              <span style={{ fontSize: 10.5 }}>{musicRepeat === 'one' ? '1' : musicRepeat === 'all' ? 'All' : 'Off'}</span>
            </button>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button type="button" className={styles.btn} onClick={toggleMusicMute} aria-label="Toggle mute">
              {musicMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={musicMuted ? 0 : musicVolume}
              onChange={(e) => setMusicVolume(Number(e.target.value))}
              style={{ width: 90, accentColor: 'var(--accent-blue)' }}
              aria-label="Volume"
            />
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 11, color: 'var(--text-tertiary)' }}>
          <span>{fmtSec(musicCurrentTime)}</span>
          <input
            type="range"
            min={0}
            max={musicDuration > 0 ? musicDuration : 1}
            step={0.2}
            value={Math.min(musicCurrentTime, musicDuration > 0 ? musicDuration : 1)}
            onChange={(e) => seekMusic(Number(e.target.value))}
            style={{ flex: 1, accentColor: 'var(--accent-blue)' }}
            aria-label="Audio seek"
          />
          <span>{fmtSec(musicDuration)}</span>
        </div>
      </section>

      <div className={styles.grid2}>
        <section className={styles.card}>
          <div className={styles.cardHeader}>
            <span className={styles.cardTitle}>Music Library</span>
          </div>
          {filteredTracks.length === 0 ? (
            <div className={styles.empty}>No audio files found on this storage location.</div>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Track</th>
                    <th>Artist / Album</th>
                    <th>Duration</th>
                    <th>Format</th>
                    <th>Size</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredTracks.slice(0, 200).map((entry) => {
                    const meta = tagsByPath[entry.file.path]
                    const isCurrent = currentTrack?.path === entry.file.path
                    return (
                      <tr key={entry.id} style={isCurrent ? { background: 'var(--accent-blue-soft)' } : undefined}>
                        <td>
                          <strong>{meta?.title || entry.name}</strong>
                        </td>
                        <td className={styles.statMeta}>
                          {meta?.artist || '—'}
                          {meta?.album ? ` · ${meta.album}` : ''}
                        </td>
                        <td className={styles.statMeta}>{fmtSec(meta?.durationSec)}</td>
                        <td>
                          <span className={styles.pill}>{(meta?.codec || entry.extension || 'AUDIO').toUpperCase()}</span>
                        </td>
                        <td>{formatFileSize(String(entry.sizeBytes))}</td>
                        <td>
                          <div style={{ display: 'inline-flex', gap: 5 }}>
                            <button
                              type="button"
                              className={styles.btn}
                              onClick={() =>
                                playTrackNow(
                                  entry.file,
                                  filteredTracks.map((t) => t.file)
                                )
                              }
                            >
                              <Play size={12} />
                            </button>
                            <button
                              type="button"
                              className={styles.btn}
                              onClick={() => enqueueTrack(entry.file)}
                              title="Add to queue"
                            >
                              <Plus size={12} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className={styles.card}>
          <div className={styles.cardHeader}>
            <span className={styles.cardTitle}>Up Next Queue ({musicQueue.length})</span>
            {musicQueue.length > 0 && (
              <button type="button" className={styles.btn} onClick={clearMusicQueue}>
                <Trash2 size={12} /> Clear
              </button>
            )}
          </div>
          {musicQueue.length === 0 ? (
            <div className={styles.empty}>Queue is empty. Add tracks with + or click Play on any song.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 420, overflowY: 'auto' }}>
              {musicQueue.map((track, idx) => (
                <div
                  key={`${track.path}_${idx}`}
                  className={styles.listRow}
                  style={
                    currentTrack?.path === track.path ? { borderColor: 'var(--accent-blue)', background: 'var(--accent-blue-soft)' } : undefined
                  }
                >
                  <button
                    type="button"
                    onClick={() => playTrackNow(track)}
                    style={{ flex: 1, textAlign: 'left', fontSize: 12.5, fontWeight: 500, color: 'var(--text-primary)', cursor: 'pointer', minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
                  >
                    {idx + 1}. {track.name}
                  </button>
                  <div style={{ display: 'inline-flex', gap: 4 }}>
                    <button type="button" className={styles.btn} disabled={idx === 0} onClick={() => moveInQueue(idx, idx - 1)} aria-label="Move up">
                      <ArrowUp size={12} />
                    </button>
                    <button type="button" className={styles.btn} disabled={idx === musicQueue.length - 1} onClick={() => moveInQueue(idx, idx + 1)} aria-label="Move down">
                      <ArrowDown size={12} />
                    </button>
                    <button type="button" className={styles.btn} onClick={() => removeFromQueue(track.path)} aria-label="Remove from queue">
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
