import { createWriteStream, unlinkSync, existsSync } from 'fs'
import { copyFile, realpath, rename, unlink } from 'fs/promises'
import { app, shell } from 'electron'
import { join, basename, relative, isAbsolute, resolve } from 'path'
import { createHash, Hash, randomUUID } from 'crypto'
import { finished } from 'stream/promises'

interface ActiveTransfer {
  tempPath: string
  finalPath: string
  stream: ReturnType<typeof createWriteStream>
  hasher: Hash
  totalExpectedBytes: number
  bytesWritten: number
  sha256Expected?: string
  configured: boolean
}

const activeTransfers = new Map<string, ActiveTransfer>()

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code < 32 || code === 127) return true
  }
  return false
}

function sanitizeFileName(fileName: string): string {
  const base = basename(fileName.trim())
  const cleaned = Array.from(base, (ch) => {
    const code = ch.charCodeAt(0)
    if (code < 32 || code === 127 || '/\\:*?"<>|'.includes(ch)) return '_'
    return ch
  })
    .join('')
    .trim()
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new Error('Invalid download filename')
  }
  return cleaned
}

export async function viewerInitSave(
  transferId: string,
  fileName: string,
  totalBytes: number,
  sha256Expected?: string
): Promise<{ savePath: string }> {
  if (
    typeof transferId !== 'string' ||
    !/^[A-Za-z0-9_-]{1,128}$/.test(transferId) ||
    typeof fileName !== 'string' ||
    fileName.length === 0 ||
    fileName.length > 255 ||
    !Number.isSafeInteger(totalBytes) ||
    totalBytes < 0
  ) {
    throw new Error('Invalid download metadata')
  }
  if (sha256Expected !== undefined && !/^[0-9a-f]{64}$/i.test(sha256Expected)) {
    throw new Error('Invalid expected SHA-256 digest')
  }
  if (activeTransfers.has(transferId)) {
    throw new Error('Transfer ID already active')
  }

  const safeName = sanitizeFileName(fileName)
  const downloadsDir = resolve(app.getPath('downloads'))
  const finalPath = resolve(downloadsDir, safeName)
  const rel = relative(downloadsDir, finalPath)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error('Invalid destination path')
  }
  const tempPath = join(app.getPath('temp'), `pcloud_${randomUUID()}_${safeName}`)

  const stream = createWriteStream(tempPath, { flags: 'w' })
  const hasher = createHash('sha256')

  activeTransfers.set(transferId, {
    tempPath,
    finalPath,
    stream,
    hasher,
    totalExpectedBytes: totalBytes,
    bytesWritten: 0,
    sha256Expected: sha256Expected?.toLowerCase(),
    configured: sha256Expected !== undefined
  })

  return { savePath: finalPath }
}

export async function viewerWriteChunk(
  transferId: string,
  chunkBase64: string
): Promise<{ bytesWritten: number }> {
  const transfer = activeTransfers.get(transferId)
  if (!transfer) {
    throw new Error('Transfer not found or cancelled')
  }
  if (!transfer.configured) {
    throw new Error('Transfer metadata has not been configured yet')
  }
  if (typeof chunkBase64 !== 'string' || chunkBase64.length > 90000 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(chunkBase64)) {
    throw new Error('Invalid download chunk')
  }

  const chunk = Buffer.from(chunkBase64, 'base64')
  if (transfer.bytesWritten + chunk.length > transfer.totalExpectedBytes) {
    throw new Error('Received bytes exceed expected file size')
  }

  await new Promise<void>((resolveWrite, rejectWrite) => {
    let writeDone = false
    let drained = true

    const finish = (): void => {
      if (writeDone && drained) {
        transfer.hasher.update(chunk)
        transfer.bytesWritten += chunk.length
        resolveWrite()
      }
    }

    const onDrain = (): void => {
      drained = true
      finish()
    }

    const canContinue = transfer.stream.write(chunk, (err) => {
      if (err) {
        transfer.stream.removeListener('drain', onDrain)
        rejectWrite(err)
        return
      }
      writeDone = true
      finish()
    })

    if (!canContinue) {
      drained = false
      transfer.stream.once('drain', onDrain)
    }
  })

  return { bytesWritten: transfer.bytesWritten }
}

