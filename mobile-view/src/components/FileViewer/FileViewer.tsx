import { lazy, Suspense, useEffect, useRef, useState, type ReactElement } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { X, FileText, Download, Loader2, AlertCircle, Star, ZoomIn, ZoomOut, ChevronLeft, ChevronRight } from 'lucide-react'
import { FileItem, formatFileSize } from '../../data/FileItem'
import { useDevices } from '../../context/DeviceContext'
import { useP2P } from '../../context/P2PContext'
import { getMobileMemoryLimitBytes } from '../../p2p/config'
import { createProgressiveStreamUrl, supportsServiceWorkerStreaming } from '../../p2p/video-stream'
import { checkBrowserVideoSupport, getVideoContainerMime, UNSUPPORTED_VIDEO_MESSAGE } from '../../p2p/video-support'
import MediaPlayer from './MediaPlayer'
import styles from './FileViewer.module.css'

const PdfPreview = lazy(() => import('./PdfPreview'))

interface FileViewerProps {
  file: FileItem | null
  imageSiblings?: FileItem[]
  audioSiblings?: FileItem[]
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
  if (type === 'audio') {
    if (ext === 'mp3') return 'audio/mpeg'
    if (ext === 'wav') return 'audio/wav'
    if (ext === 'ogg') return 'audio/ogg'
    return 'audio/mp4'
  }
  if (ext === 'pdf') return 'application/pdf'
  if (ext === 'docx') {
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  }
  if (['txt', 'md', 'json', 'csv', 'ts', 'tsx', 'js', 'jsx', 'css', 'html', 'py', 'java', 'c', 'cpp', 'rs'].includes(ext)) {
    return 'text/plain'
  }
  return 'application/octet-stream'
}

