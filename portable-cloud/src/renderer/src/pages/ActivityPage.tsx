import { useMemo, useState } from 'react'
import { Activity, Search, Trash2 } from 'lucide-react'
import { useP2P } from '../p2p/useP2P'
import type { ActivityLogItem } from '../p2p/P2PContext'
import styles from './NasPages.module.css'

type DateFilter = 'all' | 'today' | '7d'
type KindFilter = 'all' | ActivityLogItem['kind']

export default function ActivityPage(): JSX.Element {
  const { activityLog, clearActivityLog } = useP2P()
  const [query, setQuery] = useState('')
  const [dateFilter, setDateFilter] = useState<DateFilter>('all')
  const [kindFilter, setKindFilter] = useState<KindFilter>('all')
  const [confirmClear, setConfirmClear] = useState(false)

  const filtered = useMemo(() => {
    const now = Date.now()
    const todayStart = new Date().setHours(0, 0, 0, 0)
    const weekAgo = now - 7 * 24 * 60 * 60 * 1000
    const q = query.trim().toLowerCase()

    return activityLog.filter((item) => {
      if (kindFilter !== 'all' && item.kind !== kindFilter) return false
      if (dateFilter === 'today' && item.ts < todayStart) return false
      if (dateFilter === '7d' && item.ts < weekAgo) return false
      if (q && !item.message.toLowerCase().includes(q) && !item.kind.includes(q)) return false
      return true
    })
  }, [activityLog, dateFilter, kindFilter, query])

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.titleBlock}>
          <h1 className={styles.title}>Activity Center ({filtered.length})</h1>
          <span className={styles.subtitle}>
            Centralized timeline of session, viewer, transfer, drive, and backup events
          </span>
        </div>
        <div className={styles.headerActions}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Search size={13} color="var(--text-tertiary)" />
            <input
              type="text"
              className={styles.input}
              placeholder="Search events…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <select className={styles.select} value={kindFilter} onChange={(e) => setKindFilter(e.target.value as KindFilter)}>
            <option value="all">All Categories</option>
            <option value="session">Sessions</option>
            <option value="peer">Connected Devices</option>
            <option value="transfer">Transfers</option>
            <option value="storage">Storage &amp; Backups</option>
          </select>
          <select className={styles.select} value={dateFilter} onChange={(e) => setDateFilter(e.target.value as DateFilter)}>
            <option value="all">All Dates</option>
            <option value="today">Today</option>
            <option value="7d">Last 7 Days</option>
          </select>
          {activityLog.length > 0 && (
            confirmClear ? (
              <div style={{ display: 'inline-flex', gap: 6 }}>
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnDanger}`}
                  onClick={() => {
                    clearActivityLog()
                    setConfirmClear(false)
                  }}
                >
                  Confirm Clear
                </button>
                <button type="button" className={styles.btn} onClick={() => setConfirmClear(false)}>
                  Cancel
                </button>
              </div>
            ) : (
              <button type="button" className={styles.btn} onClick={() => setConfirmClear(true)}>
                <Trash2 size={13} /> Clear History
              </button>
            )
          )}
        </div>
      </header>

      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <span className={styles.cardTitle}>
            <Activity size={15} color="var(--accent-blue)" />
            Event Stream
          </span>
        </div>
        {filtered.length === 0 ? (
          <div className={styles.empty}>No matching events found.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {filtered.map((item) => (
              <div key={item.id} className={styles.listRow}>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                  <span
                    className={`${styles.pill} ${
                      item.level === 'success'
                        ? styles.pillGreen
                        : item.level === 'warning'
                        ? styles.pillAmber
                        : item.level === 'error'
                        ? styles.pillRed
                        : styles.pillBlue
                    }`}
                    style={{ textTransform: 'uppercase' }}
                  >
                    {item.kind}
                  </span>
                  <span style={{ fontSize: 12.5 }}>{item.message}</span>
                </div>
                <span className={styles.statMeta}>{new Date(item.ts).toLocaleString()}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
