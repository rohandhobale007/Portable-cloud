import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { X, FileText, Download, Check, Loader2, Link2, ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from 'lucide-react'
import { FileItem, formatFileSize } from '../../data/FileItem'
import { useDevices } from '../../context/useDevices'
import { useP2P } from '../../p2p/useP2P'
import { openLoopbackRangeStream } from '../../p2p/range-stream'
import { checkBrowserVideoSupport, getVideoContainerMime, UNSUPPORTED_VIDEO_MESSAGE } from '../../p2p/video-support'
import MediaPlayer from './MediaPlayer'
import styles from './FileViewer.module.css'

interface FileViewerProps {
  file: FileItem | null
  imageSiblings?: FileItem[]
  onSelectFile?: (file: FileItem) => void
  onClose: () => void
}

function getMimeType(fileName: string, type: FileItem['type']): string {
  const ext = fileName.split('.').pop()?.toLowerCase() || ''
  if (type === 'image') {
    if (ext === 'png') return 'image/png'
    if (ext === 'gif') return 'image/gif'
    if (ext === 'webp') return 'image/webp'
    if (ext === 'svg') return 'image/svg+xml'
    return 'image/jpeg'
  }
  if (type === 'video') {
    return getVideoContainerMime(fileName)
  }
  if (ext === 'pdf') return 'application/pdf'
  if (ext === 'docx') return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  if (type === 'code' || ['txt', 'md', 'json', 'csv', 'log', 'xml', 'yaml', 'yml'].includes(ext)) {
    return 'text/plain'
  }
  return 'application/octet-stream'
}

function sanitizeSvg(rawSvg: string): string {
  return rawSvg
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '')
}

