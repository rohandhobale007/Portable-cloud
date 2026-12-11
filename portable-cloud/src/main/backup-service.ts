import { copyFile, mkdir, readdir, readFile, realpath, rename, stat, unlink, utimes, writeFile } from 'fs/promises'
import { randomBytes } from 'crypto'
import { isAbsolute, join, relative, resolve, dirname } from 'path'
import { hashFileSha256, validateSafePath } from './host-service'

export type BackupSchedule = 'manual' | 'hourly' | 'daily'

export interface BackupJob {
  id: string
  name: string
  sourceDir: string
  destDir: string
  schedule: BackupSchedule
  includePatterns: string[]
  excludePatterns: string[]
  createdAt: string
  lastRunAt?: string
  lastResult?: 'success' | 'partial' | 'failed' | 'cancelled'
}

export interface BackupHistoryEntry {
  id: string
  jobId: string
  jobName: string
  startedAt: string
  finishedAt: string
  durationMs: number
  filesCopied: number
  filesSkipped: number
  bytesCopied: number
  status: 'success' | 'partial' | 'failed' | 'cancelled'
  errors: string[]
}

interface BackupStoreData {
  jobs: BackupJob[]
  history: BackupHistoryEntry[]
}

export interface BackupProgressEvent {
  jobId: string
  phase: 'scanning' | 'copying' | 'verifying' | 'done'
  currentFile?: string
  filesProcessed: number
  totalFiles: number
  bytesCopied: number
}

function matchesGlobSimple(relPath: string, patterns: string[]): boolean {
  if (patterns.length === 0) return false
  const lower = relPath.toLowerCase()
  for (const raw of patterns) {
    const p = raw.trim().toLowerCase()
    if (!p) continue
    if (p.startsWith('*.')) {
      if (lower.endsWith(p.slice(1))) return true
    } else if (lower.includes(p.replace(/\*/g, ''))) {
      return true
    }
  }
  return false
}

function assertDestOutsideSource(safeSrc: string, canonicalDest: string): void {
  const rel = relative(safeSrc, canonicalDest)
  if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
    throw new Error('Destination folder cannot be inside the source directory')
  }
}

async function resolveCanonicalTarget(targetPath: string): Promise<string> {
  let current = resolve(targetPath)
  const suffix: string[] = []
  while (true) {
    try {
      const real = await realpath(current)
      return suffix.length > 0 ? join(real, ...suffix) : real
    } catch {
      const parent = dirname(current)
      if (parent === current) {
        return resolve(targetPath)
      }
      const tail = relative(parent, current)
      suffix.unshift(tail)
      current = parent
    }
  }
}

export class LocalBackupService {
  private storePath: string
  private activeControllers = new Map<string, AbortController>()

  constructor(userDataDir: string) {
    this.storePath = join(userDataDir, 'backup-jobs.json')
  }

  private async loadStore(): Promise<BackupStoreData> {
    try {
      const parsed = JSON.parse(await readFile(this.storePath, 'utf8')) as Partial<BackupStoreData>
      return {
        jobs: Array.isArray(parsed.jobs) ? parsed.jobs : [],
        history: Array.isArray(parsed.history) ? parsed.history : []
      }
    } catch {
      return { jobs: [], history: [] }
    }
  }

  private async saveStore(store: BackupStoreData): Promise<void> {
    await mkdir(dirname(this.storePath), { recursive: true })
    await writeFile(this.storePath, JSON.stringify(store, null, 2), 'utf8')
  }

  public async listState(): Promise<BackupStoreData> {
    return this.loadStore()
  }

  public async createJob(
    input: {
      name: string
      sourceDir: string
      destDir: string
      schedule: BackupSchedule
      includePatterns?: string[]
      excludePatterns?: string[]
    },
    knownMountedPaths: string[]
  ): Promise<BackupJob> {
    const name = input.name.trim()
    if (!name) throw new Error('Backup job name is required')
    const safeSrc = await validateSafePath(input.sourceDir, knownMountedPaths)
    const canonicalDest = await resolveCanonicalTarget(input.destDir)
    assertDestOutsideSource(safeSrc, canonicalDest)
    await mkdir(canonicalDest, { recursive: true })

    const store = await this.loadStore()
    const job: BackupJob = {
      id: `bk_${Date.now().toString(36)}_${randomBytes(3).toString('hex')}`,
      name,
      sourceDir: safeSrc,
      destDir: canonicalDest,
      schedule: input.schedule,
      includePatterns: (input.includePatterns || []).filter(Boolean),
      excludePatterns: (input.excludePatterns || []).filter(Boolean),
      createdAt: new Date().toISOString()
    }
    store.jobs.unshift(job)
    await this.saveStore(store)
    return job
  }

  public async deleteJob(jobId: string): Promise<void> {
    this.cancelJob(jobId)
    const store = await this.loadStore()
    store.jobs = store.jobs.filter((j) => j.id !== jobId)
    await this.saveStore(store)
  }

