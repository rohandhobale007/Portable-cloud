import { FileItem, formatFileSize } from './FileItem'

export interface Photo {
  id: string
  name: string
  url: string
  size: string
  date: string
  folder: string
}

export function filesToPhotos(files: FileItem[]): Photo[] {
  const results: Photo[] = []
  const visit = (items: FileItem[], parentFolder: string): void => {
    for (const file of items) {
      if (file.type === 'image' && file.url) {
        results.push({
          id: file.id,
          name: file.name,
          url: file.url,
          size: formatFileSize(file.size),
          date: file.modified,
          folder: parentFolder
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