export function viewerConfigureSave(transferId: string, totalBytes: number, sha256Expected: string): void {
  const transfer = activeTransfers.get(transferId)
  if (!transfer) throw new Error('Transfer not found or cancelled')
  if (!Number.isSafeInteger(totalBytes) || totalBytes < 0 || !/^[0-9a-f]{64}$/i.test(sha256Expected)) {
    throw new Error('Invalid transfer metadata')
  }
  if (transfer.bytesWritten > 0) {
    throw new Error('Cannot reconfigure transfer after writing chunks')
  }
  transfer.totalExpectedBytes = totalBytes
  transfer.sha256Expected = sha256Expected.toLowerCase()
  transfer.configured = true
}

export async function viewerFinalizeSave(
  transferId: string
): Promise<{ finalPath: string; verified: boolean }> {
  const transfer = activeTransfers.get(transferId)
  if (!transfer) {
    throw new Error('Transfer not found')
  }

  activeTransfers.delete(transferId)
  transfer.stream.end()
  try { await finished(transfer.stream) } catch (error) {
    if (existsSync(transfer.tempPath)) { try { unlinkSync(transfer.tempPath) } catch { /* ignore */ } }
    throw error
  }

  const cleanupTemp = (): void => {
    if (existsSync(transfer.tempPath)) {
      try { unlinkSync(transfer.tempPath) } catch { /* ignore */ }
    }
  }

  if (!transfer.configured || !transfer.sha256Expected) {
    cleanupTemp()
    throw new Error('Integrity check failed: transfer metadata was never confirmed')
  }

  const calculatedSha = transfer.hasher.digest('hex')
  const verified =
    transfer.bytesWritten === transfer.totalExpectedBytes &&
    calculatedSha === transfer.sha256Expected.toLowerCase()

  if (!verified) {
    cleanupTemp()
    throw new Error(`Integrity check failed: expected ${transfer.totalExpectedBytes} bytes and SHA-256 ${transfer.sha256Expected}, received ${transfer.bytesWritten} bytes and ${calculatedSha}`)
  }

  // Rename or copy from temp to downloads directory (handling cross-device EXDEV)
  try {
    await rename(transfer.tempPath, transfer.finalPath)
  } catch (error) {
    const errCode = (error as NodeJS.ErrnoException)?.code
    if (errCode === 'EXDEV') {
      const stagedPath = `${transfer.finalPath}.part-${randomUUID()}`
      try {
        await copyFile(transfer.tempPath, stagedPath)
        await rename(stagedPath, transfer.finalPath)
        await unlink(transfer.tempPath).catch(() => {})
      } catch (copyError) {
        if (existsSync(stagedPath)) {
          try { unlinkSync(stagedPath) } catch { /* ignore */ }
        }
        cleanupTemp()
        throw copyError
      }
    } else {
      cleanupTemp()
      throw error
    }
  }

  return { finalPath: transfer.finalPath, verified: true }
}

export async function viewerCancelSave(transferId: string): Promise<void> {
  const transfer = activeTransfers.get(transferId)
  if (!transfer) return

  activeTransfers.delete(transferId)
  try {
    transfer.stream.destroy()
    await finished(transfer.stream).catch(() => {})
    if (existsSync(transfer.tempPath)) {
      await unlink(transfer.tempPath)
    }
  } catch {
    // ignore
  }
}

export async function viewerOpenDownloaded(filePath: string): Promise<void> {
  if (typeof filePath !== 'string' || !filePath || hasControlChars(filePath)) {
    return
  }
  try {
    const downloadsDir = await realpath(resolve(app.getPath('downloads')))
    const resolvedTarget = await realpath(resolve(filePath))
    const rel = relative(downloadsDir, resolvedTarget)
    if (rel && !rel.startsWith('..') && !isAbsolute(rel) && existsSync(resolvedTarget)) {
      shell.showItemInFolder(resolvedTarget)
    }
  } catch {
    // ignore invalid path
  }
}
