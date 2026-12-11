import type { ReactElement } from 'react'
import { Folder, Image, Video, Settings, Link2 } from 'lucide-react'
import styles from './BottomNav.module.css'

export type MobileTab = 'files' | 'photos' | 'videos' | 'settings'

interface BottomNavProps {
  activeTab: MobileTab
  hasRemoteDrive: boolean
  onTabChange: (tab: MobileTab) => void
}

function BottomNav({ activeTab, hasRemoteDrive, onTabChange }: BottomNavProps): ReactElement {
  const tabs: { id: MobileTab; label: string; icon: typeof Folder; disabled?: boolean }[] = hasRemoteDrive
    ? [
        { id: 'files', label: 'Files', icon: Folder },
        { id: 'photos', label: 'Photos', icon: Image },
        { id: 'videos', label: 'Videos', icon: Video },
        { id: 'settings', label: 'Settings', icon: Settings }
      ]
    : [
        { id: 'files', label: 'Connect', icon: Link2 },
        { id: 'settings', label: 'Settings', icon: Settings }
      ]

  return (
    <nav className={styles.bottomNav} aria-label="Primary navigation">
      {tabs.map((tab) => {
        const Icon = tab.icon
        const isActive = activeTab === tab.id
        return (
          <button
            key={tab.id}
            type="button"
            className={`${styles.tabBtn} ${isActive ? styles.tabBtnActive : ''}`}
            onClick={() => onTabChange(tab.id)}
          >
            <Icon size={20} strokeWidth={isActive ? 2.2 : 1.75} />
            <span>{tab.label}</span>
          </button>
        )
      })}
    </nav>
  )
}

export default BottomNav
