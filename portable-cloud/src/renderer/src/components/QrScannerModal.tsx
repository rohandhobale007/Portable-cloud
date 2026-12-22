import { useEffect, useRef, useState } from 'react'
import { Camera, X, AlertTriangle } from 'lucide-react'
import styles from '../pages/NasPages.module.css'

interface QrScannerModalProps {
  open: boolean
  onClose: () => void
  onDetected: (rawValue: string) => void
}

interface BarcodeDetectorLike {
  detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>
}

export default function QrScannerModal({ open, onClose, onDetected }: QrScannerModalProps): JSX.Element | null {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    let active = true
    let stream: MediaStream | null = null
    let rafId = 0

    const start = async (): Promise<void> => {
      setError(null)
      const DetectorCtor = (window as unknown as {
        BarcodeDetector?: new (opts: { formats: string[] }) => BarcodeDetectorLike
      }).BarcodeDetector

      if (!navigator.mediaDevices?.getUserMedia) {
        setError('Camera access is not available in this browser. Please enter the sharing code or link manually.')
        return
      }
      if (!DetectorCtor) {
        setError('Live QR camera scanning is not supported by this browser engine. Please paste the sharing link or code manually.')
        return
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' }
        })
        if (!active) {
          stream.getTracks().forEach((t) => t.stop())
          return
        }
        const video = videoRef.current
        if (video) {
          video.srcObject = stream
          await video.play()
        }

        const detector = new DetectorCtor({ formats: ['qr_code'] })
        const scanFrame = async (): Promise<void> => {
          if (!active || !videoRef.current) return
          try {
            if (videoRef.current.readyState >= 2) {
              const codes = await detector.detect(videoRef.current)
              const hit = codes.find((c) => typeof c.rawValue === 'string' && c.rawValue.trim().length > 0)
              if (hit?.rawValue) {
                onDetected(hit.rawValue.trim())
                onClose()
                return
              }
            }
          } catch {
            // ignore single-frame decode error
          }
          if (active) {
            rafId = window.requestAnimationFrame(() => void scanFrame())
          }
        }
        rafId = window.requestAnimationFrame(() => void scanFrame())
      } catch (err) {
        if (!active) return
        setError(
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'Camera permission was denied. Allow camera access or enter the sharing code manually.'
            : 'Unable to start camera. Please enter the sharing code or link manually.'
        )
      }
    }

    void start()
    return () => {
      active = false
      if (rafId) window.cancelAnimationFrame(rafId)
      if (stream) {
        stream.getTracks().forEach((t) => t.stop())
      }
    }
  }, [open, onClose, onDetected])

  if (!open) return null

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Scan QR Code"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1100,
        background: 'var(--bg-overlay)',
        display: 'grid',
        placeItems: 'center',
        padding: 20
      }}
    >
      <div
        className={styles.card}
        style={{ width: 'min(420px, 100%)', padding: 20, gap: 14 }}
      >
        <div className={styles.cardHeader}>
          <span className={styles.cardTitle}>
            <Camera size={16} color="var(--accent-blue)" />
            Scan Sharing QR Code
          </span>
          <button type="button" className={styles.btn} onClick={onClose} aria-label="Close QR scanner" style={{ width: 30, padding: 0 }}>
            <X size={14} />
          </button>
        </div>

        {error ? (
          <div className={styles.noticeBanner} style={{ borderColor: 'rgba(180, 83, 9, 0.35)' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <AlertTriangle size={16} color="var(--status-amber)" />
              <span>{error}</span>
            </span>
          </div>
        ) : (
          <div style={{ borderRadius: 10, overflow: 'hidden', background: '#000', aspectRatio: '4 / 3', position: 'relative' }}>
            <video ref={videoRef} muted playsInline style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" className={styles.btn} onClick={onClose}>
            Enter Code Manually
          </button>
        </div>
      </div>
    </div>
  )
}
