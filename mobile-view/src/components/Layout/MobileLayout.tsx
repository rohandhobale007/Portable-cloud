import { useState, type ReactElement } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { X, Download, ChevronUp, ChevronDown, Trash2 } from 'lucide-react'
import TopBar from './TopBar'
import BottomNav, { MobileTab } from './BottomNav'
import DriveSheet from '../DriveSheet/DriveSheet'
import ConnectPage from '../../pages/ConnectPage'
import FilesPage from '../../pages/FilesPage'
import PhotosPage from '../../pages/PhotosPage'
import VideosPage from '../../pages/VideosPage'
import SettingsPage from '../../pages/SettingsPage'
import { useDevices } from '../../context/DeviceContext'
import { useP2P } from '../../context/P2PContext'
import { formatFileSize } from '../../data/FileItem'
import styles from './MobileLayout.module.css'

const pageVariants = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -6 }
}

function MobileLayout(): ReactElement {
  const [activeTab, setActiveTab] = useState<MobileTab>('files')
  const [driveSheetOpen, setDriveSheetOpen] = useState(false)
  const [transferDrawerOpen, setTransferDrawerOpen] = useState(false)
  const { activeDevice } = useDevices()
  const { isConnected, activeDownloads, transferHistory, clearTransferHistory, cancelDownload } = useP2P()

  const hasRemoteDrive = Boolean(isConnected && activeDevice)

  const formatSpeed = (bps: number): string => {
    if (!bps || bps <= 0) return ''
    if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(0)} KB/s`
    return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`
  }

  const renderPage = (): ReactElement => {
    if (activeTab === 'settings') {
      return <SettingsPage />
    }

    if (!hasRemoteDrive) {
      return <ConnectPage onOpenSettings={() => setActiveTab('settings')} />
    }

    switch (activeTab) {
      case 'files':
        return <FilesPage />
      case 'photos':
        return <PhotosPage />
      case 'videos':
        return <VideosPage />
      default:
        return <FilesPage />
    }
  }

  return (
    <div className={styles.layout}>
      <TopBar onOpenDriveSheet={() => setDriveSheetOpen(true)} />
      <main className={styles.content}>
        <AnimatePresence mode="wait">
          <motion.div
            key={activeTab === 'settings' ? 'settings' : hasRemoteDrive ? activeTab : 'connect'}
            className={styles.pageWrapper}
            variants={pageVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            transition={{ duration: 0.14, ease: 'easeOut' }}
          >
            {renderPage()}
          </motion.div>
        </AnimatePresence>
      </main>
      <BottomNav
        activeTab={activeTab}
        hasRemoteDrive={hasRemoteDrive}
        onTabChange={setActiveTab}
      />
      {(activeDownloads.length > 0 || (transferHistory.length > 0 && transferDrawerOpen)) && (
        <div className={styles.downloadDock} aria-live="polite">
          {transferHistory.length > 0 && (
            <div className={styles.downloadCard} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <button
                type="button"
                onClick={() => setTransferDrawerOpen((v) => !v)}
                style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, color: 'var(--text-primary)' }}
              >
                <Download size={13} />
                <span>
                  Transfers ({activeDownloads.length} active · {transferHistory.length} recent)
                </span>
                {transferDrawerOpen ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
              </button>
              {transferDrawerOpen && (
                <button
                  type="button"
                  onClick={clearTransferHistory}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--text-tertiary)' }}
                >
                  <Trash2 size={12} /> Clear
                </button>
              )}
            </div>
          )}
          {transferDrawerOpen &&
            transferHistory.slice(0, 6).map((item) => (
              <div key={item.id} className={styles.downloadCard}>
                <div className={styles.downloadRow}>
                  <span className={styles.downloadName}>{item.name}</span>
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 600,
                      color: item.status === 'completed' ? '#10b981' : item.status === 'cancelled' ? '#f59e0b' : '#ef4444'
                    }}
                  >
                    {item.status}
                  </span>
                </div>
                <div className={styles.downloadMeta}>
                  <span>{formatFileSize(String(item.size))}</span>
                  <span>{new Date(item.ts).toLocaleTimeString()}</span>
                  {item.error && <span>{item.error}</span>}
                </div>
              </div>
            ))}
          {activeDownloads.map((dl) => (
            <div key={dl.id} className={styles.downloadCard}>
              <div className={styles.downloadRow}>
                <span className={styles.downloadName}>
                  <Download size={12} style={{ marginRight: 5, verticalAlign: 'middle' }} />
                  {dl.name}
                </span>
                <button
                  type="button"
                  className={styles.cancelDlBtn}
                  onClick={() => cancelDownload(dl.id)}
                  aria-label={`Cancel ${dl.name}`}
                >
                  <X size={13} />
                </button>
              </div>
              <div className={styles.downloadMeta}>
                <span>
                  {dl.state === 'verifying'
                    ? 'Verifying SHA-256…'
                    : dl.state === 'waiting'
                      ? 'Waiting…'
                      : dl.state === 'connecting'
                        ? 'Connecting…'
                        : `${Math.round(dl.progress * 100)}%`}
                </span>
                <span>
                  {formatFileSize(String(dl.receivedBytes))}
                  {dl.totalBytes > 0 ? ` / ${formatFileSize(String(dl.totalBytes))}` : ''}
                </span>
                {dl.speedBps > 0 && <span>{formatSpeed(dl.speedBps)}</span>}
                {dl.etaSeconds !== null && <span>{dl.etaSeconds}s left</span>}
              </div>
              <div className={styles.dlTrack}>
                <div className={styles.dlFill} style={{ width: `${Math.round(dl.progress * 100)}%` }} />
              </div>
            </div>
          ))}
        </div>
      )}
      <DriveSheet isOpen={driveSheetOpen} onClose={() => setDriveSheetOpen(false)} />
    </div>
  )
}

export default MobileLayout
