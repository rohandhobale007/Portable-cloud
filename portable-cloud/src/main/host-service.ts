import { lstat, open, stat, readdir, realpath, mkdir, readFile, writeFile, rename, unlink, rm, cp } from 'fs/promises'
import { createReadStream, existsSync } from 'fs'
import { createHash, randomBytes } from 'crypto'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { cpus, totalmem, freemem, uptime } from 'os'
import { isAbsolute, relative, resolve, extname, basename, join, dirname } from 'path'

const execFileAsync = promisify(execFile)
const MEDIA_CACHE_VERSION = 'media-cache-v2'

function mediaTool(name: 'ffmpeg' | 'ffprobe'): string {
  const bundled = process.resourcesPath && join(process.resourcesPath, 'media-tools', name + '.exe')
  return bundled && existsSync(bundled) ? bundled : name
}

export interface HostFileItem {
  id: string
  name: string
  type: 'folder' | 'document' | 'image' | 'video' | 'audio' | 'archive' | 'code' | 'other'
  size: string
  modified: string
  path: string
  url?: string
  children?: HostFileItem[]
}

export function classifyFile(filename: string): HostFileItem['type'] {
  const ext = extname(filename).toLowerCase()
  if (['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.heic', '.heif', '.avif', '.tif', '.tiff', '.svg'].includes(ext)) return 'image'
  if (['.mp4', '.mov', '.mkv', '.avi', '.webm', '.m4v', '.mpeg'].includes(ext)) return 'video'
  if (['.mp3', '.wav', '.aac', '.flac', '.ogg', '.m4a'].includes(ext)) return 'audio'
  if (['.zip', '.rar', '.7z', '.tar', '.gz'].includes(ext)) return 'archive'
  if (['.ts', '.tsx', '.js', '.jsx', '.css', '.html', '.py', '.json', '.java', '.c', '.cpp', '.rs'].includes(ext)) return 'code'
  if (['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.md', '.rtf', '.odt'].includes(ext)) return 'document'
  return 'other'
}

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code < 32 || code === 127) return true
  }
  return false
}

export async function validateSafePath(targetPath: string, knownMountedPaths: string[], allowedRoot?: string): Promise<string> {
  if (!targetPath || typeof targetPath !== 'string') {
    throw new Error('Path is required')
  }

  // Disallow null bytes or control characters
  if (hasControlChars(targetPath)) {
    throw new Error('Invalid characters in path')
  }

  // Verify allowedRoot (if provided) is itself a known mounted root
  let allowedRoots: string[] = knownMountedPaths
  if (allowedRoot !== undefined) {
    if (typeof allowedRoot !== 'string' || !allowedRoot || hasControlChars(allowedRoot)) {
      throw new Error('Invalid allowed root path')
    }
    let canonicalAllowed: string
    try {
      canonicalAllowed = await realpath(resolve(allowedRoot))
    } catch {
      throw new Error('Allowed root does not exist or is unavailable')
    }
    let rootIsMounted = false
    for (const mounted of knownMountedPaths) {
      try {
        const canonicalMounted = await realpath(resolve(mounted))
        const rel = relative(canonicalMounted, canonicalAllowed)
        if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
          rootIsMounted = true
          break
        }
      } catch {
        /* a drive may have been removed */
      }
    }
    if (!rootIsMounted) {
      throw new Error('Access denied: Root is outside mounted storage drives')
    }
    allowedRoots = [canonicalAllowed]
  }

  // P2P paths are virtual and rooted at the selected share. Resolve them under
  // that share on every platform (POSIX otherwise treats "/folder" as absolute).
  let candidatePath = targetPath
  if (allowedRoot) {
    const trimmed = targetPath.replace(/^[/\\]+/, '')
    candidatePath = resolve(allowedRoots[0], trimmed)
  }

  const resolvedTarget = resolve(candidatePath)

  // Ensure path is strictly contained within one of the verified mounted root paths
  let safeTarget: string
  try {
    safeTarget = await realpath(resolvedTarget)
  } catch {
    throw new Error('Path does not exist or is unavailable')
  }
  let isInside = false
  for (const root of allowedRoots) {
    try {
      const resolvedRoot = await realpath(resolve(root))
      const rel = relative(resolvedRoot, safeTarget)
      if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
        isInside = true
        break
      }
    } catch {
      /* a drive may have been removed */
    }
  }

  if (!isInside) {
    throw new Error('Access denied: Path is outside mounted storage drive')
  }

  return safeTarget
}

export async function hostListDirectory(
  dirPath: string,
  knownMountedPaths: string[],
  allowedRoot?: string
): Promise<HostFileItem[]> {
  const safeDir = await validateSafePath(dirPath, knownMountedPaths, allowedRoot)
  const entries = await readdir(safeDir, { withFileTypes: true })

  const safeEntries = entries.filter(
    (e) =>
      !e.name.startsWith('$') &&
      !e.name.startsWith('._') &&
      e.name !== '.Spotlight-V100' &&
      e.name !== '.Trashes' &&
      e.name !== '.fseventsd' &&
      e.name !== 'System Volume Information' &&
      e.name !== 'node_modules' &&
      !e.isSymbolicLink()
  )

  const items: HostFileItem[] = []
  for (const entry of safeEntries) {
    const fullPath = resolve(safeDir, entry.name)
    try {
      const s = await stat(fullPath)
      const type = entry.isDirectory() ? 'folder' : classifyFile(entry.name)
      items.push({
        id: fullPath,
        name: entry.name,
        type,
        size: entry.isDirectory() ? '' : `${s.size}`,
        modified: s.mtime.toISOString(),
        path: fullPath
      })
    } catch {
      // Skip unreadable files
    }
  }

  return items.sort((a, b) => {
    if (a.type === 'folder' && b.type !== 'folder') return -1
    if (b.type === 'folder' && a.type !== 'folder') return 1
    return a.name.localeCompare(b.name)
  })
}

