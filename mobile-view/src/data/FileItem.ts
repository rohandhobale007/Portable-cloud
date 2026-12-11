export interface FileItem {
  id: string
  name: string
  type: 'folder' | 'document' | 'image' | 'video' | 'audio' | 'archive' | 'code' | 'other'
  size?: string
  modified: string
  path: string
  url?: string
  children?: FileItem[]
}

export function formatFileSize(value?: string): string {
  const bytes = Number(value)
  if (!Number.isFinite(bytes)) return value || '--'
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let size = bytes / 1024
  let unit = 0
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024
    unit++
  }
  return `${size.toFixed(1)} ${units[unit]}`
}
