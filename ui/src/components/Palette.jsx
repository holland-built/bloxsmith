import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useApi } from '../lib/api.js'
import { actionRows } from '../lib/iq.js'
import { recordQuery, searchHits, searchSections } from '../lib/searchRows.js'
import { FOCUS_RING } from './ui.jsx'
import Dialog from './ax/Dialog.jsx'
import { MACHINE_TEXT } from '../lib/machineText.js'
import ViaLine from './ViaLine.jsx'

/**
 * ⌘K command palette — tab jump, plus what the header's search-or-ask box would
 * do. Fixed overlay, escapes all card clipping.
 *
 * An empty query lists every tab. Anything typed lists the tabs whose name
 * or an older name matches, then one row for where lib/oneBox.js sends it (look it up, a page,
 * or the AI), so this and the header box always agree. It opens pages, never a job form. A network that is not
 * valid has no row; the list says why instead.
 */
// It loads when it is first opened (lib/openSearch.js). `search` carries what was
// typed, and whether Enter was pressed, before it arrived.
const NO_RECORDS = []

export default function Palette({ tabs, jobs = [], opens, onPick, search, onClose }) {
  const [q, setQ] = useState(search.text)
  const [limits, setLimits] = useState({})
  const [idx, setIdx] = useState(0)
  const inputRef = useRef(null)
  // Whether picking a result has already sent focus elsewhere (a tab change
  // moves focus to the page itself).
  const pickedRef = useRef(false)

  const { data, error: snapshotError } = useApi('/api/data')
  const showIQ = !opens || opens('incidents')
  const [asked, setAsked] = useState(false)
  const needsIQ = showIQ && !!q.trim()
  useEffect(() => { if (needsIQ) setAsked(true) }, [needsIQ])
  const iq = useApi(showIQ && (asked || needsIQ) ? '/api/actions' : null)
  const iqNote = !showIQ || !q.trim() ? '' : iq.loading ? 'Checking IQ actions…'
    : iq.error || iq.data?.availability === 'error' ? "Couldn't read IQ actions."
    : iq.data?.actions_truncated ? 'Only some IQ actions were read.' : ''
  const actions = useMemo(() => actionRows(iq.data), [iq.data])
  // A DNS record is found by its name ("fileshare"), asked for once typing pauses.
  const [name, setName] = useState('')
  useEffect(() => {
    const want = !opens || opens('dossier') ? recordQuery(q) : ''
    const t = setTimeout(() => setName(want), want ? 300 : 0)
    return () => clearTimeout(t)
  }, [q, opens])
  // brief: one short list, read through the Infoblox MCP first.
  const found = useApi(name ? `/api/search/dns?q=${encodeURIComponent(name)}&brief=1` : null)
  const current = !!name && name === recordQuery(q)
  const records = current && Array.isArray(found.data?.rows) ? found.data.rows : NO_RECORDS
  // When that read went to the Infoblox API instead, the palette says so and why.
  const fellBack = current && Number(found.data?._via?.api) > 0 ? found.data._via : null
  const { hits: matches, says } = useMemo(() => searchHits(tabs, jobs, q, opens, data, actions, records), [tabs, jobs, q, opens, data, actions, records])

  const groups = useMemo(() => searchSections(matches, limits), [matches, limits])
  const hits = useMemo(() => groups.flatMap(g => g.rows), [groups])
  const partial = snapshotError || ['hosts', 'subnets', 'zones', 'leases'].some(k => data?._meta?.[k] === 'error')
    || (current && (found.error || found.data?.status === 'error' || found.data?.availability === 'error'))

  const limited = data?._totals?.degraded || ['hosts', 'subnets'].some(k => data?._totals?.[k] > data?.[k]?.length)
    || ['zones', 'leases', 'subnets'].some(k => data?.[k]?.length >= 5000)
    || (current && (found.data?.truncated || found.data?.has_more))

  const inventory = ['hosts', 'subnets', 'zones', 'leases'].filter(k => Array.isArray(data?.[k]) && data?._meta?.[k] !== 'error')
  const searched = ['pages', ...inventory,
    ...(current && !found.error && found.data?.availability !== 'error' && Array.isArray(found.data?.rows) ? ['DNS records'] : []),
    ...(showIQ && !iq.error && iq.data?.availability !== 'error' && Array.isArray(iq.data?.actions) ? ['IQ actions'] : [])]
  const incomplete = limited || partial || inventory.length < 4 || iqNote || (recordQuery(q) && !current)

  // The highlighted row stays in view as ↑/↓ move through a long list.
  useEffect(() => {
    if (!hits[idx]) return
    document.getElementById(`palette-opt-${hits[idx].id}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [idx, hits])

  function pick(t) {
    if (t.more) {
      setLimits(prev => ({ ...prev, [t.more]: (prev[t.more] ?? 12) + 25 }))
      inputRef.current?.focus()
      return
    }
    pickedRef.current = true
    onClose()
    // A tab still goes through onPick, so App.jsx keeps owning tab navigation.
    // Items and search actions carry their own hash.
    if (t.hash) window.location.hash = t.hash
    else onPick(t.id)
  }
  // Take over from the box App.jsx showed until now. People type in that one
  // right up to the moment this one is drawn, so its words are read again here.
  useLayoutEffect(() => {
    const [first] = searchHits(tabs, jobs, search.text, opens, data, actions).hits
    if (search.enter && first) return pick(first)
    setQ(search.text)
    inputRef.current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <Dialog appearance="palette" onClose={onClose} opener={search.opener} initialFocusRef={inputRef}
      returnFocus={() => !pickedRef.current} aria-label="Command palette">
        <input {...MACHINE_TEXT}
          ref={inputRef}
          value={q}
          onChange={(e) => { setQ(e.target.value); setIdx(0); setLimits({}) }}
          onKeyDown={(e) => {
            // The input is the only tab stop in here, so Tab has nowhere to go
            // but out into the page behind the overlay.
            if (e.key === 'Tab') e.preventDefault()
            else if (e.key === 'ArrowDown') setIdx((i) => Math.max(0, Math.min(i + 1, hits.length - 1)))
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
        {q.trim() && incomplete && <p role="status" className="px-4 text-muted">Searched {searched.join(', ')}. More matches may exist.</p>}
        {partial && <p role="status" className="px-4 text-warn">Some search results couldn’t be read.</p>}
        {iqNote && <p role="status" className="px-4 py-1 text-note text-muted">{iqNote}</p>}
        <div id="palette-list" role="listbox" aria-label="Results" className="max-h-[300px] overflow-auto py-1">
          {hits.length === 0 && !partial && <div className="px-4 py-3 text-muted text-copy">{says ?? 'No match'}</div>}
          {groups.map(group => <div role="group" key={group.label} aria-label={group.label}>
            <div className="px-4 py-1 text-note text-muted">{group.label} · {group.total.toLocaleString()} found</div>
            {group.rows.map((t, offset) => {
              const i = group.start + offset
              return (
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
              {/* Both wrap in full: a cut-off server name or IP hid the match (UX round 3). */}
              <span className="min-w-0 [overflow-wrap:anywhere]" data-palette-label="">{t.label}</span>
              {t.note && (
                <span className="max-w-[50%] shrink-0 text-right [overflow-wrap:anywhere] text-note text-dim" data-palette-note="">{t.note}</span>
              )}
            </button>
          )})}
          </div>)}
        </div>
        {fellBack && <ViaLine via={fellBack} className="px-4 pb-2 mt-0" />}
    </Dialog>
  )
}
