import type { ReactElement } from 'react'
import { ChevronRight } from 'lucide-react'
import styles from './Breadcrumb.module.css'

interface BreadcrumbProps {
  path: string[]
  onNavigate: (index: number) => void
}

function Breadcrumb({ path, onNavigate }: BreadcrumbProps): ReactElement {
  return (
    <nav className={styles.breadcrumb} aria-label="Folder path">
      {path.map((segment, index) => (
        <span key={`${index}-${segment}`} className={styles.item}>
          {index > 0 && (
            <span className={styles.separator}>
              <ChevronRight size={13} />
            </span>
          )}
          <button
            type="button"
            className={`${styles.segment} ${index === path.length - 1 ? styles.segmentActive : ''}`}
            onClick={() => index < path.length - 1 && onNavigate(index)}
            disabled={index === path.length - 1}
          >
            {segment}
          </button>
        </span>
      ))}
    </nav>
  )
}

export default Breadcrumb
