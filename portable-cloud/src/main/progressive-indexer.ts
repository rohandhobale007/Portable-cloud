import { opendir, lstat } from 'fs/promises'
import { resolve } from 'path'
import { classifyFile, validateSafePath, type HostFileItem } from './host-service'

export interface DirectoryBatch {
  parentPath: string
  items: HostFileItem[]
}

export interface IndexResult {
  directories: number
  files: number
  errors: string[]
  cancelled: boolean
}

/** Directory entries and stat calls are bounded even in a single very large folder. */
export async function* readDirectoryBatches(
  directory: string,
  roots: string[],
  root: string,
  signal: AbortSignal,
  batchSize = 128
): AsyncGenerator<HostFileItem[]> {
  if (signal.aborted) return
  const safeDirectory = await validateSafePath(directory, roots, root)
  const handle = await opendir(safeDirectory)
  let pending: Array<{ name: string }> = []
  const readBatch = async (): Promise<HostFileItem[]> => {
    const items: HostFileItem[] = []
    for (let offset = 0; offset < pending.length && !signal.aborted; offset += 8) {
      const results = await Promise.all(pending.slice(offset, offset + 8).map(async (entry) => {
        const fullPath = resolve(safeDirectory, entry.name)
        try {
          const info = await lstat(fullPath)
          // Recheck with lstat: a file may have been replaced after enumeration.
          if (info.isSymbolicLink() || (!info.isDirectory() && !info.isFile())) return null
          const folder = info.isDirectory()
          return {
            id: fullPath, name: entry.name, path: fullPath,
            type: folder ? 'folder' : classifyFile(entry.name),
            size: folder ? '' : String(info.size), modified: info.mtime.toISOString(),
            ...(folder ? { children: [] } : { url: `portable-file://local/?path=${encodeURIComponent(fullPath)}` })
          } as HostFileItem
        } catch (error) {
          // Deleted files are expected during a scan. Other failures are surfaced.
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
          throw error
        }
      }))
      items.push(...results.filter((item): item is HostFileItem => item !== null))
    }
    pending = []
    return items
  }
  for await (const entry of handle) {
    if (signal.aborted) return
    if (entry.isSymbolicLink() || entry.name.startsWith('$') || entry.name.startsWith('._') ||
      ['System Volume Information', 'node_modules', '.Spotlight-V100', '.Trashes', '.fseventsd'].includes(entry.name)) continue
    pending.push(entry)
    if (pending.length >= batchSize) yield await readBatch()
  }
  if (pending.length && !signal.aborted) yield await readBatch()
}

/** The same scheduler is used in production and in the cancellation/concurrency tests. */
export async function scanDirectoryTree(options: {
  root: string
  roots: string[]
  signal: AbortSignal
  emit: (batch: DirectoryBatch) => void | Promise<void>
  concurrency?: number
  readDirectory?: (path: string) => AsyncIterable<HostFileItem[]>
}): Promise<IndexResult> {
  const { root, roots, signal, emit } = options
  const concurrency = Math.max(1, Math.min(4, options.concurrency ?? 2))
  const readDirectory = options.readDirectory ?? ((path: string) => readDirectoryBatches(path, roots, root, signal))
  const pending = [root]
  const seen = new Set([root])
  const running = new Set<Promise<void>>()
  const result: IndexResult = { directories: 0, files: 0, errors: [], cancelled: false }
  let fatalError: unknown
  const visit = async (directory: string): Promise<void> => {
    try {
      let emitted = false
      for await (const items of readDirectory(directory)) {
        if (signal.aborted) return
        await emit({ parentPath: directory, items })
        emitted = true
        for (const item of items) {
          if (item.type === 'folder') {
            if (!seen.has(item.path)) { seen.add(item.path); pending.push(item.path) }
          } else result.files++
        }
        schedule()
      }
      if (!signal.aborted) {
        if (!emitted) await emit({ parentPath: directory, items: [] })
        result.directories++
      }
    } catch (error) {
      if (signal.aborted) return
      if (directory === root) fatalError = error
      else result.errors.push(`Could not index ${directory}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  const schedule = (): void => {
    while (!signal.aborted && !fatalError && pending.length && running.size < concurrency) {
      const directory = pending.shift()!
      const task = visit(directory).finally(() => running.delete(task))
      running.add(task)
    }
  }
  schedule()
  while (running.size) {
    await Promise.race(running)
    schedule()
  }
  if (fatalError) throw fatalError
  result.cancelled = signal.aborted
  return result
}
