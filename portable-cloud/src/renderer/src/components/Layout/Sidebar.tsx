import { useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  LayoutDashboard,
  FolderOpen,
  Image,
  Video,
  Music,
  FileText,
  Download,
  HardDrive,
  PieChart,
  Radio,
  MonitorSmartphone,
  Settings,
  PanelLeftClose,
  PanelLeftOpen,
  ArrowLeftRight
} from 'lucide-react'
import { useP2P } from '../../p2p/useP2P'
import type { AppRole } from '../../pages/RoleSelectPage'
import styles from './Sidebar.module.css'

export type Page =
  | 'dashboard'
  | 'user-connect'
  | 'files'
  | 'photos'
  | 'videos'
  | 'music'
  | 'documents'
  | 'downloads'
  | 'drives'
  | 'analytics'
  | 'sharing'
  | 'devices'
  | 'settings'

interface NavItem {
  id: Page
  icon: typeof LayoutDashboard
  label: string
}

interface NavSection {
  title: string
  items: NavItem[]
}

const HOST_SECTIONS: NavSection[] = [
  {
    title: 'OVERVIEW',
    items: [
      { id: 'dashboard', icon: LayoutDashboard, label: 'Dashboard' },
      { id: 'devices', icon: MonitorSmartphone, label: 'Connected Devices' },
      { id: 'sharing', icon: Radio, label: 'Live Sharing' }
    ]
  },
  {
    title: 'FILES',
    items: [
      { id: 'files', icon: FolderOpen, label: 'My Files' },
      { id: 'photos', icon: Image, label: 'Photos' },
      { id: 'videos', icon: Video, label: 'Videos' },
      { id: 'music', icon: Music, label: 'Music' },
      { id: 'documents', icon: FileText, label: 'Documents' },
      { id: 'downloads', icon: Download, label: 'Downloads' }
    ]
  },
  {
    title: 'STORAGE',
    items: [
      { id: 'drives', icon: HardDrive, label: 'Drives' },
      { id: 'analytics', icon: PieChart, label: 'Storage Analytics' }
    ]
  },
  {
    title: 'PREFERENCES',
    items: [{ id: 'settings', icon: Settings, label: 'Settings' }]
  }
]

const USER_SECTIONS: NavSection[] = [
  {
    title: 'SHARED FILES',
    items: [
      { id: 'files', icon: FolderOpen, label: 'All Files' },
      { id: 'photos', icon: Image, label: 'Photos' },
      { id: 'videos', icon: Video, label: 'Videos' },
      { id: 'music', icon: Music, label: 'Music' },
      { id: 'documents', icon: FileText, label: 'Documents' },
      { id: 'downloads', icon: Download, label: 'Downloads' }
    ]
  },
  {
    title: 'CONNECTION',
    items: [
      { id: 'user-connect', icon: Radio, label: 'Connect / Status' },
      { id: 'settings', icon: Settings, label: 'Settings' }
    ]
  }
]

interface SidebarProps {
  appRole: AppRole
  activePage: Page
  collapsed: boolean
  onToggleCollapsed: () => void
  onPageChange: (page: Page) => void
  onSwitchRole: () => void
}

function Sidebar({
  appRole,
  activePage,
  collapsed,
  onToggleCollapsed,
  onPageChange,
  onSwitchRole
}: SidebarProps): JSX.Element {
  const { isOnline, role } = useP2P()
  const [tooltip, setTooltip] = useState<{ label: string; y: number } | null>(null)
  const isHosting = isOnline && role === 'host'
  const sections = appRole === 'user' ? USER_SECTIONS : HOST_SECTIONS

  return (
    <aside className={`${styles.sidebar} ${collapsed ? styles.sidebarCollapsed : ''}`}>
      <nav className={styles.scrollArea} aria-label="Primary Portable Cloud navigation">
        {sections.map((section) => (
          <div key={section.title} className={styles.section}>
            {!collapsed && <div className={styles.sectionTitle}>{section.title}</div>}
            {section.items.map((item) => {
              const Icon = item.icon
              const isActive = activePage === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`${styles.navItem} ${isActive ? styles.navItemActive : ''}`}
                  onClick={() => onPageChange(item.id)}
                  onMouseEnter={(e) => {
                    if (!collapsed) return
                    const rect = e.currentTarget.getBoundingClientRect()
                    setTooltip({ label: item.label, y: rect.top + rect.height / 2 - 12 })
                  }}
                  onMouseLeave={() => setTooltip(null)}
                  aria-label={item.label}
                  aria-current={isActive ? 'page' : undefined}
                >
                  {isActive && (
                    <motion.div
                      className={styles.activeIndicator}
                      layoutId="sidebarIndicator"
                      transition={{ type: 'spring', stiffness: 480, damping: 36 }}
                    />
                  )}
                  <Icon size={17} strokeWidth={1.7} />
                  {!collapsed && <span className={styles.label}>{item.label}</span>}
                  {!collapsed && (item.id === 'sharing' || item.id === 'dashboard') && isHosting && (
                    <span className={styles.liveDot} title="LIVE" />
                  )}
                </button>
              )
            })}
          </div>
        ))}
      </nav>

      <div className={styles.footer} style={{ flexDirection: collapsed ? 'column' : 'row' }}>
        <button
          type="button"
          className={styles.collapseBtn}
          onClick={onSwitchRole}
          title={appRole === 'hoster' ? 'Switch to User role' : 'Switch to Hoster role'}
          aria-label="Switch role"
        >
          <ArrowLeftRight size={15} />
          {!collapsed && <span>Switch role</span>}
        </button>
        <button
          type="button"
          className={styles.collapseBtn}
          onClick={onToggleCollapsed}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          style={{ width: collapsed ? '100%' : 34, flexShrink: 0 }}
        >
          {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
        </button>
      </div>

      <AnimatePresence>
        {collapsed && tooltip && (
          <motion.div
            className={styles.tooltip}
            style={{ top: tooltip.y }}
            initial={{ opacity: 0, x: -4 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -4 }}
            transition={{ duration: 0.1 }}
          >
            {tooltip.label}
          </motion.div>
        )}
      </AnimatePresence>
    </aside>
  )
}

export default Sidebar