export async function hostReadFileChunk(
  filePath: string,
  offset: number,
  length: number,
  knownMountedPaths: string[],
  allowedRoot?: string
): Promise<{ dataBase64: string; bytesRead: number }> {
  const safeFile = await validateSafePath(filePath, knownMountedPaths, allowedRoot)
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 1) throw new Error('Invalid file range')
  // Clamp chunk size to safe max 64 KB, standard 16 KB
  const readLen = Math.min(Math.max(length, 1), 65536)

  const fileHandle = await open(safeFile, 'r')
  try {
    const buffer = Buffer.alloc(readLen)
    const { bytesRead } = await fileHandle.read(buffer, 0, readLen, offset)
    return {
      dataBase64: buffer.subarray(0, bytesRead).toString('base64'),
      bytesRead
    }
  } finally {
    await fileHandle.close()
  }
}

export async function hostGetFileMeta(
  filePath: string,
  knownMountedPaths: string[],
  allowedRoot?: string,
  rangeOffset?: number,
  rangeLength?: number
): Promise<{ size: number; totalSize: number; offset: number; modified: string; name: string; sha256: string }> {
  const safeFile = await validateSafePath(filePath, knownMountedPaths, allowedRoot)
  const s = await stat(safeFile)
  if (!s.isFile()) throw new Error('Requested path is not a file')

  if (
    rangeOffset !== undefined &&
    rangeLength !== undefined &&
    Number.isSafeInteger(rangeOffset) &&
    Number.isSafeInteger(rangeLength) &&
    rangeOffset >= 0 &&
    rangeLength > 0
  ) {
    const start = Math.min(s.size, Math.max(0, rangeOffset))
    const clampedLen = Math.min(4 * 1024 * 1024, Math.max(1, rangeLength))
    const end = Math.min(s.size, start + clampedLen)
    const sliceSize = Math.max(0, end - start)
    const hasher = createHash('sha256')
    if (sliceSize > 0) {
      for await (const chunk of createReadStream(safeFile, { start, end: end - 1, highWaterMark: 262144 })) {
        hasher.update(chunk)
      }
    }
    return {
      size: sliceSize,
      totalSize: s.size,
      offset: start,
      modified: s.mtime.toISOString(),
      name: basename(safeFile),
      sha256: hasher.digest('hex')
    }
  }

  const hasher = createHash('sha256')
  for await (const chunk of createReadStream(safeFile, { highWaterMark: 1024 * 1024 })) {
    hasher.update(chunk)
  }
  return {
    size: s.size,
    totalSize: s.size,
    offset: 0,
    modified: s.mtime.toISOString(),
    name: basename(safeFile),
    sha256: hasher.digest('hex')
  }
}

export interface HostVideoProbeResult {
  ffprobeAvailable: boolean
  container?: string
  videoCodec?: string
  videoProfile?: string
  audioCodec?: string
  pixFmt?: string
  durationSec?: number
  width?: number
  height?: number
  fps?: number
  error?: string
}

export interface HostVideoPreviewResult {
  ffmpegAvailable: boolean
  previewPath?: string
  previewSize?: number
  mimeType?: 'video/mp4'
  cached?: boolean
  error?: string
}

export interface HostAudioProbeResult {
  ffprobeAvailable: boolean
  title?: string
  artist?: string
  album?: string
  durationSec?: number
  codec?: string
  bitrateBps?: number
  error?: string
}

export interface HostVideoThumbnailResult {
  mimeType: 'image/jpeg'
  dataBase64: string
  cached: boolean
}

const MAX_MEDIA_JOBS = 2
let activeMediaJobs = 0
const mediaJobWaiters: Array<() => void> = []

export function getActiveMediaJobsCount(): number {
  return activeMediaJobs
}

async function withMediaSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (activeMediaJobs >= MAX_MEDIA_JOBS) {
    await new Promise<void>((resolveSlot) => mediaJobWaiters.push(resolveSlot))
  }
  activeMediaJobs += 1
  try {
    return await fn()
  } finally {
    activeMediaJobs -= 1
    const next = mediaJobWaiters.shift()
    if (next) next()
  }
}

async function pruneThumbCacheIfNeeded(cacheDir: string, maxFiles = 400): Promise<void> {
  try {
    const names = await readdir(cacheDir)
    const jpgs = names.filter((n) => n.endsWith('.jpg'))
    if (jpgs.length <= maxFiles) return
    const entries = await Promise.all(
      jpgs.map(async (name) => {
        const full = join(cacheDir, name)
        try {
          const s = await stat(full)
          return { full, mtimeMs: s.mtimeMs }
        } catch {
          return { full, mtimeMs: 0 }
        }
      })
    )
    entries.sort((a, b) => a.mtimeMs - b.mtimeMs)
    const toRemove = entries.slice(0, entries.length - maxFiles)
    await Promise.all(toRemove.map((entry) => unlink(entry.full).catch(() => {})))
  } catch {
    // ignore cache prune failures
  }
}

