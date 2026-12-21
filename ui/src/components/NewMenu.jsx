import { useEffect, useId, useRef, useState } from 'react'
import { jobOn, linkOn, useGroups } from '../lib/groups.js'
import { CHANGE_JOBS, jobHref, NEW_JOBS } from '../lib/parts.js'
import { useReadOnly } from '../lib/writeTarget.js'
import './automation.css'

/** The one dark button on Automation: everything that makes something, then what changes or removes one thing. */
export default function NewMenu() {
  const groups = useGroups()
  const ro = useReadOnly()
  const [open, setOpen] = useState(false)
  const box = useRef(null)
  const button = useRef(null)
  const from = useRef('first')
  const menuId = useId()
  const on = (job) => (job[2] ? linkOn(groups, job[2]) : jobOn(groups, job[0]))
  const lists = [NEW_JOBS.filter(on), CHANGE_JOBS.filter(on)].filter((l) => l.length)
  const items = () => [...(box.current?.querySelectorAll('[role="menuitem"]') ?? [])]
  useEffect(() => {
    if (!open) return undefined
    items().at(from.current === 'last' ? -1 : 0)?.focus()
    const away = (e) => { if (!box.current?.contains(e.target)) setOpen(false) }
    const close = () => setOpen(false)
    document.addEventListener('mousedown', away)
    window.addEventListener('hashchange', close)
    return () => { document.removeEventListener('mousedown', away); window.removeEventListener('hashchange', close) }
  }, [open])

  function onKeyDown(e) {
    if (!open) {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
      e.preventDefault()
      from.current = e.key === 'ArrowUp' ? 'last' : 'first'
      setOpen(true)
      return
    }
    const all = items()
    const at = all.indexOf(document.activeElement)
    const to = { ArrowDown: (at + 1) % all.length, ArrowUp: (at - 1 + all.length) % all.length, Home: 0, End: all.length - 1 }[e.key]
    if (to !== undefined) { e.preventDefault(); all[to]?.focus() }
    else if (e.key === 'Tab') setOpen(false)
    else if (e.key === ' ' && at >= 0) { e.preventDefault(); all[at].click() }
    else if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); button.current?.focus() }
    else if (at >= 0 && e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const key = e.key.toLowerCase()
      ;[...all.slice(at + 1), ...all.slice(0, at + 1)].find((el) => el.textContent.toLowerCase().startsWith(key))?.focus()
    }
  }

  return (
    <div ref={box} className="new-menu" onKeyDown={onKeyDown}>
      <button ref={button} type="button" className="new-button" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined}
        onClick={() => { from.current = 'first'; setOpen(!open) }}><span aria-hidden="true">+ </span>New</button>
      {open && (
        <div className="parts-menu new-list">
          {/* Every job still opens: its form and its preview change nothing, and its last button says the same. */}
          {ro.off && <p id={`${menuId}-off`} className="parts-note">{ro.off}. You can still see a preview.</p>}
          <div role="menu" id={menuId} aria-label="New" aria-describedby={ro.off ? `${menuId}-off` : undefined}>
            {lists.map((jobs, i) => [
              i > 0 && <hr key="line" />,
              ...jobs.map((job) => <a key={job[0]} role="menuitem" tabIndex={-1} className="parts-row" href={job[0] === 'dns' ? `${jobHref(job)}&step=2` : jobHref(job)} onClick={() => setOpen(false)}>{job[1]}</a>),
            ])}
          </div>
        </div>
      )}
    </div>
  )
}
