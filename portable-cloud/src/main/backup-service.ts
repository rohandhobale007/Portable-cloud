import { constants } from 'fs'
import { open, lstat, copyFile, mkdir, readdir, readFile, realpath, rename, stat, unlink, utimes, writeFile } from 'fs/promises'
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
  destinationId?: string
  sourceId?: string
  runningSince?: string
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
  try {
    return await realpath(targetPath)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    // A dangling link must never be treated as a new destination.
    if (await lstat(targetPath).catch((e) => {
      if (e.code !== 'ENOENT') throw e
      return null
    })) throw new Error('Destination link is unavailable')
    const parent = dirname(targetPath)
    if (parent === targetPath) throw err
    return join(await resolveCanonicalTarget(parent), relative(parent, targetPath))
  }
}

async function checkedChild(root: string, child: string): Promise<string> {
  if (!child || isAbsolute(child) || child.split(/[\\/]/).some(part =>
    !part || part === '.' || part === '..' || /[:\x00-\x1f]/.test(part)
  )) throw new Error('Invalid relative file path')
  const target = resolve(root, child)
  if (relative(target, await resolveCanonicalTarget(target)) !== '') {
    throw new Error('Linked paths are excluded from backups')
  }
  return target
}

async function directoryId(path: string): Promise<string> {
  const info = await stat(path, { bigint: true })
  if (!info.isDirectory()) throw new Error('Expected a backup directory')
  return [info.dev, info.ino].join('-')
}

async function publishNewFile(temp: string, target: string): Promise<void> {
  // Reserve the name exclusively before publishing the verified file.
  const reservation = await open(target, 'wx')
  await reservation.close()
  try {
    await rename(temp, target)
  } catch (err) {
    await unlink(target).catch(() => {})
    throw err
  }
}

export class LocalBackupService {
  private storePath: string
  private activeControllers = new Map<string, AbortController>()

  private writes: Promise<void> = Promise.resolve()
  private stopping = false
  private idle: Promise<void> = Promise.resolve()

  constructor(userDataDir: string) {
    this.storePath = join(userDataDir, 'backup-jobs.json')
  }

  private async loadStore(): Promise<BackupStoreData> {
    try {
      const parsed = JSON.parse(await readFile(this.storePath, 'utf8')) as Partial<BackupStoreData>
      if (!Array.isArray(parsed.jobs) || !Array.isArray(parsed.history)) throw new Error('Invalid backup store')
      return { jobs: parsed.jobs, history: parsed.history }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { jobs: [], history: [] }
      throw err
    }
  }

  private update(change: (store: BackupStoreData) => void): Promise<void> {
    const write = this.writes.then(async () => {
      const store = await this.loadStore()
      change(store)
      await mkdir(dirname(this.storePath), { recursive: true })
      const temp = this.storePath + '.tmp'
      await writeFile(temp, JSON.stringify(store, null, 2), 'utf8')
      await rename(temp, this.storePath)
    })
    this.writes = write.catch(() => {})
    return write
  }

  public async recoverInterrupted(): Promise<void> {
    if (!(await this.loadStore()).jobs.some(job => job.runningSince)) return
    await this.update(store => {
      for (const job of store.jobs) {
        if (!job.runningSince) continue
        const finishedAt = new Date().toISOString()
        store.history.unshift({ id: randomBytes(8).toString('hex'), jobId: job.id, jobName: job.name,
          startedAt: job.runningSince, finishedAt, durationMs: Date.parse(finishedAt) - Date.parse(job.runningSince),
          filesCopied: 0, filesSkipped: 0, bytesCopied: 0, status: 'failed',
          errors: ['Application stopped during this run. Final transfer counts are unavailable.'] })
        job.lastRunAt = finishedAt
        job.lastResult = 'failed'
        delete job.runningSince
      }
      store.history = store.history.slice(0, 60)
    })
  }

  public async runDue(getRoots: () => Promise<string[]>, progress?: (evt: BackupProgressEvent) => void): Promise<void> {
    const { jobs } = await this.loadStore()
    for (const job of jobs) {
      if (this.stopping || this.activeControllers.size) return
      const interval = job.schedule === 'hourly' ? 3600000 : job.schedule === 'daily' ? 86400000 : 0
      if (interval && Date.now() >= Date.parse(job.lastRunAt || job.createdAt) + interval) {
        await this.runJob(job.id, await getRoots(), progress)
      }
    }
  }

  public async stop(): Promise<void> {
    this.stopping = true
    for (const ctrl of this.activeControllers.values()) ctrl.abort()
    await this.idle
    await this.writes
  }