function parseFrameRate(raw?: string): number | undefined {
  if (!raw || typeof raw !== 'string') return undefined
  const parts = raw.split('/')
  if (parts.length === 2) {
    const num = Number(parts[0])
    const den = Number(parts[1])
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      return Math.round((num / den) * 100) / 100
    }
  }
  const val = Number(raw)
  return Number.isFinite(val) && val > 0 ? Math.round(val * 100) / 100 : undefined
}

export async function hostProbeVideo(
  filePath: string,
  knownMountedPaths: string[],
  allowedRoot?: string,
  metaCacheDir?: string
): Promise<HostVideoProbeResult> {
  const safeFile = await validateSafePath(filePath, knownMountedPaths, allowedRoot)
  const s = await stat(safeFile)
  if (!s.isFile()) throw new Error('Requested path is not a file')

  const cacheKey = metaCacheDir
    ? createHash('sha256').update(`vmeta:${safeFile}:${s.size}:${Math.floor(s.mtimeMs)}`).digest('hex')
    : ''
  const cachePath = metaCacheDir ? join(metaCacheDir, `${cacheKey}.vmeta.json`) : ''
  if (cachePath) {
    try {
      const cached = JSON.parse(await readFile(cachePath, 'utf8')) as HostVideoProbeResult
      if (cached && typeof cached.ffprobeAvailable === 'boolean') return cached
    } catch {
      // Cache miss
    }
  }

  return withMediaSlot(async () => {
    try {
      const { stdout } = await execFileAsync(
        mediaTool('ffprobe'),
        [
          '-v',
          'quiet',
          '-print_format',
          'json',
          '-show_format',
          '-show_streams',
          safeFile
        ],
        { timeout: 6000, maxBuffer: 512 * 1024, windowsHide: true }
      )
      const parsed = JSON.parse(stdout || '{}') as {
        format?: { format_name?: string; duration?: string }
        streams?: Array<{
          codec_type?: string
          codec_name?: string
          profile?: string
          pix_fmt?: string
          width?: number
          height?: number
          avg_frame_rate?: string
          r_frame_rate?: string
        }>
      }
      const streams = Array.isArray(parsed.streams) ? parsed.streams : []
      const vStream = streams.find((st) => st.codec_type === 'video')
      const aStream = streams.find((st) => st.codec_type === 'audio')
      const parsedDuration = Number(parsed.format?.duration)
      const result: HostVideoProbeResult = {
        ffprobeAvailable: true,
        container: parsed.format?.format_name || undefined,
        videoCodec: vStream?.codec_name?.toLowerCase() || undefined,
        videoProfile: vStream?.profile || undefined,
        audioCodec: aStream?.codec_name?.toLowerCase() || undefined,
        pixFmt: vStream?.pix_fmt || undefined,
        durationSec: Number.isFinite(parsedDuration) && parsedDuration > 0 ? parsedDuration : undefined,
        width: typeof vStream?.width === 'number' ? vStream.width : undefined,
        height: typeof vStream?.height === 'number' ? vStream.height : undefined,
        fps: parseFrameRate(vStream?.avg_frame_rate || vStream?.r_frame_rate)
      }
      if (cachePath && metaCacheDir) {
        await mkdir(metaCacheDir, { recursive: true }).catch(() => {})
        await writeFile(cachePath, JSON.stringify(result), 'utf8').catch(() => {})
      }
      return result
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code
      if (code === 'ENOENT') {
        return { ffprobeAvailable: false, error: 'ffprobe is not installed on host' }
      }
      return {
        ffprobeAvailable: true,
        error: err instanceof Error ? err.message : 'Unable to probe video metadata'
      }
    }
  })
}

export async function hostProbeAudio(
  filePath: string,
  knownMountedPaths: string[],
  metaCacheDir?: string,
  allowedRoot?: string
): Promise<HostAudioProbeResult> {
  const safeFile = await validateSafePath(filePath, knownMountedPaths, allowedRoot)
  const s = await stat(safeFile)
  if (!s.isFile()) throw new Error('Requested path is not a file')

  const cacheKey = metaCacheDir
    ? createHash('sha256').update(`ameta:${safeFile}:${s.size}:${Math.floor(s.mtimeMs)}`).digest('hex')
    : ''
  const cachePath = metaCacheDir ? join(metaCacheDir, `${cacheKey}.ameta.json`) : ''
  if (cachePath) {
    try {
      const cached = JSON.parse(await readFile(cachePath, 'utf8')) as HostAudioProbeResult
      if (cached && typeof cached.ffprobeAvailable === 'boolean') return cached
    } catch {
      // Cache miss
    }
  }

  return withMediaSlot(async () => {
    try {
      const { stdout } = await execFileAsync(
        mediaTool('ffprobe'),
        ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', safeFile],
        { timeout: 6000, maxBuffer: 256 * 1024, windowsHide: true }
      )
      const parsed = JSON.parse(stdout || '{}') as {
        format?: { duration?: string; bit_rate?: string; tags?: Record<string, string> }
        streams?: Array<{ codec_type?: string; codec_name?: string }>
      }
      const tags = parsed.format?.tags || {}
      const pickTag = (k: string): string | undefined => {
        for (const [key, val] of Object.entries(tags)) {
          if (key.toLowerCase() === k && typeof val === 'string' && val.trim()) return val.trim()
        }
        return undefined
      }
      const aStream = (parsed.streams || []).find((st) => st.codec_type === 'audio')
      const durationSec = Number(parsed.format?.duration)
      const bitrateBps = Number(parsed.format?.bit_rate)
      const result: HostAudioProbeResult = {
        ffprobeAvailable: true,
        title: pickTag('title'),
        artist: pickTag('artist') || pickTag('album_artist'),
        album: pickTag('album'),
        durationSec: Number.isFinite(durationSec) && durationSec > 0 ? durationSec : undefined,
        codec: aStream?.codec_name?.toLowerCase(),
        bitrateBps: Number.isFinite(bitrateBps) && bitrateBps > 0 ? bitrateBps : undefined
      }
      if (cachePath && metaCacheDir) {
        await mkdir(metaCacheDir, { recursive: true }).catch(() => {})
        await writeFile(cachePath, JSON.stringify(result), 'utf8').catch(() => {})
      }
      return result
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code
      if (code === 'ENOENT') {
        return { ffprobeAvailable: false, error: 'ffprobe is not installed on host' }
      }
      return {
        ffprobeAvailable: true,
        error: err instanceof Error ? err.message : 'Unable to probe audio metadata'
      }
    }
  })
}

