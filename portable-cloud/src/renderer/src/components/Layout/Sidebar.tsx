import { useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  LayoutDashboard,
  Activity,
  FolderOpen,
  Image,
  Video,
  Music,
  FileText,
  Download,
  HardDrive,
  PieChart,
  ArchiveRestore,
  Radio,
  MonitorSmartphone,
  History,
  Blocks,
  Network,
  Cpu,
  Settings,
  PanelLeftClose,
  PanelLeftOpen
} from 'lucide-react'
import { useP2P } from '../../p2p/useP2P'
import styles from './Sidebar.module.css'

export type Page =
  | 'dashboard'
  | 'activity'
  | 'files'
  | 'photos'
  | 'videos'
  | 'music'
  | 'documents'
  | 'downloads'
  | 'drives'
  | 'analytics'
  | 'backup'
  | 'sharing'
  | 'devices'
  | 'history'
  | 'apps'
  | 'network'
  | 'monitor'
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

const SECTIONS: NavSection[] = [
  {
    title: 'OVERVIEW',
    items: [
      { id: 'dashboard', icon: LayoutDashboard, label: 'Dashboard' },
      { id: 'activity', icon: Activity, label: 'Activity' }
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
      { id: 'analytics', icon: PieChart, label: 'Storage Analytics' },
      { id: 'backup', icon: ArchiveRestore, label: 'Backup Center' }
    ]
  },
  {
    title: 'SHARING',
    items: [
      { id: 'sharing', icon: Radio, label: 'Live Sharing' },
      { id: 'devices', icon: MonitorSmartphone, label: 'Connected Devices' },
      { id: 'history', icon: History, label: 'Sharing History' }
    ]
  },
  {
    title: 'SYSTEM',
    items: [
      { id: 'apps', icon: Blocks, label: 'Applications' },
      { id: 'network', icon: Network, label: 'Network Center' },
      { id: 'monitor', icon: Cpu, label: 'System Monitor' },
      { id: 'settings', icon: Settings, label: 'Settings' }
    ]
  }
]

interface SidebarProps {
  activePage: Page
  collapsed: boolean
  onToggleCollapsed: () => void
  onPageChange: (page: Page) => void
}

function Sidebar({ activePage, collapsed, onToggleCollapsed, onPageChange }: SidebarProps): JSX.Element {
  const { isOnline, role } = useP2P()
  const [tooltip, setTooltip] = useState<{ label: string; y: number } | null>(null)
  const isHosting = isOnline && role === 'host'

  return (
    <aside className={`${styles.sidebar} ${collapsed ? styles.sidebarCollapsed : ''}`}>
      <nav className={styles.scrollArea} aria-label="Primary NAS navigation">
        {SECTIONS.map((section) => (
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
                  {!collapsed && item.id === 'sharing' && isHosting && <span className={styles.liveDot} title="LIVE" />}
                </button>
              )
            })}
          </div>
        ))}
      </nav>

      <div className={styles.footer}>
        <button
          type="button"
          className={styles.collapseBtn}
          onClick={onToggleCollapsed}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <PanelLeftOpen size={16} /> : <><PanelLeftClose size={16} /><span>Collapse</span></>}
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
