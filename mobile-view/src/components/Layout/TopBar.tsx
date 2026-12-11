import type { ReactElement } from 'react'
import { Cloud, ChevronDown, RefreshCw, Sun, Moon, Globe } from 'lucide-react'
import { useTheme } from '../../context/ThemeContext'
import { useDevices } from '../../context/DeviceContext'
import { useP2P } from '../../context/P2PContext'
import styles from './TopBar.module.css'

interface TopBarProps {
  onOpenDriveSheet: () => void
}

function TopBar({ onOpenDriveSheet }: TopBarProps): ReactElement {
  const { theme, toggleTheme } = useTheme()
  const { activeDevice, isLoadingFiles, reloadActiveDevice } = useDevices()
  const { isConnected } = useP2P()

  return (
    <header className={styles.topBar}>
      <div className={styles.left}>
        <div className={styles.brand}>
          <Cloud size={17} />
          <span>Portable Cloud</span>
        </div>
      </div>

      <div className={styles.right}>
        {isConnected && (
          <button
            type="button"
            className={styles.drivePill}
            onClick={onOpenDriveSheet}
            title="Switch or disconnect remote drive"
          >
            <Globe size={13} color="var(--accent-blue)" />
            <span className={styles.drivePillText}>
              {activeDevice ? activeDevice.name : 'Connecting…'}
            </span>
            <ChevronDown size={13} />
          </button>
        )}

        {activeDevice && (
          <button
            type="button"
            className={styles.iconBtn}
            onClick={() => void reloadActiveDevice()}
            disabled={isLoadingFiles}
            aria-label="Refresh files"
          >
            <RefreshCw size={16} className={isLoadingFiles ? 'spinning' : ''} />
          </button>
        )}

        <button
          type="button"
          className={styles.iconBtn}
          onClick={toggleTheme}
          aria-label="Toggle theme"
        >
          {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
        </button>
      </div>
    </header>
  )
}

export default TopBar
