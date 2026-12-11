import { useEffect, useCallback, useState, useRef, type ReactElement } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { X, ChevronLeft, ChevronRight, Download, Loader2, ZoomIn, ZoomOut } from 'lucide-react'
import { Photo } from '../../data/Photo'
import { useDevices } from '../../context/DeviceContext'
import { useP2P } from '../../context/P2PContext'
import styles from './Lightbox.module.css'

interface LightboxProps {
  photos: Photo[]
  currentIndex: number
  isOpen: boolean
  onClose: () => void
  onNavigate: (index: number) => void
}

function Lightbox({
  photos,
  currentIndex,
  isOpen,
  onClose,
  onNavigate
}: LightboxProps): ReactElement {
  const photo = photos[currentIndex]
  const { activeDevice } = useDevices()
  const { getRemoteFileBlob, downloadRemoteFile } = useP2P()

  const [blobUrl, setBlobUrl] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [zoom, setZoom] = useState(1)
  const touchStartX = useRef<number | null>(null)

  useEffect(() => {
    if (!isOpen || !photo || !activeDevice) {
      setBlobUrl(null)
      return
    }

    const controller = new AbortController()
    let objectUrl: string | null = null
    setLoading(true)
    setBlobUrl(null)
    setZoom(1)

    getRemoteFileBlob(activeDevice, photo.id, 'image/jpeg', undefined, controller.signal)
      .then((blob) => {
        if (!controller.signal.aborted) {
          objectUrl = URL.createObjectURL(blob)
          setBlobUrl(objectUrl)
          setLoading(false)
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setLoading(false)
        }
      })

    return () => {
      controller.abort()
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl)
      }
    }
  }, [isOpen, photo?.id, activeDevice, getRemoteFileBlob])

  const handleKeyDown = useCallback(
    (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowLeft' && currentIndex > 0) onNavigate(currentIndex - 1)
      if (e.key === 'ArrowRight' && currentIndex < photos.length - 1) onNavigate(currentIndex + 1)
    },
    [currentIndex, photos.length, onClose, onNavigate]
  )

  useEffect(() => {
    if (!isOpen) return
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, handleKeyDown])

  const handleDownload = async (): Promise<void> => {
    if (!photo || !activeDevice) return
    setDownloading(true)
    try {
      await downloadRemoteFile(activeDevice, {
        id: photo.id,
        name: photo.name,
        type: 'image',
        modified: photo.date,
        path: photo.id
      })
    } finally {
      setDownloading(false)
    }
  }

  return (
    <AnimatePresence>
      {isOpen && photo && (
        <motion.div
          className={styles.overlay}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={onClose}
          onTouchStart={(e) => {
            touchStartX.current = e.touches[0]?.clientX ?? null
          }}
          onTouchEnd={(e) => {
            if (touchStartX.current === null) return
            const endX = e.changedTouches[0]?.clientX ?? touchStartX.current
            const delta = endX - touchStartX.current
            touchStartX.current = null
            if (delta > 50 && currentIndex > 0) {
              onNavigate(currentIndex - 1)
            } else if (delta < -50 && currentIndex < photos.length - 1) {
              onNavigate(currentIndex + 1)
            }
          }}
        >
          <div className={styles.topBar} onClick={(e) => e.stopPropagation()}>
            <div className={styles.counter}>
              {currentIndex + 1} / {photos.length}
            </div>
            <div className={styles.topActions}>
              <button
                type="button"
                className={styles.iconBtn}
                onClick={() => setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(2))))}
                aria-label="Zoom out"
              >
                <ZoomOut size={17} />
              </button>
              <button
                type="button"
                className={styles.iconBtn}
                onClick={() => setZoom((z) => Math.min(3, Number((z + 0.5).toFixed(2))))}
                aria-label="Zoom in"
              >
                <ZoomIn size={17} />
              </button>
              <button
                type="button"
                className={styles.iconBtn}
                onClick={() => void handleDownload()}
                disabled={downloading}
                aria-label="Download photo"
              >
                {downloading ? <Loader2 size={18} className="spinning" /> : <Download size={18} />}
              </button>
              <button
                type="button"
                className={styles.iconBtn}
                onClick={onClose}
                aria-label="Close photo"
              >
                <X size={20} />
              </button>
            </div>
          </div>

          <div className={styles.content} onClick={(e) => e.stopPropagation()}>
            {loading && !blobUrl ? (
              <div className={styles.loadingState}>
                <Loader2 size={28} className="spinning" />
                <span>Loading photo…</span>
              </div>
            ) : (
              blobUrl && (
                <img
                  key={photo.id}
                  className={styles.image}
                  src={blobUrl}
                  alt={photo.name}
                  style={{
                    transform: `scale(${zoom})`,
                    transition: 'transform 0.15s ease',
                    cursor: zoom > 1 ? 'zoom-out' : 'zoom-in'
                  }}
                  onDoubleClick={() => setZoom((z) => (z > 1 ? 1 : 2.25))}
                />
              )
            )}
          </div>

          {currentIndex > 0 && (
            <button
              type="button"
              className={`${styles.navBtn} ${styles.prevBtn}`}
              onClick={(e) => {
                e.stopPropagation()
                onNavigate(currentIndex - 1)
              }}
              aria-label="Previous photo"
            >
              <ChevronLeft size={22} />
            </button>
          )}

          {currentIndex < photos.length - 1 && (
            <button
              type="button"
              className={`${styles.navBtn} ${styles.nextBtn}`}
              onClick={(e) => {
                e.stopPropagation()
                onNavigate(currentIndex + 1)
              }}
              aria-label="Next photo"
            >
              <ChevronRight size={22} />
            </button>
          )}

          <div className={styles.info} onClick={(e) => e.stopPropagation()}>
            <div className={styles.infoName}>{photo.name}</div>
            <div className={styles.infoMeta}>{photo.size}</div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export default Lightbox
