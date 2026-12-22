import { useState, useEffect, useRef, type ReactElement } from 'react'
import { motion } from 'framer-motion'
import {
  Cloud,
  ArrowRight,
  Loader2,
  ClipboardPaste,
  ShieldCheck,
  Settings,
  Lock,
  RefreshCw,
  AlertTriangle,
  QrCode
} from 'lucide-react'
import { useP2P } from '../context/P2PContext'
import { extractRoomCodeInput } from '../p2p/room-code'
import QrScannerModal from '../components/QrScannerModal'
import styles from './ConnectPage.module.css'

interface ConnectPageProps {
  onOpenSettings: () => void
}

function ConnectPage({ onOpenSettings }: ConnectPageProps): ReactElement {
  const {
    joinRoom,
    leaveRoom,
    reconnectNow,
    isConnecting,
    isConnected,
    connectionStage,
    passwordRequired,
    configValidation,
    statusText,
    errorText
  } = useP2P()

  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [showPasswordField, setShowPasswordField] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)
  const [scannerOpen, setScannerOpen] = useState(false)
  const autoJoinedRef = useRef(false)

  useEffect(() => {
    const consumeHashOrSearch = (): void => {
      const raw = window.location.hash || window.location.search
      if (!raw) return
      const extracted = extractRoomCodeInput(raw)
      if (!extracted) return
      autoJoinedRef.current = true
      setCode(extracted)
      setLocalError(null)
      if (window.location.hash || window.location.search) {
        try {
          window.history.replaceState(null, '', window.location.pathname)
        } catch {
          // ignore
        }
      }
      void joinRoom(extracted).catch((err) => {
        setLocalError(
          err instanceof Error ? err.message : 'Unable to connect. Check your network and try again.'
        )
      })
    }

    if (!autoJoinedRef.current) {
      consumeHashOrSearch()
    }
    window.addEventListener('hashchange', consumeHashOrSearch)
    return () => window.removeEventListener('hashchange', consumeHashOrSearch)
  }, [joinRoom])

  const handlePaste = async (): Promise<void> => {
    try {
      const text = await navigator.clipboard.readText()
      if (text) {
        setCode(extractRoomCodeInput(text))
        setLocalError(null)
      }
    } catch {
      setLocalError('Clipboard access blocked. Paste your sharing code manually.')
    }
  }

  const attemptJoin = async (): Promise<void> => {
    const trimmed = code.trim()
    if (!trimmed) return
    setLocalError(null)
    try {
      await joinRoom(trimmed, password || undefined)
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to connect. Check your network and try again.')
    }
  }

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    await attemptJoin()
  }

  const activeError = localError || errorText
  const busy = isConnecting || isConnected || connectionStage === 'reconnecting' || connectionStage === 'interrupted'
  const needPasswordInput = passwordRequired || showPasswordField

  return (
    <div className={styles.container}>
      <motion.div
        className={styles.hero}
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2 }}
      >
        <div className={styles.iconCircle}>
          <Cloud size={32} strokeWidth={1.6} />
        </div>
        <h1 className={styles.title}>Portable Cloud</h1>
        <p className={styles.subtitle}>
          <strong>Your files. Your devices. Your control.</strong>
          <br />
          Access files directly from the owner&apos;s device — no uploads or setup required.
        </p>

        {!configValidation.valid && configValidation.warning && (
          <div className={styles.warningBox}>
            <AlertTriangle size={15} color="#f59e0b" />
            <span>{configValidation.warning}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className={styles.card}>
          <label htmlFor="room-code-input" className={styles.label}>
            Enter Sharing Code
          </label>
          <div className={styles.inputRow}>
            <input
              id="room-code-input"
              type="text"
              className={styles.input}
              placeholder="PC-XXXX-XXXX"
              value={code}
              onChange={(e) => {
                setCode(e.target.value)
                setLocalError(null)
              }}
              disabled={busy}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="characters"
              spellCheck={false}
            />
            <button
              type="button"
              className={styles.pasteBtn}
              onClick={() => void handlePaste()}
              disabled={busy}
              title="Paste from clipboard"
            >
              <ClipboardPaste size={15} />
              <span>Paste</span>
            </button>
          </div>

          {needPasswordInput ? (
            <div className={styles.passwordGroup}>
              <label htmlFor="room-password-input" className={styles.label}>
                <Lock size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                Access Password
              </label>
              <input
                id="room-password-input"
                type="password"
                className={styles.input}
                placeholder="Enter session password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={busy}
                autoComplete="off"
              />
            </div>
          ) : (
            <button
              type="button"
              className={styles.passwordToggle}
              onClick={() => setShowPasswordField(true)}
              disabled={busy}
            >
              Have an access password?
            </button>
          )}

          <button type="submit" className={styles.connectBtn} disabled={busy || !code.trim()}>
            {busy ? <Loader2 size={16} className="spinning" /> : <ArrowRight size={16} />}
            <span>{busy ? statusText : 'Connect'}</span>
          </button>

          <button
            type="button"
            className={styles.pasteBtn}
            style={{ width: '100%', justifyContent: 'center', height: 38 }}
            onClick={() => setScannerOpen(true)}
            disabled={busy}
          >
            <QrCode size={15} />
            <span>Scan QR Code</span>
          </button>

          {busy && (
            <div className={styles.stageRow}>
              <span className={styles.stageBadge}>{connectionStage.replace(/_/g, ' ')}</span>
              <button type="button" className={styles.cancelBtn} onClick={() => leaveRoom()}>
                Cancel Connection
              </button>
            </div>
          )}

          {activeError && !busy && (
            <div className={styles.errorBox}>
              <div>{activeError}</div>
              <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                <button
                  type="button"
                  className={styles.retryBtn}
                  onClick={() =>
                    void (connectionStage === 'reconnection_failed'
                      ? reconnectNow().catch(() => attemptJoin())
                      : attemptJoin())
                  }
                >
                  <RefreshCw size={12} />
                  <span>{connectionStage === 'reconnection_failed' ? 'Reconnect' : 'Retry'}</span>
                </button>
                <button
                  type="button"
                  className={styles.retryBtn}
                  onClick={() => {
                    leaveRoom()
                    setCode('')
                    setPassword('')
                    setLocalError(null)
                  }}
                >
                  <span>Enter Another Code</span>
                </button>
              </div>
            </div>
          )}
        </form>

        <div className={styles.securityNote}>
          <ShieldCheck size={15} color="var(--accent-blue)" />
          <span>End-to-end encrypted peer-to-peer connection.</span>
        </div>

        <button type="button" className={styles.settingsLink} onClick={onOpenSettings}>
          <Settings size={14} />
          <span>Settings</span>
        </button>
      </motion.div>

      <QrScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={(raw) => {
          const extracted = extractRoomCodeInput(raw)
          setCode(extracted || raw)
          setLocalError(null)
          if (extracted || raw.trim()) {
            void joinRoom(extracted || raw.trim(), password || undefined).catch((err) => {
              setLocalError(err instanceof Error ? err.message : 'Unable to connect. Check your network and try again.')
            })
          }
        }}
      />
    </div>
  )
}

export default ConnectPage
