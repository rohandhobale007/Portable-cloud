import { ChevronRight } from 'lucide-react'
import styles from './Breadcrumb.module.css'

interface BreadcrumbProps {
  path: string[]
  onNavigate: (index: number) => void
}

function Breadcrumb({ path, onNavigate }: BreadcrumbProps): JSX.Element {
  return (
    <nav className={styles.breadcrumb}>
      {path.map((segment, index) => (
        <span key={index} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          {index > 0 && (
            <span className={styles.separator}>
              <ChevronRight size={12} />
            </span>
          )}
          <button
            className={`${styles.segment} ${index === path.length - 1 ? styles.segmentActive : ''}`}
            onClick={() => index < path.length - 1 && onNavigate(index)}
          >
            {segment}
          </button>
        </span>
      ))}
    </nav>
  )
}

export default Breadcrumb
