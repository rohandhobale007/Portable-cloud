import { useState, useMemo, useEffect, useRef } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  LayoutGrid,
  List,
  Rows3,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  RefreshCw,
  Search,
  X,
  FolderTree,
  ArrowUpDown,
  Copy,
  Check,
  Eye,
  CheckSquare,
  FolderPlus,
  Pencil,
  Trash2,
  FolderInput,
  PanelRight
} from 'lucide-react'
import Breadcrumb from '../components/Breadcrumb/Breadcrumb'
import FileCard from '../components/FileCard/FileCard'
import { FileItem, formatFileSize } from '../data/FileItem'
import FileViewer from '../components/FileViewer/FileViewer'
import { useDevices } from '../context/useDevices'
import { useP2P } from '../p2p/useP2P'
import styles from './FilesPage.module.css'

const emptyFolderPath: string[] = []
const initialFileBatch = 200
const LAST_LOC_PREFIX = 'portable_cloud_last_path_'

type SortKey = 'name-asc' | 'name-desc' | 'size-desc' | 'size-asc' | 'date-desc' | 'date-asc' | 'type'
type ViewMode = 'grid' | 'list' | 'compact'

interface SearchHit {
  file: FileItem
  folderNames: string[]
  relativeDir: string
}

function getExtension(name: string): string {
  const idx = name.lastIndexOf('.')
  return idx > 0 ? name.slice(idx + 1).toLowerCase() : '--'
}

function collectMatchingItems(
  items: FileItem[],
  queryLower: string,
  parentFolders: string[] = []
): SearchHit[] {
  const hits: SearchHit[] = []
  for (const item of items) {
    const ext = getExtension(item.name)
    if (item.name.toLowerCase().includes(queryLower) || (ext !== '--' && ext.includes(queryLower))) {
      hits.push({
        file: item,
        folderNames: parentFolders,
        relativeDir: parentFolders.length > 0 ? `/${parentFolders.join('/')}` : '/'
      })
    }
    if (item.type === 'folder' && item.children && item.children.length > 0) {
      hits.push(...collectMatchingItems(item.children, queryLower, [...parentFolders, item.name]))
    }
  }
  return hits
}

function parseModifiedMs(modified: string): number {
  const parsed = Date.parse(modified)
  return Number.isFinite(parsed) ? parsed : 0
}

function sortFileList(items: FileItem[], sortKey: SortKey, foldersFirst: boolean): FileItem[] {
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
        return (Number(b.size) || 0) - (Number(a.size) || 0)
      case 'size-asc':
        return (Number(a.size) || 0) - (Number(b.size) || 0)
      case 'date-desc':
        return parseModifiedMs(b.modified) - parseModifiedMs(a.modified)
      case 'date-asc':
        return parseModifiedMs(a.modified) - parseModifiedMs(b.modified)
      case 'type': {
        const extA = a.type === 'folder' ? ' folder' : `${a.type}:${getExtension(a.name)}`
        const extB = b.type === 'folder' ? ' folder' : `${b.type}:${getExtension(b.name)}`
        const cmp = extA.localeCompare(extB)
        return cmp !== 0 ? cmp : a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
      }
      case 'name-asc':
      default:
        return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
    }
  })
}

function isPreviewable(file: FileItem): boolean {
  return (
    ['image', 'video', 'audio', 'code'].includes(file.type) ||
    /\.(pdf|docx?|txt|md|json|csv|log|xml|ya?ml)$/i.test(file.name)
  )
}

