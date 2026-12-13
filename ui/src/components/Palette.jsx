import { useEffect, useMemo, useRef, useState } from 'react'
import { oneBoxTarget } from '../lib/oneBox.js'
import { FOCUS_RING } from './ui.jsx'
import Dialog from './ax/Dialog.jsx'
import { MACHINE_TEXT } from '../lib/machineText.js'

/**
 * ⌘K command palette — tab jump, plus what the header's search-or-ask box would
 * do. Fixed overlay, escapes all card clipping.
 *
 * An empty query lists every tab. Anything typed lists the tabs whose name
 * or an older name matches, then one row for where lib/oneBox.js sends it (look it up, a form,
 * or the AI), so this and the header box always agree. A network that is not
 * valid has no row; the list says why instead.
 */
// The event the top bar's Search button sends to open this, the same as Cmd+K.
export const OPEN_SEARCH = 'bloxsmith:open-search'

export default function Palette({ tabs, jobs = [], onPick }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [idx, setIdx] = useState(0)
  const inputRef = useRef(null)
  // Where focus was when the palette opened, and whether picking a result has
  // already sent it elsewhere (a tab change moves focus to the page itself).
  const pickedRef = useRef(false)

  useEffect(() => {
    const on = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        pickedRef.current = false
        setOpen((o) => !o)
        setQ('')
        setIdx(0)
      } else if (e.key === 'Escape') {
        setOpen(false)
      }
    }
    const openFromButton = () => {
      pickedRef.current = false
      setOpen(true)
      setQ('')
      setIdx(0)
    }
    window.addEventListener('keydown', on)
    window.addEventListener(OPEN_SEARCH, openFromButton)
    return () => {
      window.removeEventListener('keydown', on)
      window.removeEventListener(OPEN_SEARCH, openFromButton)
    }
  }, [])

  const target = oneBoxTarget(q)
  const hits = useMemo(() => {
    const raw = q.trim()
    const s = raw.toLowerCase()
    const tabHits = tabs.filter((t) => !s || t.label.toLowerCase().includes(s) || t.id.includes(s) || t.words?.includes(s))
    const jobHits = s ? jobs.filter((j) => (j.label.toLowerCase().includes(s) || j.words.includes(s))
      // A job with its own menu page (Reserve an IP) is one destination, so one row.
      && !tabHits.some((t) => t.label === j.label)) : []
    const to = oneBoxTarget(raw)
    if (!to?.hash) return [...tabHits, ...jobHits]
    return [
      ...tabHits,
      ...jobHits,
      {
        id: 'search-everything',
        label: to.hash.startsWith('dossier?') ? `Search everything for ${raw}` : raw,
        note: to.says,
        hash: to.hash,
      },
    ]
  }, [tabs, jobs, q])

  // The highlighted row stays in view as ↑/↓ move through a long list.
  useEffect(() => {
    if (!open || !hits[idx]) return
    document.getElementById(`palette-opt-${hits[idx].id}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [open, idx, hits])

  if (!open) return null

  function pick(t) {
    pickedRef.current = true
    setOpen(false)
    // A tab still goes through onPick, so App.jsx keeps owning tab navigation.
    // Only the search-or-ask row carries its own hash, and only it bypasses onPick.
    if (t.hash) window.location.hash = t.hash
    else onPick(t.id)
  }

  return (
    <Dialog appearance="palette" onClose={() => setOpen(false)} initialFocusRef={inputRef}
      returnFocus={() => !pickedRef.current} aria-label="Command palette">
        <input {...MACHINE_TEXT}
          ref={inputRef}
          value={q}
          onChange={(e) => { setQ(e.target.value); setIdx(0) }}
          onKeyDown={(e) => {
            // The input is the only tab stop in here, so Tab has nowhere to go
            // but out into the page behind the overlay.
            if (e.key === 'Tab') e.preventDefault()
            else if (e.key === 'ArrowDown') setIdx((i) => Math.min(i + 1, hits.length - 1))
            else if (e.key === 'ArrowUp') setIdx((i) => Math.max(i - 1, 0))
            else if (e.key === 'Enter' && hits[idx]) {
              // Closing hands focus back to the opener during this keydown, so
              // without this the same Enter would also press that button
              // (Settings, say) and open it over the page just picked.
              e.preventDefault()
              pick(hits[idx])
            }
          }}
          placeholder="Search… (tabs, IP, hostname)"
          role="combobox"
          aria-label="Search tabs, IP or hostname"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-autocomplete="list"
          aria-activedescendant={hits[idx] ? `palette-opt-${hits[idx].id}` : undefined}
          className={`w-full px-4 py-3 bg-transparent text-txt text-copy outline-none border-b border-line-2 ${FOCUS_RING}`}
        />
        <div id="palette-list" role="listbox" aria-label="Results" className="max-h-[300px] overflow-auto py-1">
          {hits.length === 0 && <div className="px-4 py-3 text-muted text-copy">{target?.says ?? 'no match'}</div>}
          {hits.map((t, i) => (
            <button
              key={t.id}
              id={`palette-opt-${t.id}`}
              role="option"
              tabIndex={-1}
              aria-selected={i === idx}
              onClick={() => pick(t)}
              onMouseEnter={() => setIdx(i)}
              className={`w-full flex items-center justify-between gap-3 text-left px-4 py-2 text-copy ${i === idx ? 'bg-pick-bg text-txt' : 'text-muted'}`}
            >
              <span className="truncate">{t.label}</span>
              {t.note && (
                <span className="shrink-0 text-note text-dim">{t.note}</span>
              )}
            </button>
          ))}
        </div>
    </Dialog>
  )
}
