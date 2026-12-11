import { Usb, HardDrive, CircuitBoard, Folder, RefreshCw, Plus, Trash2, CheckCircle2, Globe } from 'lucide-react'
import { useDevices } from '../context/useDevices'
import { Device } from '../data/Device'
import styles from './NasPages.module.css'

function getIcon(device: Device): JSX.Element {
  if (device.source === 'remote') return <Globe size={17} color="var(--accent-blue)" />
  if (device.customFolder) return <Folder size={17} color="var(--accent-blue)" />
  if (device.type === 'usb') return <Usb size={17} color="var(--accent-blue)" />
  if (device.type === 'ssd') return <CircuitBoard size={17} color="var(--accent-blue)" />
  return <HardDrive size={17} color="var(--accent-blue)" />
}

export default function DrivesPage(): JSX.Element {
  const {
    devices,
    activeDevice,
    setActiveDevice,
    refreshDevices,
    addStorageFolder,
    removeStorageFolder,
    isScanning
  } = useDevices()

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.titleBlock}>
          <h1 className={styles.title}>Storage & Drives ({devices.length})</h1>
          <span className={styles.subtitle}>
            Connected external drives and explicit shared folders with volume serial validation
          </span>
        </div>
        <div className={styles.headerActions}>
          <button type="button" className={styles.btn} onClick={() => void addStorageFolder()}>
            <Plus size={13} /> Add Shared Folder
          </button>
          <button type="button" className={`${styles.btn} ${styles.btnPrimary}`} onClick={() => void refreshDevices()} disabled={isScanning}>
            <RefreshCw size={13} /> {isScanning ? 'Scanning…' : 'Rescan Drives'}
          </button>
        </div>
      </header>

      {devices.length === 0 ? (
        <section className={styles.card}>
          <div className={styles.empty}>Plug in a USB drive or add a local folder to begin.</div>
        </section>
      ) : (
        <section className={styles.grid2}>
          {devices.map((drive) => {
            const isActive = activeDevice?.id === drive.id
            return (
              <div
                key={drive.id}
                className={styles.card}
                style={isActive ? { borderColor: 'var(--accent-blue)' } : undefined}
              >
                <div className={styles.cardHeader}>
                  <span className={styles.cardTitle}>
                    {getIcon(drive)}
                    <span>{drive.name}</span>
                  </span>
                  <span className={`${styles.pill} ${drive.status === 'online' ? styles.pillGreen : styles.pillRed}`}>
                    {drive.status === 'online' ? drive.health || 'Mounted' : 'Offline'}
                  </span>
                </div>

                <div className={styles.barTrack}>
                  <div className={styles.barFill} style={{ width: `${Math.min(100, drive.usedPercent || 0)}%` }} />
                </div>

                <div className={styles.grid2} style={{ gap: 8 }}>
                  <div className={styles.listRow}>
                    <span className={styles.statMeta}>Capacity</span>
                    <strong>{drive.capacity}</strong>
                  </div>
                  <div className={styles.listRow}>
                    <span className={styles.statMeta}>Used / Free</span>
                    <strong>{drive.used} / {drive.freeCapacity || '--'}</strong>
                  </div>
                  <div className={styles.listRow}>
                    <span className={styles.statMeta}>Filesystem</span>
                    <strong>{drive.filesystem || (drive.customFolder ? 'Folder Mount' : 'Unknown')}</strong>
                  </div>
                  <div className={styles.listRow}>
                    <span className={styles.statMeta}>Volume Serial</span>
                    <strong>{drive.serial || (drive.source === 'remote' ? 'Remote' : 'Local Path')}</strong>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between', alignItems: 'center' }}>
                  <button
                    type="button"
                    className={`${styles.btn} ${isActive ? styles.btnPrimary : ''}`}
                    disabled={drive.status !== 'online'}
                    onClick={() => setActiveDevice(drive)}
                  >
                    {isActive && <CheckCircle2 size={12} />}
                    <span>{isActive ? 'Selected Drive' : 'Select Drive'}</span>
                  </button>

                  {drive.customFolder && drive.rootPath && (
                    <button
                      type="button"
                      className={`${styles.btn} ${styles.btnDanger}`}
                      onClick={() => void removeStorageFolder(drive.rootPath!)}
                    >
                      <Trash2 size={12} /> Remove
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </section>
      )}
    </div>
  )
}
