import { app, shell, BrowserWindow, ipcMain, protocol, net, dialog } from 'electron'
import { networkInterfaces } from 'os'
import { readdir, stat, realpath, readFile, writeFile, mkdir } from 'fs/promises'
import { createServer, type Server as HttpServer } from 'http'
import { randomBytes } from 'crypto'
import { Readable } from 'stream'
import { existsSync, readFileSync, readdirSync, statfsSync, writeFileSync, createReadStream } from 'fs'
import { basename, extname, join, relative, resolve, isAbsolute } from 'path'
import { pathToFileURL } from 'url'
import { execFileSync } from 'child_process'
import * as yauzl from 'yauzl'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import {
  hostListDirectory,
  hostReadFileChunk,
  hostGetFileMeta,
  hostProbeVideo,
  hostProbeAudio,
  hostGetVideoThumbnail,
  hostCreateFolder,
  hostRenamePath,
  hostDeletePaths,
  hostCopyOrMovePaths,
  hostFindDuplicates,
  hostGetSystemMetrics
} from './host-service'
import { LocalBackupService } from './backup-service'
import { viewerInitSave, viewerWriteChunk, viewerConfigureSave, viewerFinalizeSave, viewerCancelSave, viewerOpenDownloaded } from './viewer-sink'

protocol.registerSchemesAsPrivileged([{ scheme: 'portable-file', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }])
let knownMountedPaths: string[] = []

async function getVerifiedMountedPath(targetPath: string): Promise<string | null> {
  if (!targetPath || !isAbsolute(targetPath) || /[\x00-\x1f\x7f]/.test(targetPath)) return null
  let canonicalTarget: string
  try { canonicalTarget = await realpath(resolve(targetPath)) } catch { return null }
  for (const root of knownMountedPaths) {
    try {
      const canonicalRoot = await realpath(resolve(root))
      const rel = relative(canonicalRoot, canonicalTarget)
      if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) return canonicalTarget
    } catch { /* ignore removed drives */ }
  }
  return null
}

interface ScannedFile {
  id: string
  name: string
  type: 'folder' | 'document' | 'image' | 'video' | 'audio' | 'archive' | 'code' | 'other'
  size: string
  modified: string
  path: string
  url?: string
  children?: ScannedFile[]
}

interface ScannedDevice {
  id: string
  name: string
  type: 'usb' | 'ssd' | 'hdd'
  status: 'online' | 'offline'
  capacity: string
  used: string
  freeCapacity: string
  usedPercent: number
  rootPath: string
  serial?: string
  filesystem?: string
  lastScannedAt?: string
  removable: boolean
  customFolder?: boolean
  health?: string
  files: ScannedFile[]
}

interface CustomStorageRoot {
  path: string
  name: string
}

function getCustomRootsPath(): string {
  return join(app.getPath('userData'), 'custom-storage-roots.json')
}

function loadCustomRoots(): CustomStorageRoot[] {
  try {
    const file = getCustomRootsPath()
    if (!existsSync(file)) return []
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is CustomStorageRoot =>
        Boolean(item && typeof item.path === 'string' && typeof item.name === 'string' && isAbsolute(item.path))
    )
  } catch {
    return []
  }
}

function saveCustomRoots(roots: CustomStorageRoot[]): void {
  try {
    writeFileSync(getCustomRootsPath(), JSON.stringify(roots, null, 2), 'utf8')
  } catch {
    // ignore write failure
  }
}

function isDisallowedSystemRoot(targetPath: string): boolean {
  const resolved = resolve(targetPath)
  if (process.platform === 'win32') {
    const sysDrive = (process.env.SystemDrive || 'C:').toLowerCase()
    if (resolved.toLowerCase() === `${sysDrive}\\` || resolved.toLowerCase() === sysDrive) return true
    const winDir = (process.env.SystemRoot || 'C:\\Windows').toLowerCase()
    if (resolved.toLowerCase() === winDir) return true
  } else {
    if (['/', '/bin', '/sbin', '/usr', '/etc', '/var', '/System', '/Library'].includes(resolved)) return true
  }
  return false
}

interface MountedRoot {
  path: string
  name: string
  removable?: boolean
  serial?: string
  filesystem?: string
}

