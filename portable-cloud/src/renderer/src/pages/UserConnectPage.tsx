import { useState, useEffect, useRef } from 'react'
import { QrCode, Link2, ArrowRight, Loader2, ClipboardPaste, ShieldCheck, Lock, RefreshCw, AlertTriangle } from 'lucide-react'
import { useP2P } from '../p2p/useP2P'
import { extractRoomCodeInput } from '../p2p/room-code'
import QrScannerModal from '../components/QrScannerModal'
import styles from './NasPages.module.css'

export default function UserConnectPage(): JSX.Element {
  const { joinRoom, leaveRoom, statusText, errorText, isOnline } = useP2P()

  const [inputValue, setInputValue] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)
  const [scannerOpen, setScannerOpen] = useState(false)
  const autoJoinedRef = useRef(false)

  const connectWithInput = async (rawValue: string, pw?: string): Promise<void> => {
    const extracted = extractRoomCodeInput(rawValue)
    if (!extracted) {
      setLocalError('Enter a valid sharing code (PC-XXXX-XXXX) or sharing link.')
      return
    }
    setLocalError(null)
    setConnecting(true)
    try {
      await joinRoom(extracted, pw || undefined)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to connect. Check your network and try again.'
      if (/password/i.test(msg)) setShowPassword(true)
      setLocalError(msg)
    } finally {
      setConnecting(false)
    }
  }

  useEffect(() => {
    const consumeUrl = (): void => {
      const raw = window.location.hash || window.location.search
      if (!raw) return
      const extracted = extractRoomCodeInput(raw)
      if (!extracted) return
      autoJoinedRef.current = true
      setInputValue(extracted)
      try {
        window.history.replaceState(null, '', window.location.pathname)
      } catch {
        // ignore
      }
      void connectWithInput(extracted)
    }
    if (!autoJoinedRef.current) consumeUrl()
    window.addEventListener('hashchange', consumeUrl)
    return () => window.removeEventListener('hashchange', consumeUrl)
  }, [])

  const handlePaste = async (): Promise<void> => {
    try {
      const text = await navigator.clipboard.readText()
      if (text) {
        setInputValue(text.trim())
        setLocalError(null)
      }
    } catch {
      setLocalError('Clipboard access was blocked. Please paste manually.')
    }
  }

  const handleSubmit = (e: React.FormEvent): void => {
    e.preventDefault()
    void connectWithInput(inputValue, password)
  }

  const activeError = localError || errorText
  const busy = connecting || (isOnline && statusText !== 'Offline')

  return (
    <div className={styles.page} style={{ maxWidth: 560, paddingTop: 28 }}>
      <header className={styles.header}>
        <div className={styles.titleBlock}>
          <h1 className={styles.title}>Access shared files</h1>
          <span className={styles.subtitle}>
            Enter a sharing code, open a shared link or scan a QR code to connect.
          </span>
        </div>
      </header>

      <form onSubmit={handleSubmit} className={styles.card} style={{ padding: 22, gap: 14 }}>
        <label htmlFor="user-share-code-input" style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--text-secondary)' }}>
          Enter sharing code or link
        </label>
        <div style={{ display: 'flex', gap: 8 }}>
          <input
            id="user-share-code-input"
            type="text"
            className={styles.input}
            style={{ flex: 1, height: 38 }}
            placeholder="PC-XXXX-XXXX or https://…"
            value={inputValue}
            onChange={(e) => {
              setInputValue(e.target.value)
              setLocalError(null)
            }}
            disabled={busy}
            autoComplete="off"
            spellCheck={false}
          />
          <button type="button" className={styles.btn} style={{ height: 38 }} onClick={() => void handlePaste()} disabled={busy}>
            <ClipboardPaste size={14} />
            <span>Paste</span>
          </button>
        </div>

        {showPassword ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <label htmlFor="user-share-password" style={{ fontSize: 12, color: 'var(--text-secondary)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <Lock size={12} /> Access password
            </label>
            <input
              id="user-share-password"
              type="password"
              className={styles.input}
              style={{ height: 36 }}
              placeholder="Enter session password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={busy}
            />
          </div>
        ) : (
          <div>
            <button
              type="button"
              onClick={() => setShowPassword(true)}
              style={{ fontSize: 12, color: 'var(--text-tertiary)', textDecoration: 'underline' }}
              disabled={busy}
            >
              Have an access password?
            </button>
          </div>
        )}

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="submit"
            className={`${styles.btn} ${styles.btnPrimary}`}
            style={{ flex: 1, height: 38, minWidth: 160 }}
            disabled={busy || !inputValue.trim()}
          >
            {busy ? <Loader2 size={14} /> : <ArrowRight size={14} />}
            <span>{busy ? statusText : 'Connect'}</span>
          </button>
          <button
            type="button"
            className={styles.btn}
            style={{ height: 38 }}
            onClick={() => setScannerOpen(true)}
            disabled={busy}
          >
            <QrCode size={14} />
            <span>Scan QR Code</span>
          </button>
        </div>

        {busy && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className={styles.statMeta}>Establishing encrypted peer-to-peer connection…</span>
            <button type="button" className={styles.btn} onClick={() => { leaveRoom(); setConnecting(false) }}>
              Cancel
            </button>
          </div>
        )}

        {activeError && !busy && (
          <div className={styles.noticeBanner} style={{ borderColor: 'rgba(185, 28, 28, 0.3)', flexDirection: 'column', alignItems: 'flex-start', gap: 8 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, color: 'var(--status-red)' }}>
              <AlertTriangle size={14} />
              <span>{activeError}</span>
            </span>
            <button type="button" className={styles.btn} onClick={() => void connectWithInput(inputValue, password)}>
              <RefreshCw size={12} />
              <span>Retry</span>
            </button>
          </div>
        )}
      </form>

      <div className={styles.grid2}>
        <div className={styles.card} style={{ padding: 14, gap: 6 }}>
          <span className={styles.cardTitle} style={{ fontSize: 12.5 }}>
            <Link2 size={14} color="var(--accent-blue)" /> Sharing Link
          </span>
          <span className={styles.statMeta}>
            Paste any `https://.../#code=...` link above and click Connect.
          </span>
        </div>
        <div className={styles.card} style={{ padding: 14, gap: 6 }}>
          <span className={styles.cardTitle} style={{ fontSize: 12.5 }}>
            <ShieldCheck size={14} color="var(--status-green)" /> Private &amp; Direct
          </span>
          <span className={styles.statMeta}>
            End-to-end encrypted connection directly to the hoster&apos;s drive.
          </span>
        </div>
      </div>

      <QrScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={(raw) => {
          setInputValue(raw)
          void connectWithInput(raw, password)
        }}
      />
    </div>
  )
}
