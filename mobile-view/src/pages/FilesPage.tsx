import { useState, useMemo, useEffect, useRef, type ReactElement } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  LayoutGrid, List, Search, X, ArrowLeft, ArrowRight, RefreshCw, FolderTree, Copy, Check, Download, Eye, CheckSquare
} from 'lucide-react'
import Breadcrumb from '../components/Breadcrumb/Breadcrumb'
import FileCard from '../components/FileCard/FileCard'
import FileViewer from '../components/FileViewer/FileViewer'
import { FileItem, formatFileSize } from '../data/FileItem'
import { useDevices } from '../context/DeviceContext'
import { useP2P } from '../context/P2PContext'
import styles from './FilesPage.module.css'

const emptyFolderPath: string[] = []
const initialFileBatch = 150

type SortKey = 'name-asc' | 'name-desc' | 'size-desc' | 'size-asc' | 'date-desc' | 'date-asc' | 'type'
type FilterMode = 'all' | 'favorites' | 'recent'
type TypeFilter = 'all' | 'image' | 'video' | 'audio' | 'document' | 'code' | 'archive'

interface SearchHit {
  file: FileItem
  folderNames: string[]
  relativeDir: string
}

function getExtension(name: string): string {
  const idx = name.lastIndexOf('.')
  return idx > 0 ? name.slice(idx + 1).toLowerCase() : '--'
}

function collectDriveHits(items: FileItem[], queryLower: string, parents: string[] = []): SearchHit[] {
  const out: SearchHit[] = []
  for (const item of items) {
    const ext = getExtension(item.name)
    if (item.name.toLowerCase().includes(queryLower) || (ext !== '--' && ext.includes(queryLower))) {
      out.push({
        file: item,
        folderNames: parents,
        relativeDir: parents.length > 0 ? `/${parents.join('/')}` : '/'
      })
    }
    if (item.type === 'folder' && item.children && item.children.length > 0) {
      out.push(...collectDriveHits(item.children, queryLower, [...parents, item.name]))
    }
  }
  return out
}

function sortItems(items: FileItem[], sortKey: SortKey, foldersFirst: boolean): FileItem[] {
  return [...items].sort((a, b) => {
    if (foldersFirst) {
      const aFolder = a.type === 'folder' ? 0 : 1
      const bFolder = b.type === 'folder' ? 0 : 1
      if (aFolder !== bFolder) return aFolder - bFolder
    }
    switch (sortKey) {
      case 'name-desc':
        return b.name.localeCompare(a.name, undefined, { numeric: true, sensitivity: 'base' })
      case 'size-desc':
        return (Number(b.size || 0) || 0) - (Number(a.size || 0) || 0)
      case 'size-asc':
        return (Number(a.size || 0) || 0) - (Number(b.size || 0) || 0)
      case 'date-desc':
        return (Date.parse(b.modified || '') || 0) - (Date.parse(a.modified || '') || 0)
      case 'date-asc':
        return (Date.parse(a.modified || '') || 0) - (Date.parse(b.modified || '') || 0)
      case 'type':
        return (a.type || '').localeCompare(b.type || '') || a.name.localeCompare(b.name, undefined, { numeric: true })
      case 'name-asc':
      default:
        return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
    }
  })
}