function FileViewer({ file, imageSiblings = [], onSelectFile, onClose }: FileViewerProps): JSX.Element {
  const { activeDevice } = useDevices()
  const { getRemoteFileBlob, getRemoteFileRange, probeRemoteVideo, prepareRemoteVideoPreview, downloadRemoteFile, goOnline, pushToast } = useP2P()

  const [blobUrl, setBlobUrl] = useState<string | null>(null)
  const [streamMode, setStreamMode] = useState<'progressive' | 'local' | 'buffered'>('buffered')
  const [isPreparingMedia, setIsPreparingMedia] = useState(false)
  const [streamReloadKey, setStreamReloadKey] = useState(0)
  const [streamProgress, setStreamProgress] = useState<number | null>(null)
  const [downloading, setDownloading] = useState(false)
  const [downloadSuccess, setDownloadSuccess] = useState<string | null>(null)
  const [sharingFile, setSharingFile] = useState(false)
  const [sharedFileCode, setSharedFileCode] = useState<string | null>(null)
  const [wordPreview, setWordPreview] = useState<{ path: string; paragraphs: string[]; error?: string } | null>(null)
  const [textPreview, setTextPreview] = useState<string | null>(null)
  const [videoCodecError, setVideoCodecError] = useState<string | null>(null)
  const [forcePreview, setForcePreview] = useState(false)
  const [imageZoom, setImageZoom] = useState(1)

  const isRemote = Boolean(file?.url?.startsWith('webrtc:') || activeDevice?.source === 'remote')
  const extension = file?.name.split('.').pop()?.toLowerCase() ?? ''
  const isPdf = extension === 'pdf'
  const isImage = file?.type === 'image'
  const isVideo = file?.type === 'video'
  const isDocx = extension === 'docx'
  const isTextPreviewable =
    file?.type === 'code' || ['txt', 'md', 'json', 'csv', 'log', 'xml', 'yaml', 'yml'].includes(extension)

  const currentImageIndex =
    isImage && file ? imageSiblings.findIndex((item) => item.id === file.id || item.path === file.path) : -1
  const prevImage = currentImageIndex > 0 ? imageSiblings[currentImageIndex - 1] : null
  const nextImage =
    currentImageIndex >= 0 && currentImageIndex < imageSiblings.length - 1
      ? imageSiblings[currentImageIndex + 1]
      : null

  useEffect(() => {
    if (!file) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
      if (event.key === 'ArrowLeft' && prevImage && onSelectFile) onSelectFile(prevImage)
      if (event.key === 'ArrowRight' && nextImage && onSelectFile) onSelectFile(nextImage)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [file, onClose, prevImage, nextImage, onSelectFile])

  useEffect(() => {
    setForcePreview(false)
  }, [file?.id])
  useEffect(() => {
    setBlobUrl(null)
    setStreamProgress(null)
    setIsPreparingMedia(false)
    setTextPreview(null)
    setVideoCodecError(null)
    setImageZoom(1)

    if (!file) return

    let cancelled = false
    let objectUrl: string | null = null
    let closeLoopbackStream: (() => void) | null = null
    const abortCtrl = new AbortController()

    if (!isRemote) {
      if (isVideo) {
        setIsPreparingMedia(true)
        setStreamMode('local')
        void (async () => {
          const probe = await (window.deviceApi.probeVideo ? window.deviceApi.probeVideo(file.path).catch(() => null) : Promise.resolve(null))
          if (cancelled) return
          const support = checkBrowserVideoSupport(file.name, probe)
          if (!support.supported || forcePreview) {
            const preview = await window.deviceApi.getVideoPreview?.(file.path).catch(() => null)
            if (cancelled) return
            setIsPreparingMedia(false)
            if (preview?.ready && preview.previewUrl) {
              setForcePreview(true)
              setBlobUrl(preview.previewUrl)
              return
            }
            setVideoCodecError(preview?.error || support.reason || UNSUPPORTED_VIDEO_MESSAGE)
            return
          }
          setIsPreparingMedia(false)
          setBlobUrl(file.url ?? null)
        })()
        return () => {
          cancelled = true
        }
      }
      if (extension === 'svg' && file.url) {
        void window.deviceApi.previewText(file.path)
          .then((rawSvg) => {
            if (cancelled) return
            const cleanBlob = new Blob([sanitizeSvg(rawSvg)], { type: 'image/svg+xml' })
            objectUrl = URL.createObjectURL(cleanBlob)
            setBlobUrl(objectUrl)
          })
          .catch(() => {
            if (!cancelled) setBlobUrl(null)
          })
      } else if (isTextPreviewable && file.url) {
        void window.deviceApi.previewText(file.path)
          .then((txt) => {
            if (!cancelled) setTextPreview(txt.slice(0, 300_000))
          })
          .catch(() => {
            if (!cancelled) setTextPreview('Unable to read text file preview.')
          })
      } else {
        setBlobUrl(file.url ?? null)
      }
      return () => {
        cancelled = true
        if (objectUrl) URL.revokeObjectURL(objectUrl)
      }
    }

    if (!activeDevice) return

    let mime = getMimeType(file.name, file.type)
    const fileSizeBytes = Number(file.size || 0) || 0

    if (isVideo || file.type === 'audio') {
      setIsPreparingMedia(true)
      void (async () => {
        let targetSize = fileSizeBytes
        let usePreview = false
        if (isVideo) {
          const probe = await probeRemoteVideo(activeDevice, file.path).catch(() => null)
          if (cancelled) return
          const support = checkBrowserVideoSupport(file.name, probe)
          if (!support.supported || forcePreview) {
            const preview = await prepareRemoteVideoPreview(activeDevice, file.path).catch(() => null)
            if (cancelled) return
            if (!preview?.ready || !preview.previewSize) {
              setIsPreparingMedia(false)
              setVideoCodecError(preview?.error || support.reason || UNSUPPORTED_VIDEO_MESSAGE)
              return
            }
            setForcePreview(true)
            mime = 'video/mp4'
            targetSize = preview.previewSize
            usePreview = true
          } else {
            mime = support.playbackMimeType
          }
        }

        const stream = await openLoopbackRangeStream({
          fileName: usePreview ? `${file.name}.preview.mp4` : file.name,
          mimeType: mime,
          totalSize: targetSize,
          fetchRange: (offset, length, sig) =>
            getRemoteFileRange(activeDevice, file.path, offset, length, mime, sig, usePreview)
        })
        if (cancelled) {
          stream?.cleanup()
          return
        }
        if (stream) {
          closeLoopbackStream = stream.cleanup
          setStreamMode('progressive')
          setIsPreparingMedia(false)
          setBlobUrl(stream.url)
          return
        }

        setIsPreparingMedia(false)
        setStreamMode('buffered')
        setStreamProgress(0)
        const blob = await getRemoteFileBlob(
          activeDevice,
          file.path,
          mime,
          (p) => {
            if (!cancelled) setStreamProgress(p)
          },
          abortCtrl.signal,
          usePreview
        )
        if (!cancelled) {
          objectUrl = URL.createObjectURL(blob)
          setBlobUrl(objectUrl)
          setStreamProgress(null)
        }
      })().catch((err) => {
        if (!cancelled && err?.message !== 'Transfer cancelled') {
          setIsPreparingMedia(false)
          setStreamProgress(null)
          setVideoCodecError(err?.message || 'Failed to prepare remote media stream.')
        }
      })

      return () => {
        cancelled = true
        abortCtrl.abort()
        closeLoopbackStream?.()
        if (objectUrl) URL.revokeObjectURL(objectUrl)
      }
    }

    setStreamProgress(0)
    getRemoteFileBlob(
      activeDevice,
      file.path,
      mime,
      (progress) => {
        if (!cancelled) setStreamProgress(progress)
      },
      abortCtrl.signal
    )
      .then(async (fetched) => {
        if (cancelled) return
        if (isTextPreviewable) {
          const txt = await fetched.text()
          if (!cancelled) setTextPreview(txt.slice(0, 300_000))
        } else {
          const safeBlob =
            extension === 'svg'
              ? new Blob([sanitizeSvg(await fetched.text())], { type: 'image/svg+xml' })
              : fetched
          objectUrl = URL.createObjectURL(safeBlob)
          if (!cancelled) setBlobUrl(objectUrl)
        }
        if (!cancelled) setStreamProgress(null)
      })
      .catch((err) => {
        if (!cancelled && err?.message !== 'Transfer cancelled') {
          console.error('Failed to stream remote file:', err)
          setStreamProgress(null)
        }
      })

    return () => {
      cancelled = true
      abortCtrl.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [file?.path, file?.url, file?.size, file?.type, isRemote, isVideo, activeDevice?.id, streamReloadKey, forcePreview, getRemoteFileBlob, getRemoteFileRange, probeRemoteVideo, prepareRemoteVideoPreview, extension, isTextPreviewable])

  const mediaUrl = blobUrl ?? (isRemote || extension === 'svg' ? '' : (file?.url ?? ''))

  // Word doc parsing
  useEffect(() => {
    if (!file || !isDocx) return
    let cancelled = false

    if (isRemote) {
      // Remote docx: if blobUrl is ready, we can parse or show notice
      setWordPreview({
        path: file.path,
        paragraphs: ['Document received over P2P. Click "Download" to save and edit.']
      })
      return
    }

    window.deviceApi
      .readWord(file.path)
      .then((xml) => {
        if (cancelled) return
        const doc = new DOMParser().parseFromString(xml, 'application/xml')
        const paragraphs = Array.from(doc.getElementsByTagName('w:p')).map((paragraph) =>
          Array.from(paragraph.getElementsByTagName('w:t')).map((node) => node.textContent ?? '').join('')
        )
        setWordPreview({ path: file.path, paragraphs })
      })
      .catch((error: Error) => {
        if (!cancelled) {
          setWordPreview({
            path: file.path,
            paragraphs: [],
            error: error.message || 'Could not read this document.'
          })
        }
      })
    return () => {
      cancelled = true
    }
  }, [file?.path, isDocx, isRemote, blobUrl])

  const handleDownload = async (): Promise<void> => {
    if (!file || !activeDevice) return
    setDownloading(true)
    setDownloadSuccess(null)
    try {
      if (isRemote) await downloadRemoteFile(activeDevice, file)
      else if (!(await window.deviceApi.saveLocalCopy(file.path))) return
      setDownloadSuccess(`Saved ${file.name}`)
      setTimeout(() => setDownloadSuccess(null), 4000)
    } catch (err: unknown) {
      pushToast(`Download failed: ${err instanceof Error ? err.message : 'Error saving file'}`, 'error')
    } finally {
      setDownloading(false)
    }
  }

  const handleShareSingleFile = async (): Promise<void> => {
    if (!file || !activeDevice || activeDevice.source === 'remote') return
    setSharingFile(true)
    try {
      const root = (activeDevice.rootPath || activeDevice.id).replace(/\\/g, '/').replace(/\/+$/, '')
      const full = file.path.replace(/\\/g, '/')
      let vPath = full
      if (root && full.toLowerCase().startsWith(`${root.toLowerCase()}/`)) {
        vPath = full.slice(root.length)
      }
      if (!vPath.startsWith('/')) vPath = `/${vPath}`
      const code = await goOnline([activeDevice.id], {
        ttlSeconds: 3600,
        scopedFile: {
          deviceId: activeDevice.id,
          virtualPath: vPath,
          name: file.name
        }
      })
      setSharedFileCode(code)
      await navigator.clipboard.writeText(code).catch(() => {})
      pushToast(`Created 1-hour scoped link for "${file.name}" (Code: ${code})`, 'success')
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to create share link', 'error')
    } finally {
      setSharingFile(false)
    }
  }

  const currentWordPreview = file && wordPreview?.path === file.path ? wordPreview : null
  const wordParagraphs = currentWordPreview?.paragraphs ?? []

  return (
    <AnimatePresence>
      {file && (
        <motion.div
          className={styles.backdrop}
          onClick={onClose}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        >
          <motion.section
            className={styles.window}
            onClick={(event) => event.stopPropagation()}
            initial={{ opacity: 0, scale: 0.97 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.97 }}
          >
            <header className={styles.toolbar}>
              <div className={styles.heading}>
                <FileText size={17} />
                <span>{file.name}</span>
                {isRemote && <span className={styles.hint}>(P2P Stream)</span>}
              </div>
              <div className={styles.actions}>
                {!isRemote && activeDevice && activeDevice.source !== 'remote' && (
                  <button
                    className={styles.downloadBtn}
                    onClick={() => void handleShareSingleFile()}
                    disabled={sharingFile}
                    title="Create a 1-hour read-only share code for just this file"
                  >
                    {sharingFile ? (
                      <Loader2 size={13} className="spinning" />
                    ) : sharedFileCode ? (
                      <Check size={13} color="#4caf50" />
                    ) : (
                      <Link2 size={13} />
                    )}
                    {sharingFile ? 'Sharing…' : sharedFileCode ? `Shared (${sharedFileCode})` : 'Share Link'}
                  </button>
                )}
                {(isRemote || (!isImage && !isVideo && !isPdf && !isTextPreviewable)) && (
                  <button
                    className={styles.downloadBtn}
                    onClick={handleDownload}
                    disabled={downloading}
                  >
                    {downloading ? (
                      <Loader2 size={13} className="spinning" />
                    ) : downloadSuccess ? (
                      <Check size={13} color="#4caf50" />
                    ) : (
                      <Download size={13} />
                    )}
                    {downloading ? 'Downloading…' : downloadSuccess ? 'Saved' : isRemote ? 'Save to Disk' : 'Save a copy'}
                  </button>
                )}
                <button className={styles.close} onClick={onClose} aria-label="Close viewer">
                  <X size={18} />
                </button>
              </div>
            </header>

            {streamProgress !== null && (
              <div className={styles.progressBarContainer}>
                <div
                  className={styles.progressBar}
                  style={{ width: `${Math.round(streamProgress * 100)}%` }}
                />
              </div>
            )}

            {(isPreparingMedia || (streamProgress !== null && !mediaUrl && textPreview === null)) ? (
              <div className={styles.loadingStage}>
                <Loader2 size={24} className="spinning" />
                <span>
                  {streamProgress !== null
                    ? `Streaming remote file (${Math.round((streamProgress || 0) * 100)}%)…`
                    : 'Preparing progressive stream…'}
                </span>
              </div>
            ) : isImage ? (
              <div className={styles.imageWrap}>
                <div className={styles.imageBar}>
                  <div className={styles.barGroup}>
                    {imageSiblings.length > 1 && onSelectFile && (
                      <>
                        <button
                          type="button"
                          className={styles.barBtn}
                          disabled={!prevImage}
                          onClick={() => prevImage && onSelectFile(prevImage)}
                          aria-label="Previous image"
                        >
                          <ChevronLeft size={14} />
                        </button>
                        <span className={styles.barText}>
                          {currentImageIndex + 1} / {imageSiblings.length}
                        </span>
                        <button
                          type="button"
                          className={styles.barBtn}
                          disabled={!nextImage}
                          onClick={() => nextImage && onSelectFile(nextImage)}
                          aria-label="Next image"
                        >
                          <ChevronRight size={14} />
                        </button>
                      </>
                    )}
                  </div>
                  <div className={styles.barGroup}>
                    <span className={styles.barText}>{Math.round(imageZoom * 100)}%</span>
                    <button
                      type="button"
                      className={styles.barBtn}
                      disabled={imageZoom <= 1}
                      onClick={() => setImageZoom((z) => Math.max(1, z - 0.5))}
                      aria-label="Zoom out"
                    >
                      <ZoomOut size={14} />
                    </button>
                    <button
                      type="button"
                      className={styles.barBtn}
                      disabled={imageZoom >= 3}
                      onClick={() => setImageZoom((z) => Math.min(3, z + 0.5))}
                      aria-label="Zoom in"
                    >
                      <ZoomIn size={14} />
                    </button>
                  </div>
                </div>
                <div className={styles.mediaStage} style={{ overflow: imageZoom > 1 ? 'auto' : 'hidden' }}>
                  <img
                    src={mediaUrl}
                    alt={file.name}
                    style={{
                      transform: `scale(${imageZoom})`,
                      transformOrigin: 'center center',
                      transition: 'transform 120ms ease'
                    }}
                  />
                </div>
              </div>
            ) : isVideo ? (
              videoCodecError ? (
                <div className={styles.loadingStage}>
                  <span>{videoCodecError}</span>
                  {isRemote && (
                    <button
                      type="button"
                      className={styles.downloadBtn}
                      onClick={() => void handleDownload()}
                      disabled={downloading}
                    >
                      <Download size={13} />
                      <span>Download ({formatFileSize(file.size)})</span>
                    </button>
                  )}
                </div>
              ) : mediaUrl ? (
                <MediaPlayer
                  src={mediaUrl}
                  fileName={file.name}
                  fileSize={formatFileSize(file.size)}
                  streamMode={streamMode}
                  onCodecError={(msg) => {
                    if (!forcePreview) {
                      setForcePreview(true)
                      setBlobUrl(null)
                      setStreamReloadKey((k) => k + 1)
                    } else {
                      setVideoCodecError(msg)
                    }
                  }}
                  onNetworkError={(msg) => setVideoCodecError(msg)}
                  onRetry={() => {
                    setVideoCodecError(null)
                    setStreamReloadKey((k) => k + 1)
                  }}
                  onDownload={isRemote ? () => void handleDownload() : undefined}
                />
              ) : (
                <div className={styles.loadingStage}>
                  <Loader2 size={24} className="spinning" />
                  <span>Loading video stream…</span>
                </div>
              )
            ) : isPdf ? (
              <iframe className={styles.documentFrame} src={mediaUrl} title={file.name} />
            ) : isTextPreviewable ? (
              <div className={styles.wordScroll}>
                <pre className={styles.codeBlock}>{textPreview ?? 'Loading preview…'}</pre>
              </div>
            ) : (
              <div className={styles.wordScroll}>
                <article className={styles.wordPage}>
                  <h1>{file.name.replace(/\.docx?$/i, '')}</h1>
                  {currentWordPreview?.error ? (
                    <p className={styles.hint}>{currentWordPreview.error}</p>
                  ) : isDocx && !currentWordPreview ? (
                    <p className={styles.hint}>Loading document…</p>
                  ) : isDocx ? (
                    wordParagraphs.map((paragraph, index) => (
                      <p key={index}>{paragraph || '\u00a0'}</p>
                    ))
                  ) : (
                    <p className={styles.hint}>
                      Preview is unavailable for this format. Save a copy to open it in a compatible application.
                    </p>
                  )}
                </article>
              </div>
            )}
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export default FileViewer
