import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { X, Play, Pause, SkipBack, SkipForward, Music } from 'lucide-react'
import TitleBar from './TitleBar'
import Sidebar, { Page } from './Sidebar'
import GlobalSearchModal from './GlobalSearchModal'
import DashboardPage from '../../pages/DashboardPage'
import ActivityPage from '../../pages/ActivityPage'
import HomePage from '../../pages/HomePage'
import FilesPage from '../../pages/FilesPage'
import PhotosPage from '../../pages/PhotosPage'
import VideosPage from '../../pages/VideosPage'
import MusicPage from '../../pages/MusicPage'
import DocumentsPage from '../../pages/DocumentsPage'
import DownloadsPage from '../../pages/DownloadsPage'
import DrivesPage from '../../pages/DrivesPage'
import StorageAnalyticsPage from '../../pages/StorageAnalyticsPage'
import BackupCenterPage from '../../pages/BackupCenterPage'
import DevicesPage from '../../pages/DevicesPage'
import SharingHistoryPage from '../../pages/SharingHistoryPage'
import AppsPage from '../../pages/AppsPage'
import NetworkCenterPage from '../../pages/NetworkCenterPage'
import SystemMonitorPage from '../../pages/SystemMonitorPage'
import SettingsPage from '../../pages/SettingsPage'
import EmptyState from '../../pages/EmptyState'
import FileViewer from '../FileViewer/FileViewer'
import { useDevices } from '../../context/useDevices'
import { useP2P } from '../../p2p/useP2P'
import { useNas } from '../../context/NasContext'
import styles from './Layout.module.css'

const pageVariants = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -6 }
}

const REQUIRES_DRIVE: Set<Page> = new Set(['files', 'photos', 'videos', 'music', 'documents'])

function Layout(): JSX.Element {
  const [activePage, setActivePage] = useState<Page>('dashboard')
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => localStorage.getItem('portable_cloud_sidebar_collapsed') === '1'
  )
  const [searchOpen, setSearchOpen] = useState(false)

  const { hasOnlineDevices, refreshDevices } = useDevices()
  const { toasts, dismissToast } = useP2P()
  const {
    openedFileModal,
    setOpenedFileModal,
    currentTrack,
    isPlayingMusic,
    toggleMusicPlayPause,
    playNextTrack,
    playPrevTrack
  } = useNas()

  const toggleCollapsed = (): void => {
    setSidebarCollapsed((prev) => {
      const next = !prev
      localStorage.setItem('portable_cloud_sidebar_collapsed', next ? '1' : '0')
      return next
    })
  }

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSearchOpen((v) => !v)
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r') {
        e.preventDefault()
        void refreshDevices()
      } else if (e.key === 'Escape') {
        if (searchOpen) setSearchOpen(false)
        else if (openedFileModal) setOpenedFileModal(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [refreshDevices, searchOpen, openedFileModal, setOpenedFileModal])

  const renderPage = (): JSX.Element => {
    if (REQUIRES_DRIVE.has(activePage) && !hasOnlineDevices) {
      return <EmptyState onGoToSettings={() => setActivePage('drives')} />
    }

    switch (activePage) {
      case 'dashboard':
        return <DashboardPage onNavigate={setActivePage} />
      case 'activity':
        return <ActivityPage />
      case 'sharing':
        return (
          <HomePage
            onOpenFiles={() => setActivePage('files')}
            onOpenSettings={() => setActivePage('settings')}
          />
        )
      case 'files':
        return <FilesPage />
      case 'photos':
        return <PhotosPage />
      case 'videos':
        return <VideosPage />
      case 'music':
        return <MusicPage />
      case 'documents':
        return <DocumentsPage />
      case 'downloads':
        return <DownloadsPage />
      case 'drives':
        return <DrivesPage />
      case 'analytics':
        return <StorageAnalyticsPage />
      case 'backup':
        return <BackupCenterPage />
      case 'devices':
        return <DevicesPage />
      case 'history':
        return <SharingHistoryPage />
      case 'apps':
        return <AppsPage onNavigate={setActivePage} />
      case 'network':
        return <NetworkCenterPage />
      case 'monitor':
        return <SystemMonitorPage />
      case 'settings':
        return <SettingsPage />
      default:
        return <DashboardPage onNavigate={setActivePage} />
    }
  }

  return (
    <div className={styles.layout}>
      <TitleBar onOpenSearch={() => setSearchOpen(true)} onNavigate={setActivePage} />
      <div className={styles.body}>
        <Sidebar
          activePage={activePage}
          collapsed={sidebarCollapsed}
          onToggleCollapsed={toggleCollapsed}
          onPageChange={setActivePage}
        />
        <main className={styles.content}>
          <AnimatePresence mode="wait">
            <motion.div
              key={REQUIRES_DRIVE.has(activePage) && !hasOnlineDevices ? 'empty' : activePage}
              className={styles.pageWrapper}
              variants={pageVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              transition={{ duration: 0.13, ease: 'easeOut' }}
            >
              {renderPage()}
            </motion.div>
          </AnimatePresence>

          {currentTrack && activePage !== 'music' && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: '7px 16px',
                borderTop: '1px solid var(--border-primary)',
                background: 'var(--bg-titlebar)',
                fontSize: 12
              }}
            >
              <button
                type="button"
                onClick={() => setActivePage('music')}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 8, color: 'var(--text-primary)', fontWeight: 600, cursor: 'pointer', minWidth: 0 }}
              >
                <Music size={14} color="var(--accent-blue)" />
                <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {currentTrack.name}
                </span>
              </button>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <button type="button" onClick={playPrevTrack} aria-label="Previous track" style={{ padding: 5, cursor: 'pointer', color: 'var(--text-secondary)' }}>
                  <SkipBack size={14} />
                </button>
                <button
                  type="button"
                  onClick={toggleMusicPlayPause}
                  aria-label={isPlayingMusic ? 'Pause' : 'Play'}
                  style={{ width: 28, height: 28, borderRadius: '50%', background: 'var(--accent-blue)', color: '#fff', display: 'grid', placeItems: 'center', cursor: 'pointer' }}
                >
                  {isPlayingMusic ? <Pause size={13} /> : <Play size={13} />}
                </button>
                <button type="button" onClick={playNextTrack} aria-label="Next track" style={{ padding: 5, cursor: 'pointer', color: 'var(--text-secondary)' }}>
                  <SkipForward size={14} />
                </button>
              </div>
            </div>
          )}
        </main>
      </div>

      <GlobalSearchModal
        isOpen={searchOpen}
        onClose={() => setSearchOpen(false)}
        onNavigate={setActivePage}
      />

      <FileViewer
        file={openedFileModal}
        onClose={() => setOpenedFileModal(null)}
      />

      {toasts.length > 0 && (
        <div className={styles.toastStack} aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={`${styles.toast} ${styles[`toast_${t.level}`]}`}>
              <span>{t.message}</span>
              <button
                className={styles.toastClose}
                onClick={() => dismissToast(t.id)}
                aria-label="Dismiss notification"
              >
                <X size={13} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export default Layout