function getMountedRoots(): MountedRoot[] {
  const scriptPath = app.isPackaged
    ? join(process.resourcesPath, 'device_scanner.py')
    : join(app.getAppPath(), 'src', 'main', 'device_scanner.py')
  const pythonLaunchers = process.platform === 'win32'
    ? [{ command: 'python.exe', args: [scriptPath] }, { command: 'py.exe', args: ['-3', scriptPath] }]
    : [{ command: 'python3', args: [scriptPath] }, { command: 'python', args: [scriptPath] }]
  for (const launcher of pythonLaunchers) {
    try {
      const output = execFileSync(launcher.command, launcher.args, { encoding: 'utf8', timeout: 8000, windowsHide: true })
      const result = JSON.parse(output) as MountedRoot[]
      if (Array.isArray(result)) return result.filter((device) => device.path && device.name)
    } catch { /* try another Python launcher or use the native scanner below */ }
  }
  return getMountedRootsNative()
}

function getMountedRootsNative(): MountedRoot[] {
  if (process.platform === 'win32') {
    const systemDrive = (process.env.SystemDrive || 'C:').toLowerCase()
    try {
      const output = execFileSync('powershell.exe', ['-NoProfile', '-Command', '[System.IO.DriveInfo]::GetDrives() | Where-Object { $_.IsReady -and $_.DriveType -eq 2 } | Select-Object Name,VolumeLabel,DriveType | ConvertTo-Json -Compress'], { encoding: 'utf8', timeout: 8000 })
      const values: { Name: string; VolumeLabel?: string; DriveType: number }[] = JSON.parse(output || '[]')
      return (Array.isArray(values) ? values : [values])
        .filter((drive) => /^[A-Z]:\\$/i.test(drive.Name) && drive.Name.slice(0, 2).toLowerCase() !== systemDrive && drive.DriveType === 2 && existsSync(drive.Name))
        .map((drive) => ({ path: drive.Name, name: drive.VolumeLabel?.trim() || `${drive.Name.slice(0, 2)} Drive`, removable: true }))
    } catch { return [] }
  }
  if (process.platform === 'linux') {
    try {
      return readFileSync('/proc/self/mounts', 'utf8').split('\n').flatMap((line) => {
        const fields = line.split(' ')
        const mountPath = fields[1]?.replace(/\\040/g, ' ')
        if (!mountPath || !['/media/', '/mnt/', '/run/media/'].some((prefix) => mountPath.startsWith(prefix))) return []
        return [{ path: mountPath, name: basename(mountPath) || mountPath }]
      })
    } catch { return [] }
  }
  const candidates = ['/Volumes']
  const roots: { path: string; name: string }[] = []
  for (const base of candidates) {
    if (!existsSync(base)) continue
    try {
      const entries = readdirSync(base, { withFileTypes: true })
      for (const entry of entries) {
        if (!entry.isDirectory()) continue
        if (process.platform === 'darwin' && /^Macintosh HD(?:\s*-\s*Data)?$/i.test(entry.name)) continue
        const first = join(base, entry.name)
        roots.push({ path: first, name: entry.name })
      }
    } catch { /* ignore unavailable mount points */ }
  }
  return roots
}

