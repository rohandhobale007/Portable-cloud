import { useState } from 'react'
import {
  CircuitBoard,
  HardDrive,
  Usb,
  Moon,
  Laptop,
  Globe,
  Check,
  Radio,
  ChevronDown,
  ChevronUp,
  Folder,
  ShieldCheck,
  Copy,
  Download
} from 'lucide-react'
import ToggleSwitch from '../components/ToggleSwitch/ToggleSwitch'
import { useTheme } from '../context/ThemeContext'
import { useDevices } from '../context/useDevices'
import { useP2P } from '../p2p/useP2P'
import { useNas } from '../context/NasContext'
import {
  DEFAULT_CLOUDFLARE_SIGNALING_URL,
  getDefaultPublicViewerUrl,
  normalizeSignalingUrl
} from '../p2p/config'
import { Device } from '../data/Device'
import styles from './SettingsPage.module.css'

const DEFAULT_TTL_KEY = 'portable_cloud_default_ttl_seconds'
const DEFAULT_DRIVE_KEY = 'portable_cloud_default_drive_id'
const DEFAULT_ALLOW_DL_KEY = 'portable_cloud_default_allow_downloads'
const NOTIF_ENABLED_KEY = 'portable_cloud_notifications_enabled'
const AUTO_INDEX_KEY = 'portable_cloud_auto_index_enabled'

function getDeviceIcon(device: Device): JSX.Element {
  if (device.source === 'remote') return <Globe size={16} />
  if (device.customFolder) return <Folder size={16} />
  switch (device.type) {
    case 'usb':
      return <Usb size={16} />
    case 'ssd':
      return <CircuitBoard size={16} />
    case 'hdd':
    default:
      return <HardDrive size={16} />
  }
}

