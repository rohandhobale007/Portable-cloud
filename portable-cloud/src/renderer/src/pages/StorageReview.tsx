import { useEffect, useMemo, useState } from 'react'
import { useDevices } from '../context/useDevices'
import { useNas } from '../context/NasContext'
import styles from './NasPages.module.css'

export default function StorageReview({ duplicateCount }: { duplicateCount: number | null }): JSX.Element {
  const { activeDevice, offlineDevices, refreshDevices } = useDevices()
  const { indexEntries, indexUpdatedAt, storageBreakdown } = useNas()
  const [jobs, setJobs] = useState<Awaited<ReturnType<NonNullable<typeof window.nasApi>['backupHealth']>> | null>(null)
  const [category, setCategory] = useState('')
  const [extension, setExtension] = useState('')
  const [minimum, setMinimum] = useState('')
  const [before, setBefore] = useState('')
  const [folder, setFolder] = useState('')
  useEffect(() => {
    let active = true
    void window.nasApi?.backupHealth().then(value => { if (active) setJobs(value) }).catch(() => {})
    return () => { active = false }
  }, [activeDevice?.id, indexUpdatedAt])
  const suggestions = useMemo(() => {
    if (!(category || extension || minimum || before || folder)) return []
    const hits: typeof indexEntries = []
    const ext = extension.trim().replace(/^\./, '').toLowerCase()
    const cutoff = before ? new Date(before + 'T00:00:00').getTime() : Infinity
    for (const entry of indexEntries) {
      if (entry.type === 'folder' || (category && entry.type !== category) ||
          (ext && ext !== entry.extension) || entry.sizeBytes < Number(minimum) * 1024 ** 2 ||
          (before && (!entry.modifiedMs || entry.modifiedMs >= cutoff)) ||
          !entry.parentDir.toLowerCase().includes(folder.trim().toLowerCase())) continue
      hits.push(entry)
      if (hits.length >= 40) break
    }
    return hits
  }, [indexEntries, category, extension, minimum, before, folder])
  const findings: string[] = []
  if (activeDevice && activeDevice.usedPercent >= 90) findings.push('Less than 11% free. Review the largest files below.')
  const largest = storageBreakdown.largestFiles[0]
  if (largest?.sizeBytes >= 1024 ** 3) findings.push(`Review ${largest.name} in Largest Files before archiving it.`)
  if (duplicateCount) findings.push(`Review ${duplicateCount} verified duplicate groups below.`)
  for (const drive of offlineDevices) findings.push(`Reconnect ${drive.name} to update its index.`)
  if (indexUpdatedAt && Date.now() - indexUpdatedAt > 600000) findings.push('The index is over ten minutes old. Refresh the drive to check for changes.')
  for (const job of jobs ?? []) {
    if (!job.available) findings.push(`Reconnect the destination for ${job.name}.`)
    if (job.failed) findings.push(`Open Backup Center and review the last run of ${job.name}.`)
  }
  return <>
    <section className={styles.card}>
      <div className={styles.cardHeader}><h2 className={styles.cardTitle}>Storage health</h2>
        <button className={styles.btn} onClick={() => void refreshDevices()}>Refresh drive</button></div>
      {findings.length ? <ul>{findings.map((item, i) => <li key={i}>{item}</li>)}</ul> :
        <p>{activeDevice ? 'No storage issues found in the available checks.' : 'Select a connected drive to check its storage.'}</p>}
      <small>{duplicateCount === null ? 'Duplicate scan pending. ' : ''}{jobs === null ? 'Backup destination status unavailable.' : ''}</small>
    </section>
    <details className={styles.card}>
      <summary>File organization suggestions</summary>
      <p>Choose a rule to review up to 40 matching files by category. Your files stay in their current folders.</p>
      <div className={styles.grid3}>
        <label>File type<select className={styles.select} value={category} onChange={e => setCategory(e.target.value)}><option value="">Any type</option>
          {Object.keys(storageBreakdown.byType).map(type => <option key={type}>{type}</option>)}</select></label>
        <label>Extension<input className={styles.input} value={extension} onChange={e => setExtension(e.target.value)} placeholder="jpg" /></label>
        <label>Minimum size (MiB)<input className={styles.input} type="number" min="0" value={minimum} onChange={e => setMinimum(e.target.value)} /></label>
        <label>Modified before<input className={styles.input} type="date" value={before} onChange={e => setBefore(e.target.value)} /></label>
        <label>Folder contains<input className={styles.input} value={folder} onChange={e => setFolder(e.target.value)} /></label>
      </div>
      {suggestions.map(entry => <div className={styles.listRow} key={entry.id}><span>{entry.relativePath}</span><strong>{entry.type}</strong></div>)}
      {!suggestions.length && (category || extension || minimum || before || folder) && <p>No indexed files match this rule.</p>}
    </details>
  </>
}