  public async listState(): Promise<BackupStoreData> {
    return this.loadStore()
  }

  public async destinationHealth(): Promise<Array<{ name: string; available: boolean; failed: boolean }>> {
    const result: Array<{name: string; available: boolean; failed: boolean}> = []
    for (const job of (await this.loadStore()).jobs) {
      const id = await directoryId(job.destDir).catch(() => null)
      result.push({ name: job.name, available: !!id && (!job.destinationId || id === job.destinationId),
        failed: job.lastResult === 'failed' || job.lastResult === 'partial' })
    }
    return result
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
    if (!isAbsolute(input.destDir) || !['manual', 'hourly', 'daily'].includes(input.schedule)) throw new Error('Invalid destination or schedule')
    if (!(await stat(safeSrc)).isDirectory()) throw new Error('Choose a source directory')
    const canonicalDest = await resolveCanonicalTarget(resolve(input.destDir))
    assertDestOutsideSource(safeSrc, canonicalDest)
    await mkdir(canonicalDest, { recursive: true })

    const job: BackupJob = {
      id: `bk_${Date.now().toString(36)}_${randomBytes(3).toString('hex')}`,
      name,
      sourceDir: safeSrc,
      destDir: canonicalDest,
      destinationId: await directoryId(canonicalDest),
      sourceId: await directoryId(safeSrc),
      schedule: input.schedule,
      includePatterns: (input.includePatterns || []).filter(Boolean),
      excludePatterns: (input.excludePatterns || []).filter(Boolean),
      createdAt: new Date().toISOString()
    }
    await this.update(store => { store.jobs.unshift(job) })
    return job
  }

  public async deleteJob(jobId: string): Promise<void> {
    this.cancelJob(jobId)
    await this.update(store => { store.jobs = store.jobs.filter(j => j.id !== jobId) })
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
    if (this.stopping || this.activeControllers.size) throw new Error('Backup service is busy')
    const ctrl = new AbortController()
    this.activeControllers.set(jobId, ctrl)
    let finish!: () => void
    this.idle = new Promise(resolve => { finish = resolve })
    try {
      return await this.execute(jobId, knownMountedPaths, ctrl, onProgress)
    } finally {
      this.activeControllers.delete(jobId)
      finish()
    }
  }