async function runFfmpegFrameExtract(safeFile: string, outTmpPath: string, seekSec: number): Promise<boolean> {
  try {
    await execFileAsync(
      mediaTool('ffmpeg'),
      [
        '-y',
        '-ss',
        String(seekSec),
        '-i',
        safeFile,
        '-frames:v',
        '1',
        '-vf',
        "scale='min(360,iw)':-2",
        '-q:v',
        '6',
        '-f',
        'image2',
        '-vcodec',
        'mjpeg',
        outTmpPath
      ],
      { timeout: 10000, maxBuffer: 512 * 1024, windowsHide: true }
    )
    const info = await stat(outTmpPath).catch(() => null)
    return Boolean(info && info.isFile() && info.size > 0 && info.size <= 256 * 1024)
  } catch {
    return false
  }
}

export async function hostGetVideoThumbnail(
  filePath: string,
  knownMountedPaths: string[],
  thumbCacheDir: string,
  allowedRoot?: string
): Promise<HostVideoThumbnailResult | null> {
  const safeFile = await validateSafePath(filePath, knownMountedPaths, allowedRoot)
  const s = await stat(safeFile)
  if (!s.isFile() || s.size <= 0) return null

  await mkdir(thumbCacheDir, { recursive: true })
  const cacheKey = createHash('sha256')
    .update(`${safeFile}:${s.size}:${Math.floor(s.mtimeMs)}`)
    .digest('hex')
  const cachedPath = join(thumbCacheDir, `${cacheKey}.jpg`)

  try {
    const existing = await readFile(cachedPath)
    if (existing.byteLength > 0 && existing.byteLength <= 256 * 1024) {
      return { mimeType: 'image/jpeg', dataBase64: existing.toString('base64'), cached: true }
    }
  } catch {
    // Cache miss — extract frame below
  }

  return withMediaSlot(async () => {
    try {
      const existingAfterWait = await readFile(cachedPath)
      if (existingAfterWait.byteLength > 0 && existingAfterWait.byteLength <= 256 * 1024) {
        return { mimeType: 'image/jpeg', dataBase64: existingAfterWait.toString('base64'), cached: true }
      }
    } catch {
      // Proceed to extract
    }

    const tmpPath = join(thumbCacheDir, `${cacheKey}.${process.pid}.${randomBytes(4).toString('hex')}.tmp.jpg`)
    try {
      let ok = await runFfmpegFrameExtract(safeFile, tmpPath, 2)
      if (!ok) {
        await unlink(tmpPath).catch(() => {})
        ok = await runFfmpegFrameExtract(safeFile, tmpPath, 0)
      }
      if (!ok) {
        await unlink(tmpPath).catch(() => {})
        return null
      }
      const jpgBuf = await readFile(tmpPath)
      if (jpgBuf.byteLength === 0 || jpgBuf.byteLength > 256 * 1024) {
        await unlink(tmpPath).catch(() => {})
        return null
      }
      await rename(tmpPath, cachedPath).catch(async () => {
        await unlink(tmpPath).catch(() => {})
      })
      void pruneThumbCacheIfNeeded(thumbCacheDir)
      return { mimeType: 'image/jpeg', dataBase64: jpgBuf.toString('base64'), cached: false }
    } catch {
      await unlink(tmpPath).catch(() => {})
      return null
    }
  })
}

const inflightPreviewJobs = new Map<string, Promise<HostVideoPreviewResult>>()
const inflightPhotoThumbs = new Map<string, Promise<string | null>>()
const activeMediaControllers = new Map<string, AbortController>()
const cleanedTempDirs = new Set<string>()

export function cancelMediaJobsForRoot(rootPath: string): void {
  const normRoot = rootPath.replace(/[\\/]+$/, '').toLowerCase()
  for (const [key, controller] of activeMediaControllers.entries()) {
    const normKey = key.toLowerCase()
    if (normKey === normRoot || normKey.startsWith(`${normRoot}\\`) || normKey.startsWith(`${normRoot}/`)) {
      controller.abort()
      activeMediaControllers.delete(key)
    }
  }
}

