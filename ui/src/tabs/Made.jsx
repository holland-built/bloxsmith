import Button from '../components/ax/Button.jsx'
import TextInput from '../components/ax/TextInput.jsx'
import AboutPage from '../components/AboutPage.jsx'
// Undo (owner, 2026-11-13): everything Bloxsmith made and deleted, with Delete
// on each item still there. Any other item of the same kinds is found and
// deleted on a view of its own, #made?other=1 (new look, step 2), so Undo shows
// only recorded work. Every delete asks once, and says whether Bloxsmith made
// the item. See go/internal/server/made.go.
import { useEffect, useRef, useState } from 'react'
import { authFetch } from '../lib/authFetch.js'
import { useReadOnly } from '../lib/writeTarget.js'
import { useHashParams } from '../lib/hash.js'
import { focusPageHeading } from '../lib/focusTrap.js'
import { PageTitle, ReadOnlyNote } from '../components/kit.jsx'
import { Card, COLORS, FIELD_CLS, FOCUS_RING } from '../components/ui.jsx'
import { MACHINE_TEXT } from '../lib/machineText.js'
import MadeList from '../components/MadeList.jsx'
import DeleteCheck from '../components/DeleteCheck.jsx'
import { FIND_KINDS, KIND_WORDS, when } from '../lib/madeDelete.js'
import { failureText } from '../lib/api.js'
import Select from '../components/ax/Select.jsx'

const HINTS = {
  dns_record: 'e.g. printer',
  address: 'e.g. 10.2.1.7',
  fixed_address: 'e.g. printer or 10.2.1.7',
  subnet: 'e.g. office or 10.2.1.0',
  address_block: 'e.g. lab or 10.251.0.0',
  ip_space: 'e.g. bloxsmith-demo-you',
  dns_view: 'e.g. bloxsmith-demo-you',
  dns_zone: 'e.g. example.com',
  host: 'e.g. web01',
  dhcp_range: 'e.g. guests or 10.2.1.100',
  custom_list: 'e.g. blocked-sites',
  policy_rule: 'e.g. Office or blocked-sites',
}

function FindOther({ ro }) {
  const [kind, setKind] = useState('dns_record')
  const [q, setQ] = useState('')
  const [found, setFound] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const asked = useRef(0) // the newest search; an older reply is dropped
  const picked = useRef(null) // the row whose Delete was pressed last
  const [resets, setResets] = useState({})

  function pickKind(next) {
    asked.current++
    setKind(next)
    setFound(null)
    setBusy(false)
  }

  async function find(e) {
    e.preventDefault()
    if (!q.trim()) return
    const mine = ++asked.current
    setBusy(true)
    setError(null)
    const r = await authFetch(`/api/made/find?kind=${encodeURIComponent(kind)}&q=${encodeURIComponent(q.trim())}`)
    if (mine !== asked.current) return
    setBusy(false)
    if (!r.ok) { setFound(null); setError(r.data?.error || failureText(r.status, 'find that item')); return }
    setFound(r.data?.results ?? [])
  }

  // Pressing a button in another row drops a check still on its way for the
  // row before, so its late reply cannot open a Delete the person has left. An
  // open check stays: it may hold the reason its delete failed.
  function pickRow(e, id) {
    if (!e.target.closest('button')) return
    const was = picked.current
    picked.current = id
    if (was === null || was === id) return
    const before = e.currentTarget.parentElement.querySelector(`[data-delete-check="${CSS.escape(was)}"]`)
    if (before && !before.hasAttribute('data-delete-open')) setResets((n) => ({ ...n, [was]: (n[was] ?? 0) + 1 }))
  }

  // A row leaves only when its own item was deleted. DeleteCheck also reports
  // each thing deleted inside it, and a refresh with no reply at all.
  function deleted(r, id) {
    if (!r?.ok || !r.data || r.data.ok === false) return
    if (r.data.id && String(r.data.id).toLowerCase() !== String(id).toLowerCase()) return
    setFound((xs) => xs?.filter((x) => x.id !== id))
  }

  return (
    <Card panelId="made-find" title="Find an item" span={6}
      note="any item of these kinds, made with Bloxsmith or not; each delete asks first">
      <form role="search" aria-label="Find something to delete" onSubmit={find} className="flex flex-wrap items-end gap-2 pb-3">
        <label className="flex flex-col gap-1 text-note text-muted">
          What
          <Select className={FIELD_CLS} value={kind} onChange={(e) => pickKind(e.target.value)}>
            {FIND_KINDS.map((k) => <option key={k} value={k}>{KIND_WORDS[k][0].toUpperCase() + KIND_WORDS[k].slice(1)}</option>)}
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-note text-muted flex-1 min-w-[12rem]">
          Name or address
          <TextInput {...MACHINE_TEXT} className={FIELD_CLS} value={q} placeholder={HINTS[kind]}
            onChange={(e) => setQ(e.target.value)} />
        </label>
        {/* Greyed while the box is empty (ax/Button.css), not the bright accent that looked pressable. */}
        <Button type="submit" variant="primary" disabled={!q.trim() || busy} className="ax-button-field" label={busy ? 'Finding…' : 'Find item'} />
      </form>
      {error && <p role="alert" className="text-note" style={{ color: COLORS.crit }}>{error}</p>}
      {found && (found.length === 0
        ? <p className="text-note text-muted">Nothing found. Up to 25 matches are shown.</p>
        : (
          <ul data-found="">
            {found.map((f) => (
              <li key={f.id} onClickCapture={(e) => pickRow(e, f.id)} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2 border-t border-border text-note">
                <span className="flex-1 min-w-[12rem] break-words">
                  {f.label}
                  <span className="block text-muted">{f.made_on ? `Made by Bloxsmith, ${when(f.made_on)}` : 'Not made by Bloxsmith'}</span>
                </span>
                <DeleteCheck key={resets[f.id] ?? 0} kind={kind} id={f.id} what={f.label} ro={ro} onDone={(r) => deleted(r, f.id)} />
              </li>
            ))}
          </ul>
        ))}
    </Card>
  )
}