async function scanDevice(
  rootPath: string,
  name: string,
  includeFiles = false,
  options: { type?: 'usb' | 'ssd' | 'hdd'; removable?: boolean; customFolder?: boolean; serial?: string; filesystem?: string } = {}
): Promise<ScannedDevice | null> {
  let total = 0
  const classify = (filename: string): ScannedFile['type'] => {
    const ext = extname(filename).toLowerCase()
    if (['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.heic', '.tif', '.tiff', '.svg'].includes(ext)) return 'image'
    if (['.mp4', '.mov', '.mkv', '.avi', '.webm', '.m4v', '.mpeg'].includes(ext)) return 'video'
    if (['.mp3', '.wav', '.aac', '.flac', '.ogg', '.m4a'].includes(ext)) return 'audio'
    if (['.zip', '.rar', '.7z', '.tar', '.gz'].includes(ext)) return 'archive'
    if (['.ts', '.tsx', '.js', '.jsx', '.css', '.html', '.py', '.json', '.java', '.c', '.cpp', '.rs'].includes(ext)) return 'code'
    if (['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.md', '.rtf', '.odt'].includes(ext)) return 'document'
    return 'other'
  }
  const walk = async (dir: string, depth: number): Promise<ScannedFile[]> => {
    if (depth > 12 || total > 15000) return []
    let entries
    try { entries = await readdir(dir, { withFileTypes: true }) } catch { return [] }
    const files: ScannedFile[] = []
    const safeEntries = entries.filter((entry) => !entry.name.startsWith('$') && entry.name !== 'System Volume Information' && entry.name !== 'node_modules' && !entry.isSymbolicLink())
    const nodes: { name: string; directory: boolean; path: string; size: number; modified: Date }[] = []
    for (let offset = 0; offset < safeEntries.length && total < 15000; offset += 8) {
      const batch = safeEntries.slice(offset, offset + 8)
      const results = await Promise.all(batch.map(async (entry) => {
        const fullPath = resolve(dir, entry.name)
        const childPath = relative(resolve(rootPath), fullPath)
        if (childPath.startsWith('..') || resolve(childPath) === childPath) return null
        try {
          const info = await stat(fullPath)
          total++
          return { name: entry.name, directory: entry.isDirectory(), path: fullPath, size: info.size, modified: info.mtime }
        } catch { return null }
      }))
      nodes.push(...results.filter((node): node is NonNullable<typeof node> => node !== null))
    }
    for (const node of nodes) {
      const type = node.directory ? 'folder' : classify(node.name)
      const file: ScannedFile = { id: node.path, name: node.name, type, size: node.directory ? '' : `${node.size}`, modified: node.modified.toISOString(), path: node.path }
      if (node.directory) file.children = await walk(node.path, depth + 1)
      else file.url = `portable-file://local/?path=${encodeURIComponent(node.path)}`
      files.push(file)
    }
    return files.sort((a, b) => a.type === 'folder' && b.type !== 'folder' ? -1 : b.type === 'folder' && a.type !== 'folder' ? 1 : a.name.localeCompare(b.name))
  }
  try {
    const usage = statfsSync(rootPath)
    const capacity = usage.blocks * usage.bsize
    const free = usage.bfree * usage.bsize
    const used = capacity - free
    const format = (bytes: number): string => `${(bytes / 1024 ** 3).toFixed(1)} GB`
    const freePct = capacity > 0 ? Math.round((free / capacity) * 100) : 0
    const health = freePct < 5 ? 'Low Free Space' : 'Healthy'
    return {
      id: rootPath,
      name,
      type: options.type ?? 'usb',
      status: 'online',
      capacity: format(capacity),
      used: format(used),
      freeCapacity: format(free),
      usedPercent: capacity ? Math.round((used / capacity) * 100) : 0,
      rootPath,
      serial: options.serial || undefined,
      filesystem: options.filesystem || undefined,
      lastScannedAt: new Date().toISOString(),
      removable: Boolean(options.removable),
      customFolder: Boolean(options.customFolder),
      health,
      files: includeFiles ? await walk(rootPath, 0) : []
    }
  } catch {
    return null
  }
}

async function scanDevices(): Promise<ScannedDevice[]> {
  const roots = getMountedRoots().sort((a, b) => Number(Boolean(b.removable)) - Number(Boolean(a.removable)))
  const customRoots = loadCustomRoots()
  const mountedSet = new Set(roots.map((r) => resolve(r.path).toLowerCase()))

  // Temporarily allow all candidate roots while scanning
  knownMountedPaths = [
    ...roots.map((device) => device.path),
    ...customRoots.map((folder) => folder.path)
  ]

  const driveDevices = (
    await Promise.all(
      roots.map(async ({ path, name, removable, serial, filesystem }) =>
        scanDevice(path, name, false, { type: 'usb', removable: Boolean(removable), customFolder: false, serial, filesystem })
      )
    )
  ).filter((device): device is ScannedDevice => device !== null)

  const folderDevices: ScannedDevice[] = []
  for (const folder of customRoots) {
    if (mountedSet.has(resolve(folder.path).toLowerCase())) continue
    if (!existsSync(folder.path)) {
      folderDevices.push({
        id: folder.path,
        name: folder.name,
        type: 'ssd',
        status: 'offline',
        capacity: '--',
        used: '--',
        freeCapacity: '--',
        usedPercent: 0,
        rootPath: folder.path,
        lastScannedAt: new Date().toISOString(),
        removable: false,
        customFolder: true,
        health: 'Disconnected',
        files: []
      })
      continue
    }
    const scanned = await scanDevice(folder.path, folder.name, false, {
      type: 'ssd',
      removable: false,
      customFolder: true
    })
    if (scanned) folderDevices.push(scanned)
  }

  const allDevices = [...driveDevices, ...folderDevices]
  knownMountedPaths = allDevices.filter((d) => d.status === 'online').map((d) => d.rootPath)
  return allDevices
}

async function scanDeviceFiles(rootPath: string): Promise<ScannedFile[]> {
  if (!knownMountedPaths.includes(rootPath)) return []
  const custom = loadCustomRoots().find((r) => r.path === rootPath)
  const device = await scanDevice(rootPath, custom?.name || basename(rootPath) || rootPath, true, {
    type: custom ? 'ssd' : 'usb',
    customFolder: Boolean(custom)
  })
  return device?.files ?? []
}

