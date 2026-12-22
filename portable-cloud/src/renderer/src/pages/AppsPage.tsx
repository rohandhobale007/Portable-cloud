import { useEffect, useState } from 'react'
import { Blocks, CheckCircle2, AlertTriangle, ArrowUpRight } from 'lucide-react'
import ToggleSwitch from '../components/ToggleSwitch/ToggleSwitch'
import { useNas, NasAppIntegration } from '../context/NasContext'
import { useP2P } from '../p2p/useP2P'
import type { Page } from '../components/Layout/Sidebar'
import styles from './NasPages.module.css'

interface AppsPageProps {
  onNavigate: (page: Page) => void
}

const ROUTE_FOR_APP: Record<NasAppIntegration['id'], Page> = {
  'media-library': 'photos',
  'thumbnail-service': 'videos',
  'search-indexer': 'analytics',
  'backup-engine': 'dashboard',
  'system-monitor': 'dashboard',
  'p2p-relay': 'sharing'
}

export default function AppsPage({ onNavigate }: AppsPageProps): JSX.Element {
  const { integrations, toggleIntegration, indexEntries } = useNas()
  const { signalingStatus, turnActive } = useP2P()
  const [ffprobeOk, setFfprobeOk] = useState<boolean | null>(null)

  useEffect(() => {
    void window.nasApi?.getSystemMetrics().then((m) => {
      if (m) setFfprobeOk(m.ffprobeAvailable)
    })
  }, [])

  const getHealth = (app: NasAppIntegration): { ok: boolean; text: string } => {
    if (!app.enabled && (app.id === 'search-indexer' || app.id === 'thumbnail-service')) return { ok: false, text: 'Disabled' }
    switch (app.id) {
      case 'thumbnail-service':
        if (ffprobeOk === null) return { ok: false, text: 'Checking media tools' }
        return ffprobeOk === false
          ? { ok: false, text: 'FFprobe unavailable' }
          : { ok: true, text: 'FFprobe available' }
      case 'search-indexer':
        return { ok: true, text: `${indexEntries.length.toLocaleString()} items indexed` }
      case 'p2p-relay':
        return { ok: true, text: `Signaling: ${signalingStatus}${turnActive ? ' · TURN Ready' : ''}` }
      default:
        return { ok: true, text: 'Available' }
    }
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.titleBlock}>
          <h1 className={styles.title}>Application Center</h1>
          <span className={styles.subtitle}>
            Manage genuine Portable Cloud built-in NAS services and inspect live integration health
          </span>
        </div>
      </header>

      <section className={styles.grid2}>
        {integrations.map((app) => {
          const health = getHealth(app)
          return (
            <div key={app.id} className={styles.card}>
              <div className={styles.cardHeader}>
                <span className={styles.cardTitle}>
                  <Blocks size={15} color="var(--accent-blue)" />
                  <span>{app.name}</span>
                </span>
                {(app.id === 'search-indexer' || app.id === 'thumbnail-service') &&
                  <ToggleSwitch isOn={app.enabled} onToggle={() => toggleIntegration(app.id)} />}
              </div>

              <p className={styles.statMeta} style={{ lineHeight: 1.55 }}>
                {app.description}
              </p>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto', paddingTop: 4 }}>
                <span className={`${styles.pill} ${health.ok ? styles.pillGreen : styles.pillAmber}`}>
                  {health.ok ? <CheckCircle2 size={11} /> : <AlertTriangle size={11} />}
                  {health.text}
                </span>
                <button type="button" className={styles.btn} onClick={() => onNavigate(ROUTE_FOR_APP[app.id])}>
                  Configure <ArrowUpRight size={12} />
                </button>
              </div>
            </div>
          )
        })}
      </section>
    </div>
  )
}