function FilesPage({ initialFolder }: { initialFolder: { deviceId: string; folders: string[] } | null }): JSX.Element {
  const [view, setView] = useState<ViewMode>('grid')
  const [openedFile, setOpenedFile] = useState<FileItem | null>(null)
  const [infoHit, setInfoHit] = useState<SearchHit | null>(null)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const { activeDevice, isLoadingFiles, isScanning, refreshDevices } = useDevices()
  const { pushToast, appendActivity, downloadRemoteFile } = useP2P()

  const [navigation, setNavigation] = useState<{ deviceId: string | null; folders: string[] }>({ deviceId: null, folders: [] })
  const [forwardStack, setForwardStack] = useState<string[][]>([])
  const [selectMode, setSelectMode] = useState(false)
  const [selectedPaths, setSelectedPaths] = useState<string[]>([])
  const [searchInput, setSearchInput] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [searchScope, setSearchScope] = useState<'folder' | 'drive'>('folder')
  const [sortKey, setSortKey] = useState<SortKey>('name-asc')
  const [foldersFirst, setFoldersFirst] = useState(true)
  const [copiedNotice, setCopiedNotice] = useState<string | null>(null)
  const [visibleState, setVisibleState] = useState({ key: '', count: initialFileBatch })
  const [confirmDelete, setConfirmDelete] = useState<string[] | null>(null)
  const [newFolderName, setNewFolderName] = useState<string | null>(null)
  const [renameState, setRenameState] = useState<{ path: string; name: string } | null>(null)
  const loadMoreRef = useRef<HTMLDivElement>(null)

  const isLocalHost = Boolean(activeDevice && activeDevice.source !== 'remote')

  // Remember last visited location per drive
  useEffect(() => {
    if (!activeDevice) return
    if (navigation.deviceId === activeDevice.id) return
    try {
      const saved = JSON.parse(localStorage.getItem(`${LAST_LOC_PREFIX}${activeDevice.id}`) || '[]')
      setNavigation({ deviceId: activeDevice.id, folders: Array.isArray(saved) ? saved : [] })
    } catch {
      setNavigation({ deviceId: activeDevice.id, folders: [] })
    }
    setForwardStack([])
    setSelectedPaths([])
  }, [activeDevice?.id, navigation.deviceId])

  useEffect(() => {
    if (initialFolder && initialFolder.deviceId === activeDevice?.id) {
      setNavigation(initialFolder)
      setForwardStack([])
      setSearchInput('')
      localStorage.setItem(`${LAST_LOC_PREFIX}${initialFolder.deviceId}`, JSON.stringify(initialFolder.folders))
    }
  }, [initialFolder])

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(searchInput.trim()), 180)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  const folderNames = navigation.deviceId === activeDevice?.id ? navigation.folders : emptyFolderPath

  const setFoldersAndRemember = (nextFolders: string[], pushForward = false): void => {
    if (!activeDevice) return
    if (pushForward) {
      setForwardStack((prev) => [folderNames, ...prev].slice(0, 20))
    } else {
      setForwardStack([])
    }
    setNavigation({ deviceId: activeDevice.id, folders: nextFolders })
    setSelectedPaths([])
    try {
      localStorage.setItem(`${LAST_LOC_PREFIX}${activeDevice.id}`, JSON.stringify(nextFolders))
    } catch {
      // ignore
    }
  }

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

  const currentLevel = pathStack[pathStack.length - 1] ?? { name: 'No device', items: [] as FileItem[] }
  const breadcrumbPath = useMemo(() => pathStack.map((p) => p.name), [pathStack])

  const currentPhysicalDir = useMemo(() => {
    if (!activeDevice || !isLocalHost) return ''
    const root = (activeDevice.rootPath || activeDevice.id).replace(/[\\/]+$/, '')
    return folderNames.length > 0 ? `${root}\\${folderNames.join('\\')}` : `${root}\\`
  }, [activeDevice, isLocalHost, folderNames])

  const displayedHits = useMemo<SearchHit[]>(() => {
    if (!activeDevice) return []
    const queryLower = debouncedQuery.toLowerCase()
    if (queryLower && searchScope === 'drive') {
      const matches = collectMatchingItems(activeDevice.files ?? [], queryLower)
      const sorted = sortFileList(matches.map((m) => m.file), sortKey, foldersFirst)
      const byRef = new Map(matches.map((m) => [m.file, m]))
      return sorted.map((file) => byRef.get(file)!)
    }

    const baseItems = queryLower
      ? currentLevel.items.filter((item) => {
          const ext = getExtension(item.name)
          return item.name.toLowerCase().includes(queryLower) || (ext !== '--' && ext.includes(queryLower))
        })
      : currentLevel.items

    const sorted = sortFileList(baseItems, sortKey, foldersFirst)
    const relativeDir = folderNames.length > 0 ? `/${folderNames.join('/')}` : '/'
    return sorted.map((file) => ({ file, folderNames, relativeDir }))
  }, [activeDevice, debouncedQuery, searchScope, currentLevel.items, sortKey, foldersFirst, folderNames])

  const listKey = `${activeDevice?.id ?? 'none'}:${breadcrumbPath.join('/')}:${debouncedQuery}:${searchScope}:${sortKey}:${foldersFirst}`
  const visibleCount = visibleState.key === listKey ? visibleState.count : initialFileBatch
  const visibleHits = useMemo(() => displayedHits.slice(0, visibleCount), [displayedHits, visibleCount])

  // Keyboard shortcuts: Ctrl+A (Select All), Backspace (Parent Folder)
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && displayedHits.length > 0) {
        e.preventDefault()
        setSelectMode(true)
        setSelectedPaths(displayedHits.map((h) => h.file.path))
      } else if (e.key === 'Backspace' && folderNames.length > 0 && !openedFile) {
        e.preventDefault()
        setFoldersAndRemember(folderNames.slice(0, -1), true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [displayedHits, folderNames, openedFile])

  useEffect(() => {
    const sentinel = loadMoreRef.current
    if (!sentinel || visibleCount >= displayedHits.length) return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setVisibleState((previous) => ({ key: listKey, count: Math.min((previous.key === listKey ? previous.count : initialFileBatch) + initialFileBatch, displayedHits.length) }))
      }
    }, { rootMargin: '700px 0px' })
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [listKey, visibleCount, displayedHits.length])

  const handleCopyFilename = async (name: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(name)
      setCopiedNotice(`Copied "${name}"`)
      window.setTimeout(() => setCopiedNotice((cur) => (cur === `Copied "${name}"` ? null : cur)), 2000)
    } catch {
      // Clipboard blocked
    }
  }

  const handleFileClick = (hit: SearchHit): void => {
    const { file } = hit
    if (selectMode) {
      setSelectedPaths((prev) => (prev.includes(file.path) ? prev.filter((p) => p !== file.path) : [...prev, file.path]))
      setInfoHit(hit)
      return
    }
    if (file.type === 'folder' && file.children) {
      if (activeDevice) {
        const nextFolders = debouncedQuery && searchScope === 'drive'
          ? [...hit.folderNames, file.name]
          : [...folderNames, file.name]
        setFoldersAndRemember(nextFolders)
        if (debouncedQuery && searchScope === 'drive') {
          setSearchInput('')
          setDebouncedQuery('')
        }
      }
      return
    }
    setInfoHit(hit)
    if (isPreviewable(file)) {
      setOpenedFile(file)
    }
  }

  const handleCreateFolder = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!isLocalHost || !newFolderName?.trim() || !window.deviceApi.mkdirLocal) return
    try {
      await window.deviceApi.mkdirLocal(currentPhysicalDir, newFolderName.trim())
      appendActivity('storage', `Created folder "${newFolderName.trim()}"`, 'success')
      pushToast(`Created folder "${newFolderName.trim()}".`, 'success')
      setNewFolderName(null)
      await refreshDevices()
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not create folder', 'error')
    }
  }

  const handleRenameSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!isLocalHost || !renameState || !window.deviceApi.renameLocal) return
    try {
      await window.deviceApi.renameLocal(renameState.path, renameState.name)
      appendActivity('storage', `Renamed item to "${renameState.name}"`, 'info')
      pushToast(`Renamed to "${renameState.name}".`, 'success')
      setRenameState(null)
      setInfoHit(null)
      await refreshDevices()
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Rename failed', 'error')
    }
  }

  const handleDeleteConfirmed = async (): Promise<void> => {
    if (!isLocalHost || !confirmDelete || !window.deviceApi.deleteLocal) return
    try {
      const res = await window.deviceApi.deleteLocal(confirmDelete)
      appendActivity('storage', `Deleted ${res.deletedCount} item(s)`, 'warning')
      pushToast(`Deleted ${res.deletedCount} item(s).`, 'success')
      setConfirmDelete(null)
      setSelectedPaths([])
      setInfoHit(null)
      await refreshDevices()
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Delete failed', 'error')
    }
  }

  const handleCopyOrMove = async (mode: 'copy' | 'move'): Promise<void> => {
    if (!isLocalHost || selectedPaths.length === 0 || !window.deviceApi.pickFolder || !window.deviceApi.copyOrMoveLocal) return
    const dest = await window.deviceApi.pickFolder(`Select Destination Folder to ${mode === 'copy' ? 'Copy' : 'Move'} To`)
    if (!dest) return
    try {
      const res = await window.deviceApi.copyOrMoveLocal(selectedPaths, dest, mode)
      appendActivity('storage', `${mode === 'copy' ? 'Copied' : 'Moved'} ${res.processedCount} item(s)`, 'success')
      pushToast(`${mode === 'copy' ? 'Copied' : 'Moved'} ${res.processedCount} item(s).`, 'success')
      setSelectedPaths([])
      setSelectMode(false)
      await refreshDevices()
    } catch (err) {
      pushToast(err instanceof Error ? err.message : `${mode} failed`, 'error')
    }
  }

  return (
    <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className={styles.header}>
          <div className={styles.titleRow}>
            <button
              type="button"
              className={styles.viewBtn}
              title="Back"
              disabled={folderNames.length === 0}
              onClick={() => setFoldersAndRemember(folderNames.slice(0, -1), true)}
            >
              <ArrowLeft size={16} />
            </button>
            <button
              type="button"
              className={styles.viewBtn}
              title="Forward"
              disabled={forwardStack.length === 0}
              onClick={() => {
                const [next, ...rest] = forwardStack
                setForwardStack(rest)
                if (activeDevice && next) {
                  setNavigation({ deviceId: activeDevice.id, folders: next })
                }
              }}
            >
              <ArrowRight size={16} />
            </button>
            <button
              type="button"
              className={styles.viewBtn}
              title="Parent Folder (Backspace)"
              disabled={folderNames.length === 0}
              onClick={() => setFoldersAndRemember(folderNames.slice(0, -1))}
            >
              <ArrowUp size={16} />
            </button>
            <h1 className={styles.title}>My Files</h1>
            {activeDevice && (
              <span className={styles.countBadge}>
                {displayedHits.length} {displayedHits.length === 1 ? 'item' : 'items'}
              </span>
            )}
          </div>
          <div className={styles.actions}>
            {copiedNotice && <span className={styles.copiedPill}><Check size={12} /> {copiedNotice}</span>}
            {isLocalHost && (
              <button
                type="button"
                className={styles.viewBtn}
                title="New Folder"
                onClick={() => setNewFolderName('New Folder')}
              >
                <FolderPlus size={15} />
              </button>
            )}
            <button
              type="button"
              className={`${styles.viewBtn} ${selectMode ? styles.viewBtnActive : ''}`}
              title="Multi-select (Ctrl+A)"
              onClick={() => {
                setSelectMode((v) => !v)
                setSelectedPaths([])
              }}
            >
              <CheckSquare size={15} />
            </button>
            <button
              type="button"
              className={styles.viewBtn}
              title="Refresh"
              disabled={isScanning || isLoadingFiles}
              onClick={() => void refreshDevices()}
            >
              <RefreshCw size={15} className={isScanning || isLoadingFiles ? styles.spin : ''} />
            </button>
            <button
              type="button"
              className={`${styles.viewBtn} ${view === 'grid' ? styles.viewBtnActive : ''}`}
              title="Grid view"
              onClick={() => setView('grid')}
            >
              <LayoutGrid size={15} />
            </button>
            <button
              type="button"
              className={`${styles.viewBtn} ${view === 'list' ? styles.viewBtnActive : ''}`}
              title="List view"
              onClick={() => setView('list')}
            >
              <List size={15} />
            </button>
            <button
              type="button"
              className={`${styles.viewBtn} ${view === 'compact' ? styles.viewBtnActive : ''}`}
              title="Compact view"
              onClick={() => setView('compact')}
            >
              <Rows3 size={15} />
            </button>
            <button
              type="button"
              className={`${styles.viewBtn} ${detailsOpen ? styles.viewBtnActive : ''}`}
              title="Toggle Details Panel"
              onClick={() => setDetailsOpen((d) => !d)}
            >
              <PanelRight size={15} />
            </button>
          </div>
        </div>

        {/* Selection Action Bar */}
        {selectMode && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              padding: '8px 12px',
              marginBottom: 10,
              borderRadius: 'var(--radius-md)',
              background: 'var(--accent-blue-soft)',
              border: '1px solid rgba(37,99,235,0.28)',
              fontSize: 12
            }}
          >
            <span><strong>{selectedPaths.length}</strong> selected</span>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button type="button" className={styles.toggleBtn} onClick={() => setSelectedPaths(displayedHits.map((h) => h.file.path))}>
                Select All
              </button>
              <button type="button" className={styles.toggleBtn} onClick={() => setSelectedPaths([])}>
                Clear
              </button>
              {isLocalHost && selectedPaths.length === 1 && (
                <button
                  type="button"
                  className={styles.toggleBtn}
                  onClick={() => {
                    const hit = displayedHits.find((h) => h.file.path === selectedPaths[0])
                    if (hit) setRenameState({ path: hit.file.path, name: hit.file.name })
                  }}
                >
                  <Pencil size={12} /> Rename
                </button>
              )}
              {isLocalHost && selectedPaths.length > 0 && (
                <>
                  <button type="button" className={styles.toggleBtn} onClick={() => void handleCopyOrMove('copy')}>
                    <Copy size={12} /> Copy
                  </button>
                  <button type="button" className={styles.toggleBtn} onClick={() => void handleCopyOrMove('move')}>
                    <FolderInput size={12} /> Move
                  </button>
                  <button
                    type="button"
                    className={styles.toggleBtn}
                    style={{ color: '#dc2626' }}
                    onClick={() => setConfirmDelete([...selectedPaths])}
                  >
                    <Trash2 size={12} /> Delete
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {activeDevice && (
          <div className={styles.toolbar}>
            <div className={styles.searchBox}>
              <Search size={14} className={styles.searchIcon} />
              <input
                type="text"
                className={styles.searchInput}
                placeholder={searchScope === 'drive' ? `Search all of ${activeDevice.name}...` : 'Filter current folder...'}
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
              />
              {searchInput && (
                <button type="button" className={styles.clearBtn} onClick={() => { setSearchInput(''); setDebouncedQuery('') }}>
                  <X size={13} />
                </button>
              )}
            </div>

            <button
              type="button"
              className={`${styles.toggleBtn} ${searchScope === 'drive' ? styles.toggleBtnActive : ''}`}
              onClick={() => setSearchScope((prev) => (prev === 'folder' ? 'drive' : 'folder'))}
            >
              <FolderTree size={13} />
              <span>{searchScope === 'drive' ? 'All files' : 'This folder'}</span>
            </button>

            <div className={styles.sortWrap}>
              <ArrowUpDown size={13} />
              <select className={styles.sortSelect} aria-label="Sort files" value={sortKey} onChange={(e) => setSortKey(e.target.value as SortKey)}>
                <option value="name-asc">Name A–Z</option>
                <option value="name-desc">Name Z–A</option>
                <option value="size-desc">Largest first</option>
                <option value="size-asc">Smallest first</option>
                <option value="date-desc">Newest modified</option>
                <option value="date-asc">Oldest modified</option>
                <option value="type">File type</option>
              </select>
            </div>

            <button
              type="button"
              className={`${styles.toggleBtn} ${foldersFirst ? styles.toggleBtnActive : ''}`}
              onClick={() => setFoldersFirst((v) => !v)}
            >
              <span>Folders first</span>
            </button>
          </div>
        )}

        {activeDevice && !(debouncedQuery && searchScope === 'drive') && (
          <Breadcrumb path={breadcrumbPath} onNavigate={(idx) => setFoldersAndRemember(folderNames.slice(0, idx))} />
        )}

        <AnimatePresence mode="wait">
          <motion.div
            key={`${breadcrumbPath.join('/')}:${searchScope === 'drive' && debouncedQuery ? 'drive-search' : 'folder'}:${view}`}
            initial={{ opacity: 0, x: 10 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -10 }}
            transition={{ duration: 0.14 }}
          >
            {view !== 'grid' && (
              <div className={styles.listHeader}>
                <span className={styles.listHeaderName}>Name</span>
                <span className={styles.listHeaderSize}>Size</span>
                <span className={styles.listHeaderDate}>Modified</span>
              </div>
            )}

            <div className={view === 'grid' ? styles.grid : styles.list} style={view === 'compact' ? { gap: 2 } : undefined}>
              {!activeDevice && (
                <div className={styles.empty}>Select a drive to browse its files.</div>
              )}
              {activeDevice && displayedHits.length === 0 && (isLoadingFiles
                ? Array.from({ length: 8 }, (_, index) => <div key={index} className={view === 'grid' ? styles.fileSkeleton : styles.fileSkeletonRow}><span /><span /><span /></div>)
                : <div className={styles.empty}>
                    {debouncedQuery
                      ? `No files matching "${debouncedQuery}".`
                      : currentLevel.name === activeDevice.name
                      ? 'No files found on this device.'
                      : 'This folder is empty.'}
                  </div>)}
              {visibleHits.map((hit) => {
                const isSelected = selectMode && selectedPaths.includes(hit.file.path)
                return (
                  <div
                    key={hit.file.id}
                    style={
                      isSelected
                        ? { outline: '2px solid var(--accent-blue)', borderRadius: 'var(--radius-md)' }
                        : undefined
                    }
                  >
                    <FileCard
                      file={hit.file}
                      view={view === 'grid' ? 'grid' : 'list'}
                      highlightQuery={debouncedQuery}
                      subtitle={debouncedQuery && searchScope === 'drive' ? hit.relativeDir : undefined}
                      onCopyName={() => void handleCopyFilename(hit.file.name)}
                      onInfo={() => {
                        setInfoHit(hit)
                        setDetailsOpen(true)
                      }}
                      onClick={() => handleFileClick(hit)}
                    />
                  </div>
                )
              })}
            </div>
            {visibleCount < displayedHits.length && <div ref={loadMoreRef} className={styles.moreSkeleton} aria-hidden="true"><span /><span /><span /></div>}
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Details Side Panel */}
      {detailsOpen && (
        <aside
          style={{
            width: 270,
            flexShrink: 0,
            background: 'var(--bg-card)',
            border: '1px solid var(--border-primary)',
            borderRadius: 'var(--radius-lg)',
            padding: 14,
            display: 'flex',
            flexDirection: 'column',
            gap: 10
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong style={{ fontSize: 13 }}>Details</strong>
            <button type="button" className={styles.clearBtn} onClick={() => setDetailsOpen(false)} aria-label="Close details">
              <X size={14} />
            </button>
          </div>
          {!infoHit ? (
            <div style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>Select a file or tap Info to inspect details.</div>
          ) : (
            <>
              <div style={{ fontWeight: 600, fontSize: 13, wordBreak: 'break-word' }}>{infoHit.file.name}</div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: 5 }}>
                <div><strong>Type:</strong> {infoHit.file.type} ({getExtension(infoHit.file.name)})</div>
                <div><strong>Size:</strong> {infoHit.file.type === 'folder' ? `${infoHit.file.children?.length ?? 0} items` : formatFileSize(infoHit.file.size)}</div>
                <div><strong>Modified:</strong> {infoHit.file.modified ? new Date(infoHit.file.modified).toLocaleString() : '--'}</div>
                <div><strong>Location:</strong> {infoHit.relativeDir}</div>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
                {isPreviewable(infoHit.file) && (
                  <button type="button" className={styles.primaryBtn} onClick={() => setOpenedFile(infoHit.file)}>
                    <Eye size={13} /> Open Preview
                  </button>
                )}
                {!isLocalHost && infoHit.file.type !== 'folder' && activeDevice && (
                  <button type="button" className={styles.toggleBtn} onClick={() => void downloadRemoteFile(activeDevice, infoHit.file)}>
                    Save to Disk
                  </button>
                )}
                {isLocalHost && (
                  <button type="button" className={styles.toggleBtn} onClick={() => setRenameState({ path: infoHit.file.path, name: infoHit.file.name })}>
                    <Pencil size={12} /> Rename
                  </button>
                )}
                {isLocalHost && (
                  <button type="button" className={styles.toggleBtn} style={{ color: '#dc2626' }} onClick={() => setConfirmDelete([infoHit.file.path])}>
                    <Trash2 size={12} /> Delete
                  </button>
                )}
              </div>
            </>
          )}
        </aside>
      )}

      {/* New Folder Dialog */}
      {newFolderName !== null && (
        <div className={styles.infoOverlay} onClick={() => setNewFolderName(null)}>
          <form className={styles.infoModal} onClick={(e) => e.stopPropagation()} onSubmit={(e) => void handleCreateFolder(e)}>
            <div className={styles.infoHeader}><h3>Create Folder</h3></div>
            <input
              type="text"
              autoFocus
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              style={{ width: '100%', padding: '8px 10px', borderRadius: 6, border: '1px solid var(--border-primary)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
            />
            <div className={styles.infoActions}>
              <button type="button" className={styles.toggleBtn} onClick={() => setNewFolderName(null)}>Cancel</button>
              <button type="submit" className={styles.primaryBtn}>Create</button>
            </div>
          </form>
        </div>
      )}

      {/* Rename Dialog */}
      {renameState && (
        <div className={styles.infoOverlay} onClick={() => setRenameState(null)}>
          <form className={styles.infoModal} onClick={(e) => e.stopPropagation()} onSubmit={(e) => void handleRenameSubmit(e)}>
            <div className={styles.infoHeader}><h3>Rename Item</h3></div>
            <input
              type="text"
              autoFocus
              value={renameState.name}
              onChange={(e) => setRenameState({ ...renameState, name: e.target.value })}
              style={{ width: '100%', padding: '8px 10px', borderRadius: 6, border: '1px solid var(--border-primary)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
            />
            <div className={styles.infoActions}>
              <button type="button" className={styles.toggleBtn} onClick={() => setRenameState(null)}>Cancel</button>
              <button type="submit" className={styles.primaryBtn}>Save Name</button>
            </div>
          </form>
        </div>
      )}

      {/* Confirm Delete Dialog */}
      {confirmDelete && (
        <div className={styles.infoOverlay} onClick={() => setConfirmDelete(null)}>
          <div className={styles.infoModal} onClick={(e) => e.stopPropagation()}>
            <div className={styles.infoHeader}><h3>Confirm Delete</h3></div>
            <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', margin: '8px 0 14px' }}>
              Permanently delete {confirmDelete.length} selected item(s) from your local drive? This cannot be undone.
            </p>
            <div className={styles.infoActions}>
              <button type="button" className={styles.toggleBtn} onClick={() => setConfirmDelete(null)}>Cancel</button>
              <button type="button" className={styles.primaryBtn} style={{ background: '#dc2626' }} onClick={() => void handleDeleteConfirmed()}>
                Delete Permanently
              </button>
            </div>
          </div>
        </div>
      )}

      <FileViewer
        file={openedFile}
        imageSiblings={displayedHits.map((h) => h.file).filter((f) => f.type === 'image')}
        onSelectFile={(nextFile) => setOpenedFile(nextFile)}
        onClose={() => setOpenedFile(null)}
      />
    </div>
  )
}

export default FilesPage
