import { useState, type ReactElement } from 'react'
import { Radio, Check, Moon, Globe, LogOut, ChevronDown, ChevronUp, Trash2, Copy, Download, RefreshCw } from 'lucide-react'
import { useTheme } from '../context/ThemeContext'
import { useP2P } from '../context/P2PContext'
import { useDevices } from '../context/DeviceContext'
import { formatFileSize } from '../data/FileItem'
import {
  DEFAULT_CLOUDFLARE_SIGNALING_URL,
  DEFAULT_MOBILE_MEMORY_LIMIT_MB,
  MAX_MOBILE_MEMORY_LIMIT_MB,
  MIN_MOBILE_MEMORY_LIMIT_MB,
  getMobileMemoryLimitMb,
  normalizeSignalingUrl,
  setMobileMemoryLimitMb
} from '../p2p/config'
import { supportsSaveFilePicker } from '../p2p/disk-sink'
import styles from './SettingsPage.module.css'

function SettingsPage(): ReactElement {
  const { theme, toggleTheme } = useTheme()
  const {
    signalingUrl,
    setSignalingUrl,
    configValidation,
    isConnected,
    connectionStage,
    connectionType,
    iceState,
    iceGatheringState,
    localCandidateType,
    remoteCandidateType,
    transportProtocol,
    rttMs,
    connectDurationMs,
    failureCount,
    dataChannelState,
    recoveryAttempt,
    lastTransferSpeedBps,
    lastActivityAt,
    turnActive,
    statusText,
    roomCode,
    transferHistory,
    clearTransferHistory,
    reconnectNow,
    exportSanitizedDiagnostics,
    leaveRoom
  } = useP2P()
  const { devices } = useDevices()

  const [inputUrl, setInputUrl] = useState(signalingUrl)
  const [savedSuccess, setSavedSuccess] = useState(false)
  const [diagCopied, setDiagCopied] = useState(false)
  const [memoryLimitInput, setMemoryLimitInput] = useState(() => String(getMobileMemoryLimitMb()))
  const [limitSaved, setLimitSaved] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(!configValidation.valid)

  const hasPickerStreaming = supportsSaveFilePicker()
  const hasOpfsStreaming =
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    typeof navigator.storage?.getDirectory === 'function'

  const handleSave = (e: React.FormEvent): void => {
    e.preventDefault()
    if (!inputUrl.trim()) return
    const normalized = normalizeSignalingUrl(inputUrl) || DEFAULT_CLOUDFLARE_SIGNALING_URL
    setSignalingUrl(normalized)
    setInputUrl(normalized)
    setSavedSuccess(true)
    window.setTimeout(() => setSavedSuccess(false), 3000)
  }

  const handleReset = (): void => {
    setInputUrl(DEFAULT_CLOUDFLARE_SIGNALING_URL)
    setSignalingUrl(DEFAULT_CLOUDFLARE_SIGNALING_URL)
    setSavedSuccess(true)
    window.setTimeout(() => setSavedSuccess(false), 3000)
  }

  const handleSaveLimit = (e: React.FormEvent): void => {
    e.preventDefault()
    const parsed = Number(memoryLimitInput)
    const applied = setMobileMemoryLimitMb(
      Number.isFinite(parsed) ? parsed : DEFAULT_MOBILE_MEMORY_LIMIT_MB
    )
    setMemoryLimitInput(String(applied))
    setLimitSaved(true)
    window.setTimeout(() => setLimitSaved(false), 3000)
  }

  return (
    <div className={styles.settings}>
      <h1 className={styles.title}>Settings</h1>

      {/* 1. Connection & Drives */}
      <section className={styles.section}>
        <div className={styles.sectionTitle}>Connection & Remote Drives</div>
        <div className={styles.card}>
          <div className={styles.statusRow}>
            <span>Status</span>
            <strong>{statusText}</strong>
          </div>
          {isConnected && (
            <div className={styles.statusRow}>
              <span>Connection Path</span>
              <strong>
                {connectionType === 'relayed'
                  ? 'TURN Relayed'
                  : connectionType === 'direct'
                  ? 'Direct P2P'
                  : 'Negotiating'}
              </strong>
            </div>
          )}
          {roomCode && (
            <div className={styles.statusRow}>
              <span>Sharing Code</span>
              <code className={styles.codePreview}>
                {roomCode.length > 22 ? `${roomCode.slice(0, 22)}…` : roomCode}
              </code>
            </div>
          )}

          {devices.length > 0 && (
            <div className={styles.driveList}>
              {devices.map((d) => (
                <div key={d.id} className={styles.driveRow}>
                  <Globe size={15} color="var(--accent-blue)" />
                  <div className={styles.driveMeta}>
                    <div className={styles.driveName}>{d.name}</div>
                    <div className={styles.driveSub}>
                      {d.used} / {d.capacity} ({d.usedPercent}%)
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {isConnected && (
            <button type="button" className={styles.disconnectBtn} onClick={leaveRoom}>
              <LogOut size={15} />
              <span>Disconnect</span>
            </button>
          )}
        </div>
      </section>

      {/* 2. Transfer History */}
      {transferHistory.length > 0 && (
        <section className={styles.section}>
          <div className={styles.sectionHeaderRow}>
            <div className={styles.sectionTitle} style={{ marginBottom: 0 }}>
              Recent Downloads ({transferHistory.length})
            </div>
            <button type="button" className={styles.clearHistBtn} onClick={clearTransferHistory}>
              <Trash2 size={13} /> Clear
            </button>
          </div>
          <div className={styles.card}>
            {transferHistory.map((item) => (
              <div key={item.id} className={styles.historyRow}>
                <div style={{ minWidth: 0 }}>
                  <div className={styles.driveName}>{item.name}</div>
                  <div className={styles.driveSub}>
                    {formatFileSize(String(item.size))} · {new Date(item.ts).toLocaleTimeString()}
                    {item.error ? ` · ${item.error}` : ''}
                  </div>
                </div>
                <span
                  className={`${styles.histStatus} ${
                    item.status === 'completed' ? styles.histOk : styles.histFail
                  }`}
                >
                  {item.status}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 3. Appearance */}
      <section className={styles.section}>
        <div className={styles.sectionTitle}>Appearance</div>
        <button type="button" className={styles.toggleRow} onClick={toggleTheme}>
          <div className={styles.toggleLeft}>
            <Moon size={16} />
            <div>
              <div className={styles.rowLabel}>Dark Mode</div>
              <div className={styles.rowSub}>Monochromatic light or dark theme</div>
            </div>
          </div>
          <span className={`${styles.switch} ${theme === 'dark' ? styles.switchOn : ''}`}>
            <span className={styles.switchKnob} />
          </span>
        </button>
      </section>

      {/* 4. Downloads & Storage API */}
      <section className={styles.section}>
        <div className={styles.sectionTitle}>Downloads & Browser Storage</div>
        <div className={styles.card}>
          <div className={styles.infoBox} style={{ marginTop: 0 }}>
            <strong>Large-File Streaming:</strong>{' '}
            {hasPickerStreaming
              ? 'Direct disk streaming (File System Access API) is supported in this browser.'
              : hasOpfsStreaming
              ? 'Disk-backed OPFS staging is available (bounded by browser storage quota). Note: iOS Safari may limit background tabs and very large OPFS allocations.'
              : 'Direct disk streaming is unavailable in this browser or non-HTTPS context. Downloads fall back to bounded in-memory Blobs.'}
          </div>

          <form onSubmit={handleSaveLimit} className={styles.form} style={{ marginTop: 10 }}>
            <label htmlFor="mobile-memory-limit" className={styles.description} style={{ marginBottom: 4 }}>
              In-memory preview & fallback download limit ({MIN_MOBILE_MEMORY_LIMIT_MB}–{MAX_MOBILE_MEMORY_LIMIT_MB} MB):
            </label>
            <div className={styles.formActions}>
              <input
                id="mobile-memory-limit"
                type="number"
                min={MIN_MOBILE_MEMORY_LIMIT_MB}
                max={MAX_MOBILE_MEMORY_LIMIT_MB}
                className={styles.urlInput}
                value={memoryLimitInput}
                onChange={(e) => setMemoryLimitInput(e.target.value)}
                style={{ maxWidth: 120 }}
              />
              <button type="submit" className={`${styles.btn} ${styles.btnPrimary}`}>
                Save Limit
              </button>
            </div>
            {limitSaved && (
              <div className={styles.savedNotice}>
                <Check size={14} />
                <span>Limit updated to {memoryLimitInput} MB</span>
              </div>
            )}
          </form>
        </div>
      </section>

      {/* 5. Collapsible Advanced Network & Diagnostics */}
      <section className={styles.section}>
        <button
          type="button"
          className={styles.advancedToggle}
          onClick={() => setShowAdvanced((s) => !s)}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <Radio size={15} color="var(--accent-blue)" />
            <span>Advanced Network & Diagnostics</span>
          </span>
          {showAdvanced ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>

        {showAdvanced && (
          <div className={styles.card} style={{ marginTop: 10 }}>
            <p className={styles.description}>
              Automatic configuration handles signaling in both local development and production. Only override this if self-hosting your own Cloudflare Worker.
            </p>

            <form onSubmit={handleSave} className={styles.form}>
              <input
                type="text"
                className={styles.urlInput}
                value={inputUrl}
                onChange={(e) => setInputUrl(e.target.value)}
                placeholder="https://portable-cloud-signal.workers.dev"
              />
              <div className={styles.formActions}>
                <button type="submit" className={`${styles.btn} ${styles.btnPrimary}`}>
                  Save URL
                </button>
                <button type="button" className={styles.btn} onClick={handleReset}>
                  Reset Default
                </button>
              </div>
            </form>

            {savedSuccess && (
              <div className={styles.savedNotice}>
                <Check size={14} />
                <span>Signaling URL saved</span>
              </div>
            )}

            <div className={styles.infoBox}>
              <div>
                <strong>Endpoint Check:</strong>{' '}
                {configValidation.valid ? 'OK' : configValidation.warning}
              </div>
              <div>
                <strong>Connection Stage:</strong> {connectionStage.replace(/_/g, ' ')}
              </div>
              <div>
                <strong>ICE / Gather / DataChannel:</strong> {iceState} / {iceGatheringState} / {dataChannelState}
              </div>
              {(localCandidateType || remoteCandidateType) && (
                <div>
                  <strong>Selected Candidate Pair:</strong> {localCandidateType || '?'} ↔ {remoteCandidateType || '?'}
                  {transportProtocol ? ` (${transportProtocol.toUpperCase()})` : ''}
                  {typeof rttMs === 'number' ? ` · RTT ${rttMs} ms` : ''}
                  {typeof connectDurationMs === 'number' ? ` · Setup ${connectDurationMs} ms` : ''}
                </div>
              )}
              {failureCount > 0 && (
                <div>
                  <strong>Connection Failures:</strong> {failureCount}
                </div>
              )}
              {recoveryAttempt > 0 && (
                <div>
                  <strong>Recovery Attempts:</strong> {recoveryAttempt}
                </div>
              )}
              {lastTransferSpeedBps > 0 && (
                <div>
                  <strong>Last Transfer Speed:</strong>{' '}
                  {lastTransferSpeedBps < 1024 * 1024
                    ? `${(lastTransferSpeedBps / 1024).toFixed(0)} KB/s`
                    : `${(lastTransferSpeedBps / (1024 * 1024)).toFixed(1)} MB/s`}
                </div>
              )}
              <div>
                <strong>Last Activity:</strong>{' '}
                {lastActivityAt ? new Date(lastActivityAt).toLocaleTimeString() : 'None yet'}
              </div>
              <div>
                <strong>ICE Relay:</strong>{' '}
                {turnActive ? 'STUN + TURN Relay available' : 'STUN Direct P2P only'}
              </div>
              <div>
                <strong>Mode:</strong> End-to-end encrypted read-only viewer (AES-256-GCM + SHA-256 verified downloads).
              </div>
            </div>

            <div className={styles.formActions} style={{ marginTop: 10 }}>
              <button
                type="button"
                className={styles.btn}
                onClick={() => {
                  void navigator.clipboard.writeText(exportSanitizedDiagnostics())
                  setDiagCopied(true)
                  window.setTimeout(() => setDiagCopied(false), 2000)
                }}
              >
                {diagCopied ? <Check size={14} /> : <Copy size={14} />}
                <span>{diagCopied ? 'Copied' : 'Copy Diagnostics'}</span>
              </button>
              <button
                type="button"
                className={styles.btn}
                onClick={() => {
                  const blob = new Blob([exportSanitizedDiagnostics()], { type: 'application/json' })
                  const url = URL.createObjectURL(blob)
                  const a = document.createElement('a')
                  a.href = url
                  a.download = 'portable-cloud-viewer-diagnostics.json'
                  a.click()
                  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
                }}
              >
                <Download size={14} />
                <span>Export JSON</span>
              </button>
              {roomCode && (
                <button
                  type="button"
                  className={styles.btn}
                  onClick={() => void reconnectNow()}
                >
                  <RefreshCw size={14} />
                  <span>Reconnect</span>
                </button>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  )
}

export default SettingsPage