async function cleanupAbandonedMediaTempsOnce(cacheDir: string): Promise<void> {
  if (cleanedTempDirs.has(cacheDir)) return
  cleanedTempDirs.add(cacheDir)
  await cleanupAbandonedMediaTemps(cacheDir)
}

async function pruneFileCacheBySuffix(cacheDir: string, suffix: string, maxFiles: number, maxBytes: number): Promise<void> {
  try {
    const names = await readdir(cacheDir)
    const matched = names.filter((n) => n.endsWith(suffix))
    const entries = await Promise.all(
      matched.map(async (name) => {
        const full = join(cacheDir, name)
        try {
          const st = await stat(full)
          return { full, mtimeMs: st.mtimeMs, size: st.size }
        } catch {
          return { full, mtimeMs: 0, size: 0 }
        }
      })
    )
    entries.sort((a, b) => a.mtimeMs - b.mtimeMs)
    let totalBytes = entries.reduce((sum, entry) => sum + entry.size, 0)
    const toRemove: typeof entries = []
    for (const entry of entries) {
      if (entries.length - toRemove.length <= maxFiles && totalBytes <= maxBytes) break
      toRemove.push(entry)
      totalBytes -= entry.size
    }
    await Promise.all(toRemove.map((entry) => unlink(entry.full).catch(() => {})))
  } catch {
    // ignore
  }
}

async function cleanupAbandonedMediaTemps(cacheDir: string): Promise<void> {
  try {
    const cutoff = Date.now() - 60 * 60 * 1000
    const names = await readdir(cacheDir)
    await Promise.all(names.filter((name) => name.includes('.tmp.')).map(async (name) => {
      const full = join(cacheDir, name)
      const info = await stat(full).catch(() => null)
      if (info?.isFile() && info.mtimeMs < cutoff) await unlink(full).catch(() => {})
    }))
  } catch {
    // Cache cleanup is best effort and must never block media loading.
  }
}

export async function hostGetOrCreateVideoPreview(
  filePath: string,
  knownMountedPaths: string[],
  previewCacheDir: string,
  allowedRoot?: string
): Promise<HostVideoPreviewResult> {
  const safeFile = await validateSafePath(filePath, knownMountedPaths, allowedRoot)
  const s = await stat(safeFile)
  if (!s.isFile() || s.size <= 0) {
    return { ffmpegAvailable: true, error: 'Source video file is empty or invalid' }
  }

  const cacheKey = createHash('sha256')
    .update(`${MEDIA_CACHE_VERSION}:vpreview:${safeFile}:${s.size}:${Math.floor(s.mtimeMs)}`)
    .digest('hex')
  const cachedPath = join(previewCacheDir, `${cacheKey}.preview.mp4`)

  try {
    const existing = await stat(cachedPath)
    if (existing.isFile() && existing.size > 0) {
      return {
        ffmpegAvailable: true,
        previewPath: cachedPath,
        previewSize: existing.size,
        mimeType: 'video/mp4',
        cached: true
      }
    }
  } catch {
    // Cache miss
  }

  await mkdir(previewCacheDir, { recursive: true })
  await cleanupAbandonedMediaTempsOnce(previewCacheDir)

  const inflight = inflightPreviewJobs.get(cacheKey)
  if (inflight) return inflight

  const job = withMediaSlot(async (): Promise<HostVideoPreviewResult> => {
    try {
      const existingAfterWait = await stat(cachedPath)
      if (existingAfterWait.isFile() && existingAfterWait.size > 0) {
        return {
          ffmpegAvailable: true,
          previewPath: cachedPath,
          previewSize: existingAfterWait.size,
          mimeType: 'video/mp4',
          cached: true
        }
      }
    } catch {
      // Proceed to transcode
    }

    const controller = new AbortController()
    const jobKey = `${safeFile}#${cacheKey}`
    activeMediaControllers.set(jobKey, controller)
    const tmpPath = join(previewCacheDir, `${cacheKey}.${process.pid}.${randomBytes(4).toString('hex')}.tmp.mp4`)
    try {
      // Fast-path: if video stream is already H.264 8-bit 4:2:0 (e.g. .mov/.mkv with PCM audio),
      // remux video without re-encoding and only transcode audio to AAC if needed.
      const probe = await hostProbeVideo(safeFile, knownMountedPaths, allowedRoot, previewCacheDir).catch(() => null)
      const isCompatibleH264 =
        probe?.videoCodec === 'h264' &&
        (!probe.pixFmt || probe.pixFmt === 'yuv420p' || probe.pixFmt === 'yuvj420p')

      let produced = false
      if (isCompatibleH264) {
        const audioArgs =
          !probe?.audioCodec
            ? []
            : probe.audioCodec === 'aac'
              ? ['-c:a', 'copy']
              : ['-c:a', 'aac', '-b:a', '128k', '-ac', '2']
        try {
          await execFileAsync(
            mediaTool('ffmpeg'),
            [
              '-y',
              '-i',
              safeFile,
              '-map',
              '0:v:0',
              '-map',
              '0:a:0?',
              '-c:v',
              'copy',
              ...audioArgs,
              '-movflags',
              '+faststart',
              '-f',
              'mp4',
              tmpPath
            ],
            { timeout: 180000, maxBuffer: 1024 * 1024, windowsHide: true, signal: controller.signal }
          )
          const remuxInfo = await stat(tmpPath).catch(() => null)
          if (remuxInfo?.isFile() && remuxInfo.size > 0) {
            produced = true
          }
        } catch (remuxErr: unknown) {
          if ((remuxErr as { name?: string })?.name === 'AbortError') throw remuxErr
          await unlink(tmpPath).catch(() => {})
        }
      }

      if (!produced) {
        await execFileAsync(
          mediaTool('ffmpeg'),
          [
            '-y',
            '-i',
            safeFile,
            '-map',
            '0:v:0',
            '-map',
            '0:a:0?',
            '-c:v',
            'libx264',
            '-preset',
            'veryfast',
            '-crf',
            '24',
            '-pix_fmt',
            'yuv420p',
            '-vf',
            "scale='min(1280,iw)':-2",
            '-c:a',
            'aac',
            '-b:a',
            '128k',
            '-ac',
            '2',
            '-movflags',
            '+faststart',
            '-f',
            'mp4',
            tmpPath
          ],
          { timeout: 600000, maxBuffer: 1024 * 1024, windowsHide: true, signal: controller.signal }
        )
      }

      const info = await stat(tmpPath)
      if (!info.isFile() || info.size <= 0) {
        await unlink(tmpPath).catch(() => {})
        return { ffmpegAvailable: true, error: 'Preview conversion produced empty output' }
      }
      await rename(tmpPath, cachedPath)
      void pruneFileCacheBySuffix(previewCacheDir, '.preview.mp4', 20, 2 * 1024 * 1024 * 1024)
      return {
        ffmpegAvailable: true,
        previewPath: cachedPath,
        previewSize: info.size,
        mimeType: 'video/mp4',
        cached: false
      }
    } catch (err: unknown) {
      await unlink(tmpPath).catch(() => {})
      const code = (err as { code?: string })?.code
      if (code === 'ENOENT') {
        return { ffmpegAvailable: false, error: 'FFmpeg is not installed on host for preview conversion' }
      }
      if ((err as { name?: string })?.name === 'AbortError') {
        return { ffmpegAvailable: true, error: 'Preview conversion cancelled because drive was disconnected' }
      }
      return {
        ffmpegAvailable: true,
        error: err instanceof Error ? err.message : 'Unable to convert video preview'
      }
    } finally {
      activeMediaControllers.delete(jobKey)
    }
  }).finally(() => {
    inflightPreviewJobs.delete(cacheKey)
  })

  inflightPreviewJobs.set(cacheKey, job)
  return job
}