function readWordDocument(filePath: string): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    yauzl.open(filePath, { lazyEntries: true }, (openError, zip) => {
      if (openError || !zip) { reject(openError ?? new Error('Could not open document')); return }
      let settled = false
      zip.on('error', (error) => { if (!settled) { settled = true; reject(error) } })
      zip.on('entry', (entry) => {
        if (entry.fileName !== 'word/document.xml') { zip.readEntry(); return }
        zip.openReadStream(entry, (streamError, stream) => {
          if (streamError || !stream) { settled = true; reject(streamError ?? new Error('Could not read document')); zip.close(); return }
          const chunks: Buffer[] = []
          let byteCount = 0
          stream.on('data', (chunk: Buffer) => {
            byteCount += chunk.length
            if (byteCount > 20 * 1024 * 1024) { stream.destroy(new Error('Document is too large to preview')); return }
            chunks.push(chunk)
          })
          stream.on('error', (error) => { if (!settled) { settled = true; reject(error) } zip.close() })
          stream.on('end', () => { if (!settled) { settled = true; resolvePromise(Buffer.concat(chunks).toString('utf8')) } zip.close() })
        })
      })
      zip.on('end', () => { if (!settled) { settled = true; reject(new Error('This Word document has no readable text content')) } })
      zip.readEntry()
    })
  })
}

