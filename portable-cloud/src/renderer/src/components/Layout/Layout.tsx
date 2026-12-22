import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { X, Play, Pause, SkipBack, SkipForward, Music } from 'lucide-react'
import TitleBar from './TitleBar'
import Sidebar, { Page } from './Sidebar'
import GlobalSearchModal from './GlobalSearchModal'
import RoleSelectPage, { type AppRole } from '../../pages/RoleSelectPage'
import DashboardPage from '../../pages/DashboardPage'
import UserConnectPage from '../../pages/UserConnectPage'
import HomePage from '../../pages/HomePage'
import FilesPage from '../../pages/FilesPage'
import PhotosPage from '../../pages/PhotosPage'
import VideosPage from '../../pages/VideosPage'
import MusicPage from '../../pages/MusicPage'
import DocumentsPage from '../../pages/DocumentsPage'
import DownloadsPage from '../../pages/DownloadsPage'
import DrivesPage from '../../pages/DrivesPage'
import StorageAnalyticsPage from '../../pages/StorageAnalyticsPage'
import DevicesPage from '../../pages/DevicesPage'
import SettingsPage from '../../pages/SettingsPage'
import EmptyState from '../../pages/EmptyState'
import FileViewer from '../FileViewer/FileViewer'
import { useDevices } from '../../context/useDevices'
import { useP2P } from '../../p2p/useP2P'
import { useNas } from '../../context/NasContext'
import { extractRoomCodeInput } from '../../p2p/room-code'
import styles from './Layout.module.css'

const APP_ROLE_KEY = 'portable_cloud_app_role'

const pageVariants = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -6 }
}

const REQUIRES_DRIVE: Set<Page> = new Set(['files', 'photos', 'videos', 'music', 'documents'])
const USER_PAGES: Set<Page> = new Set(['user-connect', 'files', 'photos', 'videos', 'music', 'documents', 'downloads', 'settings'])

function Layout(): JSX.Element {
  const [appRole, setAppRole] = useState<AppRole | null>(() => {
    const rawHash = typeof window !== 'undefined' ? window.location.hash || window.location.search : ''
    if (rawHash && extractRoomCodeInput(rawHash)) {
      return 'user'
    }
    const saved = localStorage.getItem(APP_ROLE_KEY)
    return saved === 'hoster' || saved === 'user' ? saved : null
  })
  const [folderTarget, setFolderTarget] = useState<{ deviceId: string; folders: string[] } | null>(null)
  const [activePage, setActivePage] = useState<Page>(() => (appRole === 'user' ? 'user-connect' : 'dashboard'))
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => localStorage.getItem('portable_cloud_sidebar_collapsed') === '1'
  )
  const [searchOpen, setSearchOpen] = useState(false)

  const { hasOnlineDevices, devices, activeDevice, setActiveDevice, refreshDevices } = useDevices()
  const { isOnline, role, remoteDevices, goOffline, leaveRoom, toasts, dismissToast, fileRequests, decideRequest } = useP2P()
  const {
    openedFileModal,
    setOpenedFileModal,
    currentTrack,
    isPlayingMusic,
    toggleMusicPlayPause,
    playNextTrack,
    playPrevTrack
  } = useNas()

  const handleSelectRole = (nextRole: AppRole): void => {
    localStorage.setItem(APP_ROLE_KEY, nextRole)
    setAppRole(nextRole)
    setActivePage(nextRole === 'user' ? 'user-connect' : 'dashboard')
  }

  const handleSwitchRole = (): void => {
    if (isOnline) {
      if (role === 'host') void goOffline()
      else leaveRoom()
    }
    const nextRole: AppRole = appRole === 'hoster' ? 'user' : 'hoster'
    localStorage.setItem(APP_ROLE_KEY, nextRole)
    setAppRole(nextRole)
    setActivePage(nextRole === 'user' ? 'user-connect' : 'dashboard')
  }

  useEffect(() => {
    if (activePage !== 'files') setFolderTarget(null)
  }, [activePage])

  // Auto-select remote drive and show All Files when User connects
  useEffect(() => {
    if (appRole !== 'user') return
    if (isOnline && role === 'viewer' && remoteDevices.length > 0) {
      if (!activeDevice || activeDevice.source !== 'remote') {
        const firstRemote = devices.find((d) => d.source === 'remote')
        if (firstRemote) setActiveDevice(firstRemote)
      }
      if (activePage === 'user-connect') {
        setActivePage('files')
      }
    }
  }, [appRole, isOnline, role, remoteDevices.length, activeDevice, devices, setActiveDevice, activePage])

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

  if (!appRole) {
    return <RoleSelectPage onSelectRole={handleSelectRole} />
  }

  const effectivePage: Page =
    appRole === 'user' && !USER_PAGES.has(activePage)
      ? 'user-connect'
      : activePage

  const hasAccessToFiles = appRole === 'user' ? remoteDevices.length > 0 : hasOnlineDevices

  const renderPage = (): JSX.Element => {
    if (REQUIRES_DRIVE.has(effectivePage) && !hasAccessToFiles) {
      return appRole === 'user' ? (
        <UserConnectPage />
      ) : (
        <EmptyState onGoToSettings={() => setActivePage('drives')} />
      )
    }

    switch (effectivePage) {
      case 'dashboard':
        return <DashboardPage onNavigate={setActivePage} />
      case 'user-connect':
        return <UserConnectPage />
      case 'sharing':
        return (
          <HomePage
            onOpenFiles={() => setActivePage('files')}
            onOpenSettings={() => setActivePage('settings')}
          />
        )
      case 'files':
        return <FilesPage initialFolder={folderTarget} />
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
      case 'devices':
        return <DevicesPage />
      case 'settings':
        return <SettingsPage appRole={appRole} onSwitchRole={handleSwitchRole} />
      default:
        return appRole === 'user' ? <UserConnectPage /> : <DashboardPage onNavigate={setActivePage} />
    }
  }

  return (
    <div className={styles.layout}>
      <TitleBar
        appRole={appRole}
        onOpenSearch={() => setSearchOpen(true)}
        onNavigate={setActivePage}
        onSwitchRole={handleSwitchRole}
      />
      <div className={styles.body}>
        <Sidebar
          appRole={appRole}
          activePage={effectivePage}
          collapsed={sidebarCollapsed}
          onToggleCollapsed={toggleCollapsed}
          onPageChange={setActivePage}
          onSwitchRole={handleSwitchRole}
        />
        <main className={styles.content}>
          {appRole === 'hoster' && fileRequests.map((request) => (
            <section className={styles.fileRequest} key={request.peerId} aria-label="File request">
              <div><strong>Viewer {request.peerId.slice(-6)} requests a file</strong><p>{request.path}</p></div>
              <button onClick={() => decideRequest(request.peerId, request.reqId, false)}>Decline</button>
              <button onClick={() => decideRequest(request.peerId, request.reqId, true)}>Allow once</button>
            </section>
          ))}
          <AnimatePresence mode="wait">
            <motion.div
              key={REQUIRES_DRIVE.has(effectivePage) && !hasAccessToFiles ? 'empty' : effectivePage}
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

          {currentTrack && effectivePage !== 'music' && (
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
        onOpenFolder={(entry) => {
          setFolderTarget({ deviceId: entry.deviceId, folders: entry.relativePath.split('/').filter(Boolean) })
          setActivePage('files')
        }}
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