export async function hostGetPhotoThumbnailPath(
  filePath: string,
  knownMountedPaths: string[],
  thumbCacheDir: string,
  size: 'sm' | 'md' = 'sm',
  allowedRoot?: string
): Promise<string | null> {
  const safeFile = await validateSafePath(filePath, knownMountedPaths, allowedRoot)
  const s = await stat(safeFile)
  if (!s.isFile() || s.size <= 0) return null

  const cacheKey = createHash('sha256')
    .update(`${MEDIA_CACHE_VERSION}:pthumb:${safeFile}:${s.size}:${Math.floor(s.mtimeMs)}:${size}`)
    .digest('hex')
  const cachedPath = join(thumbCacheDir, `${cacheKey}.jpg`)

  try {
    const existing = await stat(cachedPath)
    if (existing.isFile() && existing.size > 0 && existing.size <= 512 * 1024) {
      return cachedPath
    }
  } catch {
    // Cache miss
  }

  await mkdir(thumbCacheDir, { recursive: true })
  await cleanupAbandonedMediaTempsOnce(thumbCacheDir)

  const inflight = inflightPhotoThumbs.get(cacheKey)
  if (inflight) return inflight

  const maxWidth = size === 'md' ? 1280 : 360
  const quality = size === 'md' ? '4' : '6'

  const job = withMediaSlot(async (): Promise<string | null> => {
    try {
      const existingAfterWait = await stat(cachedPath)
      if (existingAfterWait.isFile() && existingAfterWait.size > 0) {
        return cachedPath
      }
    } catch {
      // Proceed
    }

    const tmpPath = join(thumbCacheDir, `${cacheKey}.${process.pid}.${randomBytes(4).toString('hex')}.tmp.jpg`)
    try {
      await execFileAsync(
        mediaTool('ffmpeg'),
        [
          '-y',
          '-i',
          safeFile,
          '-frames:v',
          '1',
          '-vf',
          `scale='min(${maxWidth},iw)':-2`,
          '-q:v',
          quality,
          '-f',
          'image2',
          '-vcodec',
          'mjpeg',
          tmpPath
        ],
        { timeout: 10000, maxBuffer: 512 * 1024, windowsHide: true }
      )
      const info = await stat(tmpPath).catch(() => null)
      if (!info || !info.isFile() || info.size <= 0 || info.size > 512 * 1024) {
        await unlink(tmpPath).catch(() => {})
        return null
      }
      await rename(tmpPath, cachedPath).catch(async () => {
        await unlink(tmpPath).catch(() => {})
      })
      void pruneFileCacheBySuffix(thumbCacheDir, '.jpg', 800, 256 * 1024 * 1024)
      return cachedPath
    } catch {
      await unlink(tmpPath).catch(() => {})
      return null
    }
  }).finally(() => {
    inflightPhotoThumbs.delete(cacheKey)
  })

  inflightPhotoThumbs.set(cacheKey, job)
  return job
}

