import { useEffect, useMemo, useRef, useState } from 'react'
import { Search, X, Folder, Image, Video, Music, FileText, File, Clock } from 'lucide-react'
import { useNas, IndexedEntry } from '../../context/NasContext'
import { useDevices } from '../../context/useDevices'
import { formatFileSize, FileItem } from '../../data/FileItem'
import type { Page } from './Sidebar'

interface GlobalSearchModalProps {
  isOpen: boolean
  onClose: () => void
  onOpenFolder: (entry: IndexedEntry) => void
  onNavigate: (page: Page) => void
}

const TYPE_PILLS: Array<{ id: FileItem['type'] | 'all'; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'folder', label: 'Folders' },
  { id: 'image', label: 'Photos' },
  { id: 'video', label: 'Videos' },
  { id: 'audio', label: 'Music' },
  { id: 'document', label: 'Documents' }
]

function iconFor(type: FileItem['type']): JSX.Element {
  switch (type) {
    case 'folder':
      return <Folder size={15} color="#f59e0b" />
    case 'image':
      return <Image size={15} color="#10b981" />
    case 'video':
      return <Video size={15} color="#3b82f6" />
    case 'audio':
      return <Music size={15} color="#a855f7" />
    case 'document':
    case 'code':
      return <FileText size={15} color="#64748b" />
    default:
      return <File size={15} color="#64748b" />
  }
}

