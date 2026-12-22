import { useEffect, useRef, useState } from 'react'
import { ImageIcon } from 'lucide-react'
import { Photo } from '../../data/Photo'
import { useDevices } from '../../context/useDevices'
import { useP2P } from '../../p2p/useP2P'
import styles from './PhotoCard.module.css'

const visibilityCallbacks = new Map<Element, (visible: boolean) => void>()
const photoObserver = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((entries) => {
  for (const entry of entries) visibilityCallbacks.get(entry.target)?.(entry.isIntersecting)
}, { rootMargin: '500px' })

const MAX_CONCURRENT_REMOTE_THUMBS = 6
let activeRemoteThumbs = 0
const thumbWaiters: Array<() => void> = []

async function withThumbSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (activeRemoteThumbs >= MAX_CONCURRENT_REMOTE_THUMBS) {
    await new Promise<void>((resolve) => thumbWaiters.push(resolve))
  }
  activeRemoteThumbs += 1
  try {
    return await fn()
  } finally {
    activeRemoteThumbs -= 1
    const next = thumbWaiters.shift()
    if (next) next()
  }
}

interface PhotoCardProps {
  photo: Photo
  onClick: () => void
}

function PhotoCard({ photo, onClick }: PhotoCardProps): JSX.Element {
  const cardRef = useRef<HTMLButtonElement>(null)
  const [nearViewport, setNearViewport] = useState(() => photoObserver === null)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState(false)
  const [retryCount, setRetryCount] = useState(0)
  const [remoteBlobUrl, setRemoteBlobUrl] = useState<string | null>(null)

  const { activeDevice } = useDevices()
  const { getRemoteFileBlob, getRemotePhotoThumbnail } = useP2P()
  const isRemote = photo.url.startsWith('webrtc:') || activeDevice?.source === 'remote'

  useEffect(() => {
    if (!nearViewport || !isRemote || !activeDevice) return
    let ownedUrl: string | undefined
    setRemoteBlobUrl(null)
    const controller = new AbortController()
    void withThumbSlot(async () => {
      if (controller.signal.aborted) return
      const thumbDataUrl = await getRemotePhotoThumbnail(
        activeDevice,
        photo.path || photo.id,
        'sm',
        controller.signal
      ).catch(() => null)
      if (controller.signal.aborted) return
      if (thumbDataUrl) {
        setRemoteBlobUrl(thumbDataUrl)
        return
      }
      if ((photo.rawSize || 0) > 12 * 1024 * 1024) {
        setError(true)
        return
      }
      const blob = await getRemoteFileBlob(activeDevice, photo.id, 'image/jpeg', undefined, controller.signal)
      if (!controller.signal.aborted) {
        ownedUrl = URL.createObjectURL(blob)
        setRemoteBlobUrl(ownedUrl)
      }
    }).catch(() => {
      if (!controller.signal.aborted) setError(true)
    })
    return () => {
      controller.abort()
      if (ownedUrl) URL.revokeObjectURL(ownedUrl)
    }
  }, [nearViewport, isRemote, activeDevice?.id, photo.id, photo.path, photo.rawSize, retryCount, getRemoteFileBlob, getRemotePhotoThumbnail])

  const imageSrc = isRemote ? remoteBlobUrl : retryCount > 0 ? photo.url : photo.thumbnail

  useEffect(() => {
    const card = cardRef.current
    if (!card || !photoObserver) return
    visibilityCallbacks.set(card, setNearViewport)
    photoObserver.observe(card)
    return () => {
      photoObserver.unobserve(card)
      visibilityCallbacks.delete(card)
    }
  }, [])

  return (
    <button
      type="button"
      ref={cardRef}
      className={styles.card}
      onClick={onClick}
      aria-label={`Open ${photo.name}`}
    >
      {nearViewport && !error && imageSrc && (
        <img
          className={styles.image}
          src={imageSrc}
          alt={photo.name}
          style={{ opacity: loaded ? 1 : 0 }}
          onLoad={() => setLoaded(true)}
          onError={() => {
            if (retryCount === 0) {
              setRetryCount(1)
            } else {
              setError(true)
            }
          }}
          loading="lazy"
          decoding="async"
          fetchPriority="low"
          draggable={false}
        />
      )}
      {error && (
        <div className={styles.placeholder}>
          <ImageIcon size={24} />
        </div>
      )}
      {!loaded && !error && (
        <div className={`${styles.placeholder} ${styles.skeleton}`} />
      )}
      <div className={styles.overlay}>
        <div className={styles.photoName}>{photo.name}</div>
        <div className={styles.photoMeta}>{photo.size}</div>
      </div>
    </button>
  )
}

export default PhotoCard