export async function hostGetPhotoThumbnail(
  filePath: string,
  knownMountedPaths: string[],
  thumbCacheDir: string,
  size: 'sm' | 'md' = 'sm',
  allowedRoot?: string
): Promise<HostVideoThumbnailResult | null> {
  const cachedPath = await hostGetPhotoThumbnailPath(filePath, knownMountedPaths, thumbCacheDir, size, allowedRoot)
  if (!cachedPath) return null
  try {
    const jpgBuf = await readFile(cachedPath)
    if (jpgBuf.byteLength === 0 || jpgBuf.byteLength > 512 * 1024) return null
    return { mimeType: 'image/jpeg', dataBase64: jpgBuf.toString('base64'), cached: true }
  } catch {
    return null
  }
}

function validateLeafName(name: string): string {
  const trimmed = (name || '').trim()
  if (
    !trimmed ||
    trimmed === '.' ||
    trimmed === '..' ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    hasControlChars(trimmed)
  ) {
    throw new Error('Invalid file or folder name')
  }
  return trimmed
}

function isExactMountedRoot(safePath: string, knownMountedPaths: string[]): boolean {
  const norm = safePath.replace(/[\\/]+$/, '').toLowerCase()
  return knownMountedPaths.some((root) => root.replace(/[\\/]+$/, '').toLowerCase() === norm)
}

export async function hostCreateFolder(
  parentDir: string,
  folderName: string,
  knownMountedPaths: string[]
): Promise<{ path: string; name: string }> {
  const safeParent = await validateSafePath(parentDir, knownMountedPaths)
  const leaf = validateLeafName(folderName)
  const target = resolve(safeParent, leaf)
  const rel = relative(safeParent, target)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error('Access denied: Invalid folder destination')
  }
  await mkdir(target, { recursive: false })
  return { path: target, name: leaf }
}

async function requireUnusedName(path: string): Promise<void> {
  try {
    await lstat(path)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return
    throw err
  }
  throw new Error('An item with that name already exists')
}

export async function hostRenamePath(
  targetPath: string,
  newName: string,
  knownMountedPaths: string[]
): Promise<{ path: string; name: string }> {
  const safeTarget = await validateSafePath(targetPath, knownMountedPaths)
  if (isExactMountedRoot(safeTarget, knownMountedPaths)) {
    throw new Error('Cannot rename a mounted drive root')
  }
  const leaf = validateLeafName(newName)
  const parent = dirname(safeTarget)
  const nextPath = resolve(parent, leaf)
  const rel = relative(parent, nextPath)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error('Access denied: Invalid target name')
  }
  if (relative(safeTarget, nextPath)) await requireUnusedName(nextPath)
  await rename(safeTarget, nextPath)
  return { path: nextPath, name: leaf }
}

export async function hostDeletePaths(
  targetPaths: string[],
  knownMountedPaths: string[]
): Promise<{ deletedCount: number }> {
  let deletedCount = 0
  for (const raw of targetPaths) {
    const safeTarget = await validateSafePath(raw, knownMountedPaths)
    if (isExactMountedRoot(safeTarget, knownMountedPaths)) {
      throw new Error('Cannot delete a mounted storage root')
    }
    await rm(safeTarget, { recursive: true, force: false })
    deletedCount += 1
  }
  return { deletedCount }
}

export async function hostCopyOrMovePaths(
  targetPaths: string[],
  destDir: string,
  mode: 'copy' | 'move',
  knownMountedPaths: string[]
): Promise<{ processedCount: number }> {
  const safeDestDir = await validateSafePath(destDir, knownMountedPaths)
  const destStat = await stat(safeDestDir)
  if (!destStat.isDirectory()) throw new Error('Destination must be a folder')

  let processedCount = 0
  for (const raw of targetPaths) {
    const safeSrc = await validateSafePath(raw, knownMountedPaths)
    if (isExactMountedRoot(safeSrc, knownMountedPaths)) {
      throw new Error('Cannot copy or move a mounted storage root')
    }
    const selfRel = relative(safeSrc, safeDestDir)
    if (selfRel === '' || (!selfRel.startsWith('..') && !isAbsolute(selfRel))) {
      throw new Error('Destination cannot be inside the selected folder')
    }
    const targetDest = resolve(safeDestDir, basename(safeSrc))
    if (targetDest.toLowerCase() === safeSrc.toLowerCase()) continue
    await requireUnusedName(targetDest)
    if (mode === 'copy') {
      await cp(safeSrc, targetDest, { recursive: true, force: false, errorOnExist: true })
    } else {
      try {
        await rename(safeSrc, targetDest)
      } catch (err: unknown) {
        if ((err as { code?: string })?.code === 'EXDEV') {
          await cp(safeSrc, targetDest, { recursive: true, force: false, errorOnExist: true })
          await rm(safeSrc, { recursive: true, force: false })
        } else {
          throw err
        }
      }
    }
    processedCount += 1
  }
  return { processedCount }
}

export interface DuplicateGroup {
  sha256: string
  size: number
  wastedBytes: number
  files: Array<{ path: string; relativePath: string; name: string; modified: string }>
}

