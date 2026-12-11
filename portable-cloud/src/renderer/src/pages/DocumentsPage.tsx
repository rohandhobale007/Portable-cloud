import { useMemo, useState } from 'react'
import { FileText, Search, ArrowUpDown, Eye } from 'lucide-react'
import { useNas } from '../context/NasContext'
import { useDevices } from '../context/useDevices'
import { formatFileSize } from '../data/FileItem'
import styles from './NasPages.module.css'

type DocFilter = 'all' | 'pdf' | 'word' | 'text' | 'code'
type DocSort = 'newest' | 'largest' | 'name'

export default function DocumentsPage(): JSX.Element {
  const { activeDevice } = useDevices()
  const { indexEntries, setOpenedFileModal } = useNas()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<DocFilter>('all')
  const [sort, setSort] = useState<DocSort>('newest')

  const docs = useMemo(() => {
    const q = query.trim().toLowerCase()
    const base = indexEntries.filter((e) => e.type === 'document' || e.type === 'code')
    const filtered = base.filter((e) => {
      if (filter === 'pdf' && e.extension !== 'pdf') return false
      if (filter === 'word' && !['doc', 'docx', 'rtf', 'odt'].includes(e.extension)) return false
      if (filter === 'text' && !['txt', 'md', 'csv', 'log', 'xml', 'yaml', 'yml'].includes(e.extension)) return false
      if (filter === 'code' && e.type !== 'code') return false
      if (q && !e.name.toLowerCase().includes(q) && !e.relativePath.toLowerCase().includes(q)) return false
      return true
    })
    filtered.sort((a, b) => {
      if (sort === 'largest') return b.sizeBytes - a.sizeBytes
      if (sort === 'name') return a.name.localeCompare(b.name, undefined, { numeric: true })
      return b.modifiedMs - a.modifiedMs
    })
    return filtered
  }, [indexEntries, query, filter, sort])

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.titleBlock}>
          <h1 className={styles.title}>Documents ({docs.length})</h1>
          <span className={styles.subtitle}>
            Indexed PDF, Word, Markdown, spreadsheet, and source files on {activeDevice?.name || 'selected drive'}
          </span>
        </div>
        <div className={styles.headerActions}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Search size={13} color="var(--text-tertiary)" />
            <input
              type="text"
              className={styles.input}
              placeholder="Filter documents…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <select className={styles.select} value={filter} onChange={(e) => setFilter(e.target.value as DocFilter)}>
            <option value="all">All Documents</option>
            <option value="pdf">PDFs</option>
            <option value="word">Word / Docs</option>
            <option value="text">Text / Notes</option>
            <option value="code">Source Code</option>
          </select>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <ArrowUpDown size={13} color="var(--text-tertiary)" />
            <select className={styles.select} value={sort} onChange={(e) => setSort(e.target.value as DocSort)}>
              <option value="newest">Newest</option>
              <option value="largest">Largest</option>
              <option value="name">Name A–Z</option>
            </select>
          </div>
        </div>
      </header>

      <section className={styles.card}>
        {docs.length === 0 ? (
          <div className={styles.empty}>No matching documents indexed on this storage drive.</div>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Location</th>
                  <th>Format</th>
                  <th>Size</th>
                  <th>Modified</th>
                  <th>Preview</th>
                </tr>
              </thead>
              <tbody>
                {docs.slice(0, 300).map((doc) => (
                  <tr key={doc.id}>
                    <td>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                        <FileText size={14} color="var(--accent-blue)" />
                        <strong>{doc.name}</strong>
                      </span>
                    </td>
                    <td className={styles.statMeta}>{doc.parentDir}</td>
                    <td>
                      <span className={styles.pill}>{doc.extension.toUpperCase() || 'DOC'}</span>
                    </td>
                    <td>{formatFileSize(String(doc.sizeBytes))}</td>
                    <td className={styles.statMeta}>{doc.modifiedMs ? new Date(doc.modifiedMs).toLocaleDateString() : '--'}</td>
                    <td>
                      <button type="button" className={styles.btn} onClick={() => setOpenedFileModal(doc.file)}>
                        <Eye size={12} /> Open
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}
