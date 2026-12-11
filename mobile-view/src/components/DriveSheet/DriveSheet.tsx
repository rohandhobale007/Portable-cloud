import type { ReactElement } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { HardDrive, Usb, CircuitBoard, Check, LogOut, X } from 'lucide-react'
import { RemoteDevice } from '../../data/Device'
import { useDevices } from '../../context/DeviceContext'
import { useP2P } from '../../context/P2PContext'
import styles from './DriveSheet.module.css'

interface DriveSheetProps {
  isOpen: boolean
  onClose: () => void
}

function getDriveIcon(type: RemoteDevice['type']): ReactElement {
  switch (type) {
    case 'usb':
      return <Usb size={18} />
    case 'ssd':
      return <CircuitBoard size={18} />
    default:
      return <HardDrive size={18} />
  }
}

function DriveSheet({ isOpen, onClose }: DriveSheetProps): ReactElement {
  const { devices, activeDevice, setActiveDevice } = useDevices()
  const { roomCode, statusText, leaveRoom } = useP2P()

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          className={styles.backdrop}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
        >
          <motion.div
            className={styles.sheet}
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', damping: 28, stiffness: 320 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className={styles.handle} />
            <div className={styles.header}>
              <div>
                <h2 className={styles.title}>Online Drives</h2>
                <p className={styles.subtitle}>{statusText}</p>
              </div>
              <button type="button" className={styles.closeBtn} onClick={onClose} aria-label="Close">
                <X size={18} />
              </button>
            </div>

            <div className={styles.list}>
              {devices.map((device) => {
                const isSelected = activeDevice?.id === device.id
                return (
                  <button
                    key={device.id}
                    type="button"
                    className={`${styles.driveItem} ${isSelected ? styles.driveItemActive : ''}`}
                    onClick={() => {
                      setActiveDevice(device)
                      onClose()
                    }}
                  >
                    <div className={styles.driveIcon}>{getDriveIcon(device.type)}</div>
                    <div className={styles.driveInfo}>
                      <div className={styles.driveName}>{device.name}</div>
                      <div className={styles.driveMeta}>
                        {device.used} used of {device.capacity} ({device.usedPercent}%)
                      </div>
                    </div>
                    {isSelected && <Check size={16} color="var(--accent-blue)" />}
                  </button>
                )
              })}
              {devices.length === 0 && (
                <div className={styles.empty}>Waiting for host to advertise drives…</div>
              )}
            </div>

            {roomCode && (
              <div className={styles.codeRow}>
                <span>Session Code</span>
                <code>{roomCode.length > 26 ? `${roomCode.slice(0, 26)}…` : roomCode}</code>
              </div>
            )}

            <button
              type="button"
              className={styles.disconnectBtn}
              onClick={() => {
                leaveRoom()
                onClose()
              }}
            >
              <LogOut size={15} />
              <span>Disconnect from Drive</span>
            </button>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export default DriveSheet