export async function hashFileSha256(fullPath: string): Promise<string> {
  const hasher = createHash('sha256')
  for await (const chunk of createReadStream(fullPath, { highWaterMark: 1024 * 1024 })) {
    hasher.update(chunk)
  }
  return hasher.digest('hex')
}

export async function hostFindDuplicates(
  rootPath: string,
  knownMountedPaths: string[],
  signal?: AbortSignal,
  onProgress?: (pct: number, checkedFiles: number, totalCandidates: number) => void
): Promise<{ groups: DuplicateGroup[]; cancelled: boolean; totalFilesScanned: number }> {
  const safeRoot = await validateSafePath(rootPath, knownMountedPaths)
  const bySize = new Map<number, Array<{ path: string; relativePath: string; name: string; modified: string }>>()
  let totalFilesScanned = 0

  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > 14 || signal?.aborted) return
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (signal?.aborted) return
      if (entry.name.startsWith('$') || entry.name === 'System Volume Information' || entry.name === 'node_modules' || entry.isSymbolicLink()) {
        continue
      }
      const fullPath = resolve(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(fullPath, depth + 1)
      } else if (entry.isFile()) {
        try {
          const s = await stat(fullPath)
          totalFilesScanned += 1
          if (s.size > 0) {
            const rel = `/${relative(safeRoot, fullPath).replace(/\\/g, '/')}`
            const list = bySize.get(s.size) || []
            list.push({ path: fullPath, relativePath: rel, name: entry.name, modified: s.mtime.toISOString() })
            bySize.set(s.size, list)
          }
        } catch {
          // Skip unreadable files
        }
      }
    }
  }

  await walk(safeRoot, 0)
  if (signal?.aborted) {
    return { groups: [], cancelled: true, totalFilesScanned }
  }

  const candidateBuckets = Array.from(bySize.entries()).filter(([, list]) => list.length >= 2)
  const totalCandidates = candidateBuckets.reduce((acc, [, list]) => acc + list.length, 0)
  let checkedFiles = 0
  const groups: DuplicateGroup[] = []

  for (const [size, files] of candidateBuckets) {
    if (signal?.aborted) return { groups, cancelled: true, totalFilesScanned }
    const byHash = new Map<string, typeof files>()
    for (const file of files) {
      if (signal?.aborted) return { groups, cancelled: true, totalFilesScanned }
      try {
        const digest = await hashFileSha256(file.path)
        const matches = byHash.get(digest) || []
        matches.push(file)
        byHash.set(digest, matches)
      } catch {
        // Skip locked/removed files
      }
      checkedFiles += 1
      onProgress?.(totalCandidates > 0 ? checkedFiles / totalCandidates : 1, checkedFiles, totalCandidates)
    }
    for (const [sha256, matches] of byHash.entries()) {
      if (matches.length >= 2) {
        groups.push({
          sha256,
          size,
          wastedBytes: size * (matches.length - 1),
          files: matches
        })
      }
    }
  }

  groups.sort((a, b) => b.wastedBytes - a.wastedBytes)
  return { groups, cancelled: false, totalFilesScanned }
}

let prevCpuTotals: { idle: number; total: number } | null = null

export interface HostSystemMetrics {
  cpuPercent: number | null
  memoryUsedBytes: number
  memoryTotalBytes: number
  memoryPercent: number
  appRssBytes: number
  appHeapUsedBytes: number
  uptimeSec: number
  activeMediaJobs: number
  diskReadBps: number | null
  diskWriteBps: number | null
  ffprobeAvailable: boolean
}

let cachedFfprobeAvailable: boolean | null = null

export async function hostCheckFfprobeAvailable(): Promise<boolean> {
  if (cachedFfprobeAvailable !== null) return cachedFfprobeAvailable
  try {
    await execFileAsync(mediaTool('ffprobe'), ['-version'], { timeout: 3000, windowsHide: true })
    cachedFfprobeAvailable = true
  } catch {
    cachedFfprobeAvailable = false
  }
  return cachedFfprobeAvailable
}

export async function hostGetSystemMetrics(): Promise<HostSystemMetrics> {
  const cpuList = cpus()
  let idle = 0
  let total = 0
  for (const c of cpuList) {
    idle += c.times.idle
    total += c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq
  }
  let cpuPercent: number | null = null
  if (prevCpuTotals && total > prevCpuTotals.total) {
    const dIdle = idle - prevCpuTotals.idle
    const dTotal = total - prevCpuTotals.total
    cpuPercent = Math.max(0, Math.min(100, Math.round(((dTotal - dIdle) / dTotal) * 1000) / 10))
  }
  prevCpuTotals = { idle, total }

  const memTotal = totalmem()
  const memFree = freemem()
  const memUsed = Math.max(0, memTotal - memFree)
  const memUsage = process.memoryUsage()
  const ffprobeOk = await hostCheckFfprobeAvailable()

  return {
    cpuPercent,
    memoryUsedBytes: memUsed,
    memoryTotalBytes: memTotal,
    memoryPercent: memTotal > 0 ? Math.round((memUsed / memTotal) * 1000) / 10 : 0,
    appRssBytes: memUsage.rss,
    appHeapUsedBytes: memUsage.heapUsed,
    uptimeSec: Math.round(uptime()),
    activeMediaJobs,
    diskReadBps: null,
    diskWriteBps: null,
    ffprobeAvailable: ffprobeOk
  }
}