  public cancelJob(jobId: string): void {
    const ctrl = this.activeControllers.get(jobId)
    if (ctrl) ctrl.abort()
  }

  public async runJob(
    jobId: string,
    knownMountedPaths: string[],
    onProgress?: (evt: BackupProgressEvent) => void
  ): Promise<BackupHistoryEntry> {
    const store = await this.loadStore()
    const job = store.jobs.find((j) => j.id === jobId)
    if (!job) throw new Error('Backup job not found')
    if (this.activeControllers.has(jobId)) throw new Error('Backup job is already running')

    const safeSrc = await validateSafePath(job.sourceDir, knownMountedPaths)
    const safeDest = await resolveCanonicalTarget(job.destDir)
    assertDestOutsideSource(safeSrc, safeDest)
    await mkdir(safeDest, { recursive: true })
    const ctrl = new AbortController()
    this.activeControllers.set(jobId, ctrl)

    const startedAtMs = Date.now()
    const startedAt = new Date(startedAtMs).toISOString()
    const errors: string[] = []
    let filesCopied = 0
    let filesSkipped = 0
    let bytesCopied = 0

    try {
      onProgress?.({ jobId, phase: 'scanning', filesProcessed: 0, totalFiles: 0, bytesCopied: 0 })

      const sourceFiles: Array<{ fullPath: string; relPath: string; size: number; mtimeMs: number }> = []
      const walk = async (dir: string, depth: number): Promise<void> => {
        if (depth > 14 || ctrl.signal.aborted) return
        let entries
        try {
          entries = await readdir(dir, { withFileTypes: true })
        } catch (err) {
          errors.push(`Cannot read ${dir}: ${err instanceof Error ? err.message : 'Error'}`)
          return
        }
        for (const entry of entries) {
          if (ctrl.signal.aborted) return
          if (entry.name.startsWith('$') || entry.name === 'System Volume Information' || entry.isSymbolicLink()) continue
          const fullPath = join(dir, entry.name)
          const relPath = relative(safeSrc, fullPath).replace(/\\/g, '/')
          if (job.excludePatterns.length > 0 && matchesGlobSimple(relPath, job.excludePatterns)) continue
          if (entry.isDirectory()) {
            await walk(fullPath, depth + 1)
          } else if (entry.isFile()) {
            if (job.includePatterns.length > 0 && !matchesGlobSimple(relPath, job.includePatterns)) continue
            try {
              const s = await stat(fullPath)
              sourceFiles.push({ fullPath, relPath, size: s.size, mtimeMs: s.mtimeMs })
            } catch (err) {
              errors.push(`Stat failed for ${relPath}: ${err instanceof Error ? err.message : 'Error'}`)
            }
          }
        }
      }

      await walk(safeSrc, 0)
      const totalFiles = sourceFiles.length
      let filesProcessed = 0

      for (const item of sourceFiles) {
        if (ctrl.signal.aborted) break
        const targetPath = resolve(safeDest, item.relPath)
        const targetRel = relative(safeDest, targetPath)
        if (!targetRel || targetRel.startsWith('..') || isAbsolute(targetRel)) {
          errors.push(`Skipped unsafe relative target: ${item.relPath}`)
          filesProcessed += 1
          continue
        }

        try {
          const existing = await stat(targetPath).catch(() => null)
          if (
            existing &&
            existing.isFile() &&
            existing.size === item.size &&
            Math.abs(existing.mtimeMs - item.mtimeMs) < 2000
          ) {
            filesSkipped += 1
            filesProcessed += 1
            onProgress?.({ jobId, phase: 'copying', currentFile: item.relPath, filesProcessed, totalFiles, bytesCopied })
            continue
          }

          onProgress?.({ jobId, phase: 'copying', currentFile: item.relPath, filesProcessed, totalFiles, bytesCopied })
          await mkdir(dirname(targetPath), { recursive: true })
          const tmpPath = `${targetPath}.pcloud_bk_${randomBytes(4).toString('hex')}.tmp`
          await copyFile(item.fullPath, tmpPath)
          onProgress?.({ jobId, phase: 'verifying', currentFile: item.relPath, filesProcessed, totalFiles, bytesCopied })
          const [srcHash, dstHash] = await Promise.all([hashFileSha256(item.fullPath), hashFileSha256(tmpPath)])
          if (srcHash !== dstHash) {
            await unlink(tmpPath).catch(() => {})
            throw new Error(`SHA-256 verification failed after copying ${item.relPath}`)
          }
          await rename(tmpPath, targetPath)
          const srcDate = new Date(item.mtimeMs)
          await utimes(targetPath, srcDate, srcDate).catch(() => {})
          filesCopied += 1
          bytesCopied += item.size
        } catch (err) {
          errors.push(`${item.relPath}: ${err instanceof Error ? err.message : 'Copy error'}`)
        }
        filesProcessed += 1
        onProgress?.({ jobId, phase: 'copying', currentFile: item.relPath, filesProcessed, totalFiles, bytesCopied })
      }

      const status: BackupHistoryEntry['status'] = ctrl.signal.aborted
        ? 'cancelled'
        : errors.length > 0 && filesCopied === 0 && filesSkipped === 0
        ? 'failed'
        : errors.length > 0
        ? 'partial'
        : 'success'

      const finishedAtMs = Date.now()
      const historyEntry: BackupHistoryEntry = {
        id: `bkrun_${finishedAtMs.toString(36)}_${randomBytes(3).toString('hex')}`,
        jobId: job.id,
        jobName: job.name,
        startedAt,
        finishedAt: new Date(finishedAtMs).toISOString(),
        durationMs: finishedAtMs - startedAtMs,
        filesCopied,
        filesSkipped,
        bytesCopied,
        status,
        errors: errors.slice(0, 25)
      }

      const latestStore = await this.loadStore()
      const targetJob = latestStore.jobs.find((j) => j.id === job.id)
      if (targetJob) {
        targetJob.lastRunAt = historyEntry.finishedAt
        targetJob.lastResult = status
      }
      latestStore.history.unshift(historyEntry)
      latestStore.history = latestStore.history.slice(0, 60)
      await this.saveStore(latestStore)
      onProgress?.({ jobId, phase: 'done', filesProcessed: totalFiles, totalFiles, bytesCopied })
      return historyEntry
    } finally {
      this.activeControllers.delete(jobId)
    }
  }

