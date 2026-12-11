import { useState } from 'react'
import { motion } from 'framer-motion'
import { CloudOff, Settings, Globe, ArrowRight, Loader2 } from 'lucide-react'
import { useP2P } from '../p2p/useP2P'
import styles from './EmptyState.module.css'

interface EmptyStateProps {
  onGoToSettings?: () => void
}

function EmptyState({ onGoToSettings }: EmptyStateProps): JSX.Element {
  const { joinRoom } = useP2P()
  const [code, setCode] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleJoin = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!code.trim()) return

    setLoading(true)
    setError(null)
    try {
      await joinRoom(code.trim())
    } catch (err: any) {
      setError(err?.message || 'Failed to connect to room')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className={styles.emptyState}>
      <motion.div
        className={styles.iconWrapper}
        initial={{ scale: 0.8, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ duration: 0.25, ease: 'easeOut' }}
      >
        <CloudOff size={36} strokeWidth={1.5} />
      </motion.div>
      <motion.h2
        className={styles.title}
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25, delay: 0.05 }}
      >
        No Storage Devices Online
      </motion.h2>
      <motion.p
        className={styles.subtitle}
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25, delay: 0.1 }}
      >
        Connect a physical USB/SSD/HDD drive to this PC, or enter a room code below to browse another device's online drive over P2P.
      </motion.p>

      {/* Direct Room Code Entry */}
      <motion.div
        className={styles.remoteBox}
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25, delay: 0.12 }}
      >
        <div className={styles.remoteTitle}>
          <Globe size={14} color="#3b82f6" />
          <span>Browse a Remote Online Drive</span>
        </div>
        <form onSubmit={handleJoin} className={styles.remoteForm}>
          <input
            type="text"
            className={styles.remoteInput}
            placeholder="Enter Sharing Code (PC-..., link, or PORT-...)"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            disabled={loading}
          />
          <button type="submit" className={styles.remoteBtn} disabled={loading || !code.trim()}>
            {loading ? <Loader2 size={13} className="spinning" /> : <ArrowRight size={13} />}
            <span>{loading ? 'Connecting' : 'Connect'}</span>
          </button>
        </form>
        {error && <div className={styles.remoteError}>{error}</div>}
      </motion.div>

      {onGoToSettings && (
        <motion.button
          className={styles.actionBtn}
          onClick={onGoToSettings}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25, delay: 0.15 }}
        >
          <Settings size={14} />
          Manage Devices & Cloudflare Settings
        </motion.button>
      )}
    </div>
  )
}

export default EmptyState