function SettingsPage(): JSX.Element {
  const { theme, toggleTheme } = useTheme()
  const { devices, onlineDevices } = useDevices()
  const {
    signalingUrl,
    setSignalingUrl,
    publicViewerUrl,
    setPublicViewerUrl,
    lanIps,
    configValidation,
    turnActive,
    isOnline,
    role,
    shortCode,
    connectedPeers,
    viewerSessions,
    signalingStatus,
    lastActivityAt,
    clearSessionHistory,
    clearActivityLog,
    disconnectAllViewers,
    exportSanitizedDiagnostics
  } = useP2P()
  const { integrations, toggleIntegration } = useNas()

  const [inputUrl, setInputUrl] = useState(signalingUrl)
  const [inputViewerUrl, setInputViewerUrl] = useState(publicViewerUrl)
  const [savedSuccess, setSavedSuccess] = useState(false)
  const [diagCopied, setDiagCopied] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(!configValidation.valid)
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
  const [autoIndexEnabled, setAutoIndexEnabled] = useState<boolean>(
    () => localStorage.getItem(AUTO_INDEX_KEY) !== 'false'
  )

  const localOnline = onlineDevices.filter((d) => d.source !== 'remote')
  const thumbsEnabled = integrations.find((i) => i.id === 'thumbnail-service')?.enabled ?? true

  const handleSaveNetwork = (e: React.FormEvent): void => {
    e.preventDefault()
    const normalized = normalizeSignalingUrl(inputUrl) || DEFAULT_CLOUDFLARE_SIGNALING_URL
    setSignalingUrl(normalized)
    setInputUrl(normalized)
    const cleanViewer =
      inputViewerUrl.trim().replace(/\/+$/, '') || getDefaultPublicViewerUrl(lanIps[0])
    setPublicViewerUrl(cleanViewer)
    setInputViewerUrl(cleanViewer)
    setSavedSuccess(true)
    setTimeout(() => setSavedSuccess(false), 3000)
  }

  const handleResetNetwork = (): void => {
    setInputUrl(DEFAULT_CLOUDFLARE_SIGNALING_URL)
    setSignalingUrl(DEFAULT_CLOUDFLARE_SIGNALING_URL)
    const defViewer = getDefaultPublicViewerUrl(lanIps[0])
    setInputViewerUrl(defViewer)
    setPublicViewerUrl(defViewer)
    setSavedSuccess(true)
    setTimeout(() => setSavedSuccess(false), 3000)
  }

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

      {/* 1. General */}
      <div className={styles.section}>
        <div className={styles.sectionTitle}>General</div>

        <div className={styles.settingRow}>
          <div>
            <div className={styles.settingLabel} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Moon size={16} />
              Dark Mode
            </div>
            <div className={styles.settingDescription}>Toggle between clean Light and Dark NAS themes</div>
          </div>
          <ToggleSwitch isOn={theme === 'dark'} onToggle={toggleTheme} />
        </div>

        <div className={styles.settingRow}>
          <div>
            <div className={styles.settingLabel}>Activity &amp; Transfer Notifications</div>
            <div className={styles.settingDescription}>Surface notifications for drive events, viewers, and downloads</div>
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
      </div>

      {/* 2. Storage & Indexing */}
      <div className={styles.section}>
        <div className={styles.sectionTitle}>Storage &amp; Indexing ({devices.length} locations)</div>

        <div className={styles.settingRow}>
          <div>
            <div className={styles.settingLabel}>Default Storage Location</div>
            <div className={styles.settingDescription}>Pre-select this drive or folder for dashboard and sharing</div>
          </div>
          <select className={styles.p2pSelect} value={defaultDriveId} onChange={(e) => handleDefaultDriveChange(e.target.value)}>
            <option value="">Auto-detect first mounted drive</option>
            {localOnline.map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </select>
        </div>

        <div className={styles.settingRow}>
          <div>
            <div className={styles.settingLabel}>Incremental Search Indexing</div>
            <div className={styles.settingDescription}>Index mounted drive file trees cleanly in memory for Ctrl+K search</div>
          </div>
          <ToggleSwitch
            isOn={autoIndexEnabled}
            onToggle={() => {
              const next = !autoIndexEnabled
              setAutoIndexEnabled(next)
              localStorage.setItem(AUTO_INDEX_KEY, String(next))
              toggleIntegration('search-indexer')
            }}
          />
        </div>

        <div className={styles.deviceList} style={{ marginTop: 10 }}>
          {devices.map((device) => (
            <div key={device.id} className={styles.deviceRow}>
              <div className={styles.deviceRowIcon}>{getDeviceIcon(device)}</div>
              <div className={styles.deviceRowInfo}>
                <div className={styles.deviceRowName}>
                  {device.name}
                  {device.source === 'remote' && (
                    <span style={{ marginLeft: '6px', fontSize: '10px', color: '#3b82f6', fontWeight: 600 }}>[REMOTE P2P]</span>
                  )}
                </div>
                <div className={styles.deviceRowMeta}>
                  {device.status === 'online'
                    ? `${device.used || '0 GB'} used of ${device.capacity || 'Unknown'} (${device.usedPercent || 0}%)`
                    : device.customFolder
                    ? 'Folder unavailable'
                    : 'Disconnected'}
                </div>
              </div>
              <div className={styles.deviceActions}>
                <span className={`${styles.statusBadge} ${device.source === 'remote' ? styles.statusRemote : device.status === 'online' ? styles.statusOnline : styles.statusOffline}`}>
                  {device.source === 'remote' ? 'Remote Online' : device.status === 'online' ? device.health || 'Online' : 'Offline'}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 3. Sharing & Permissions */}
      <div className={styles.section}>
        <div className={styles.sectionTitle}>Sharing &amp; Downloads</div>

        <div className={styles.settingRow}>
          <div>
            <div className={styles.settingLabel}>Default Session Expiration</div>
            <div className={styles.settingDescription}>Sharing codes automatically expire after this duration</div>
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
            <div className={styles.settingLabel}>Allow Viewer File Downloads by Default</div>
            <div className={styles.settingDescription}>Disable to default new sessions to Read-Only preview mode</div>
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
            <div className={styles.settingLabel}>Desktop Download Destination</div>
            <div className={styles.settingDescription}>When viewing remote shares, verified files save directly into your OS Downloads folder</div>
          </div>
          <span style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>OS Downloads (SHA-256 verified)</span>
        </div>
      </div>

      {/* 4. Media & Thumbnails */}
      <div className={styles.section}>
        <div className={styles.sectionTitle}>Media &amp; Video Thumbnails</div>
        <div className={styles.settingRow}>
          <div>
            <div className={styles.settingLabel}>FFmpeg Video Thumbnail Extraction</div>
            <div className={styles.settingDescription}>Generate and cache bounded JPEG thumbnails locally (falls back to icons if disabled)</div>
          </div>
          <ToggleSwitch isOn={thumbsEnabled} onToggle={() => toggleIntegration('thumbnail-service')} />
        </div>
      </div>

      {/* 5. Privacy & Security */}
      <div className={styles.section}>
        <div className={styles.sectionTitle}>Privacy &amp; Security</div>
        <div className={styles.settingRow}>
          <div>
            <div className={styles.settingLabel}>Revoke Connected Peers &amp; Clear Session History</div>
            <div className={styles.settingDescription}>Secrets and tokens are never stored on disk or logged</div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            {viewerSessions.length > 0 && (
              <button type="button" className={styles.btn} onClick={disconnectAllViewers}>
                Kick Viewers
              </button>
            )}
            <button
              type="button"
              className={styles.btn}
              onClick={() => {
                clearSessionHistory()
                clearActivityLog()
              }}
            >
              Clear Logs
            </button>
          </div>
        </div>
      </div>

      {/* 6. Network & Diagnostics */}
      <div className={styles.section}>
        <button type="button" className={styles.advancedToggle} onClick={() => setShowAdvanced((s) => !s)}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Radio size={15} color="#3b82f6" />
            <span>Network Endpoints &amp; Connection Diagnostics</span>
          </span>
          {showAdvanced ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>

        {showAdvanced && (
          <div className={styles.p2pConfigCard} style={{ marginTop: 10 }}>
            <form onSubmit={handleSaveNetwork} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div>
                <div className={styles.settingLabel} style={{ marginBottom: 4 }}>Signaling Server URL</div>
                <div className={styles.p2pInputGroup}>
                  <input
                    type="text"
                    className={styles.p2pUrlInput}
                    value={inputUrl}
                    onChange={(e) => setInputUrl(e.target.value)}
                    placeholder="https://portable-cloud-signal.workers.dev"
                  />
                </div>
              </div>
              <div>
                <div className={styles.settingLabel} style={{ marginBottom: 4 }}>Public Web Viewer Base URL</div>
                <div className={styles.p2pInputGroup}>
                  <input
                    type="text"
                    className={styles.p2pUrlInput}
                    value={inputViewerUrl}
                    onChange={(e) => setInputViewerUrl(e.target.value)}
                    placeholder="https://portable-cloud.pages.dev"
                  />
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="submit" className={`${styles.btn} ${styles.btnPrimary}`}>Save Network Settings</button>
                <button type="button" className={styles.btn} onClick={handleResetNetwork}>Reset Defaults</button>
              </div>
            </form>

            {savedSuccess && (
              <div className={styles.savedNotice}>
                <Check size={13} /> Network settings saved.
              </div>
            )}

            <div className={styles.infoBox}>
              <div><strong>Endpoint Check:</strong> {configValidation.valid ? 'OK' : configValidation.warning}</div>
              <div><strong>Session Status:</strong> {isOnline ? `${role === 'host' ? 'Hosting' : 'Viewing'} (${connectedPeers} peers)` : 'Offline'}</div>
              <div><strong>Signaling Status:</strong> {signalingStatus}</div>
              <div><strong>Last Activity:</strong> {lastActivityAt ? new Date(lastActivityAt).toLocaleTimeString() : 'None yet'}</div>
              <div><strong>NAT Traversal:</strong> {turnActive ? 'STUN + TURN Relay configured' : 'STUN Direct P2P'}</div>
              {shortCode && <div><strong>Active Code:</strong> <code>{shortCode}</code></div>}
              {viewerSessions.map((v) => (
                <div key={v.peerId}><strong>Viewer {v.peerId.slice(-6)}:</strong> {v.connectionType.toUpperCase()} (ICE: {v.iceState})</div>
              ))}
            </div>

            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <button
                type="button"
                className={styles.btn}
                onClick={() => {
                  void navigator.clipboard.writeText(exportSanitizedDiagnostics())
                  setDiagCopied(true)
                  setTimeout(() => setDiagCopied(false), 2000)
                }}
              >
                {diagCopied ? <Check size={13} color="#10b981" /> : <Copy size={13} />}
                <span>{diagCopied ? 'Diagnostics Copied' : 'Copy Diagnostics'}</span>
              </button>
              <button
                type="button"
                className={styles.btn}
                onClick={() => {
                  const blob = new Blob([exportSanitizedDiagnostics()], { type: 'application/json' })
                  const url = URL.createObjectURL(blob)
                  const a = document.createElement('a')
                  a.href = url
                  a.download = 'portable-cloud-host-diagnostics.json'
                  a.click()
                  setTimeout(() => URL.revokeObjectURL(url), 1000)
                }}
              >
                <Download size={13} />
                <span>Export Diagnostics</span>
              </button>
            </div>

            <div className={styles.infoBox}>
              <ShieldCheck size={13} style={{ display: 'inline', verticalAlign: 'middle', marginRight: 5 }} />
              <strong>Zero-Storage Guarantee:</strong> No file bytes touch Cloudflare. Files transfer peer-to-peer over DTLS/WebRTC with AES-256-GCM encryption and SHA-256 integrity verification.
            </div>
          </div>
        )}
      </div>

      {/* 7. About */}
      <div className={styles.section}>
        <div className={styles.sectionTitle}>About</div>
        <div className={styles.aboutInfo}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px' }}>
            <Laptop size={16} />
            <strong>Portable Cloud NAS Desktop v1.0.0</strong>
          </div>
          <div>
            Encrypted peer-to-peer personal NAS platform powered by Electron, React, TypeScript, WebRTC, Cloudflare Workers &amp; Durable Objects, and @noble/ciphers.
          </div>
        </div>
      </div>
    </div>
  )
}

export default SettingsPage
