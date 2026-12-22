import { useEffect, useCallback, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { X, ChevronLeft, ChevronRight } from 'lucide-react'
import { Photo } from '../../data/Photo'
import { useDevices } from '../../context/useDevices'
import { useP2P } from '../../p2p/useP2P'
import styles from './Lightbox.module.css'

interface LightboxProps {
  photos: Photo[]
  currentIndex: number
  isOpen: boolean
  onClose: () => void
  onNavigate: (index: number) => void
}

function Lightbox({ photos, currentIndex, isOpen, onClose, onNavigate }: LightboxProps): JSX.Element {
  const [zoom, setZoom] = useState(1)
  const photo = photos[currentIndex]
  const { activeDevice } = useDevices()
  const { getRemoteFileBlob, getRemotePhotoThumbnail, downloadRemoteFile, pushToast } = useP2P()
  const [remoteBlobUrl, setRemoteBlobUrl] = useState<string | null>(null)
  const [imgLoading, setImgLoading] = useState(false)
  const [imgError, setImgError] = useState(false)

  useEffect(() => {
    setZoom(1)
    setImgError(false)
  }, [photo?.id, isOpen])

  const isRemote = Boolean(photo?.url?.startsWith('webrtc:') || activeDevice?.source === 'remote')

  useEffect(() => {
    if (!isOpen || !photo || !isRemote || !activeDevice) {
      setRemoteBlobUrl(null)
      setImgLoading(false)
      return
    }
    let ownedUrl: string | undefined
    setRemoteBlobUrl(null)
    setImgLoading(true)
    setImgError(false)
    let cancelled = false
    const controller = new AbortController()

    void (async () => {
      const medThumb = await getRemotePhotoThumbnail(activeDevice, photo.path || photo.id, 'md', controller.signal).catch(() => null)
      if (cancelled) return
      if (medThumb) {
        setRemoteBlobUrl(medThumb)
        setImgLoading(false)
      }
      const ext = photo.name.split('.').pop()?.toLowerCase() || ''
      const isHeicOrTiff = ['heic', 'heif', 'tif', 'tiff'].includes(ext)
      if (isHeicOrTiff && medThumb) return
      const blob = await getRemoteFileBlob(activeDevice, photo.id, 'image/jpeg', undefined, controller.signal)
      if (!cancelled) {
        ownedUrl = URL.createObjectURL(blob)
        setRemoteBlobUrl(ownedUrl)
        setImgLoading(false)
      }
    })().catch(() => {
      if (!cancelled) {
        setImgLoading(false)
        setRemoteBlobUrl((prev) => {
          if (!prev) setImgError(true)
          return prev
        })
      }
    })

    return () => {
      cancelled = true
      controller.abort()
      if (ownedUrl) URL.revokeObjectURL(ownedUrl)
    }
  }, [isOpen, photo?.id, photo?.path, photo?.name, isRemote, activeDevice?.id, getRemoteFileBlob, getRemotePhotoThumbnail])

  const imageSrc = isRemote ? remoteBlobUrl : photo?.url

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

  return (
    <AnimatePresence>
      {isOpen && photo && (
        <motion.div
          role="dialog" aria-modal="true" aria-label="Photo viewer"
          className={styles.overlay}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          onClick={onClose}
        >
          <motion.div
            className={styles.content}
            onClick={(e) => e.stopPropagation()}
            initial={{ scale: 0.9, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.9, opacity: 0 }}
            transition={{ duration: 0.2 }}
          >
            {imgError ? (
              <div style={{ padding: 32, color: '#fff', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center' }}>
                <span>Unable to preview this image format in browser.</span>
                {isRemote && activeDevice && (
                  <button
                    type="button"
                    onClick={() =>
                      void downloadRemoteFile(activeDevice, {
                        id: photo.id,
                        name: photo.name,
                        type: 'image',
                        size: String(photo.rawSize || 0),
                        modified: photo.date,
                        path: photo.path || photo.id,
                        url: photo.url
                      }).then(() => pushToast(`Saved "${photo.name}"`, 'success')).catch(() => {})
                    }
                    style={{ padding: '7px 14px', borderRadius: 8, background: '#fff', color: '#18181b', fontWeight: 500, fontSize: 12.5 }}
                  >
                    Download Original
                  </button>
                )}
              </div>
            ) : imgLoading && !imageSrc ? (
              <div style={{ padding: 48, color: '#fff', fontSize: 13 }}>Loading preview…</div>
            ) : (
              imageSrc && (
                <motion.img
                  key={photo.id}
                  className={styles.image}
                  src={imageSrc}
                  alt={photo.name}
                  onError={() => setImgError(true)}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1, scale: zoom }}
                  transition={{ duration: 0.2 }}
                />
              )
            )}
          </motion.div>

          <button className={styles.zoomBtn} onClick={e => { e.stopPropagation(); setZoom(value => value === 3 ? 1 : value + 1) }} aria-label="Change zoom">{zoom}?</button>
          <button aria-label="Close photo viewer" className={styles.closeBtn} onClick={onClose}>
            <X size={18} />
          </button>

          {currentIndex > 0 && (
            <button
              aria-label="Previous photo" className={`${styles.navBtn} ${styles.prevBtn}`}
              onClick={(e) => {
                e.stopPropagation()
                onNavigate(currentIndex - 1)
              }}
            >
              <ChevronLeft size={20} />
            </button>
          )}

          {currentIndex < photos.length - 1 && (
            <button
              aria-label="Next photo" className={`${styles.navBtn} ${styles.nextBtn}`}
              onClick={(e) => {
                e.stopPropagation()
                onNavigate(currentIndex + 1)
              }}
            >
              <ChevronRight size={20} />
            </button>
          )}

          <div className={styles.info}>
            <div className={styles.infoName}>{photo.name}</div>
            <div className={styles.infoMeta}>
              {photo.size} · {currentIndex + 1} of {photos.length}
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export default Lightbox
