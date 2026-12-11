import { useState, useMemo, useEffect, useRef, type ReactElement } from 'react'
import { Search, X } from 'lucide-react'
import PhotoCard from '../components/PhotoCard/PhotoCard'
import Lightbox from '../components/Lightbox/Lightbox'
import { filesToPhotos } from '../data/Photo'
import { useDevices } from '../context/DeviceContext'
import styles from './PhotosPage.module.css'

const initialPhotoBatch = 60

type PhotoSort = 'newest' | 'oldest' | 'name'

function PhotosPage(): ReactElement {
  const [lightboxIndex, setLightboxIndex] = useState(-1)
  const { activeDevice, isLoadingFiles } = useDevices()
  const [searchQuery, setSearchQuery] = useState('')
  const [sortBy, setSortBy] = useState<PhotoSort>('newest')
  const [folderFilter, setFolderFilter] = useState('all')
  const [visibleState, setVisibleState] = useState({ key: '', count: initialPhotoBatch })
  const loadMoreRef = useRef<HTMLDivElement>(null)

  const rawPhotos = useMemo(() => filesToPhotos(activeDevice?.files ?? []), [activeDevice?.files])
  const folders = useMemo(
    () => Array.from(new Set(rawPhotos.map((p) => p.folder))).sort(),
    [rawPhotos]
  )
  const photos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const list = rawPhotos.filter((p) => {
      if (folderFilter !== 'all' && p.folder !== folderFilter) return false
      if (q && !p.name.toLowerCase().includes(q)) return false
      return true
    })
    return [...list].sort((a, b) => {
      if (sortBy === 'oldest') return (Date.parse(a.date) || 0) - (Date.parse(b.date) || 0)
      if (sortBy === 'name') return a.name.localeCompare(b.name, undefined, { numeric: true })
      return (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0)
    })
  }, [rawPhotos, folderFilter, searchQuery, sortBy])

  const photoIndexes = useMemo(
    () => new Map(photos.map((photo, index) => [photo.id, index])),
    [photos]
  )
  const collectionKey = `${activeDevice?.id ?? 'none'}:${photos.length}:${folderFilter}:${sortBy}:${searchQuery}`
  const visibleCount = visibleState.key === collectionKey ? visibleState.count : initialPhotoBatch
  const visiblePhotos = useMemo(() => photos.slice(0, visibleCount), [photos, visibleCount])

  const groupedPhotos = useMemo(() => {
    const groups: Record<string, typeof photos> = {}
    for (const photo of visiblePhotos) {
      const dateKey = new Date(photo.date).toLocaleDateString('en-US', {
        weekday: 'short',
        year: 'numeric',
        month: 'short',
        day: 'numeric'
      })
      if (!groups[dateKey]) groups[dateKey] = []
      groups[dateKey].push(photo)
    }
    return groups
  }, [visiblePhotos])

  useEffect(() => {
    const sentinel = loadMoreRef.current
    if (!sentinel || visibleCount >= photos.length) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleState((previous) => ({
            key: collectionKey,
            count: Math.min(
              (previous.key === collectionKey ? previous.count : initialPhotoBatch) + initialPhotoBatch,
              photos.length
            )
          }))
        }
      },
      { rootMargin: '500px 0px' }
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [collectionKey, visibleCount, photos.length])

  return (
    <div>
      <div className={styles.header}>
        <h1 className={styles.title}>
          Photos
          <span className={styles.photoCount}>{photos.length}</span>
        </h1>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {folders.length > 1 && (
            <select
              value={folderFilter}
              onChange={(e) => setFolderFilter(e.target.value)}
              aria-label="Filter photo folder"
              style={{
                height: 32,
                maxWidth: 130,
                padding: '0 8px',
                borderRadius: 'var(--radius-md)',
                border: '1px solid var(--border-primary)',
                background: 'var(--bg-secondary)',
                color: 'var(--text-primary)',
                fontSize: 12
              }}
            >
              <option value="all">All Folders</option>
              {folders.map((f) => (
                <option key={f} value={f}>{f}</option>
              ))}
            </select>
          )}
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as PhotoSort)}
            aria-label="Sort photos"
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
            <option value="name">Name A–Z</option>
          </select>
        </div>
      </div>

      {rawPhotos.length > 0 && (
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
            placeholder="Search photos by filename…"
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

      {isLoadingFiles && photos.length === 0 ? (
        <div className={styles.photoGrid}>
          {Array.from({ length: 9 }, (_, index) => (
            <div key={index} className={`${styles.loadingCard} ${styles.skeleton}`} />
          ))}
        </div>
      ) : (
        photos.length === 0 && (
          <div className={styles.empty}>No photos found on this remote drive.</div>
        )
      )}

      {Object.entries(groupedPhotos).map(([date, dayPhotos]) => (
        <div key={date} className={styles.dateGroup}>
          <div className={styles.dateLabel}>{date}</div>
          <div className={styles.photoGrid}>
            {dayPhotos.map((photo) => {
              const globalIndex = photoIndexes.get(photo.id) ?? 0
              return (
                <PhotoCard
                  key={photo.id}
                  photo={photo}
                  onClick={() => setLightboxIndex(globalIndex)}
                />
              )
            })}
          </div>
        </div>
      ))}

      {visibleCount < photos.length && (
        <div ref={loadMoreRef} className={styles.loadMore} aria-hidden="true">
          <div className={`${styles.loadingCard} ${styles.skeleton}`} />
          <div className={`${styles.loadingCard} ${styles.skeleton}`} />
          <div className={`${styles.loadingCard} ${styles.skeleton}`} />
        </div>
      )}

      <Lightbox
        photos={photos}
        currentIndex={lightboxIndex}
        isOpen={lightboxIndex >= 0}
        onClose={() => setLightboxIndex(-1)}
        onNavigate={setLightboxIndex}
      />
    </div>
  )
}

export default PhotosPage