  private async execute(jobId: string, roots: string[], ctrl: AbortController,
    onProgress?: (evt: BackupProgressEvent) => void): Promise<BackupHistoryEntry> {
    let job!: BackupJob
    const startedAtMs = Date.now()
    const startedAt = new Date(startedAtMs).toISOString()
    const errors: string[] = []
    let filesCopied = 0
    let filesSkipped = 0
    let bytesCopied = 0

    await this.update(store => {
      const found = store.jobs.find(item => item.id === jobId)
      if (!found) throw new Error('Backup job no longer exists')
      job = found
      job.runningSince = startedAt
    })
    let totalFiles = 0
    let filesProcessed = 0
    try {
      const safeSrc = await validateSafePath(job.sourceDir, roots)
      const safeDest = await realpath(job.destDir)
      if (relative(job.destDir, safeDest) || !(await stat(safeDest)).isDirectory()) throw new Error('Destination changed or is unavailable')
      if ((job.destinationId && job.destinationId !== await directoryId(safeDest)) ||
          (job.sourceId && job.sourceId !== await directoryId(safeSrc))) {
        throw new Error('The selected source or destination folder has been replaced')
      }
      assertDestOutsideSource(safeSrc, safeDest)
      onProgress?.({ jobId, phase: 'scanning', filesProcessed: 0, totalFiles: 0, bytesCopied: 0 })

      const sourceFiles: Array<{ fullPath: string; relPath: string; size: number; mtimeMs: number }> = []
      const walk = async (dir: string, depth: number): Promise<void> => {
        if (ctrl.signal.aborted) return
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
      totalFiles = sourceFiles.length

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
          await checkedChild(safeDest, item.relPath)
          await checkedChild(safeSrc, item.relPath)
          const existing = await stat(targetPath).catch(() => null)
          if (
            existing &&
            existing.isFile() &&
            existing.size === item.size &&
            Math.abs(existing.mtimeMs - item.mtimeMs) < 1
          ) {
            filesSkipped += 1
            filesProcessed += 1
            onProgress?.({ jobId, phase: 'copying', currentFile: item.relPath, filesProcessed, totalFiles, bytesCopied })
            continue
          }

          onProgress?.({ jobId, phase: 'copying', currentFile: item.relPath, filesProcessed, totalFiles, bytesCopied })
          await mkdir(dirname(targetPath), { recursive: true })
          const tmpPath = `${targetPath}.pcloud_bk_${randomBytes(4).toString('hex')}.tmp`
          try {
          await copyFile(item.fullPath, tmpPath, constants.COPYFILE_EXCL)
          onProgress?.({ jobId, phase: 'verifying', currentFile: item.relPath, filesProcessed, totalFiles, bytesCopied })
          const [srcHash, dstHash] = await Promise.all([hashFileSha256(item.fullPath), hashFileSha256(tmpPath)])
          if (srcHash !== dstHash) {
            await unlink(tmpPath).catch(() => {})
            throw new Error(`SHA-256 verification failed after copying ${item.relPath}`)
          }
          if (ctrl.signal.aborted) break
          if (existing) {
            const previous = targetPath + '.previous-' + randomBytes(6).toString('hex')
            await copyFile(targetPath, previous, constants.COPYFILE_EXCL)
            await rename(tmpPath, targetPath)
          } else {
            await publishNewFile(tmpPath, targetPath)
          }
          } finally {
            await unlink(tmpPath).catch(() => {})
          }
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

    } catch (err) {
      errors.push(err instanceof Error ? err.message : 'Backup failed')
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

      await this.update(store => {
        const targetJob = store.jobs.find(item => item.id === jobId)
        if (targetJob) {
          delete targetJob.runningSince
          targetJob.lastRunAt = historyEntry.finishedAt
          targetJob.lastResult = status
        }
        store.history.unshift(historyEntry)
        store.history = store.history.slice(0, 60)
      })
      onProgress?.({ jobId, phase: 'done', filesProcessed, totalFiles, bytesCopied })
      return historyEntry
  }

  private async backupRoot(path: string): Promise<string> {
    const canonical = await realpath(path)
    const id = await directoryId(canonical)
    const { jobs } = await this.loadStore()
    if (!jobs.some(job => !relative(job.destDir, canonical) && (!job.destinationId || id === job.destinationId))) {
      throw new Error('Choose an available destination from a configured backup job')
    }
    return canonical
  }

  public async listBackupFiles(backupDestDir: string): Promise<Array<{ relPath: string; size: number; modified: string }>> {
    const safeDest = await this.backupRoot(backupDestDir)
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
    const safeBackup = await this.backupRoot(params.backupDir)
    const safeTargetRoot = await realpath(resolve(params.restoreDestDir))
    const conflicts: string[] = []
    const errors: string[] = []
    let restored = 0

    const approved: Array<{ srcPath: string; dstPath: string; rel: string }> = []
    for (const rel of new Set(params.relPaths)) {
      try {
        const srcPath = await checkedChild(safeBackup, rel)
        const dstPath = await checkedChild(safeTargetRoot, rel)
        if (!(await stat(srcPath)).isFile()) throw new Error('Backup file unavailable')
        if (!params.overwriteExisting && await lstat(dstPath).catch(err => {
          if (err.code !== 'ENOENT') throw err
          return null
        })) conflicts.push(rel)
        approved.push({ srcPath, dstPath, rel })
      } catch (err) {
        errors.push(err instanceof Error ? err.message : 'Invalid restore selection')
      }
    }

    if (conflicts.length > 0 && !params.overwriteExisting) {
      return { restored: 0, conflicts, errors }
    }

    for (const { srcPath, dstPath, rel } of approved) {
      const tmpPath = dstPath + '.restore_' + randomBytes(6).toString('hex') + '.tmp'
      try {
        await checkedChild(safeBackup, rel)
        await checkedChild(safeTargetRoot, rel)
        await mkdir(dirname(dstPath), { recursive: true })
        await copyFile(srcPath, tmpPath, constants.COPYFILE_EXCL)
        const [h1, h2] = await Promise.all([hashFileSha256(srcPath), hashFileSha256(tmpPath)])
        if (h1 !== h2) {
          await unlink(tmpPath).catch(() => {})
          throw new Error(`SHA-256 verification failed restoring ${rel}`)
        }
        if (params.overwriteExisting) await rename(tmpPath, dstPath)
        else await publishNewFile(tmpPath, dstPath)
        restored += 1
      } catch (err) {
        errors.push(`${rel}: ${err instanceof Error ? err.message : 'Restore failed'}`)
      } finally {
        await unlink(tmpPath).catch(() => {})
      }
    }

    return { restored, conflicts: [], errors }
  }
}
