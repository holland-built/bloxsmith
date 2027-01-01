import { useState } from 'react'
import { sections } from '../lib/listSections.js'
import './ListSections.css'

// Keep the original tables and their keyboard, selection and sort controls.
export default function ListSections({ rows, classify, expanded, children }) {
  const groups = sections(rows, classify)
  return <div className="list-sections">{groups.map(g =>
    <Section key={g.key} group={g} initial={expanded || g.order <= 0 || groups.length === 1}>
      {children}
    </Section>)}</div>
}

function Section({ group, initial, children }) {
  const [open, setOpen] = useState(null)
  const [limit, setLimit] = useState(25)
  const shown = open ?? initial
  return <div>
    <button type="button" className="section-toggle" aria-expanded={shown} onClick={() => setOpen(!shown)}>
      <span className={group.order <= 0 ? 'text-warn' : ''}>{group.label}</span>
      <span>{group.rows.reduce((sum, r) => sum + (r._weight ?? 1), 0).toLocaleString('en-US')}</span>
    </button>
    {shown && <>
      {children(group.rows.slice(0, limit))}
      {limit < group.rows.length && <button type="button" className="text-link" onClick={() => setLimit(limit + 25)}>
        Show {Math.min(25, group.rows.length - limit)} more
      </button>}
    </>}
  </div>
}