  public async listBackupFiles(backupDestDir: string): Promise<Array<{ relPath: string; size: number; modified: string }>> {
    const safeDest = await realpath(resolve(backupDestDir))
    const out: Array<{ relPath: string; size: number; modified: string }> = []
    const walk = async (dir: string, depth: number): Promise<void> => {
      if (depth > 12 || out.length >= 2000) return
      let entries
      try {
        entries = await readdir(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const entry of entries) {
        if (entry.isSymbolicLink() || entry.name.endsWith('.tmp')) continue
        const full = join(dir, entry.name)
        if (entry.isDirectory()) {
          await walk(full, depth + 1)
        } else if (entry.isFile()) {
          const s = await stat(full).catch(() => null)
          if (s) {
            out.push({
              relPath: relative(safeDest, full).replace(/\\/g, '/'),
              size: s.size,
              modified: s.mtime.toISOString()
            })
          }
        }
      }
    }
    await walk(safeDest, 0)
    return out
  }

  public async restoreFiles(params: {
    backupDir: string
    relPaths: string[]
    restoreDestDir: string
    overwriteExisting: boolean
  }): Promise<{ restored: number; conflicts: string[]; errors: string[] }> {
    const safeBackup = await realpath(resolve(params.backupDir))
    const safeTargetRoot = await realpath(resolve(params.restoreDestDir))
    const conflicts: string[] = []
    const errors: string[] = []
    let restored = 0

    for (const rel of params.relPaths) {
      const cleanRel = rel.replace(/^[/\\]+/, '')
      const srcPath = resolve(safeBackup, cleanRel)
      const dstPath = resolve(safeTargetRoot, cleanRel)
      const r1 = relative(safeBackup, srcPath)
      const r2 = relative(safeTargetRoot, dstPath)
      if (!r1 || r1.startsWith('..') || isAbsolute(r1) || !r2 || r2.startsWith('..') || isAbsolute(r2)) {
        errors.push(`Blocked unsafe restore path: ${rel}`)
        continue
      }
      const existing = await stat(dstPath).catch(() => null)
      if (existing && !params.overwriteExisting) {
        conflicts.push(cleanRel)
      }
    }

    if (conflicts.length > 0 && !params.overwriteExisting) {
      return { restored: 0, conflicts, errors }
    }

    for (const rel of params.relPaths) {
      const cleanRel = rel.replace(/^[/\\]+/, '')
      const srcPath = resolve(safeBackup, cleanRel)
      const dstPath = resolve(safeTargetRoot, cleanRel)
      try {
        await mkdir(dirname(dstPath), { recursive: true })
        const tmpPath = `${dstPath}.restore_${randomBytes(4).toString('hex')}.tmp`
        await copyFile(srcPath, tmpPath)
        const [h1, h2] = await Promise.all([hashFileSha256(srcPath), hashFileSha256(tmpPath)])
        if (h1 !== h2) {
          await unlink(tmpPath).catch(() => {})
          throw new Error(`SHA-256 verification failed restoring ${cleanRel}`)
        }
        await rename(tmpPath, dstPath)
        restored += 1
      } catch (err) {
        errors.push(`${cleanRel}: ${err instanceof Error ? err.message : 'Restore failed'}`)
      }
    }

    return { restored, conflicts: [], errors }
  }
}
