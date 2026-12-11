import { useEffect, useRef, useState, type ReactElement } from 'react'
import * as pdfjsLib from 'pdfjs-dist'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut, Download, ExternalLink, Loader2, AlertCircle } from 'lucide-react'
import styles from './FileViewer.module.css'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl

interface PdfPreviewProps {
  blob: Blob
  blobUrl: string
  fileName: string
  onDownload: () => void
}

const ZOOM_STEPS = [0.75, 1, 1.25, 1.5, 2]

export default function PdfPreview({ blob, blobUrl, fileName, onDownload }: PdfPreviewProps): ReactElement {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null)
  const [numPages, setNumPages] = useState(0)
  const [pageNumber, setPageNumber] = useState(1)
  const [zoomIdx, setZoomIdx] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const scale = ZOOM_STEPS[zoomIdx] ?? 1

  useEffect(() => {
    let cancelled = false
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null
    setLoading(true)
    setError(null)
    setPageNumber(1)

    void (async () => {
      try {
        const buffer = await blob.arrayBuffer()
        if (cancelled) return
        loadingTask = pdfjsLib.getDocument({ data: buffer })
        const doc = await loadingTask.promise
        if (cancelled) {
          await loadingTask.destroy()
          return
        }
        setPdfDoc(doc)
        setNumPages(doc.numPages)
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to render PDF in browser')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()

    return () => {
      cancelled = true
      if (loadingTask) void loadingTask.destroy()
    }
  }, [blob])

  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return
    let cancelled = false
    let renderTask: pdfjsLib.RenderTask | null = null

    void (async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber)
        if (cancelled || !canvasRef.current) return
        const dpr = Math.min(window.devicePixelRatio || 1, 2)
        const baseViewport = page.getViewport({ scale })
        const canvas = canvasRef.current
        const context = canvas.getContext('2d')
        if (!context) return

        canvas.width = Math.floor(baseViewport.width * dpr)
        canvas.height = Math.floor(baseViewport.height * dpr)
        canvas.style.width = `${Math.floor(baseViewport.width)}px`
        canvas.style.height = `${Math.floor(baseViewport.height)}px`

        renderTask = page.render({
          canvasContext: context,
          canvas,
          viewport: baseViewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined
        })
        await renderTask.promise
      } catch (err) {
        const name = (err as { name?: string })?.name
        if (!cancelled && name !== 'RenderingCancelledException') {
          setError('Failed to render PDF page.')
        }
      }
    })()

    return () => {
      cancelled = true
      if (renderTask) renderTask.cancel()
    }
  }, [pdfDoc, pageNumber, scale])

  if (loading) {
    return (
      <div className={styles.centerStage}>
        <Loader2 size={26} className="spinning" />
        <p>Loading PDF pages…</p>
      </div>
    )
  }

  if (error) {
    return (
      <div className={styles.centerStage}>
        <AlertCircle size={26} color="#ef4444" />
        <p className={styles.previewHint}>{error}</p>
        <button type="button" className={styles.primaryActionBtn} onClick={onDownload}>
          <Download size={15} />
          <span>Download {fileName}</span>
        </button>
      </div>
    )
  }

  return (
    <div className={styles.pdfContainer}>
      <div className={styles.pdfBanner}>
        <div className={styles.pdfControls}>
          <button
            type="button"
            className={styles.pdfControlBtn}
            disabled={pageNumber <= 1}
            onClick={() => setPageNumber((p) => Math.max(1, p - 1))}
            aria-label="Previous page"
          >
            <ChevronLeft size={16} />
          </button>
          <span className={styles.pdfPageLabel}>
            Page {pageNumber} / {numPages}
          </span>
          <button
            type="button"
            className={styles.pdfControlBtn}
            disabled={pageNumber >= numPages}
            onClick={() => setPageNumber((p) => Math.min(numPages, p + 1))}
            aria-label="Next page"
          >
            <ChevronRight size={16} />
          </button>
        </div>

        <div className={styles.pdfControls}>
          <button
            type="button"
            className={styles.pdfControlBtn}
            disabled={zoomIdx <= 0}
            onClick={() => setZoomIdx((z) => Math.max(0, z - 1))}
            aria-label="Zoom out"
          >
            <ZoomOut size={15} />
          </button>
          <span className={styles.pdfPageLabel}>{Math.round(scale * 100)}%</span>
          <button
            type="button"
            className={styles.pdfControlBtn}
            disabled={zoomIdx >= ZOOM_STEPS.length - 1}
            onClick={() => setZoomIdx((z) => Math.min(ZOOM_STEPS.length - 1, z + 1))}
            aria-label="Zoom in"
          >
            <ZoomIn size={15} />
          </button>
          <a
            href={blobUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={styles.openExternalBtn}
            title="Open native PDF view"
          >
            <ExternalLink size={14} />
          </a>
        </div>
      </div>

      <div className={styles.pdfCanvasScroll}>
        <canvas ref={canvasRef} className={styles.pdfCanvas} aria-label={fileName} />
      </div>
    </div>
  )
}