export default function GlobalSearchModal({ isOpen, onClose, onNavigate, onOpenFolder }: GlobalSearchModalProps): JSX.Element | null {
  const { activeDevice } = useDevices()
  const {
    indexEntries,
    searchIndex,
    recentSearches,
    recordSearchQuery,
    clearRecentSearches,
    setOpenedFileModal,
    playTrackNow
  } = useNas()
  const [query, setQuery] = useState('')
  const [typeFilter, setTypeFilter] = useState<FileItem['type'] | 'all'>('all')
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (!isOpen) return
    setQuery('')
    setTypeFilter('all')
    const timer = window.setTimeout(() => inputRef.current?.focus(), 40)
    return () => window.clearTimeout(timer)
  }, [isOpen])

  const results = useMemo(() => {
    if (!query.trim() && typeFilter === 'all') return []
    return searchIndex(query, typeFilter).slice(0, 60)
  }, [query, typeFilter, searchIndex])

  const grouped = useMemo(() => {
    const map = new Map<string, IndexedEntry[]>()
    for (const r of results) {
      const key = r.type.toUpperCase()
      const arr = map.get(key) || []
      arr.push(r)
      map.set(key, arr)
    }
    return Array.from(map.entries())
  }, [results])

  if (!isOpen) return null

  const handleOpenHit = (entry: IndexedEntry): void => {
    if (query.trim()) recordSearchQuery(query.trim())
    if (entry.type === 'folder') {
      onOpenFolder(entry)
      onClose()
      return
    }
    if (entry.type === 'audio') {
      playTrackNow(entry.file)
      onNavigate('music')
      onClose()
      return
    }
    setOpenedFileModal(entry.file)
    onClose()
  }

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 2200,
        background: 'var(--bg-overlay)',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'flex-start',
        paddingTop: 72
      }}
    >
      <div
        role="dialog"
        aria-label="Search drive"
        aria-modal="true"
        onKeyDown={e => {
          const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[data-search-hit]'))
          const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
          if (buttons.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault()
            const next = current < 0 ? (e.key === 'ArrowDown' ? 0 : buttons.length - 1) :
              (current + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
            buttons[next].focus()
          } else if (e.key === 'Enter' && document.activeElement === inputRef.current) {
            buttons[0]?.click()
          }
        }}
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 'min(640px, 92vw)',
          maxHeight: '76vh',
          background: 'var(--bg-card)',
          border: '1px solid var(--border-primary)',
          borderRadius: 'var(--radius-xl)',
          boxShadow: 'var(--shadow-lg)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden'
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '12px 14px',
            borderBottom: '1px solid var(--border-secondary)'
          }}
        >
          <Search size={16} color="var(--text-tertiary)" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              activeDevice
                ? `Search ${indexEntries.length.toLocaleString()} indexed items in ${activeDevice.name}…`
                : 'Select a drive to index and search…'
            }
            style={{
              flex: 1,
              fontSize: 13.5,
              color: 'var(--text-primary)',
              background: 'transparent',
              border: 'none',
              outline: 'none'
            }}
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} aria-label="Clear search" style={{ color: 'var(--text-tertiary)', cursor: 'pointer' }}>
              <X size={15} />
            </button>
          )}
          <button type="button" onClick={onClose} aria-label="Close search" style={{ color: 'var(--text-tertiary)', cursor: 'pointer' }}>
            <X size={17} />
          </button>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            padding: '8px 14px',
            borderBottom: '1px solid var(--border-secondary)',
            flexWrap: 'wrap'
          }}
        >
          {TYPE_PILLS.map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setTypeFilter(pill.id)}
              style={{
                padding: '4px 10px',
                borderRadius: 999,
                fontSize: 11.5,
                fontWeight: 500,
                cursor: 'pointer',
                background: typeFilter === pill.id ? 'var(--accent-blue)' : 'var(--bg-secondary)',
                color: typeFilter === pill.id ? '#fff' : 'var(--text-secondary)',
                border: '1px solid var(--border-primary)'
              }}
            >
              {pill.label}
            </button>
          ))}
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: 10 }}>
          {!query.trim() && typeFilter === 'all' ? (
            <div style={{ padding: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-tertiary)' }}>RECENT SEARCHES</span>
                {recentSearches.length > 0 && (
                  <button
                    type="button"
                    onClick={clearRecentSearches}
                    style={{ fontSize: 11, color: 'var(--text-tertiary)', cursor: 'pointer' }}
                  >
                    Clear
                  </button>
                )}
              </div>
              {recentSearches.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--text-tertiary)', padding: '14px 0' }}>
                  Type a filename, extension, or folder path to search instantly across the indexed drive.
                </div>
              ) : (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {recentSearches.map((item) => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => setQuery(item)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        padding: '5px 10px',
                        borderRadius: 'var(--radius-md)',
                        background: 'var(--bg-secondary)',
                        border: '1px solid var(--border-primary)',
                        fontSize: 12,
                        color: 'var(--text-primary)',
                        cursor: 'pointer'
                      }}
                    >
                      <Clock size={12} color="var(--text-tertiary)" />
                      <span>{item}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : grouped.length === 0 ? (
            <div style={{ padding: 28, textAlign: 'center', fontSize: 12.5, color: 'var(--text-tertiary)' }}>
              No indexed files matched "{query}".
            </div>
          ) : (
            grouped.map(([groupName, hits]) => (
              <div key={groupName} style={{ marginBottom: 12 }}>
                <div style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--text-tertiary)', padding: '4px 8px' }}>
                  {groupName} ({hits.length})
                </div>
                {hits.map((hit) => (
                  <button
                    data-search-hit
                    key={hit.id}
                    type="button"
                    onClick={() => handleOpenHit(hit)}
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      padding: '8px 10px',
                      borderRadius: 'var(--radius-md)',
                      textAlign: 'left',
                      cursor: 'pointer',
                      color: 'var(--text-primary)'
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.background = 'var(--bg-hover)'
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.background = 'transparent'
                    }}
                  >
                    {iconFor(hit.type)}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 12.5, fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {hit.name}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--text-tertiary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {hit.relativePath}
                      </div>
                    </div>
                    <span style={{ fontSize: 11, color: 'var(--text-tertiary)', flexShrink: 0 }}>
                      {hit.type === 'folder' ? 'Folder' : formatFileSize(String(hit.sizeBytes))}
                    </span>
                  </button>
                ))}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