// This page's address for one of its two views, keeping every other field.
function viewHref(params, other) {
  const { other: _, ...rest } = params
  const qs = new URLSearchParams(other ? { ...rest, other: '1' } : rest).toString()
  return qs ? `#made?${qs}` : '#made'
}

export default function Made() {
  const ro = useReadOnly()
  const params = useHashParams()
  const other = params.other === '1'
  // Another account is in use: what was found, and any open check, is the old one's.
  const [account, setAccount] = useState(0)
  useEffect(() => {
    const fresh = () => setAccount((n) => n + 1)
    window.addEventListener('bx:tenant-changed', fresh)
    return () => window.removeEventListener('bx:tenant-changed', fresh)
  }, [])
  // The app moves focus when the page changes; this does it between the two views.
  const page = useRef(null)
  const shown = useRef(other)
  useEffect(() => {
    if (shown.current === other) return
    shown.current = other
    focusPageHeading(page.current?.querySelector('h1'))
  }, [other])
  const link = `text-copy text-link underline underline-offset-2 ${FOCUS_RING}`

  return (
    <div ref={page} className="w-full px-6 py-5 flex flex-col gap-4">
      {other ? (
        <div>
          <PageTitle className="mb-1">Delete another item</PageTitle>
          <p className="text-copy text-txt mb-2">Find any item by name or address and delete it, even if Bloxsmith did not make it. Deleting is permanent.</p>
          <a href={viewHref(params, false)} className={link}>Back to Undo and history</a>
        </div>
      ) : (
        <div>
          <PageTitle className="mb-1">Undo and history</PageTitle>
          <AboutPage page="Undo and history" />
          <p className="text-copy text-txt">Not made with Bloxsmith? <a href={viewHref(params, true)} className={link}>Delete another item</a></p>
        </div>
      )}
      {ro.readOnly && <div className="[&_.text-note]:text-copy"><ReadOnlyNote ro={ro} what={other
        ? 'Delete still shows its check. Its final button is off.'
        : 'Delete and Restore still show their previews. Their final buttons are off.'} /></div>}
      {other ? <FindOther key={account} ro={ro.readOnly} /> : (
        <Card panelId="made-all" title="What Bloxsmith made and deleted" span={6} note="from Automate and Site lists">
          <MadeList ro={ro.readOnly} empty="Nothing made with Bloxsmith yet." />
        </Card>
      )}
    </div>
  )
}
