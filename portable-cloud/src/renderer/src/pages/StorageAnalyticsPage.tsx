import { useEffect, useState } from 'react'
import StorageReview from './StorageReview'
import { PieChart, CopyCheck, Trash2, Loader2, XCircle, HardDrive, Folder } from 'lucide-react'
import { useDevices } from '../context/useDevices'
import { useNas } from '../context/NasContext'
import { useP2P } from '../p2p/useP2P'
import { formatFileSize } from '../data/FileItem'
import styles from './NasPages.module.css'

interface Snapshot {
  ts: string
  driveId: string
  driveName: string
  usedPercent: number
  totalBytes: number
  usedBytes: number
  freeBytes: number
}

interface DuplicateGroup {
  sha256: string
  size: number
  wastedBytes: number
  files: Array<{ path: string; relativePath: string; name: string; modified: string }>
}

const CAT_COLORS: Record<string, string> = {
  image: '#10b981',
  video: '#3b82f6',
  audio: '#a855f7',
  document: '#f59e0b',
  code: '#06b6d4',
  archive: '#ec4899',
  other: '#64748b'
}

export default function StorageAnalyticsPage(): JSX.Element {
  const { activeDevice, refreshDevices } = useDevices()
  const { storageBreakdown, setOpenedFileModal } = useNas()
  const { pushToast, appendActivity } = useP2P()

  const [snapshots, setSnapshots] = useState<Snapshot[]>([])
  const [dupScanning, setDupScanning] = useState(false)
  const [dupProgress, setDupProgress] = useState<{ pct: number; checkedFiles: number; totalCandidates: number } | null>(null)
  const [dupGroups, setDupGroups] = useState<DuplicateGroup[] | null>(null)
  const [dupScannedFiles, setDupScannedFiles] = useState(0)
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null)

  useEffect(() => {
    void window.nasApi?.loadStorageSnapshots().then((list) => {
      if (Array.isArray(list)) setSnapshots(list)
    })
  }, [])

  useEffect(() => {
    if (!activeDevice || activeDevice.source === 'remote' || !window.nasApi?.recordStorageSnapshot) return
    if (activeDevice.totalBytes === undefined || activeDevice.usedBytes === undefined || activeDevice.freeBytes === undefined) return
    const lastForDrive = snapshots.find((s) => s.driveId === activeDevice.id)
    const now = Date.now()
    if (lastForDrive && now - Date.parse(lastForDrive.ts) < 5 * 60 * 1000) return
    void window.nasApi
      .recordStorageSnapshot({
        driveId: activeDevice.id,
        driveName: activeDevice.name,
        usedPercent: activeDevice.usedPercent || 0,
        totalBytes: activeDevice.totalBytes,
        usedBytes: activeDevice.usedBytes,
        freeBytes: activeDevice.freeBytes
      })
      .then((next) => {
        if (Array.isArray(next)) setSnapshots(next)
      })
      .catch(() => {})
  }, [activeDevice])

  const startDuplicateScan = async (): Promise<void> => {
    if (!activeDevice || activeDevice.source === 'remote' || !window.nasApi?.findDuplicates) return
    setDupScanning(true)
    setDupProgress({ pct: 0, checkedFiles: 0, totalCandidates: 0 })
    const unsub = window.nasApi.onDuplicateProgress((p) => setDupProgress(p))
    try {
      const res = await window.nasApi.findDuplicates(activeDevice.rootPath || activeDevice.id)
      setDupGroups(res.groups)
      setDupScannedFiles(res.totalFilesScanned)
      if (res.cancelled) {
        pushToast('Duplicate scan cancelled.', 'info')
      } else {
        pushToast(`Duplicate scan complete: ${res.groups.length} verified SHA-256 duplicate group(s).`, 'success')
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Duplicate scan failed', 'error')
    } finally {
      unsub?.()
      setDupScanning(false)
      setDupProgress(null)
    }
  }

  const handleDeleteDuplicate = async (fullPath: string): Promise<void> => {
    if (!window.deviceApi.deleteLocal) return
    try {
      await window.deviceApi.deleteLocal([fullPath])
      setConfirmDeletePath(null)
      setDupGroups((prev) =>
        prev
          ? prev
              .map((g) => ({
                ...g,
                files: g.files.filter((f) => f.path !== fullPath)
              }))
              .filter((g) => g.files.length >= 2)
          : null
      )
      appendActivity('storage', `Deleted duplicate copy: ${fullPath.split(/[\\/]/).pop()}`, 'info')
      pushToast('Selected duplicate copy deleted.', 'success')
      void refreshDevices()
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Delete failed', 'error')
    }
  }

  const categories = Object.entries(storageBreakdown.byType).map(([key, val]) => ({
    key,
    bytes: val.bytes,
    count: val.count,
    pct: storageBreakdown.totalBytes > 0 ? Math.round((val.bytes / storageBreakdown.totalBytes) * 1000) / 10 : 0
  }))

  const driveSnapshots = snapshots.filter((s) => !activeDevice || s.driveId === activeDevice.id).slice(0, 10)

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.titleBlock}>
          <h1 className={styles.title}>Storage Analytics</h1>
          <span className={styles.subtitle}>
            Actual indexed storage distribution for {activeDevice?.name || 'selected storage'} ({formatFileSize(String(storageBreakdown.totalBytes))} across {storageBreakdown.totalFiles.toLocaleString()} files)
          </span>
        </div>
        <div className={styles.headerActions}>
          {activeDevice && activeDevice.source !== 'remote' && (
            dupScanning ? (
              <button type="button" className={`${styles.btn} ${styles.btnDanger}`} onClick={() => void window.nasApi?.cancelDuplicates()}>
                <XCircle size={13} /> Cancel Scan
              </button>
            ) : (
              <button type="button" className={`${styles.btn} ${styles.btnPrimary}`} onClick={() => void startDuplicateScan()}>
                <CopyCheck size={13} /> Scan SHA-256 Duplicates
              </button>
            )
          )}
        </div>
      </header>

      <StorageReview duplicateCount={dupGroups?.length ?? null} />
      {/* Proportional Category Bar + Breakdown */}
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <span className={styles.cardTitle}>
            <PieChart size={15} color="var(--accent-blue)" />
            Storage Breakdown by File Category
          </span>
          <span className={styles.statMeta}>{storageBreakdown.totalFolders.toLocaleString()} folders indexed</span>
        </div>

        <div className={styles.barTrack} style={{ height: 14, display: 'flex' }}>
          {categories.map((c) =>
            c.pct > 0 ? (
              <div
                key={c.key}
                title={`${c.key}: ${formatFileSize(String(c.bytes))} (${c.pct}%)`}
                style={{ width: `${c.pct}%`, background: CAT_COLORS[c.key] || '#64748b' }}
              />
            ) : null
          )}
        </div>

        <div className={styles.grid4}>
          {categories.map((c) => (
            <div key={c.key} className={styles.listRow}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12.5, textTransform: 'capitalize' }}>
                <span style={{ width: 9, height: 9, borderRadius: '50%', background: CAT_COLORS[c.key] }} />
                {c.key}
              </span>
              <span style={{ textAlign: 'right', fontSize: 12 }}>
                <strong>{formatFileSize(String(c.bytes))}</strong>
                <div className={styles.statMeta}>{c.count} files ({c.pct}%)</div>
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* Largest Files + Largest Folders */}
      <section className={styles.grid2}>
        <div className={styles.card}>
          <div className={styles.cardHeader}>
            <span className={styles.cardTitle}>Largest Files</span>
          </div>
          {storageBreakdown.largestFiles.length === 0 ? (
            <div className={styles.empty}>No indexed files found.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {storageBreakdown.largestFiles.map((f) => (
                <div key={f.id} className={styles.listRow}>
                  <button
                    type="button"
                    onClick={() => setOpenedFileModal(f.file)}
                    style={{ textAlign: 'left', cursor: 'pointer', minWidth: 0, flex: 1, color: 'var(--text-primary)' }}
                  >
                    <div style={{ fontWeight: 500, fontSize: 12.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {f.name}
                    </div>
                    <div className={styles.statMeta}>{f.relativePath}</div>
                  </button>
                  <strong style={{ fontSize: 12 }}>{formatFileSize(String(f.sizeBytes))}</strong>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className={styles.card}>
          <div className={styles.cardHeader}>
            <span className={styles.cardTitle}>
              <Folder size={14} color="var(--accent-blue)" />
              Largest Folders
            </span>
          </div>
          {storageBreakdown.largestFolders.length === 0 ? (
            <div className={styles.empty}>No subfolders indexed yet.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {storageBreakdown.largestFolders.map((folder) => (
                <div key={folder.relativePath} className={styles.listRow}>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontWeight: 500, fontSize: 12.5 }}>{folder.name}</div>
                    <div className={styles.statMeta}>{folder.relativePath} · {folder.fileCount} items</div>
                  </div>
                  <strong style={{ fontSize: 12 }}>{formatFileSize(String(folder.bytes))}</strong>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Real Storage Usage History Snapshots */}
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <span className={styles.cardTitle}>
            <HardDrive size={14} color="var(--accent-blue)" />
            Observed Usage Snapshots
          </span>
          <span className={styles.statMeta}>
            {driveSnapshots.length > 0
              ? `Collecting since ${new Date(driveSnapshots[driveSnapshots.length - 1].ts).toLocaleDateString()}`
              : 'Snapshots start recording automatically from today'}
          </span>
        </div>
        {driveSnapshots.length === 0 ? (
          <div className={styles.empty}>No historical snapshots yet — Portable Cloud never fabricates past usage data.</div>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Recorded At</th>
                  <th>Drive</th>
                  <th>Used</th>
                  <th>Free</th>
                  <th>Usage %</th>
                </tr>
              </thead>
              <tbody>
                {driveSnapshots.map((s) => (
                  <tr key={`${s.ts}_${s.driveId}`}>
                    <td className={styles.statMeta}>{new Date(s.ts).toLocaleString()}</td>
                    <td>{s.driveName}</td>
                    <td>{formatFileSize(String(s.usedBytes))}</td>
                    <td>{formatFileSize(String(s.freeBytes))}</td>
                    <td><strong>{s.usedPercent}%</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Duplicate Scanner Progress & Review */}
      {(dupScanning || dupGroups !== null) && (
        <section className={styles.card}>
          <div className={styles.cardHeader}>
            <span className={styles.cardTitle}>
              <CopyCheck size={15} color="var(--accent-blue)" />
              SHA-256 Verified Duplicate Review
            </span>
            {dupGroups && (
              <span className={styles.statMeta}>
                Scanned {dupScannedFiles.toLocaleString()} files · {dupGroups.length} duplicate group(s)
              </span>
            )}
          </div>

          {dupScanning && dupProgress && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
                <Loader2 size={14} className="spinning" />
                <span>
                  Hashing size-matching candidates ({dupProgress.checkedFiles} / {dupProgress.totalCandidates || '…'})
                </span>
              </div>
              <div className={styles.barTrack}>
                <div className={styles.barFill} style={{ width: `${Math.round(dupProgress.pct * 100)}%` }} />
              </div>
            </div>
          )}

          {dupGroups && dupGroups.length === 0 && !dupScanning && (
            <div className={styles.empty}>No SHA-256 verified duplicate files found on this drive.</div>
          )}

          {dupGroups &&
            dupGroups.map((group) => (
              <div key={group.sha256} className={styles.listRow} style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                  <span>
                    <strong>SHA-256: {group.sha256.slice(0, 16)}…</strong> · {formatFileSize(String(group.size))} each
                  </span>
                  <span className={`${styles.pill} ${styles.pillAmber}`}>
                    Recoverable: {formatFileSize(String(group.wastedBytes))}
                  </span>
                </div>
                {group.files.map((f, idx) => (
                  <div key={f.path} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 6, borderTop: '1px solid var(--border-primary)', fontSize: 12 }}>
                    <span>
                      {f.relativePath} {idx === 0 && <span className={styles.pill}>Keep Original</span>}
                    </span>
                    {confirmDeletePath === f.path ? (
                      <div style={{ display: 'inline-flex', gap: 6 }}>
                        <button type="button" className={`${styles.btn} ${styles.btnDanger}`} onClick={() => void handleDeleteDuplicate(f.path)}>
                          Confirm Delete
                        </button>
                        <button type="button" className={styles.btn} onClick={() => setConfirmDeletePath(null)}>
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button type="button" className={styles.btn} onClick={() => setConfirmDeletePath(f.path)}>
                        <Trash2 size={12} /> Remove Copy
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ))}
        </section>
      )}
    </div>
  )
}