function createWindow(): void {
  // Create the browser window with custom frameless chrome
  const mainWindow = new BrowserWindow({
    width: 1040,
    height: 720,
    minWidth: 860,
    minHeight: 560,
    show: false,
    frame: false,
    titleBarStyle: 'hidden',
    autoHideMenuBar: true,
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // Window control IPC handlers
  ipcMain.on('window-minimize', () => {
    mainWindow.minimize()
  })

  ipcMain.on('window-maximize', () => {
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize()
    } else {
      mainWindow.maximize()
    }
  })

  ipcMain.on('window-close', () => {
    mainWindow.close()
  })

  // HMR for renderer base on electron-vite cli.
  // Load the remote URL for development or the local html file for production.
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
app.whenReady().then(() => {
  ipcMain.handle('files:read-word', async (_event, requestedPath: string) => {
    if (typeof requestedPath !== 'string') throw new Error('Invalid document path')
    const filePath = await getVerifiedMountedPath(requestedPath)
    if (!filePath) throw new Error('Document is no longer available on a connected device')
    return readWordDocument(filePath)
  })
  const getLocalMimeType = (targetPath: string): string => {
    const ext = extname(targetPath).toLowerCase()
    if (ext === '.mp4' || ext === '.m4v') return 'video/mp4'
    if (ext === '.webm') return 'video/webm'
    if (ext === '.mov') return 'video/quicktime'
    if (ext === '.mkv') return 'video/x-matroska'
    if (ext === '.mp3') return 'audio/mpeg'
    if (ext === '.wav') return 'audio/wav'
    if (ext === '.ogg') return 'audio/ogg'
    if (ext === '.m4a') return 'audio/mp4'
    if (ext === '.png') return 'image/png'
    if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg'
    if (ext === '.webp') return 'image/webp'
    if (ext === '.gif') return 'image/gif'
    if (ext === '.pdf') return 'application/pdf'
    return 'application/octet-stream'
  }

  protocol.handle('portable-file', async (request) => {
    const target = new URL(request.url).searchParams.get('path')
    if (!target) return new Response('Not found', { status: 404 })
    const safeTarget = await getVerifiedMountedPath(target)
    if (!safeTarget) return new Response('Not found', { status: 404 })
    const mimeType = getLocalMimeType(safeTarget)
    const rangeHeader = request.headers.get('range')
    if (!rangeHeader) {
      return net.fetch(pathToFileURL(safeTarget).href)
    }
    try {
      const info = await stat(safeTarget)
      const total = info.size
      const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim())
      if (!match || total === 0) {
        return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${total}` } })
      }
      let start = 0
      let end = Math.min(total - 1, 2 * 1024 * 1024 - 1)
      if (match[1]) {
        start = Math.min(total - 1, Number(match[1]))
        end = match[2] ? Math.min(total - 1, Number(match[2])) : Math.min(total - 1, start + 2 * 1024 * 1024 - 1)
      } else if (match[2]) {
        const suffix = Math.min(total, Number(match[2]))
        start = Math.max(0, total - suffix)
        end = total - 1
      }
      if (start > end || start < 0) {
        return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${total}` } })
      }
      const len = end - start + 1
      if (request.method === 'HEAD') {
        return new Response(null, {
          status: 206,
          headers: {
            'Content-Type': mimeType,
            'Accept-Ranges': 'bytes',
            'Content-Range': `bytes ${start}-${end}/${total}`,
            'Content-Length': String(len)
          }
        })
      }
      const nodeStream = createReadStream(safeTarget, { start, end })
      const webStream = Readable.toWeb(nodeStream) as ReadableStream
      return new Response(webStream, {
        status: 206,
        headers: {
          'Content-Type': mimeType,
          'Accept-Ranges': 'bytes',
          'Content-Range': `bytes ${start}-${end}/${total}`,
          'Content-Length': String(len)
        }
      })
    } catch {
      return net.fetch(pathToFileURL(safeTarget).href)
    }
  })
  ipcMain.handle('devices:scan', scanDevices)
  ipcMain.handle('devices:check-mounted', () => {
    for (const rootPath of knownMountedPaths) {
      if (!existsSync(rootPath)) {
        return { changed: true }
      }
      try {
        statfsSync(rootPath)
      } catch {
        return { changed: true }
      }
    }
    return { changed: false }
  })
  ipcMain.handle('system:get-lan-ips', () => {
    const nets = networkInterfaces()
    const scored: Array<{ ip: string; score: number }> = []
    for (const [ifaceName, addrs] of Object.entries(nets)) {
      if (!addrs) continue
      for (const info of addrs) {
        if (info.family !== 'IPv4' || info.internal) continue
        const ip = info.address
        if (!ip || ip.startsWith('127.') || ip.startsWith('169.254.')) continue
        const lowerName = ifaceName.toLowerCase()
        let score = 0
        if (/wi-?fi|wlan|wireless|ethernet|en\d|eth\d/i.test(lowerName)) score += 30
        if (/vethernet|hyper-v|wsl|vmware|virtualbox|vbox|docker|tailscale|loopback/i.test(lowerName)) score -= 50
        if (ip.startsWith('192.168.')) score += 20
        else if (ip.startsWith('172.')) score += 18
        else if (ip.startsWith('10.')) score += 15
        scored.push({ ip, score })
      }
    }
    scored.sort((a, b) => b.score - a.score)
    return Array.from(new Set(scored.map((s) => s.ip)))
  })
  ipcMain.handle('devices:files', (_event, rootPath: string) => scanDeviceFiles(rootPath))
  ipcMain.handle('storage:add-folder', async () => {
    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0]
    const result = win
      ? await dialog.showOpenDialog(win, {
          title: 'Add Storage Folder to Portable Cloud',
          properties: ['openDirectory']
        })
      : await dialog.showOpenDialog({
          title: 'Add Storage Folder to Portable Cloud',
          properties: ['openDirectory']
        })
    if (result.canceled || result.filePaths.length === 0) {
      return { added: false, devices: await scanDevices() }
    }
    const chosen = resolve(result.filePaths[0])
    if (isDisallowedSystemRoot(chosen)) {
      throw new Error('Selecting the entire operating system root is blocked for security. Choose a specific folder or external drive.')
    }
    const canonical = await realpath(chosen)
    const current = loadCustomRoots()
    if (!current.some((item) => resolve(item.path).toLowerCase() === canonical.toLowerCase())) {
      current.push({ path: canonical, name: basename(canonical) || canonical })
      saveCustomRoots(current)
    }
    return { added: true, path: canonical, devices: await scanDevices() }
  })
  ipcMain.handle('storage:remove-folder', async (_event, rootPath: string) => {
    if (typeof rootPath !== 'string' || !rootPath) return scanDevices()
    const targetNorm = resolve(rootPath).toLowerCase()
    const next = loadCustomRoots().filter((item) => resolve(item.path).toLowerCase() !== targetNorm)
    saveCustomRoots(next)
    return scanDevices()
  })

  const thumbCacheDir = join(app.getPath('userData'), 'thumb-cache')
  const snapshotsPath = join(app.getPath('userData'), 'storage-snapshots.json')
  const backupService = new LocalBackupService(app.getPath('userData'))
  let activeDupController: AbortController | null = null

  // Local device video/audio probe, thumbnail & local file management IPC (never exposed to remote viewers)
  ipcMain.handle('files:video-probe', async (_event, requestedPath: string) => {
    if (typeof requestedPath !== 'string') return null
    const safePath = await getVerifiedMountedPath(requestedPath)
    if (!safePath) return null
    return hostProbeVideo(safePath, knownMountedPaths, undefined, thumbCacheDir)
  })
  ipcMain.handle('files:audio-probe', async (_event, requestedPath: string) => {
    if (typeof requestedPath !== 'string') return null
    const safePath = await getVerifiedMountedPath(requestedPath)
    if (!safePath) return null
    return hostProbeAudio(safePath, knownMountedPaths, thumbCacheDir)
  })
  ipcMain.handle('files:video-thumbnail', async (_event, requestedPath: string) => {
    if (typeof requestedPath !== 'string') return null
    const safePath = await getVerifiedMountedPath(requestedPath)
    if (!safePath) return null
    return hostGetVideoThumbnail(safePath, knownMountedPaths, thumbCacheDir)
  })
  ipcMain.handle('files:mkdir', async (_event, parentDir: string, folderName: string) => {
    return hostCreateFolder(parentDir, folderName, knownMountedPaths)
  })
  ipcMain.handle('files:rename', async (_event, targetPath: string, newName: string) => {
    return hostRenamePath(targetPath, newName, knownMountedPaths)
  })
  ipcMain.handle('files:delete', async (_event, targetPaths: string[]) => {
    if (!Array.isArray(targetPaths)) throw new Error('Invalid delete paths')
    return hostDeletePaths(targetPaths, knownMountedPaths)
  })
  ipcMain.handle('files:copy-or-move', async (_event, targetPaths: string[], destDir: string, mode: 'copy' | 'move') => {
    if (!Array.isArray(targetPaths) || (mode !== 'copy' && mode !== 'move')) {
      throw new Error('Invalid file transfer request')
    }
    return hostCopyOrMovePaths(targetPaths, destDir, mode, knownMountedPaths)
  })

  // Storage Analytics: Snapshots & SHA-256 Duplicate Scan
  ipcMain.handle('analytics:snapshots-load', async () => {
    try {
      const parsed = JSON.parse(await readFile(snapshotsPath, 'utf8'))
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  })
  ipcMain.handle('analytics:snapshots-record', async (_event, snapshot: { driveId: string; driveName: string; usedPercent: number; totalBytes: number; usedBytes: number; freeBytes: number }) => {
    if (!snapshot || typeof snapshot.driveId !== 'string') return []
    let existing: Array<Record<string, unknown>> = []
    try {
      const parsed = JSON.parse(await readFile(snapshotsPath, 'utf8'))
      if (Array.isArray(parsed)) existing = parsed
    } catch {
      existing = []
    }
    const entry = {
      ts: new Date().toISOString(),
      driveId: snapshot.driveId,
      driveName: snapshot.driveName,
      usedPercent: Number(snapshot.usedPercent) || 0,
      totalBytes: Number(snapshot.totalBytes) || 0,
      usedBytes: Number(snapshot.usedBytes) || 0,
      freeBytes: Number(snapshot.freeBytes) || 0
    }
    const next = [entry, ...existing].slice(0, 120)
    await mkdir(app.getPath('userData'), { recursive: true })
    await writeFile(snapshotsPath, JSON.stringify(next, null, 2), 'utf8')
    return next
  })
  ipcMain.handle('analytics:find-duplicates', async (event, rootPath: string) => {
    activeDupController?.abort()
    const ctrl = new AbortController()
    activeDupController = ctrl
    try {
      return await hostFindDuplicates(rootPath, knownMountedPaths, ctrl.signal, (pct, checkedFiles, totalCandidates) => {
        if (!event.sender.isDestroyed()) {
          event.sender.send('analytics:duplicates-progress', { pct, checkedFiles, totalCandidates })
        }
      })
    } finally {
      if (activeDupController === ctrl) activeDupController = null
    }
  })
  ipcMain.handle('analytics:cancel-duplicates', () => {
    activeDupController?.abort()
    activeDupController = null
  })

  // System Monitor & Folder Picker
  ipcMain.handle('system:metrics', () => hostGetSystemMetrics())
  ipcMain.handle('dialog:pick-folder', async (_event, title?: string) => {
    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0]
    const opts = { title: title || 'Select Folder', properties: ['openDirectory'] as ('openDirectory')[] }
    const result = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (result.canceled || result.filePaths.length === 0) return null
    const chosen = resolve(result.filePaths[0])
    if (isDisallowedSystemRoot(chosen)) {
      throw new Error('Selecting the operating system root folder is not permitted.')
    }
    return realpath(chosen)
  })

  // Backup Center IPC
  ipcMain.handle('backup:list', () => backupService.listState())
  ipcMain.handle('backup:create', (_event, input) => backupService.createJob(input, knownMountedPaths))
  ipcMain.handle('backup:delete', (_event, jobId: string) => backupService.deleteJob(jobId))
  ipcMain.handle('backup:cancel', (_event, jobId: string) => backupService.cancelJob(jobId))
  ipcMain.handle('backup:run', async (event, jobId: string) => {
    return backupService.runJob(jobId, knownMountedPaths, (progress) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send('backup:progress', progress)
      }
    })
  })
  ipcMain.handle('backup:list-files', (_event, backupDir: string) => backupService.listBackupFiles(backupDir))
  ipcMain.handle('backup:restore', (_event, params) => backupService.restoreFiles(params))

  // P2P Host Handlers
  ipcMain.handle('host:list-directory', async (_event, dirPath: string, allowedRoot?: string) => {
    return hostListDirectory(dirPath, knownMountedPaths, allowedRoot)
  })
  ipcMain.handle('host:read-chunk', async (_event, filePath: string, offset: number, length: number, allowedRoot?: string) => {
    return hostReadFileChunk(filePath, offset, length, knownMountedPaths, allowedRoot)
  })
  ipcMain.handle('host:file-meta', async (_event, filePath: string, allowedRoot?: string, offset?: number, length?: number) => {
    return hostGetFileMeta(filePath, knownMountedPaths, allowedRoot, offset, length)
  })
  ipcMain.handle('host:video-probe', async (_event, filePath: string, allowedRoot?: string) => {
    return hostProbeVideo(filePath, knownMountedPaths, allowedRoot, thumbCacheDir)
  })
  ipcMain.handle('host:video-thumbnail', async (_event, filePath: string, allowedRoot?: string) => {
    return hostGetVideoThumbnail(filePath, knownMountedPaths, thumbCacheDir, allowedRoot)
  })

  // Authenticated 127.0.0.1 loopback HTTP 206 range proxy for progressive remote P2P video/audio streaming
  const streamToken = randomBytes(16).toString('hex')
  const activeStreams = new Map<string, { webContentsId: number; mimeType: string; totalSize: number }>()
  const pendingStreamRanges = new Map<string, { resolve: (buf: Buffer) => void; reject: (err: Error) => void; timer: NodeJS.Timeout }>()
  let streamServer: HttpServer | null = null
  let streamPort = 0

  const ensureStreamServer = (): Promise<number> => {
    if (streamServer && streamPort > 0) return Promise.resolve(streamPort)
    return new Promise((resolvePort, rejectPort) => {
      const server = createServer(async (req, res) => {
        try {
          const reqUrl = new URL(req.url || '/', 'http://127.0.0.1')
          const parts = reqUrl.pathname.split('/').filter(Boolean)
          if (parts.length < 3 || parts[0] !== 'stream' || parts[1] !== streamToken) {
            res.writeHead(404)
            res.end()
            return
          }
          const streamId = parts[2]
          const streamMeta = activeStreams.get(streamId)
          if (!streamMeta) {
            res.writeHead(404)
            res.end()
            return
          }
          const total = streamMeta.totalSize
          const rangeHeader = req.headers.range
          let start = 0
          let end = Math.min(total - 1, 1024 * 1024 - 1)
          if (rangeHeader) {
            const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim())
            if (!match || total <= 0) {
              res.writeHead(416, { 'Content-Range': `bytes */${total}` })
              res.end()
              return
            }
            if (match[1]) {
              start = Math.min(total - 1, Number(match[1]))
              const requestedEnd = match[2] ? Math.min(total - 1, Number(match[2])) : Math.min(total - 1, start + 1024 * 1024 - 1)
              end = Math.min(requestedEnd, Math.min(total - 1, start + 2 * 1024 * 1024 - 1))
            } else if (match[2]) {
              const suffix = Math.min(total, Number(match[2]))
              start = Math.max(0, total - suffix)
              end = total - 1
            }
            if (start > end || start < 0) {
              res.writeHead(416, { 'Content-Range': `bytes */${total}` })
              res.end()
              return
            }
          }

          if (req.method === 'HEAD') {
            res.writeHead(rangeHeader ? 206 : 200, {
              'Content-Type': streamMeta.mimeType || 'video/mp4',
              'Accept-Ranges': 'bytes',
              ...(rangeHeader ? { 'Content-Range': `bytes ${start}-${end}/${total}` } : {}),
              'Content-Length': String(rangeHeader ? Math.max(0, end - start + 1) : total),
              'Cache-Control': 'no-store'
            })
            res.end()
            return
          }

          const targetWindow = BrowserWindow.getAllWindows().find((w) => w.webContents.id === streamMeta.webContentsId)
          if (!targetWindow || targetWindow.isDestroyed()) {
            res.writeHead(410)
            res.end()
            return
          }

          const fetchRangeSlice = (s: number, e: number): Promise<Buffer> => {
            const reqId = randomBytes(8).toString('hex')
            return new Promise<Buffer>((resolveBuf, rejectBuf) => {
              const timer = setTimeout(() => {
                pendingStreamRanges.delete(reqId)
                rejectBuf(new Error('Stream range timeout'))
              }, 20000)
              pendingStreamRanges.set(reqId, { resolve: resolveBuf, reject: rejectBuf, timer })
              targetWindow.webContents.send('p2p:stream-range-request', { reqId, streamId, start: s, end: e })
            })
          }

          if (rangeHeader) {
            const chunkBuf = await fetchRangeSlice(start, end)
            const actualEnd = start + chunkBuf.length - 1
            res.writeHead(206, {
              'Content-Type': streamMeta.mimeType || 'video/mp4',
              'Accept-Ranges': 'bytes',
              'Content-Range': `bytes ${start}-${actualEnd}/${total}`,
              'Content-Length': String(chunkBuf.length),
              'Cache-Control': 'no-store'
            })
            res.end(chunkBuf)
            return
          }

          // No Range header: respond 200 OK with exact total Content-Length and stream sequentially
          let clientAborted = false
          res.on('close', () => {
            clientAborted = true
          })
          res.writeHead(200, {
            'Content-Type': streamMeta.mimeType || 'video/mp4',
            'Accept-Ranges': 'bytes',
            'Content-Length': String(total),
            'Cache-Control': 'no-store'
          })
          let cursor = 0
          const step = 512 * 1024
          while (cursor < total && !clientAborted && !targetWindow.isDestroyed() && activeStreams.has(streamId)) {
            const sliceEnd = Math.min(total - 1, cursor + step - 1)
            const chunkBuf = await fetchRangeSlice(cursor, sliceEnd)
            if (clientAborted || chunkBuf.length === 0) break
            res.write(chunkBuf)
            cursor += chunkBuf.length
          }
          if (!res.writableEnded) res.end()
        } catch {
          if (!res.headersSent) res.writeHead(502)
          res.end()
        }
      })
      server.on('error', rejectPort)
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address()
        if (addr && typeof addr === 'object') {
          streamServer = server
          streamPort = addr.port
          resolvePort(addr.port)
        } else {
          rejectPort(new Error('Failed to bind stream loopback server'))
        }
      })
    })
  }

  ipcMain.handle('p2p:open-stream-proxy', async (event, mimeType: string, totalSize: number, fileName: string) => {
    const port = await ensureStreamServer()
    const streamId = randomBytes(8).toString('hex')
    activeStreams.set(streamId, {
      webContentsId: event.sender.id,
      mimeType: mimeType || 'video/mp4',
      totalSize: Math.max(0, Number(totalSize) || 0)
    })
    return {
      streamId,
      url: `http://127.0.0.1:${port}/stream/${streamToken}/${streamId}/${encodeURIComponent(fileName)}`
    }
  })

  ipcMain.handle('p2p:close-stream-proxy', (_event, streamId: string) => {
    activeStreams.delete(streamId)
  })

  ipcMain.on('p2p:stream-range-response', (_event, reqId: string, payload: { dataBase64?: string; error?: string }) => {
    const pending = pendingStreamRanges.get(reqId)
    if (!pending) return
    clearTimeout(pending.timer)
    pendingStreamRanges.delete(reqId)
    if (payload?.error || !payload?.dataBase64) {
      pending.reject(new Error(payload?.error || 'Range read failed'))
    } else {
      pending.resolve(Buffer.from(payload.dataBase64, 'base64'))
    }
  })

  app.on('will-quit', () => {
    streamServer?.close()
    streamServer = null
  })

  // P2P Viewer Sink Handlers
  ipcMain.handle('viewer:init-save', async (_event, transferId: string, fileName: string, totalBytes: number, sha256?: string) => {
    return viewerInitSave(transferId, fileName, totalBytes, sha256)
  })
  ipcMain.handle('viewer:write-chunk', async (_event, transferId: string, chunkBase64: string) => {
    return viewerWriteChunk(transferId, chunkBase64)
  })
  ipcMain.handle('viewer:configure-save', (_event, transferId: string, totalBytes: number, sha256: string) => {
    viewerConfigureSave(transferId, totalBytes, sha256)
  })
  ipcMain.handle('viewer:finalize-save', async (_event, transferId: string) => {
    return viewerFinalizeSave(transferId)
  })
  ipcMain.handle('viewer:cancel-save', async (_event, transferId: string) => {
    await viewerCancelSave(transferId)
  })
  ipcMain.handle('viewer:open-downloaded', async (_event, filePath: string) => {
    await viewerOpenDownloaded(filePath)
  })
  // Set app user model id for windows
  electronApp.setAppUserModelId('com.portablecloud.app')

  // Default open or close DevTools by F12 in development
  // and ignore CommandOrControl + R in production.
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  createWindow()

  app.on('activate', function () {
    // On macOS it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// Quit when all windows are closed, except on macOS.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
