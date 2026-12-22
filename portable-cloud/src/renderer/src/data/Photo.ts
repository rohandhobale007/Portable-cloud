import { formatFileSize } from './FileItem'

export interface Photo {
  id: string
  name: string
  url: string
  thumbnail: string
  width: number
  height: number
  size: string
  rawSize?: number
  date: string
  folder: string
  path?: string
}

export function filesToPhotos(files: import('./FileItem').FileItem[]): Photo[] {
  const results: Photo[] = []
  const visit = (items: import('./FileItem').FileItem[], parentFolder: string): void => {
    for (const file of items) {
      if (file.type === 'image' && file.url && !file.name.startsWith('._')) {
        const rel = parentFolder === '/' ? `/${file.name}` : `${parentFolder}/${file.name}`
        const isLocal = file.url.startsWith('portable-file://')
        const ext = file.name.split('.').pop()?.toLowerCase() || ''
        const needsConvertedPreview = ['heic', 'heif', 'tif', 'tiff'].includes(ext)
        results.push({
          id: file.id,
          name: file.name,
          url: isLocal && needsConvertedPreview ? `${file.url}&thumb=md` : file.url,
          thumbnail: isLocal ? `${file.url}&thumb=sm` : file.url,
          width: 0,
          height: 0,
          size: formatFileSize(file.size),
          rawSize: Number(file.size || 0) || 0,
          date: file.modified,
          folder: parentFolder,
          path: rel
        })
      }
      if (file.children) {
        const nextFolder = parentFolder === '/' ? `/${file.name}` : `${parentFolder}/${file.name}`
        visit(file.children, nextFolder)
      }
    }
  }
  visit(files, '/')
  return results.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
}
