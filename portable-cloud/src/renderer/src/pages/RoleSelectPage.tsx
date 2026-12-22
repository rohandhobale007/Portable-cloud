import { Cloud, HardDrive, Smartphone, ArrowRight } from 'lucide-react'
import styles from './NasPages.module.css'

export type AppRole = 'hoster' | 'user'

interface RoleSelectPageProps {
  onSelectRole: (role: AppRole) => void
}

export default function RoleSelectPage({ onSelectRole }: RoleSelectPageProps): JSX.Element {
  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '32px 24px',
        background: 'var(--bg-shell)'
      }}
    >
      <div style={{ width: 'min(760px, 100%)', display: 'flex', flexDirection: 'column', gap: 28 }}>
        <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
          <div
            style={{
              width: 48,
              height: 48,
              borderRadius: 12,
              background: '#f5f4f0',
              color: '#191919',
              display: 'grid',
              placeItems: 'center'
            }}
          >
            <Cloud size={24} />
          </div>
          <h1 style={{ fontSize: 26, fontWeight: 600, letterSpacing: '-0.03em', color: 'var(--text-primary)' }}>
            Welcome to Portable Cloud
          </h1>
          <p style={{ fontSize: 14, color: 'var(--text-secondary)' }}>
            Your files. Your devices. Your control.
          </p>
        </div>

        <div className={styles.grid2}>
          <div className={styles.card} style={{ padding: 26, gap: 16, justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 10,
                  background: 'var(--bg-secondary)',
                  border: '1px solid var(--border-primary)',
                  display: 'grid',
                  placeItems: 'center',
                  color: 'var(--text-primary)'
                }}
              >
                <HardDrive size={20} />
              </div>
              <div>
                <h2 style={{ fontSize: 17, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 6 }}>
                  Host my files
                </h2>
                <p style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                  Connect your drive and securely share your files with other devices.
                </p>
              </div>
            </div>
            <button
              type="button"
              className={`${styles.btn} ${styles.btnPrimary}`}
              style={{ width: '100%', height: 38 }}
              onClick={() => onSelectRole('hoster')}
            >
              <span>Continue as Hoster</span>
              <ArrowRight size={14} />
            </button>
          </div>

          <div className={styles.card} style={{ padding: 26, gap: 16, justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 10,
                  background: 'var(--bg-secondary)',
                  border: '1px solid var(--border-primary)',
                  display: 'grid',
                  placeItems: 'center',
                  color: 'var(--text-primary)'
                }}
              >
                <Smartphone size={20} />
              </div>
              <div>
                <h2 style={{ fontSize: 17, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 6 }}>
                  Access shared files
                </h2>
                <p style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                  Connect to someone else&apos;s shared drive using a link, QR code or sharing code.
                </p>
              </div>
            </div>
            <button
              type="button"
              className={`${styles.btn} ${styles.btnPrimary}`}
              style={{ width: '100%', height: 38 }}
              onClick={() => onSelectRole('user')}
            >
              <span>Continue as User</span>
              <ArrowRight size={14} />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
