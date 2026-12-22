import { useEffect, useRef, useState, type ReactElement } from 'react'
import { ImageIcon } from 'lucide-react'
import { Photo } from '../../data/Photo'
import { useDevices } from '../../context/DeviceContext'
import { useP2P } from '../../context/P2PContext'
import styles from './PhotoCard.module.css'

const visibilityCallbacks = new Map<Element, (visible: boolean) => void>()
const photoObserver =
  typeof IntersectionObserver === 'undefined'
    ? null
    : new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            visibilityCallbacks.get(entry.target)?.(entry.isIntersecting)
          }
        },
        { rootMargin: '400px' }
      )

const MAX_CONCURRENT_MOBILE_THUMBS = 4
let activeMobileThumbs = 0
const mobileThumbWaiters: Array<() => void> = []

async function withMobileThumbSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (activeMobileThumbs >= MAX_CONCURRENT_MOBILE_THUMBS) {
    await new Promise<void>((resolve) => mobileThumbWaiters.push(resolve))
  }
  activeMobileThumbs += 1
  try {
    return await fn()
  } finally {
    activeMobileThumbs -= 1
    const next = mobileThumbWaiters.shift()
    if (next) next()
  }
}

interface PhotoCardProps {
  photo: Photo
  onClick: () => void
}

function PhotoCard({ photo, onClick }: PhotoCardProps): ReactElement {
  const cardRef = useRef<HTMLButtonElement>(null)
  const [nearViewport, setNearViewport] = useState(() => photoObserver === null)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState(false)
  const [blobUrl, setBlobUrl] = useState<string | null>(null)

  const { activeDevice } = useDevices()
  const { getRemoteFileBlob, getRemotePhotoThumbnail } = useP2P()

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

  useEffect(() => {
    if (!nearViewport || !activeDevice) return

    const controller = new AbortController()
    let objectUrl: string | null = null
    setError(false)

    void withMobileThumbSlot(async () => {
      if (controller.signal.aborted) return
      const thumbDataUrl = await getRemotePhotoThumbnail(
        activeDevice,
        photo.id,
        'sm',
        controller.signal
      ).catch(() => null)
      if (controller.signal.aborted) return
      if (thumbDataUrl) {
        setBlobUrl(thumbDataUrl)
        return
      }
      const blob = await getRemoteFileBlob(activeDevice, photo.id, 'image/jpeg', undefined, controller.signal)
      if (!controller.signal.aborted) {
        objectUrl = URL.createObjectURL(blob)
        setBlobUrl(objectUrl)
      }
    }).catch((err) => {
      if (!controller.signal.aborted && err?.message !== 'Transfer cancelled') {
        setError(true)
      }
    })

    return () => {
      controller.abort()
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl)
      }
    }
  }, [nearViewport, activeDevice, photo.id, getRemoteFileBlob, getRemotePhotoThumbnail])

  return (
    <button
      type="button"
      ref={cardRef}
      className={styles.card}
      onClick={onClick}
      aria-label={`Open ${photo.name}`}
    >
      {nearViewport && !error && blobUrl && (
        <img
          className={styles.image}
          src={blobUrl}
          alt={photo.name}
          style={{ opacity: loaded ? 1 : 0 }}
          onLoad={() => setLoaded(true)}
          onError={() => setError(true)}
          loading="lazy"
          decoding="async"
          draggable={false}
        />
      )}
      {error && (
        <div className={styles.placeholder}>
          <ImageIcon size={22} />
        </div>
      )}
      {!loaded && !error && <div className={`${styles.placeholder} ${styles.skeleton}`} />}
    </button>
  )
}

export default PhotoCard
