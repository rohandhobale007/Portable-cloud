import { useState } from 'react'
import { Moon, ArrowLeftRight, Laptop } from 'lucide-react'
import ToggleSwitch from '../components/ToggleSwitch/ToggleSwitch'
import { useTheme } from '../context/ThemeContext'
import { useDevices } from '../context/useDevices'
import { useNas } from '../context/NasContext'
import type { AppRole } from './RoleSelectPage'
import styles from './SettingsPage.module.css'

const DEFAULT_TTL_KEY = 'portable_cloud_default_ttl_seconds'
const DEFAULT_DRIVE_KEY = 'portable_cloud_default_drive_id'
const DEFAULT_ALLOW_DL_KEY = 'portable_cloud_default_allow_downloads'
const NOTIF_ENABLED_KEY = 'portable_cloud_notifications_enabled'

interface SettingsPageProps {
  appRole?: AppRole
  onSwitchRole?: () => void
}

function SettingsPage({ appRole = 'hoster', onSwitchRole }: SettingsPageProps): JSX.Element {
  const { theme, toggleTheme } = useTheme()
  const { onlineDevices } = useDevices()
  const { integrations, toggleIntegration } = useNas()

  const [defaultTtl, setDefaultTtl] = useState<string>(() => {
    const saved = localStorage.getItem(DEFAULT_TTL_KEY) || '3600'
    if (saved === 'never' || ['900', '1800', '3600', '10800', '21600', '43200', '86400'].includes(saved)) {
      return saved
    }
    return '3600'
  })
  const [defaultDriveId, setDefaultDriveId] = useState<string>(
    () => localStorage.getItem(DEFAULT_DRIVE_KEY) || ''
  )
  const [defaultAllowDl, setDefaultAllowDl] = useState<boolean>(
    () => localStorage.getItem(DEFAULT_ALLOW_DL_KEY) !== 'false'
  )
  const [notificationsEnabled, setNotificationsEnabled] = useState<boolean>(
    () => localStorage.getItem(NOTIF_ENABLED_KEY) !== 'false'
  )

  const localOnline = onlineDevices.filter((d) => d.source !== 'remote')
  const thumbsEnabled = integrations.find((i) => i.id === 'thumbnail-service')?.enabled ?? true

  const handleTtlChange = (val: string): void => {
    setDefaultTtl(val)
    localStorage.setItem(DEFAULT_TTL_KEY, val)
  }

  const handleDefaultDriveChange = (val: string): void => {
    setDefaultDriveId(val)
    if (val) localStorage.setItem(DEFAULT_DRIVE_KEY, val)
    else localStorage.removeItem(DEFAULT_DRIVE_KEY)
  }

  return (
    <div className={styles.settings}>
      <h1 className={styles.title}>Settings</h1>

      {/* 1. Role */}
      {onSwitchRole && (
        <div className={styles.section}>
          <div className={styles.sectionTitle}>Application Mode</div>
          <div className={styles.settingRow}>
            <div>
              <div className={styles.settingLabel}>
                Current Role: {appRole === 'hoster' ? 'Hoster (Host my files)' : 'User (Access shared files)'}
              </div>
              <div className={styles.settingDescription}>
                Switch between hosting your own drive and accessing someone else&apos;s shared files
              </div>
            </div>
            <button type="button" className={styles.btn} onClick={onSwitchRole}>
              <ArrowLeftRight size={13} />
              <span>Switch to {appRole === 'hoster' ? 'User' : 'Hoster'}</span>
            </button>
          </div>
        </div>
      )}

      {/* 2. Appearance */}
      <div className={styles.section}>
        <div className={styles.sectionTitle}>Appearance &amp; Preferences</div>

        <div className={styles.settingRow}>
          <div>
            <div className={styles.settingLabel} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Moon size={16} />
              Dark Mode
            </div>
            <div className={styles.settingDescription}>Switch between Light and Dark themes</div>
          </div>
          <ToggleSwitch isOn={theme === 'dark'} onToggle={toggleTheme} />
        </div>

        <div className={styles.settingRow}>
          <div>
            <div className={styles.settingLabel}>Notifications</div>
            <div className={styles.settingDescription}>Show updates for connected devices and file transfers</div>
          </div>
          <ToggleSwitch
            isOn={notificationsEnabled}
            onToggle={() => {
              const next = !notificationsEnabled
              setNotificationsEnabled(next)
              localStorage.setItem(NOTIF_ENABLED_KEY, String(next))
            }}
          />
        </div>

        <div className={styles.settingRow}>
          <div>
            <div className={styles.settingLabel}>Download Location</div>
            <div className={styles.settingDescription}>Downloaded files are saved into your OS Downloads folder</div>
          </div>
          <span style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>OS Downloads</span>
        </div>
      </div>

      {/* 3. Hosting Preferences (Hoster only) */}
      {appRole === 'hoster' && (
        <div className={styles.section}>
          <div className={styles.sectionTitle}>Hosting Preferences</div>

          <div className={styles.settingRow}>
            <div>
              <div className={styles.settingLabel}>Default Drive</div>
              <div className={styles.settingDescription}>Pre-select this drive when opening Portable Cloud</div>
            </div>
            <select className={styles.p2pSelect} value={defaultDriveId} onChange={(e) => handleDefaultDriveChange(e.target.value)}>
              <option value="">Auto-detect first connected drive</option>
              {localOnline.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
          </div>

          <div className={styles.settingRow}>
            <div>
              <div className={styles.settingLabel}>Default Session Duration</div>
              <div className={styles.settingDescription}>Sharing codes automatically expire after this time</div>
            </div>
            <select className={styles.p2pSelect} value={defaultTtl} onChange={(e) => handleTtlChange(e.target.value)}>
              <option value="900">15 minutes</option>
              <option value="1800">30 minutes</option>
              <option value="3600">1 hour (Default)</option>
              <option value="10800">3 hours</option>
              <option value="21600">6 hours</option>
              <option value="43200">12 hours</option>
              <option value="86400">24 hours</option>
              <option value="never">Never expire — Until stopped</option>
            </select>
          </div>

          <div className={styles.settingRow}>
            <div>
              <div className={styles.settingLabel}>Allow Viewer File Downloads</div>
              <div className={styles.settingDescription}>Turn off to make new sharing sessions preview-only by default</div>
            </div>
            <ToggleSwitch
              isOn={defaultAllowDl}
              onToggle={() => {
                const next = !defaultAllowDl
                setDefaultAllowDl(next)
                localStorage.setItem(DEFAULT_ALLOW_DL_KEY, String(next))
              }}
            />
          </div>

          <div className={styles.settingRow}>
            <div>
              <div className={styles.settingLabel}>Video &amp; Photo Thumbnails</div>
              <div className={styles.settingDescription}>Generate fast local thumbnails for media previews</div>
            </div>
            <ToggleSwitch isOn={thumbsEnabled} onToggle={() => toggleIntegration('thumbnail-service')} />
          </div>
        </div>
      )}

      {/* 4. About */}
      <div className={styles.section}>
        <div className={styles.sectionTitle}>About</div>
        <div className={styles.aboutInfo}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px' }}>
            <Laptop size={16} />
            <strong>Portable Cloud v1.0.0</strong>
          </div>
          <div>
            Your personal cloud. Connect a drive, go live, and access your files directly from anywhere.
          </div>
        </div>
      </div>
    </div>
  )
}

export default SettingsPage
