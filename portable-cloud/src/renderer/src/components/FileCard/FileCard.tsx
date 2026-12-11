import {
  Folder, FileText, ImageIcon, Video, Music, Archive, Code, File, Copy, Info
} from 'lucide-react'
import { FileItem, formatFileSize } from '../../data/FileItem'
import styles from './FileCard.module.css'

interface FileCardProps {
  file: FileItem
  view: 'grid' | 'list'
  onClick: () => void
  highlightQuery?: string
  subtitle?: string
  onCopyName?: () => void
  onInfo?: () => void
}

function getFileIcon(type: FileItem['type']): JSX.Element {
  const size = 20
  switch (type) {
    case 'folder': return <Folder size={size} />
    case 'document': return <FileText size={size} />
    case 'image': return <ImageIcon size={size} />
    case 'video': return <Video size={size} />
    case 'audio': return <Music size={size} />
    case 'archive': return <Archive size={size} />
    case 'code': return <Code size={size} />
    default: return <File size={size} />
  }
}

function renderHighlightedName(name: string, query?: string): JSX.Element | string {
  const trimmed = query?.trim()
  if (!trimmed) return name
  const lowerName = name.toLowerCase()
  const lowerQuery = trimmed.toLowerCase()
  const index = lowerName.indexOf(lowerQuery)
  if (index === -1) return name
  return (
    <>
      {name.slice(0, index)}
      <mark className={styles.highlight}>{name.slice(index, index + trimmed.length)}</mark>
      {name.slice(index + trimmed.length)}
    </>
  )
}

function FileCard({ file, view, onClick, highlightQuery, subtitle, onCopyName, onInfo }: FileCardProps): JSX.Element {
  const actionButtons = (onCopyName || onInfo) && (
    <div className={styles.cardActions}>
      {onCopyName && (
        <button
          type="button"
          className={styles.actionBtn}
          title="Copy file name"
          aria-label={`Copy ${file.name}`}
          onClick={(e) => { e.stopPropagation(); onCopyName() }}
        >
          <Copy size={13} />
        </button>
      )}
      {onInfo && (
        <button
          type="button"
          className={styles.actionBtn}
          title="File info"
          aria-label={`Info for ${file.name}`}
          onClick={(e) => { e.stopPropagation(); onInfo() }}
        >
          <Info size={13} />
        </button>
      )}
    </div>
  )

  if (view === 'list') {
    return (
      <div
        className={styles.listCard}
        onClick={onClick}
      >
        <div className={styles.iconWrapper}>{getFileIcon(file.type)}</div>
        <div className={styles.listInfo}>
          <div className={styles.listName}>{renderHighlightedName(file.name, highlightQuery)}</div>
          {subtitle && <div className={styles.listMeta}>{subtitle}</div>}
        </div>
        {actionButtons}
        <span className={styles.listSize}>{file.type === 'folder' ? '--' : formatFileSize(file.size)}</span>
        <span className={styles.listDate}>{file.modified}</span>
      </div>
    )
  }

  return (
    <div
      className={styles.card}
      onClick={onClick}
    >
      {actionButtons}
      <div className={styles.iconWrapper}>{getFileIcon(file.type)}</div>
      <span className={styles.fileName}>{renderHighlightedName(file.name, highlightQuery)}</span>
      <span className={styles.fileMeta}>{subtitle || (file.type === 'folder' ? `${file.children?.length || 0} items` : formatFileSize(file.size))}</span>
    </div>
  )
}

export default FileCard
