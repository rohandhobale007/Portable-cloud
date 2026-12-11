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
  const photo = photos[currentIndex]
  const { activeDevice } = useDevices()
  const { getRemoteFileBlob } = useP2P()
  const [remoteBlobUrl, setRemoteBlobUrl] = useState<string | null>(null)

  const isRemote = Boolean(photo?.url?.startsWith('webrtc:') || activeDevice?.source === 'remote')

  useEffect(() => {
    if (!isOpen || !photo || !isRemote || !activeDevice) {
      setRemoteBlobUrl(null)
      return
    }
    let cancelled = false
    getRemoteFileBlob(activeDevice, photo.id, 'image/jpeg')
      .then((blob) => {
        if (!cancelled) {
          const url = URL.createObjectURL(blob)
          setRemoteBlobUrl(url)
        }
      })
      .catch(() => {
        // ignore error
      })
    return () => {
      cancelled = true
      if (remoteBlobUrl && remoteBlobUrl.startsWith('blob:')) {
        URL.revokeObjectURL(remoteBlobUrl)
      }
    }
  }, [isOpen, photo?.id, isRemote, activeDevice, getRemoteFileBlob])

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
            {imageSrc && (
              <motion.img
                key={photo.id}
                className={styles.image}
                src={imageSrc}
                alt={photo.name}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.2 }}
              />
            )}
          </motion.div>

          <button className={styles.closeBtn} onClick={onClose}>
            <X size={18} />
          </button>

          {currentIndex > 0 && (
            <button
              className={`${styles.navBtn} ${styles.prevBtn}`}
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
              className={`${styles.navBtn} ${styles.nextBtn}`}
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
