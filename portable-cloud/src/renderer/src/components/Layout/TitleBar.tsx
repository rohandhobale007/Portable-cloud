import { useState, useRef, useEffect } from 'react'
import {
  Minus,
  Square,
  X,
  Cloud,
  RefreshCw,
  Radio,
  Search,
  Bell,
  Sun,
  Moon,
  ArrowDownToLine,
  Settings
} from 'lucide-react'
import DeviceDropdown from '../DeviceDropdown/DeviceDropdown'
import { useDevices } from '../../context/useDevices'
import { useTheme } from '../../context/ThemeContext'
import { useP2P } from '../../p2p/useP2P'
import { useNas } from '../../context/NasContext'
import type { Page } from './Sidebar'
import type { AppRole } from '../../pages/RoleSelectPage'
import styles from './TitleBar.module.css'

interface TitleBarProps {
  appRole: AppRole
  onOpenSearch: () => void
  onNavigate: (page: Page) => void
  onSwitchRole: () => void
}

function TitleBar({ appRole, onOpenSearch, onNavigate, onSwitchRole }: TitleBarProps): JSX.Element {
  const { refreshDevices, isScanning } = useDevices()
  const { theme, toggleTheme } = useTheme()
  const { isOnline, role, connectedPeers, desktopDownloads } = useP2P()
  const { notifications, unreadNotificationsCount, markAllNotificationsRead, clearNotifications } = useNas()

  const [notifOpen, setNotifOpen] = useState(false)
  const notifRef = useRef<HTMLDivElement | null>(null)
  const activeDownloadsCount = desktopDownloads.filter((d) => d.status === 'downloading').length

  useEffect(() => {
    if (!notifOpen) return
    const onDown = (e: MouseEvent): void => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false)
      }
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [notifOpen])

  return (
    <header className={styles.titleBar}>
      <div className={styles.leftSection}>
        <button
          type="button"
          className={styles.appTitle}
          onClick={() => onNavigate(appRole === 'user' ? 'files' : 'dashboard')}
          style={{ cursor: 'pointer' }}
        >
          <span className={styles.logoPill}>
            <Cloud size={14} />
          </span>
          <span>Portable Cloud</span>
        </button>
        {appRole === 'hoster' && <DeviceDropdown />}
      </div>

      <button type="button" className={styles.searchTrigger} onClick={onOpenSearch} aria-label="Global Search">
        <Search size={13} />
        <span>Search files, photos, videos…</span>
        <kbd className={styles.shortcutKbd}>Ctrl+K</kbd>
      </button>

      <div className={styles.rightSection}>
        <button
          type="button"
          className={styles.statusPill}
          onClick={onSwitchRole}
          title="Switch between Hoster and User"
        >
          <span>{appRole === 'hoster' ? 'Hoster' : 'User'}</span>
        </button>

        <button
          type="button"
          className={`${styles.statusPill} ${isOnline ? styles.statusPillLive : ''}`}
          onClick={() => onNavigate(appRole === 'user' ? 'user-connect' : 'sharing')}
          title="Connection status"
        >
          <Radio size={12} />
          <span>{isOnline ? (role === 'host' ? `LIVE (${connectedPeers})` : 'Connected') : 'Offline'}</span>
        </button>

        <button
          type="button"
          className={styles.iconBtn}
          onClick={() => onNavigate('downloads')}
          title="Transfers & Downloads"
          aria-label="Transfers & Downloads"
        >
          <ArrowDownToLine size={15} />
          {activeDownloadsCount > 0 && <span className={styles.badgeCount}>{activeDownloadsCount}</span>}
        </button>

        <div ref={notifRef} style={{ position: 'relative' }}>
          <button
            type="button"
            className={styles.iconBtn}
            onClick={() => {
              const next = !notifOpen
              setNotifOpen(next)
              if (next) markAllNotificationsRead()
            }}
            title="Notifications"
            aria-label="Notifications"
          >
            <Bell size={15} />
            {unreadNotificationsCount > 0 && <span className={styles.badgeCount}>{unreadNotificationsCount}</span>}
          </button>

          {notifOpen && (
            <div className={styles.notifPopover}>
              <div className={styles.notifHead}>
                <span>Notifications ({notifications.length})</span>
                {notifications.length > 0 && (
                  <button
                    type="button"
                    onClick={clearNotifications}
                    style={{ fontSize: 11, color: 'var(--text-tertiary)', cursor: 'pointer' }}
                  >
                    Clear
                  </button>
                )}
              </div>
              <div className={styles.notifList}>
                {notifications.length === 0 ? (
                  <div style={{ padding: 20, textAlign: 'center', fontSize: 12, color: 'var(--text-tertiary)' }}>
                    No recent notifications.
                  </div>
                ) : (
                  notifications.map((n) => (
                    <div key={n.id} className={styles.notifRow}>
                      <span>{n.title}</span>
                      <span className={styles.notifTime}>{new Date(n.ts).toLocaleTimeString()}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          className={styles.iconBtn}
          onClick={() => void refreshDevices()}
          disabled={isScanning}
          title="Rescan storage devices (Ctrl+R)"
          aria-label="Rescan storage devices"
        >
          <RefreshCw size={14} className={isScanning ? styles.scanIconSpinning : ''} />
        </button>

        <button
          type="button"
          className={styles.iconBtn}
          onClick={toggleTheme}
          title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          aria-label="Toggle theme"
        >
          {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
        </button>

        <button
          type="button"
          className={styles.iconBtn}
          onClick={() => onNavigate('settings')}
          title="Settings"
          aria-label="Settings"
        >
          <Settings size={15} />
        </button>

        <div className={styles.windowControls}>
          <button type="button" className={styles.windowBtn} onClick={() => window.electron?.minimizeWindow()} aria-label="Minimize">
            <Minus size={14} />
          </button>
          <button type="button" className={styles.windowBtn} onClick={() => window.electron?.toggleMaximizeWindow()} aria-label="Maximize">
            <Square size={10} />
          </button>
          <button type="button" className={`${styles.windowBtn} ${styles.windowBtnClose}`} onClick={() => window.electron?.closeWindow()} aria-label="Close">
            <X size={14} />
          </button>
        </div>
      </div>
    </header>
  )
}

export default TitleBar