function FileViewer({ file, imageSiblings = [], audioSiblings = [], onSelectFile, onClose }: FileViewerProps): ReactElement {
  const { activeDevice } = useDevices()
  const { getRemoteFileBlob, getRemoteFileRange, probeRemoteVideo, downloadRemoteFile, isFavorite, toggleFavorite } = useP2P()

  const [blob, setBlob] = useState<Blob | null>(null)
  const [blobUrl, setBlobUrl] = useState<string | null>(null)
  const [progressiveUrl, setProgressiveUrl] = useState<string | null>(null)
  const [streamReloadKey, setStreamReloadKey] = useState(0)
  const [streamProgress, setStreamProgress] = useState<number | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [downloading, setDownloading] = useState(false)
  const [wordParagraphs, setWordParagraphs] = useState<string[] | null>(null)
  const [textContent, setTextContent] = useState<string | null>(null)
  const [videoCodecError, setVideoCodecError] = useState(false)
  const [imageZoom, setImageZoom] = useState(1)
  const pinchRef = useRef<{ startDist: number; startZoom: number } | null>(null)

  const extension = file?.name.split('.').pop()?.toLowerCase() ?? ''
  const isPdf = extension === 'pdf'
  const isDocx = extension === 'docx'
  const isImage = file?.type === 'image'
  const isVideo = file?.type === 'video'
  const isAudio = file?.type === 'audio'
  const isTextPreviewable =
    file?.type === 'code' ||
    ['txt', 'md', 'json', 'csv', 'log', 'xml', 'yaml', 'yml'].includes(extension)
  const previewLimitBytes = getMobileMemoryLimitBytes()
  const fileSizeBytes = Number(file?.size || 0) || 0
  const canProgressiveStream = Boolean((isVideo || isAudio) && fileSizeBytes > 0 && supportsServiceWorkerStreaming())
  const tooLargeToBufferPreview = Boolean(
    file &&
      fileSizeBytes > previewLimitBytes &&
      ((isPdf) || ((isVideo || isAudio) && !canProgressiveStream))
  )
  const shouldAutoFetch =
    !tooLargeToBufferPreview &&
    Boolean(isImage || isVideo || isAudio || isPdf || isDocx || isTextPreviewable)
  const starred = Boolean(file && activeDevice && isFavorite(activeDevice.id, file.path))
  const currentImageIndex = isImage && file ? imageSiblings.findIndex((item) => item.id === file.id || item.path === file.path) : -1
  const prevImage = currentImageIndex > 0 ? imageSiblings[currentImageIndex - 1] : null
  const nextImage = currentImageIndex >= 0 && currentImageIndex < imageSiblings.length - 1 ? imageSiblings[currentImageIndex + 1] : null
  const currentAudioIndex = isAudio && file ? audioSiblings.findIndex((item) => item.id === file.id || item.path === file.path) : -1
  const prevAudio = currentAudioIndex > 0 ? audioSiblings[currentAudioIndex - 1] : null
  const nextAudio = currentAudioIndex >= 0 && currentAudioIndex < audioSiblings.length - 1 ? audioSiblings[currentAudioIndex + 1] : null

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
    setBlob(null)
    setBlobUrl(null)
    setProgressiveUrl(null)
    setStreamProgress(null)
    setErrorMsg(null)
    setWordParagraphs(null)
    setTextContent(null)
    setVideoCodecError(false)
    setImageZoom(1)

    if (!file || !activeDevice || !shouldAutoFetch) return

    const controller = new AbortController()
    let objectUrl: string | null = null
    let streamCleanup: (() => void) | null = null
    let mime = getMimeType(file.name, file.type)

    // Progressive byte-range streaming / pre-flight codec probe for Video & Audio
    if (isVideo || isAudio) {
      const startMedia = async (): Promise<void> => {
        if (isVideo) {
          const probe = await probeRemoteVideo(activeDevice, file.path).catch(() => null)
          if (controller.signal.aborted) return
          const support = checkBrowserVideoSupport(file.name, probe)
          if (!support.supported) {
            setVideoCodecError(true)
            setErrorMsg(support.reason || UNSUPPORTED_VIDEO_MESSAGE)
            return
          }
          mime = support.playbackMimeType
        }

        if (fileSizeBytes > 0 && supportsServiceWorkerStreaming()) {
          const stream = await createProgressiveStreamUrl({
            fileName: file.name,
            mimeType: mime,
            totalSize: fileSizeBytes,
            fetchRange: (offset, length, sig) =>
              getRemoteFileRange(activeDevice, file.path, offset, length, mime, sig),
            onError: (err) => {
              if (!controller.signal.aborted && err.message !== 'Transfer cancelled') {
                setErrorMsg(err.message)
              }
            }
          })
          if (controller.signal.aborted) {
            stream?.cleanup()
            return
          }
          if (stream) {
            streamCleanup = stream.cleanup
            setProgressiveUrl(stream.url)
            return
          }
        }

        if (fileSizeBytes <= previewLimitBytes) {
          setStreamProgress(0)
          const fetched = await getRemoteFileBlob(
            activeDevice,
            file.path,
            mime,
            (p) => {
              if (!controller.signal.aborted) setStreamProgress(p)
            },
            controller.signal
          )
          if (controller.signal.aborted) return
          setBlob(fetched)
          objectUrl = URL.createObjectURL(fetched)
          setBlobUrl(objectUrl)
          setStreamProgress(null)
        } else {
          setErrorMsg(
            `This media file (${formatFileSize(file.size)}) exceeds the ${Math.round(previewLimitBytes / (1024 * 1024))} MB in-memory limit and Service Worker streaming requires HTTPS.`
          )
        }
      }

      void startMedia().catch((err) => {
        if (!controller.signal.aborted && err?.message !== 'Transfer cancelled') {
          setStreamProgress(null)
          setErrorMsg(err?.message || 'Could not stream media file')
        }
      })

      return () => {
        controller.abort()
        streamCleanup?.()
        if (objectUrl) URL.revokeObjectURL(objectUrl)
      }
    }

    setStreamProgress(0)
    getRemoteFileBlob(
      activeDevice,
      file.path,
      mime,
      (progress) => {
        if (!controller.signal.aborted) {
          setStreamProgress(progress)
        }
      },
      controller.signal
    )
      .then(async (fetchedBlob) => {
        if (controller.signal.aborted) return
        let previewBlob = fetchedBlob
        if (extension === 'svg') {
          const rawSvg = await fetchedBlob.text()
          const safeSvg = rawSvg
            .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
            .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
            .replace(/javascript:/gi, '')
          previewBlob = new Blob([safeSvg], { type: 'image/svg+xml' })
        }
        setBlob(fetchedBlob)
        objectUrl = URL.createObjectURL(previewBlob)
        setBlobUrl(objectUrl)
        setStreamProgress(null)

        if (isDocx) {
          try {
            const { default: JSZip } = await import('jszip')
            const zip = await JSZip.loadAsync(await fetchedBlob.arrayBuffer())
            const docXmlFile = zip.file('word/document.xml')
            if (!docXmlFile) {
              setWordParagraphs(['No readable text found in this Word document.'])
              return
            }
            const xmlStr = await docXmlFile.async('string')
            const doc = new DOMParser().parseFromString(xmlStr, 'application/xml')
            const paragraphs = Array.from(doc.getElementsByTagName('w:p')).map((p) =>
              Array.from(p.getElementsByTagName('w:t'))
                .map((n) => n.textContent ?? '')
                .join('')
            )
            setWordParagraphs(paragraphs.filter((p) => p.length > 0))
          } catch {
            setWordParagraphs(['Could not parse Word preview. Tap Download to open locally.'])
          }
        } else if (isTextPreviewable) {
          const text = await fetchedBlob.slice(0, 512 * 1024).text()
          if (!controller.signal.aborted) {
            setTextContent(text)
          }
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted && err?.message !== 'Transfer cancelled') {
          setStreamProgress(null)
          setErrorMsg(err?.message || 'Could not load remote file')
        }
      })

    return () => {
      controller.abort()
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl)
      }
    }
  }, [file?.path, activeDevice, shouldAutoFetch, isDocx, isTextPreviewable, isVideo, isAudio, canProgressiveStream, fileSizeBytes, previewLimitBytes, streamReloadKey, getRemoteFileBlob, getRemoteFileRange, probeRemoteVideo])

  const handleDownload = async (): Promise<void> => {
    if (!file || !activeDevice) return
    setDownloading(true)
    setErrorMsg(null)
    try {
      if (blob && blobUrl) {
        const anchor = document.createElement('a')
        anchor.href = blobUrl
        anchor.download = file.name
        anchor.style.display = 'none'
        document.body.appendChild(anchor)
        anchor.click()
        document.body.removeChild(anchor)
      } else {
        setStreamProgress(0)
        await downloadRemoteFile(activeDevice, file, (p) => setStreamProgress(p))
        setStreamProgress(null)
      }
    } catch (err) {
      setStreamProgress(null)
      setErrorMsg(err instanceof Error ? err.message : 'Download failed')
    } finally {
      setDownloading(false)
    }
  }

  return (
    <AnimatePresence>
      {file && (
        <motion.div
          className={styles.backdrop}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
        >
          <motion.div
            className={styles.window}
            initial={{ y: 24, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 24, opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className={styles.toolbar}>
              <div className={styles.heading}>
                <FileText size={16} />
                <div className={styles.titleStack}>
                  <span className={styles.fileTitle}>{file.name}</span>
                  <span className={styles.fileSize}>
                    {formatFileSize(file.size)} · {file.type}
                    {file.modified ? ` · ${new Date(file.modified).toLocaleDateString()}` : ''}
                  </span>
                </div>
              </div>
              <div className={styles.actions}>
                {activeDevice && (
                  <button
                    type="button"
                    className={styles.downloadBtn}
                    onClick={() => toggleFavorite(activeDevice.id, file.path)}
                    aria-label={starred ? 'Remove from favorites' : 'Add to favorites'}
                  >
                    <Star
                      size={14}
                      color={starred ? '#f59e0b' : 'currentColor'}
                      fill={starred ? '#f59e0b' : 'none'}
                    />
                  </button>
                )}
                <button
                  type="button"
                  className={styles.downloadBtn}
                  onClick={() => void handleDownload()}
                  disabled={downloading}
                >
                  {downloading ? <Loader2 size={14} className="spinning" /> : <Download size={14} />}
                  <span>Save</span>
                </button>
                <button
                  type="button"
                  className={styles.close}
                  onClick={onClose}
                  aria-label="Close viewer"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            {streamProgress !== null && (
              <div className={styles.progressBarContainer}>
                <div
                  className={styles.progressBar}
                  style={{ width: `${Math.round(streamProgress * 100)}%` }}
                />
              </div>
            )}

            <div className={styles.body}>
              {errorMsg ? (
                <div className={styles.centerStage}>
                  <AlertCircle size={28} color="#ef4444" />
                  <p>{errorMsg}</p>
                  <button
                    type="button"
                    className={styles.primaryActionBtn}
                    onClick={() => void handleDownload()}
                    disabled={downloading}
                  >
                    <Download size={15} />
                    <span>Try Direct Download ({formatFileSize(file.size)})</span>
                  </button>
                </div>
              ) : streamProgress !== null && !blobUrl ? (
                <div className={styles.centerStage}>
                  <Loader2 size={28} className="spinning" />
                  <p>Decrypting via P2P… {Math.round(streamProgress * 100)}%</p>
                </div>
              ) : tooLargeToBufferPreview ? (
                <div className={styles.centerStage}>
                  <div className={styles.fileBadge}>{extension.toUpperCase() || 'MEDIA'}</div>
                  <p className={styles.previewHint}>
                    This file ({formatFileSize(file.size)}) is larger than the in-memory browser preview buffer ({Math.round(previewLimitBytes / (1024 * 1024))} MB). Download it directly to your device for smooth playback.
                  </p>
                  <button
                    type="button"
                    className={styles.primaryActionBtn}
                    onClick={() => void handleDownload()}
                    disabled={downloading}
                  >
                    <Download size={15} />
                    <span>Download File ({formatFileSize(file.size)})</span>
                  </button>
                </div>
              ) : !shouldAutoFetch ? (
                <div className={styles.centerStage}>
                  <div className={styles.fileBadge}>{extension.toUpperCase() || 'FILE'}</div>
                  <p className={styles.previewHint}>
                    Preview is not supported for this file type. Tap <strong>Save</strong> to download it over P2P.
                  </p>
                  <button
                    type="button"
                    className={styles.primaryActionBtn}
                    onClick={() => void handleDownload()}
                    disabled={downloading}
                  >
                    <Download size={15} />
                    <span>Download File ({formatFileSize(file.size)})</span>
                  </button>
                </div>
              ) : isImage && blobUrl ? (
                <div className={styles.imageStageWrap}>
                  <div className={styles.pdfBanner}>
                    <div className={styles.pdfControls}>
                      {imageSiblings.length > 1 && onSelectFile && (
                        <>
                          <button
                            type="button"
                            className={styles.pdfControlBtn}
                            disabled={!prevImage}
                            onClick={() => prevImage && onSelectFile(prevImage)}
                            aria-label="Previous image"
                          >
                            <ChevronLeft size={15} />
                          </button>
                          <span className={styles.pdfPageLabel}>
                            {currentImageIndex + 1} / {imageSiblings.length}
                          </span>
                          <button
                            type="button"
                            className={styles.pdfControlBtn}
                            disabled={!nextImage}
                            onClick={() => nextImage && onSelectFile(nextImage)}
                            aria-label="Next image"
                          >
                            <ChevronRight size={15} />
                          </button>
                        </>
                      )}
                      {imageSiblings.length <= 1 && (
                        <span className={styles.pdfPageLabel}>Zoom: {Math.round(imageZoom * 100)}%</span>
                      )}
                    </div>
                    <div className={styles.pdfControls}>
                      {imageSiblings.length > 1 && (
                        <span className={styles.pdfPageLabel}>{Math.round(imageZoom * 100)}%</span>
                      )}
                      <button
                        type="button"
                        className={styles.pdfControlBtn}
                        disabled={imageZoom <= 1}
                        onClick={() => setImageZoom((z) => Math.max(1, z - 0.5))}
                        aria-label="Zoom out image"
                      >
                        <ZoomOut size={15} />
                      </button>
                      <button
                        type="button"
                        className={styles.pdfControlBtn}
                        disabled={imageZoom >= 3}
                        onClick={() => setImageZoom((z) => Math.min(3, z + 0.5))}
                        aria-label="Zoom in image"
                      >
                        <ZoomIn size={15} />
                      </button>
                    </div>
                  </div>
                  <div
                    className={styles.mediaStage}
                    style={{ overflow: imageZoom > 1 ? 'auto' : 'hidden', touchAction: 'pinch-zoom' }}
                    onTouchStart={(e) => {
                      if (e.touches.length === 2) {
                        const dx = e.touches[0].clientX - e.touches[1].clientX
                        const dy = e.touches[0].clientY - e.touches[1].clientY
                        pinchRef.current = { startDist: Math.hypot(dx, dy), startZoom: imageZoom }
                      }
                    }}
                    onTouchMove={(e) => {
                      if (e.touches.length === 2 && pinchRef.current && pinchRef.current.startDist > 0) {
                        const dx = e.touches[0].clientX - e.touches[1].clientX
                        const dy = e.touches[0].clientY - e.touches[1].clientY
                        const ratio = Math.hypot(dx, dy) / pinchRef.current.startDist
                        setImageZoom(Math.min(3, Math.max(1, Number((pinchRef.current.startZoom * ratio).toFixed(2)))))
                      }
                    }}
                    onTouchEnd={() => {
                      pinchRef.current = null
                    }}
                  >
                    <img
                      src={blobUrl}
                      alt={file.name}
                      style={{
                        transform: `scale(${imageZoom})`,
                        transformOrigin: 'center center',
                        transition: pinchRef.current ? 'none' : 'transform 120ms ease'
                      }}
                    />
                  </div>
                </div>
              ) : isVideo && (progressiveUrl || blobUrl) ? (
                videoCodecError ? (
                  <div className={styles.centerStage}>
                    <div className={styles.fileBadge}>{extension.toUpperCase() || 'VIDEO'}</div>
                    <p className={styles.previewHint}>
                      This video format or codec is not supported by your browser&apos;s built-in player. Download it to play locally.
                    </p>
                    <button
                      type="button"
                      className={styles.primaryActionBtn}
                      onClick={() => void handleDownload()}
                      disabled={downloading}
                    >
                      <Download size={15} />
                      <span>Download File ({formatFileSize(file.size)})</span>
                    </button>
                  </div>
                ) : (
                  <MediaPlayer
                    kind="video"
                    src={progressiveUrl || blobUrl!}
                    fileName={file.name}
                    fileSize={formatFileSize(file.size)}
                    streamMode={progressiveUrl ? 'progressive' : 'buffered'}
                    onCodecError={() => {
                      setVideoCodecError(true)
                      setErrorMsg(UNSUPPORTED_VIDEO_MESSAGE)
                    }}
                    onNetworkError={(msg) => setErrorMsg(msg)}
                    onRetry={() => {
                      setVideoCodecError(false)
                      setErrorMsg(null)
                      setStreamReloadKey((k) => k + 1)
                    }}
                    onDownload={() => void handleDownload()}
                  />
                )
              ) : isAudio && (progressiveUrl || blobUrl) ? (
                <MediaPlayer
                  kind="audio"
                  src={progressiveUrl || blobUrl!}
                  fileName={file.name}
                  fileSize={formatFileSize(file.size)}
                  streamMode={progressiveUrl ? 'progressive' : 'buffered'}
                  onCodecError={() => setErrorMsg('This audio codec cannot be played directly in your browser. Download the file to play locally.')}
                  onDownload={() => void handleDownload()}
                  onPrevTrack={prevAudio && onSelectFile ? () => onSelectFile(prevAudio) : undefined}
                  onNextTrack={nextAudio && onSelectFile ? () => onSelectFile(nextAudio) : undefined}
                />
              ) : isPdf && blob && blobUrl ? (
                <Suspense fallback={<p>Opening PDF?</p>}><PdfPreview
                  blob={blob}
                  blobUrl={blobUrl}
                  fileName={file.name}
                  onDownload={() => void handleDownload()}
                /></Suspense>
              ) : isDocx && wordParagraphs ? (
                <div className={styles.docScroll}>
                  <div className={styles.docPage}>
                    {wordParagraphs.length > 0 ? (
                      wordParagraphs.map((para, i) => <p key={i}>{para}</p>)
                    ) : (
                      <p className={styles.muted}>Empty document.</p>
                    )}
                  </div>
                </div>
              ) : isTextPreviewable && textContent !== null ? (
                <div className={styles.docScroll}>
                  <pre className={styles.codeBlock}>{textContent}</pre>
                </div>
              ) : (
                <div className={styles.centerStage}>
                  <Loader2 size={24} className="spinning" />
                  <p>Preparing preview…</p>
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export default FileViewer
