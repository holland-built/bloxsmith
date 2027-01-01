import { useState } from 'react'
import { sections } from '../lib/listSections.js'
import './ListSections.css'

// Keep the original tables and their keyboard, selection and sort controls.
export default function ListSections({ rows, classify, expanded, place, children }) {
  const groups = sections(rows, classify)
  return <div className="list-sections">{groups.map((g, i) =>
    <Section place={place} key={g.key} group={g} initial={expanded || i === 0 || g.order <= 0 || g.rows.some(r => r._fold)}>
      {children}
    </Section>)}</div>
}

function Section({ group, initial, place, children }) {
  const [open, setOpen] = useState(null)
  const [batch, setBatch] = useState(25)
  const key = encodeURIComponent(group.key)
  const limit = place?.more[key] ?? batch
  const summary = group.rows.some(r => r._fold)
  const shown = place ? (place.open.includes(key) || (initial && !place.open.includes('-' + key))) : open ?? initial
  function toggle() {
    if (!place) return setOpen(!shown)
    const keep = place.open.filter(k => k !== key && k !== '-' + key)
    place.set({ open: [...keep, shown ? '-' + key : key] })
  }
  function more() {
    if (!place) return setBatch(limit + 25)
    place.set({ more: { ...place.more, [key]: limit + 25 } })
  }
  return <div>
    {!summary && <button type="button" className="section-toggle" aria-expanded={shown} onClick={toggle}>
      <span className={group.order <= 0 ? 'text-warn' : ''}>{group.label}</span>
      <span>{group.rows.reduce((sum, r) => sum + (r._weight ?? 1), 0).toLocaleString('en-US')}</span>
    </button>}
    {(summary || shown) && <>
      {children(group.rows.slice(0, limit))}
      {limit < group.rows.length && <button type="button" className="text-link" onClick={more}>
        Show {Math.min(25, group.rows.length - limit)} more
      </button>}
    </>}
  </div>
}
