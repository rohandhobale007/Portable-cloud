import type { ReactElement } from 'react'
import {
  Folder,
  FileText,
  ImageIcon,
  Video,
  Music,
  Archive,
  Code,
  File,
  Info
} from 'lucide-react'
import { FileItem, formatFileSize } from '../../data/FileItem'
import styles from './FileCard.module.css'

interface FileCardProps {
  file: FileItem
  view: 'grid' | 'list'
  onClick: () => void
  highlightQuery?: string
  subtitle?: string
  onInfo?: () => void
}

function getFileIcon(type: FileItem['type']): ReactElement {
  const size = 20
  switch (type) {
    case 'folder':
      return <Folder size={size} />
    case 'document':
      return <FileText size={size} />
    case 'image':
      return <ImageIcon size={size} />
    case 'video':
      return <Video size={size} />
    case 'audio':
      return <Music size={size} />
    case 'archive':
      return <Archive size={size} />
    case 'code':
      return <Code size={size} />
    default:
      return <File size={size} />
  }
}

function formatShortDate(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

function renderHighlightedName(name: string, query?: string): ReactElement | string {
  const trimmed = query?.trim()
  if (!trimmed) return name
  const index = name.toLowerCase().indexOf(trimmed.toLowerCase())
  if (index === -1) return name
  return (
    <>
      {name.slice(0, index)}
      <mark className={styles.highlight}>{name.slice(index, index + trimmed.length)}</mark>
      {name.slice(index + trimmed.length)}
    </>
  )
}

function FileCard({ file, view, onClick, highlightQuery, subtitle, onInfo }: FileCardProps): ReactElement {
  const metaText =
    file.type === 'folder'
      ? `${file.children?.length ?? 0} items`
      : formatFileSize(file.size)

  if (view === 'list') {
    const shortDate = formatShortDate(file.modified)
    return (
      <div
        role="button"
        tabIndex={0}
        className={styles.listCard}
        onClick={onClick}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            onClick()
          }
        }}
      >
        <div className={`${styles.iconWrapper} ${file.type === 'folder' ? styles.folderIcon : ''}`}>
          {getFileIcon(file.type)}
        </div>
        <div className={styles.listInfo}>
          <div className={styles.listName}>{renderHighlightedName(file.name, highlightQuery)}</div>
          <div className={styles.listMeta}>
            {subtitle ? `${subtitle} · ` : ''}
            {metaText}
            {shortDate ? ` · ${shortDate}` : ''}
          </div>
        </div>
        {onInfo && (
          <button
            type="button"
            className={styles.infoIconBtn}
            aria-label={`Info for ${file.name}`}
            onClick={(e) => {
              e.stopPropagation()
              onInfo()
            }}
          >
            <Info size={16} />
          </button>
        )}
      </div>
    )
  }

  return (
    <div
      role="button"
      tabIndex={0}
      className={styles.card}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onClick()
        }
      }}
    >
      {onInfo && (
        <button
          type="button"
          className={styles.gridInfoBtn}
          aria-label={`Info for ${file.name}`}
          onClick={(e) => {
            e.stopPropagation()
            onInfo()
          }}
        >
          <Info size={13} />
        </button>
      )}
      <div className={`${styles.iconWrapper} ${file.type === 'folder' ? styles.folderIcon : ''}`}>
        {getFileIcon(file.type)}
      </div>
      <span className={styles.fileName}>{renderHighlightedName(file.name, highlightQuery)}</span>
      <span className={styles.fileMeta}>{subtitle || metaText}</span>
    </div>
  )
}

export default FileCard