function FilesPage(): ReactElement {
  const [view, setView] = useState<'grid' | 'list'>('grid')
  const [openedFile, setOpenedFile] = useState<FileItem | null>(null)
  const [infoHit, setInfoHit] = useState<SearchHit | null>(null)
  const [searchInput, setSearchInput] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [searchScope, setSearchScope] = useState<'folder' | 'drive'>('folder')
  const [sortKey, setSortKey] = useState<SortKey>('name-asc')
  const [foldersFirst, setFoldersFirst] = useState(true)
  const [filterMode, setFilterMode] = useState<FilterMode>('all')
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all')
  const [forwardStack, setForwardStack] = useState<string[][]>([])
  const [selectMode, setSelectMode] = useState(false)
  const [selectedPaths, setSelectedPaths] = useState<string[]>([])
  const [batchBusy, setBatchBusy] = useState(false)
  const [copiedNotice, setCopiedNotice] = useState<string | null>(null)
  const { activeDevice, isLoadingFiles, fileError, reloadActiveDevice, getFolderPath, setFolderPath } = useDevices()
  const {
    recentFiles, recordRecentFile, isFavorite,
    connectionStage, recoveryAttempt, reconnectNow, downloadRemoteFile
  } = useP2P()
  const [visibleState, setVisibleState] = useState({ key: '', count: initialFileBatch })
  const loadMoreRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(searchInput.trim()), 180)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  const folderNames = activeDevice ? getFolderPath(activeDevice.id) : emptyFolderPath

  const pathStack = useMemo(() => {
    if (!activeDevice) return []
    const levels = [{ name: activeDevice.name, items: activeDevice.files ?? [] }]
    let items = levels[0].items
    for (const name of folderNames) {
      const folder = items.find((item) => item.name === name && item.type === 'folder')
      if (!folder?.children) break
      levels.push({ name: folder.name, items: folder.children })
      items = folder.children
    }
    return levels
  }, [activeDevice, folderNames])

  const currentLevel = pathStack[pathStack.length - 1] ?? {
    name: 'Remote Drive',
    items: [] as FileItem[]
  }

  const displayedHits = useMemo<SearchHit[]>(() => {
    const q = debouncedQuery.toLowerCase()
    if (q && searchScope === 'drive' && activeDevice && filterMode === 'all') {
      const matches = collectDriveHits(activeDevice.files ?? [], q)
      const sorted = sortItems(matches.map((m) => m.file), sortKey, foldersFirst)
      const byRef = new Map(matches.map((m) => [m.file, m]))
      return sorted.map((file) => byRef.get(file)!)
    }

    let base: FileItem[] = currentLevel.items
    if (filterMode === 'recent') {
      base = recentFiles
    } else if (filterMode === 'favorites' && activeDevice) {
      base = currentLevel.items.filter((item) => isFavorite(activeDevice.id, item.path))
    }

    const searched = q
      ? base.filter((item) => {
          const ext = getExtension(item.name)
          return item.name.toLowerCase().includes(q) || (ext !== '--' && ext.includes(q))
        })
      : base
    const typed = typeFilter === 'all' ? searched : searched.filter((item) => item.type === typeFilter)
    const sorted = sortItems(typed, sortKey, foldersFirst)
    const relativeDir = folderNames.length > 0 ? `/${folderNames.join('/')}` : '/'
    return sorted.map((file) => ({ file, folderNames, relativeDir }))
  }, [currentLevel.items, filterMode, recentFiles, activeDevice, isFavorite, debouncedQuery, searchScope, typeFilter, sortKey, foldersFirst, folderNames])

  const breadcrumbPath = useMemo(() => pathStack.map((p) => p.name), [pathStack])
  const listKey = `${activeDevice?.id ?? 'none'}:${breadcrumbPath.join('/')}:${debouncedQuery}:${searchScope}:${filterMode}:${typeFilter}:${sortKey}:${foldersFirst}`
  const visibleCount = visibleState.key === listKey ? visibleState.count : initialFileBatch
  const visibleHits = useMemo(
    () => displayedHits.slice(0, visibleCount),
    [displayedHits, visibleCount]
  )

  useEffect(() => {
    const sentinel = loadMoreRef.current
    if (!sentinel || visibleCount >= displayedHits.length) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleState((previous) => ({
            key: listKey,
            count: Math.min(
              (previous.key === listKey ? previous.count : initialFileBatch) + initialFileBatch,
              displayedHits.length
            )
          }))
        }
      },
      { rootMargin: '500px 0px' }
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [listKey, visibleCount, displayedHits.length])

  const handleCopyName = async (name: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(name)
      setCopiedNotice(`Copied "${name}"`)
      window.setTimeout(() => setCopiedNotice((cur) => (cur === `Copied "${name}"` ? null : cur)), 2000)
    } catch {
      // Clipboard blocked on non-HTTPS fallback
    }
  }

  const handleFileClick = (hit: SearchHit): void => {
    const { file } = hit
    if (selectMode) {
      if (file.type === 'folder') return
      setSelectedPaths((prev) =>
        prev.includes(file.path) ? prev.filter((p) => p !== file.path) : [...prev, file.path]
      )
      return
    }
    if (file.type === 'folder' && file.children) {
      if (activeDevice) {
        const nextFolders = debouncedQuery && searchScope === 'drive' && filterMode === 'all'
          ? [...hit.folderNames, file.name]
          : [...folderNames, file.name]
        setForwardStack([])
        setFilterMode('all')
        setSearchInput('')
        setDebouncedQuery('')
        setFolderPath(activeDevice.id, nextFolders)
      }
    } else {
      recordRecentFile(file)
      setOpenedFile(file)
    }
  }

  const handleBackFolder = (): void => {
    if (activeDevice && folderNames.length > 0) {
      setForwardStack((prev) => [folderNames, ...prev].slice(0, 15))
      setSearchInput('')
      setDebouncedQuery('')
      setSelectedPaths([])
      setFolderPath(activeDevice.id, folderNames.slice(0, -1))
    }
  }

  const handleForwardFolder = (): void => {
    if (activeDevice && forwardStack.length > 0) {
      const [nextFolders, ...rest] = forwardStack
      setForwardStack(rest)
      setSearchInput('')
      setDebouncedQuery('')
      setSelectedPaths([])
      setFolderPath(activeDevice.id, nextFolders)
    }
  }

  const handleBreadcrumbNavigate = (index: number): void => {
    if (activeDevice) {
      setForwardStack([])
      setSearchInput('')
      setDebouncedQuery('')
      setSelectedPaths([])
      setFolderPath(activeDevice.id, folderNames.slice(0, index))
    }
  }

  const handleBatchDownload = async (): Promise<void> => {
    if (!activeDevice || selectedPaths.length === 0 || batchBusy) return
    const filesToDownload = displayedHits
      .map((h) => h.file)
      .filter((f) => f.type !== 'folder' && selectedPaths.includes(f.path))
    if (filesToDownload.length === 0) return
    setBatchBusy(true)
    try {
      for (const file of filesToDownload) {
        await downloadRemoteFile(activeDevice, file)
      }
      setSelectedPaths([])
      setSelectMode(false)
    } finally {
      setBatchBusy(false)
    }
  }

  const connectionBanner = (() => {
    if (connectionStage === 'interrupted') {
      return { text: 'Connection interrupted. Preparing to reconnect…', showRetry: true }
    }
    if (connectionStage === 'reconnecting') {
      return { text: `Reconnecting to host (attempt ${Math.max(1, recoveryAttempt)})…`, showRetry: false }
    }
    if (connectionStage === 'reconnection_failed') {
      return { text: 'Reconnection failed. Check your network and try again.', showRetry: true }
    }
    if (connectionStage === 'storage_disconnected') {
      return { text: 'Host storage device was disconnected. Waiting for reconnection.', showRetry: true }
    }
    return null
  })()

  return (
    <div>
      <div className={styles.header}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {folderNames.length > 0 && !(debouncedQuery && searchScope === 'drive') && (
            <button
              type="button"
              className={styles.viewBtn}
              onClick={handleBackFolder}
              aria-label="Back folder"
            >
              <ArrowLeft size={17} />
            </button>
          )}
          {forwardStack.length > 0 && !(debouncedQuery && searchScope === 'drive') && (
            <button
              type="button"
              className={styles.viewBtn}
              onClick={handleForwardFolder}
              aria-label="Forward folder"
            >
              <ArrowRight size={17} />
            </button>
          )}
          <h1 className={styles.title}>Files</h1>
          {activeDevice && (
            <span className={styles.countBadge}>{displayedHits.length}</span>
          )}
        </div>
        <div className={styles.actions}>
          <button
            type="button"
            className={`${styles.viewBtn} ${selectMode ? styles.viewBtnActive : ''}`}
            onClick={() => {
              setSelectMode((v) => !v)
              setSelectedPaths([])
            }}
            aria-label="Select multiple files"
            title="Select multiple files"
          >
            <CheckSquare size={16} />
          </button>
          <button
            type="button"
            className={styles.viewBtn}
            onClick={() => void reloadActiveDevice()}
            disabled={isLoadingFiles || !activeDevice}
            aria-label="Refresh files"
            title="Refresh directory"
          >
            <RefreshCw size={16} className={isLoadingFiles ? styles.spin : ''} />
          </button>
          <select
            className={styles.sortSelect}
            value={sortKey}
            onChange={(e) => setSortKey(e.target.value as SortKey)}
            aria-label="Sort files by"
          >
            <option value="name-asc">Name A–Z</option>
            <option value="name-desc">Name Z–A</option>
            <option value="size-desc">Largest</option>
            <option value="size-asc">Smallest</option>
            <option value="date-desc">Newest</option>
            <option value="date-asc">Oldest</option>
            <option value="type">Type</option>
          </select>
          <button
            type="button"
            className={`${styles.viewBtn} ${view === 'grid' ? styles.viewBtnActive : ''}`}
            onClick={() => setView('grid')}
            aria-label="Grid view"
          >
            <LayoutGrid size={17} />
          </button>
          <button
            type="button"
            className={`${styles.viewBtn} ${view === 'list' ? styles.viewBtnActive : ''}`}
            onClick={() => setView('list')}
            aria-label="List view"
          >
            <List size={17} />
          </button>
        </div>
      </div>

      {copiedNotice && (
        <div className={styles.copiedBanner}>
          <Check size={13} /> <span>{copiedNotice}</span>
        </div>
      )}

      {connectionBanner && (
        <div className={styles.errorBanner}>
          <span>{connectionBanner.text}</span>
          {connectionBanner.showRetry && (
            <button type="button" onClick={() => void reconnectNow()}>
              Reconnect
            </button>
          )}
        </div>
      )}

      <div className={styles.filterPills}>
        {(['all', 'favorites', 'recent'] as const).map((mode) => (
          <button
            key={mode}
            type="button"
            className={`${styles.filterPill} ${filterMode === mode ? styles.filterPillActive : ''}`}
            onClick={() => setFilterMode(mode)}
          >
            {mode === 'all' ? 'All Files' : mode === 'favorites' ? 'Favorites' : 'Recent'}
          </button>
        ))}
        <button
          type="button"
          className={`${styles.filterPill} ${foldersFirst ? styles.filterPillActive : ''}`}
          onClick={() => setFoldersFirst((v) => !v)}
        >
          Folders First
        </button>
        {filterMode === 'all' && (
          <button
            type="button"
            className={`${styles.filterPill} ${searchScope === 'drive' ? styles.filterPillActive : ''}`}
            onClick={() => setSearchScope((prev) => (prev === 'folder' ? 'drive' : 'folder'))}
          >
            <FolderTree size={11} style={{ marginRight: 4, verticalAlign: '-1px' }} />
            {searchScope === 'drive' ? 'Entire Drive' : 'This Folder'}
          </button>
        )}
        <select
          className={styles.sortSelect}
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as TypeFilter)}
          aria-label="Filter by file type"
          style={{ height: 28, borderRadius: 999 }}
        >
          <option value="all">All Types</option>
          <option value="image">Photos</option>
          <option value="video">Videos</option>
          <option value="document">Documents</option>
          <option value="audio">Audio</option>
          <option value="code">Code &amp; Text</option>
          <option value="archive">Archives</option>
        </select>
      </div>

      {selectMode && (
        <div className={styles.copiedBanner} style={{ justifyContent: 'space-between' }}>
          <span>{selectedPaths.length} selected (tap files to select)</span>
          <div style={{ display: 'flex', gap: 8 }}>
            {selectedPaths.length > 0 && (
              <button
                type="button"
                onClick={() => void handleBatchDownload()}
                disabled={batchBusy}
                style={{
                  padding: '4px 10px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--accent-blue)',
                  color: '#fff',
                  fontWeight: 600,
                  fontSize: 12
                }}
              >
                {batchBusy ? 'Downloading…' : `Download (${selectedPaths.length})`}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setSelectMode(false)
                setSelectedPaths([])
              }}
              style={{ fontSize: 12, color: 'var(--text-secondary)' }}
            >
              Done
            </button>
          </div>
        </div>
      )}

      <div className={styles.searchBar}>
        <Search size={15} color="var(--text-tertiary)" />
        <input
          type="text"
          className={styles.searchInput}
          placeholder={
            searchScope === 'drive' && filterMode === 'all'
              ? `Search entire ${activeDevice?.name || 'drive'}…`
              : `Search in ${currentLevel.name}…`
          }
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
        />
        {searchInput && (
          <button
            type="button"
            className={styles.clearSearch}
            onClick={() => { setSearchInput(''); setDebouncedQuery('') }}
            aria-label="Clear search"
          >
            <X size={14} />
          </button>
        )}
      </div>

      {activeDevice && !(debouncedQuery && searchScope === 'drive' && filterMode === 'all') && (
        <Breadcrumb path={breadcrumbPath} onNavigate={handleBreadcrumbNavigate} />
      )}

      {fileError && (
        <div className={styles.errorBanner}>
          <span>{fileError}</span>
          <button type="button" onClick={() => void reloadActiveDevice()}>
            Retry
          </button>
        </div>
      )}

      <AnimatePresence mode="wait">
        <motion.div
          key={`${breadcrumbPath.join('/')}:${debouncedQuery && searchScope === 'drive' ? 'drive-search' : 'folder'}`}
          initial={{ opacity: 0, x: 10 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -10 }}
          transition={{ duration: 0.14 }}
        >
          <div className={view === 'grid' ? styles.grid : styles.list}>
            {activeDevice && displayedHits.length === 0 &&
              (isLoadingFiles ? (
                Array.from({ length: 8 }, (_, index) => (
                  <div
                    key={index}
                    className={view === 'grid' ? styles.fileSkeleton : styles.fileSkeletonRow}
                  >
                    <span />
                    <span />
                    <span />
                  </div>
                ))
              ) : (
                <div className={styles.empty}>
                  {debouncedQuery
                    ? `No matching files for "${debouncedQuery}".`
                    : filterMode === 'favorites'
                    ? 'No starred files in this folder yet. Tap the star icon inside any file preview.'
                    : filterMode === 'recent'
                    ? 'No recently opened files in this session yet.'
                    : currentLevel.name === activeDevice.name
                    ? 'No files found on this remote drive.'
                    : 'This folder is empty.'}
                </div>
              ))}
            {visibleHits.map((hit) => {
              const isSelected = selectMode && selectedPaths.includes(hit.file.path)
              return (
                <div
                  key={hit.file.id}
                  style={
                    isSelected
                      ? { outline: '2px solid var(--accent-blue)', borderRadius: 'var(--radius-lg)' }
                      : undefined
                  }
                >
                  <FileCard
                    file={hit.file}
                    view={view}
                    highlightQuery={debouncedQuery}
                    subtitle={debouncedQuery && searchScope === 'drive' && filterMode === 'all' ? hit.relativeDir : undefined}
                    onInfo={selectMode ? undefined : () => setInfoHit(hit)}
                    onClick={() => handleFileClick(hit)}
                  />
                </div>
              )
            })}
          </div>
          {visibleCount < displayedHits.length && (
            <div ref={loadMoreRef} className={styles.moreSkeleton} aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
          )}
        </motion.div>
      </AnimatePresence>

      {infoHit && (
        <div className={styles.infoOverlay} onClick={() => setInfoHit(null)}>
          <div className={styles.infoSheet} onClick={(e) => e.stopPropagation()}>
            <div className={styles.infoHeader}>
              <h3>File Information</h3>
              <button type="button" className={styles.clearSearch} onClick={() => setInfoHit(null)} aria-label="Close">
                <X size={16} />
              </button>
            </div>
            <div className={styles.infoRows}>
              <div><span>Name</span><strong>{infoHit.file.name}</strong></div>
              <div><span>Type</span><strong>{infoHit.file.type}</strong></div>
              <div><span>Extension</span><strong>{infoHit.file.type === 'folder' ? '--' : getExtension(infoHit.file.name)}</strong></div>
              <div><span>Size</span><strong>{infoHit.file.type === 'folder' ? `${infoHit.file.children?.length ?? 0} items` : formatFileSize(infoHit.file.size)}</strong></div>
              <div><span>Modified</span><strong>{infoHit.file.modified || '--'}</strong></div>
              <div><span>Location</span><strong>{infoHit.relativeDir}</strong></div>
            </div>
            <div className={styles.infoActions}>
              <button type="button" className={styles.infoBtn} onClick={() => void handleCopyName(infoHit.file.name)}>
                <Copy size={14} /> Copy Name
              </button>
              {infoHit.file.type !== 'folder' && activeDevice && (
                <button
                  type="button"
                  className={styles.infoBtn}
                  onClick={() => {
                    const f = infoHit.file
                    setInfoHit(null)
                    void downloadRemoteFile(activeDevice, f)
                  }}
                >
                  <Download size={14} /> Download
                </button>
              )}
              {infoHit.file.type !== 'folder' && (
                <button
                  type="button"
                  className={styles.infoPrimaryBtn}
                  onClick={() => {
                    const f = infoHit.file
                    setInfoHit(null)
                    recordRecentFile(f)
                    setOpenedFile(f)
                  }}
                >
                  <Eye size={14} /> Open
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <FileViewer
        file={openedFile}
        imageSiblings={displayedHits.map((h) => h.file).filter((f) => f.type === 'image')}
        audioSiblings={displayedHits.map((h) => h.file).filter((f) => f.type === 'audio')}
        onSelectFile={(nextFile) => {
          recordRecentFile(nextFile)
          setOpenedFile(nextFile)
        }}
        onClose={() => setOpenedFile(null)}
      />
    </div>
  )
}

export default FilesPage
