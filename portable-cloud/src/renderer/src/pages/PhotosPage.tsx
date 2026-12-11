import { useState, useMemo, useEffect, useRef } from 'react'
import { Search, X, FolderPlus, Trash2, CheckSquare, Plus } from 'lucide-react'
import PhotoCard from '../components/PhotoCard/PhotoCard'
import Lightbox from '../components/Lightbox/Lightbox'
import { filesToPhotos, Photo } from '../data/Photo'
import { useDevices } from '../context/useDevices'
import { useNas } from '../context/NasContext'
import styles from './PhotosPage.module.css'

const initialPhotoBatch = 120
type PhotoSort = 'newest' | 'oldest' | 'largest' | 'name'
type SmartCollection = 'all' | 'recent' | 'screenshots' | 'largest'

function PhotosPage(): JSX.Element {
  const [lightboxIndex, setLightboxIndex] = useState(-1)
  const { activeDevice, isLoadingFiles } = useDevices()
  const { albums, createAlbum, renameAlbum, deleteAlbum, addPhotosToAlbum, removePhotoFromAlbum } = useNas()

  const [searchQuery, setSearchQuery] = useState('')
  const [sortBy, setSortBy] = useState<PhotoSort>('newest')
  const [folderFilter, setFolderFilter] = useState('all')
  const [collection, setCollection] = useState<SmartCollection>('all')
  const [selectedAlbumId, setSelectedAlbumId] = useState<string | null>(null)
  const [newAlbumName, setNewAlbumName] = useState('')
  const [showNewAlbum, setShowNewAlbum] = useState(false)
  const [renamingAlbumId, setRenamingAlbumId] = useState<string | null>(null)
  const [selectMode, setSelectMode] = useState(false)
  const [selectedPhotoPaths, setSelectedPhotoPaths] = useState<string[]>([])
  const [visibleState, setVisibleState] = useState({ key: '', count: initialPhotoBatch })
  const loadMoreRef = useRef<HTMLDivElement>(null)

  const rawPhotos = useMemo(() => filesToPhotos(activeDevice?.files ?? []), [activeDevice?.files])
  const folders = useMemo(() => Array.from(new Set(rawPhotos.map((p) => p.folder))).sort(), [rawPhotos])
  const activeAlbum = useMemo(() => albums.find((a) => a.id === selectedAlbumId) ?? null, [albums, selectedAlbumId])

  const photos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const recentCutoff = Date.now() - 14 * 24 * 60 * 60 * 1000
    let list = rawPhotos.filter((p) => {
      if (activeAlbum && !activeAlbum.photoPaths.includes(p.path || p.id)) return false
      if (folderFilter !== 'all' && p.folder !== folderFilter) return false
      if (collection === 'screenshots' && !/screenshot|screen shot|capture|snip/i.test(p.name)) return false
      if (collection === 'recent' && (Date.parse(p.date) || 0) < recentCutoff) return false
      if (q && !p.name.toLowerCase().includes(q)) return false
      return true
    })

    if (collection === 'largest' || sortBy === 'largest') {
      list = [...list].sort((a, b) => (b.rawSize || 0) - (a.rawSize || 0))
    } else {
      list = [...list].sort((a, b) => {
        if (sortBy === 'oldest') return (Date.parse(a.date) || 0) - (Date.parse(b.date) || 0)
        if (sortBy === 'name') return a.name.localeCompare(b.name, undefined, { numeric: true })
        return (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0)
      })
    }
    return collection === 'largest' ? list.slice(0, 60) : list
  }, [rawPhotos, activeAlbum, folderFilter, collection, searchQuery, sortBy])

  const photoIndexes = useMemo(() => new Map(photos.map((photo, index) => [photo.id, index])), [photos])
  const collectionKey = `${activeDevice?.id ?? 'none'}:${photos.length}:${folderFilter}:${sortBy}:${searchQuery}:${collection}:${selectedAlbumId ?? ''}`
  const visibleCount = visibleState.key === collectionKey ? visibleState.count : initialPhotoBatch
  const visiblePhotos = useMemo(() => photos.slice(0, visibleCount), [photos, visibleCount])

  // Year -> Month -> Day chronological timeline grouping
  const timelineGroups = useMemo(() => {
    const map = new Map<string, Photo[]>()
    for (const photo of visiblePhotos) {
      const d = new Date(photo.date)
      const label = Number.isNaN(d.getTime())
        ? 'Unknown Date'
        : `${d.getFullYear()} · ${d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', weekday: 'short' })}`
      const arr = map.get(label) || []
      arr.push(photo)
      map.set(label, arr)
    }
    return Array.from(map.entries())
  }, [visiblePhotos])

  useEffect(() => {
    const sentinel = loadMoreRef.current
    if (!sentinel || visibleCount >= photos.length) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleState((previous) => ({
            key: collectionKey,
            count: Math.min((previous.key === collectionKey ? previous.count : initialPhotoBatch) + initialPhotoBatch, photos.length)
          }))
        }
      },
      { rootMargin: '700px 0px' }
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [collectionKey, visibleCount, photos.length])

  const handleCreateAlbum = (e: React.FormEvent): void => {
    e.preventDefault()
    if (!newAlbumName.trim()) return
    const created = createAlbum(newAlbumName.trim())
    setNewAlbumName('')
    setShowNewAlbum(false)
    setSelectedAlbumId(created.id)
  }

  return (
    <div>
      <div className={styles.header} style={{ flexWrap: 'wrap', gap: 10 }}>
        <h1 className={styles.title}>
          Photos
          <span className={styles.photoCount}>{photos.length} photos</span>
        </h1>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, height: 30, padding: '0 8px', borderRadius: 6, background: 'var(--bg-secondary)', border: '1px solid var(--border-secondary)' }}>
            <Search size={13} color="var(--text-tertiary)" />
            <input
              type="text"
              placeholder="Search photos…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{ width: 140, border: 'none', outline: 'none', background: 'transparent', fontSize: 12, color: 'var(--text-primary)' }}
            />
            {searchQuery && (
              <button type="button" onClick={() => setSearchQuery('')} aria-label="Clear search" style={{ border: 'none', background: 'transparent', color: 'var(--text-tertiary)', cursor: 'pointer' }}>
                <X size={12} />
              </button>
            )}
          </div>
          {folders.length > 1 && (
            <select
              value={folderFilter}
              onChange={(e) => setFolderFilter(e.target.value)}
              aria-label="Filter photo folder"
              style={{ height: 30, padding: '0 8px', borderRadius: 6, border: '1px solid var(--border-secondary)', background: 'var(--bg-secondary)', color: 'var(--text-primary)', fontSize: 12 }}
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
            style={{ height: 30, padding: '0 8px', borderRadius: 6, border: '1px solid var(--border-secondary)', background: 'var(--bg-secondary)', color: 'var(--text-primary)', fontSize: 12 }}
          >
            <option value="newest">Newest</option>
            <option value="oldest">Oldest</option>
            <option value="largest">Largest</option>
            <option value="name">Name A–Z</option>
          </select>
          <button
            type="button"
            onClick={() => {
              setSelectMode((s) => !s)
              setSelectedPhotoPaths([])
            }}
            style={{
              height: 30,
              padding: '0 10px',
              borderRadius: 6,
              border: '1px solid var(--border-primary)',
              background: selectMode ? 'var(--accent-blue)' : 'var(--bg-secondary)',
              color: selectMode ? '#fff' : 'var(--text-primary)',
              fontSize: 12,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              cursor: 'pointer'
            }}
          >
            <CheckSquare size={13} /> Select
          </button>
        </div>
      </div>

      {/* Smart Collections + Albums Bar */}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14, alignItems: 'center' }}>
        {(
          [
            { id: 'all', label: 'All Photos' },
            { id: 'recent', label: 'Recently Added (14d)' },
            { id: 'screenshots', label: 'Screenshots' },
            { id: 'largest', label: 'Largest Images' }
          ] as Array<{ id: SmartCollection; label: string }>
        ).map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => {
              setSelectedAlbumId(null)
              setCollection(c.id)
            }}
            style={{
              padding: '5px 11px',
              borderRadius: 999,
              fontSize: 12,
              fontWeight: 500,
              border: '1px solid var(--border-primary)',
              background: !selectedAlbumId && collection === c.id ? 'var(--accent-blue)' : 'var(--bg-secondary)',
              color: !selectedAlbumId && collection === c.id ? '#fff' : 'var(--text-secondary)',
              cursor: 'pointer'
            }}
          >
            {c.label}
          </button>
        ))}

        {albums.map((alb) => (
          <button
            key={alb.id}
            type="button"
            onClick={() => setSelectedAlbumId(alb.id)}
            style={{
              padding: '5px 11px',
              borderRadius: 999,
              fontSize: 12,
              fontWeight: 500,
              border: '1px solid var(--border-primary)',
              background: selectedAlbumId === alb.id ? 'var(--accent-blue)' : 'var(--bg-secondary)',
              color: selectedAlbumId === alb.id ? '#fff' : 'var(--text-primary)',
              cursor: 'pointer'
            }}
          >
            Album: {alb.name} ({alb.photoPaths.length})
          </button>
        ))}

        <button
          type="button"
          onClick={() => setShowNewAlbum((v) => !v)}
          style={{
            padding: '5px 10px',
            borderRadius: 999,
            fontSize: 12,
            border: '1px dashed var(--border-active)',
            background: 'transparent',
            color: 'var(--text-secondary)',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            cursor: 'pointer'
          }}
        >
          <FolderPlus size={12} /> New Album
        </button>
      </div>

      {showNewAlbum && (
        <form onSubmit={handleCreateAlbum} style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
          <input
            type="text"
            value={newAlbumName}
            onChange={(e) => setNewAlbumName(e.target.value)}
            placeholder="Album title (metadata only — files stay untouched)…"
            style={{ height: 32, padding: '0 10px', borderRadius: 6, border: '1px solid var(--border-primary)', background: 'var(--bg-card)', color: 'var(--text-primary)', fontSize: 12.5, width: 280 }}
          />
          <button type="submit" style={{ height: 32, padding: '0 12px', borderRadius: 6, background: 'var(--accent-blue)', color: '#fff', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
            Create
          </button>
        </form>
      )}

      {activeAlbum && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 12px', marginBottom: 12, borderRadius: 8, background: 'var(--bg-secondary)', border: '1px solid var(--border-primary)', fontSize: 12 }}>
          <span>
            Viewing album <strong>{activeAlbum.name}</strong> (deleting an album never deletes your files)
          </span>
          <div style={{ display: 'flex', gap: 6 }}>
            {renamingAlbumId === activeAlbum.id ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  const input = e.currentTarget.elements.namedItem('albumName') as HTMLInputElement
                  renameAlbum(activeAlbum.id, input.value)
                  setRenamingAlbumId(null)
                }}
                style={{ display: 'inline-flex', gap: 6 }}
              >
                <input name="albumName" defaultValue={activeAlbum.name} style={{ height: 26, padding: '0 6px', fontSize: 12, borderRadius: 4, border: '1px solid var(--border-primary)' }} />
                <button type="submit" style={{ fontSize: 12, cursor: 'pointer' }}>Save</button>
              </form>
            ) : (
              <button type="button" onClick={() => setRenamingAlbumId(activeAlbum.id)} style={{ fontSize: 12, cursor: 'pointer' }}>Rename</button>
            )}
            <button
              type="button"
              onClick={() => {
                deleteAlbum(activeAlbum.id)
                setSelectedAlbumId(null)
              }}
              style={{ fontSize: 12, color: '#dc2626', display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}
            >
              <Trash2 size={12} /> Delete Album
            </button>
          </div>
        </div>
      )}

      {selectMode && selectedPhotoPaths.length > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', marginBottom: 12, borderRadius: 8, background: 'var(--accent-blue-soft)', fontSize: 12 }}>
          <span><strong>{selectedPhotoPaths.length}</strong> photo(s) selected</span>
          {albums.map((alb) => (
            <button
              key={alb.id}
              type="button"
              onClick={() => {
                addPhotosToAlbum(alb.id, selectedPhotoPaths)
                setSelectMode(false)
                setSelectedPhotoPaths([])
              }}
              style={{ padding: '4px 9px', borderRadius: 6, background: 'var(--accent-blue)', color: '#fff', fontSize: 11.5, display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}
            >
              <Plus size={11} /> Add to {alb.name}
            </button>
          ))}
          {activeAlbum && (
            <button
              type="button"
              onClick={() => {
                selectedPhotoPaths.forEach((p) => removePhotoFromAlbum(activeAlbum.id, p))
                setSelectMode(false)
                setSelectedPhotoPaths([])
              }}
              style={{ padding: '4px 9px', borderRadius: 6, background: '#dc2626', color: '#fff', fontSize: 11.5, cursor: 'pointer' }}
            >
              Remove from Album
            </button>
          )}
        </div>
      )}

      {isLoadingFiles && photos.length === 0 ? (
        <div className={styles.photoGrid}>
          {Array.from({ length: 8 }, (_, index) => (
            <div key={index} className={`${styles.loadingCard} ${styles.skeleton}`} />
          ))}
        </div>
      ) : (
        photos.length === 0 && <div className={styles.empty}>No photos matched this view or album.</div>
      )}

      {timelineGroups.map(([date, dayPhotos]) => (
        <div key={date} className={styles.dateGroup}>
          <div className={styles.dateLabel}>{date}</div>
          <div className={styles.photoGrid}>
            {dayPhotos.map((photo) => {
              const keyPath = photo.path || photo.id
              const isSelected = selectMode && selectedPhotoPaths.includes(keyPath)
              const globalIndex = photoIndexes.get(photo.id) ?? 0
              return (
                <div
                  key={photo.id}
                  style={isSelected ? { outline: '2px solid var(--accent-blue)', borderRadius: 8 } : undefined}
                >
                  <PhotoCard
                    photo={photo}
                    onClick={() => {
                      if (selectMode) {
                        setSelectedPhotoPaths((prev) =>
                          prev.includes(keyPath) ? prev.filter((x) => x !== keyPath) : [...prev, keyPath]
                        )
                      } else {
                        setLightboxIndex(globalIndex)
                      }
                    }}
                  />
                </div>
              )
            })}
          </div>
        </div>
      ))}

      {visibleCount < photos.length && (
        <div ref={loadMoreRef} className={styles.loadMore} aria-hidden="true">
          <div className={styles.loadingCard} />
          <div className={styles.loadingCard} />
          <div className={styles.loadingCard} />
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
