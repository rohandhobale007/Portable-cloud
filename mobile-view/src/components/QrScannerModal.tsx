import { useEffect, useRef, useState, type ReactElement } from 'react'
import { Camera, X, AlertTriangle } from 'lucide-react'

interface QrScannerModalProps {
  open: boolean
  onClose: () => void
  onDetected: (rawValue: string) => void
}

interface BarcodeDetectorLike {
  detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>
}

export default function QrScannerModal({ open, onClose, onDetected }: QrScannerModalProps): ReactElement | null {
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
        setError('Camera access is not available in this browser. Please enter the sharing code manually.')
        return
      }
      if (!DetectorCtor) {
        setError('Live QR scanning is not supported by this browser. Use your phone camera app or enter the sharing code manually.')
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
            // ignore single-frame error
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
            : 'Unable to start camera. Please enter the sharing code manually.'
        )
      }
    }

    void start()
    return () => {
      active = false
      if (rafId) window.cancelAnimationFrame(rafId)
      if (stream) stream.getTracks().forEach((t) => t.stop())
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
        background: 'rgba(0,0,0,0.65)',
        display: 'grid',
        placeItems: 'center',
        padding: 16
      }}
    >
      <div
        style={{
          width: 'min(400px, 100%)',
          background: 'var(--bg-card)',
          border: '1px solid var(--border-primary)',
          borderRadius: 14,
          padding: 16,
          display: 'flex',
          flexDirection: 'column',
          gap: 12
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontWeight: 600, fontSize: 14 }}>
            <Camera size={16} /> Scan Sharing QR Code
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close QR scanner"
            style={{ padding: 6, borderRadius: 8, background: 'var(--bg-secondary)', color: 'var(--text-primary)' }}
          >
            <X size={14} />
          </button>
        </div>

        {error ? (
          <div
            style={{
              padding: 12,
              borderRadius: 8,
              background: 'var(--bg-secondary)',
              border: '1px solid rgba(245,158,11,0.35)',
              fontSize: 12.5,
              display: 'flex',
              alignItems: 'center',
              gap: 8
            }}
          >
            <AlertTriangle size={16} color="#f59e0b" />
            <span>{error}</span>
          </div>
        ) : (
          <div style={{ borderRadius: 10, overflow: 'hidden', background: '#000', aspectRatio: '4 / 3' }}>
            <video ref={videoRef} muted playsInline style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
          </div>
        )}

        <button
          type="button"
          onClick={onClose}
          style={{
            height: 36,
            borderRadius: 8,
            border: '1px solid var(--border-primary)',
            background: 'var(--bg-secondary)',
            color: 'var(--text-primary)',
            fontSize: 13,
            fontWeight: 500
          }}
        >
          Enter Code Manually
        </button>
      </div>
    </div>
  )
}
