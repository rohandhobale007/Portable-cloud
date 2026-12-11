import { useState, useRef, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { ChevronDown, Usb, HardDrive, CircuitBoard, Globe, Radio, Copy, Check, LogOut, ArrowRight, Loader2, HardDriveUpload } from 'lucide-react'
import { useDevices } from '../../context/useDevices'
import { useP2P } from '../../p2p/useP2P'
import { Device } from '../../data/Device'
import styles from './DeviceDropdown.module.css'

function getDeviceIcon(device: Device): JSX.Element {
  if (device.source === 'remote') {
    return <Globe size={15} />
  }
  switch (device.type) {
    case 'usb':
      return <Usb size={14} />
    case 'ssd':
      return <CircuitBoard size={14} />
    case 'hdd':
      return <HardDrive size={14} />
  }
}

function DeviceDropdown(): JSX.Element {
  const [isOpen, setIsOpen] = useState(false)
  const [inputCode, setInputCode] = useState('')
  const [selectedDriveToShare, setSelectedDriveToShare] = useState<string>('')
  const [copied, setCopied] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const dropdownRef = useRef<HTMLDivElement>(null)

  const {
    onlineDevices,
    activeDevice,
    setActiveDevice,
    hasOnlineDevices,
    isScanning,
    scanError
  } = useDevices()

  const {
    isOnline,
    role,
    roomCode,
    hostedDriveId,
    connectedPeers,
    statusText,
    goOnline,
    goOffline,
    joinRoom,
    leaveRoom
  } = useP2P()

  const localOnlineDevices = onlineDevices.filter((d) => d.source !== 'remote')
  const remoteOnlineDevices = onlineDevices.filter((d) => d.source === 'remote')

  // Auto-sync selected drive to share with active device or first local drive
  useEffect(() => {
    if (localOnlineDevices.length > 0) {
      if (!selectedDriveToShare || !localOnlineDevices.some((d) => d.id === selectedDriveToShare)) {
        const preferred = activeDevice && activeDevice.source !== 'remote' ? activeDevice.id : localOnlineDevices[0].id
        setSelectedDriveToShare(preferred)
      }
    }
  }, [localOnlineDevices, activeDevice, selectedDriveToShare])

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent): void => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  const handleDeviceClick = (device: Device): void => {
    if (device.status === 'online') {
      setActiveDevice(device)
    }
    setIsOpen(false)
  }

  const handleCopyCode = (): void => {
    if (!roomCode) return
    navigator.clipboard.writeText(roomCode)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const handleGoOnline = async (): Promise<void> => {
    setIsSubmitting(true)
    setErrorMessage(null)
    try {
      const driveId = selectedDriveToShare || localOnlineDevices[0]?.id
      await goOnline(driveId)
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to start online room')
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleJoin = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!inputCode.trim()) return

    setIsSubmitting(true)
    setErrorMessage(null)
    try {
      await joinRoom(inputCode.trim())
      setInputCode('')
    } catch (err: any) {
      setErrorMessage(err?.message || 'Invalid code or connection failed')
    } finally {
      setIsSubmitting(false)
    }
  }

  const hostedDrive = localOnlineDevices.find((d) => d.id === hostedDriveId)
  const driveChosenToShare = localOnlineDevices.find((d) => d.id === selectedDriveToShare) || localOnlineDevices[0]

  return (
    <div className={styles.dropdownWrapper} ref={dropdownRef}>
      <button className={styles.trigger} onClick={() => setIsOpen(!isOpen)}>
        <span
          className={`${styles.statusDot} ${
            isOnline ? styles.p2pActive : hasOnlineDevices ? styles.online : styles.offline
          }`}
        />
        <span>
          {isScanning && !hasOnlineDevices
            ? 'Scanning ports…'
            : activeDevice
            ? `${activeDevice.name}${activeDevice.source === 'remote' ? ' 🌐' : ''}`
            : 'No Storage Drives'}
        </span>
        <ChevronDown
          size={12}
          className={`${styles.chevron} ${isOpen ? styles.chevronOpen : ''}`}
        />
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            className={styles.dropdown}
            initial={{ opacity: 0, y: -8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.96 }}
            transition={{ duration: 0.15, ease: 'easeOut' }}
          >
            {/* 1. Removable / External Storage Drives Section */}
            {localOnlineDevices.length > 0 && (
              <div className={styles.section}>
                <div className={styles.sectionLabel}>
                  <span>External Storage Drives ({localOnlineDevices.length})</span>
                </div>
                {localOnlineDevices.map((device) => (
                  <button
                    key={device.id}
                    className={`${styles.deviceItem} ${activeDevice?.id === device.id ? styles.deviceActive : ''}`}
                    onClick={() => handleDeviceClick(device)}
                  >
                    <div className={styles.deviceIcon}>{getDeviceIcon(device)}</div>
                    <div className={styles.deviceInfo}>
                      <div className={styles.deviceNameRow}>
                        <div className={styles.deviceName}>{device.name}</div>
                        {role === 'host' && hostedDriveId === device.id && (
                          <span className={styles.remoteBadge} style={{ background: 'rgba(76, 175, 80, 0.15)', color: '#4caf50' }}>
                            Online
                          </span>
                        )}
                      </div>
                      <div className={styles.deviceMeta}>
                        {device.used} / {device.capacity}
                      </div>
                    </div>
                    <span className={`${styles.statusDot} ${styles.online}`} />
                  </button>
                ))}
              </div>
            )}

            {/* 2. Remote Online Drives Section */}
            {remoteOnlineDevices.length > 0 && (
              <div className={styles.section}>
                <div className={styles.sectionLabel}>
                  <span>Remote Online Drives ({remoteOnlineDevices.length})</span>
                  <span className={styles.remoteBadge}>P2P</span>
                </div>
                {remoteOnlineDevices.map((device) => (
                  <button
                    key={device.id}
                    className={`${styles.deviceItem} ${activeDevice?.id === device.id ? styles.deviceActive : ''}`}
                    onClick={() => handleDeviceClick(device)}
                  >
                    <div className={`${styles.deviceIcon} ${styles.deviceIconRemote}`}>
                      {getDeviceIcon(device)}
                    </div>
                    <div className={styles.deviceInfo}>
                      <div className={styles.deviceNameRow}>
                        <div className={styles.deviceName}>{device.name}</div>
                        <span className={styles.remoteBadge}>Remote</span>
                      </div>
                      <div className={styles.deviceMeta}>
                        {device.used ? `${device.used} / ${device.capacity}` : 'Connected via WebRTC'}
                      </div>
                    </div>
                    <span className={`${styles.statusDot} ${styles.p2pActive}`} />
                  </button>
                ))}
              </div>
            )}

            {onlineDevices.length === 0 && (
              <div className={styles.noDevices}>
                {isScanning
                  ? 'Scanning connected ports…'
                  : scanError
                  ? `Storage scan failed: ${scanError}`
                  : 'No external storage drives detected'}
              </div>
            )}

            {/* 3. P2P / Online Room Controls */}
            <div className={styles.p2pSection}>
              {role === 'host' ? (
                <div className={styles.p2pActiveBox}>
                  <div className={styles.p2pCodeRow}>
                    <span className={styles.p2pCodeLabel}>Room Code:</span>
                    <span className={styles.p2pCodeValue} title={roomCode || ''}>
                      {roomCode}
                    </span>
                    <button
                      className={styles.p2pBtn}
                      onClick={handleCopyCode}
                      title="Copy room code"
                    >
                      {copied ? <Check size={11} color="#4caf50" /> : <Copy size={11} />}
                      {copied ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <div className={styles.p2pStatusSub}>
                    Sharing drive: <strong>{hostedDrive?.name || 'Selected Drive'}</strong>
                  </div>
                  <div className={styles.p2pStatusSub} style={{ marginTop: '2px' }}>
                    {connectedPeers > 0
                      ? `${connectedPeers} viewer(s) connected`
                      : 'Waiting for viewers to enter this code'}
                  </div>
                  <div className={styles.p2pActions}>
                    <button
                      className={`${styles.p2pBtn} ${styles.p2pBtnDanger}`}
                      onClick={goOffline}
                    >
                      <LogOut size={11} /> Stop Sharing
                    </button>
                  </div>
                </div>
              ) : role === 'viewer' ? (
                <div className={styles.p2pActiveBox}>
                  <div className={styles.p2pCodeRow}>
                    <span className={styles.p2pCodeLabel}>Connected Code:</span>
                    <span className={styles.p2pCodeValue} title={roomCode || ''}>
                      {roomCode}
                    </span>
                  </div>
                  <div className={styles.p2pStatusSub}>{statusText}</div>
                  <div className={styles.p2pActions}>
                    <button
                      className={`${styles.p2pBtn} ${styles.p2pBtnDanger}`}
                      onClick={leaveRoom}
                    >
                      <LogOut size={11} /> Disconnect
                    </button>
                  </div>
                </div>
              ) : (
                <div>
                  <div className={styles.p2pTitle}>
                    <Radio size={13} color="#3b82f6" />
                    <span>Make Drive Online or Join</span>
                  </div>

                  {/* Drive selection to make online */}
                  {localOnlineDevices.length > 0 ? (
                    <div>
                      <div className={styles.p2pDriveSelectRow}>
                        <span className={styles.p2pSelectLabel}>Drive:</span>
                        <select
                          className={styles.p2pDriveSelect}
                          value={selectedDriveToShare}
                          onChange={(e) => setSelectedDriveToShare(e.target.value)}
                        >
                          {localOnlineDevices.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.name} ({d.capacity})
                            </option>
                          ))}
                        </select>
                      </div>
                      <button
                        type="button"
                        className={`${styles.p2pBtn} ${styles.p2pBtnPrimary}`}
                        onClick={handleGoOnline}
                        disabled={isSubmitting}
                        style={{ width: '100%', marginBottom: '10px' }}
                      >
                        <HardDriveUpload size={13} />
                        Make {driveChosenToShare ? `"${driveChosenToShare.name}"` : 'Drive'} Online
                      </button>
                    </div>
                  ) : (
                    <div style={{ fontSize: '11px', color: 'var(--text-tertiary)', marginBottom: '8px' }}>
                      Plug in a USB drive to share it online, or connect to an online drive below:
                    </div>
                  )}

                  {/* Enter room code input */}
                  <form onSubmit={handleJoin} className={styles.p2pInputRow}>
                    <input
                      type="text"
                      className={styles.p2pInput}
                      placeholder="Paste room code (PORT-...)"
                      value={inputCode}
                      onChange={(e) => setInputCode(e.target.value)}
                      disabled={isSubmitting}
                    />
                    <button
                      type="submit"
                      className={`${styles.p2pBtn} ${styles.p2pBtnPrimary}`}
                      disabled={isSubmitting || !inputCode.trim()}
                      title="Connect to remote drive"
                    >
                      {isSubmitting ? (
                        <Loader2 size={12} className="spinning" />
                      ) : (
                        <ArrowRight size={12} />
                      )}
                    </button>
                  </form>
                </div>
              )}

              {errorMessage && <div className={styles.p2pError}>{errorMessage}</div>}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

export default DeviceDropdown
