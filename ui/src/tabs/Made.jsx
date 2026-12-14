import Button from '../components/ax/Button.jsx'
import TextInput from '../components/ax/TextInput.jsx'
import AboutPage from '../components/AboutPage.jsx'
// Undo (owner, 2026-11-13): everything Bloxsmith made and deleted, with Delete
// on each item still there. Any other item of the same kinds is found and
// deleted on a view of its own, #made?other=1 (new look, step 2), so Undo shows
// only recorded work. Every delete asks once, and says whether Bloxsmith made
// the item. See go/internal/server/made.go.
import { useCallback, useEffect, useRef, useState } from 'react'
import { authFetch } from '../lib/authFetch.js'
import { useReadOnly, useWriteTarget } from '../lib/writeTarget.js'
import { useHashParams } from '../lib/hash.js'
import { focusPageHeading } from '../lib/focusTrap.js'
import { PageTitle, ReadOnlyNote } from '../components/kit.jsx'
import { Card, COLORS, FIELD_CLS, FOCUS_RING } from '../components/ui.jsx'
import { MACHINE_TEXT } from '../lib/machineText.js'
import MadeList from '../components/MadeList.jsx'
import { ChangeLeft } from '../components/ListChange.jsx'
import DeleteCheck from '../components/DeleteCheck.jsx'
import { useOneCheck } from '../lib/oneCheck.js'
import { FIND_KINDS, KIND_WORDS, when } from '../lib/madeDelete.js'
import { useOnAccountChange } from '../lib/useKept.js'
import { failureText } from '../lib/api.js'
import { dropWaiting, holdPage, pageHeld, whenFree } from '../lib/wizardState.js'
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
  const last = useRef(null) // the newest search asked for, which a refresh runs again
  const [gone, setGone] = useState('')
  const [turns, pick] = useOneCheck()
  // A delete that ended after an account switch (DeleteCheck.jsx holds the page).
  const [left, setLeft] = useState(null)
  const moved = useRef(false)
  useOnAccountChange(() => { moved.current = true })
  // The row that held the page is gone by then, so its result holds it until Close.
  useEffect(() => (left ? holdPage() : undefined), [left])

  function pickKind(next) {
    asked.current++
    last.current = null
    setGone('')
    setKind(next)
    setFound(null)
    setBusy(false)
  }

  function find(e) {
    e.preventDefault()
    if (!q.trim()) return
    setGone('')
    search(`/api/made/find?kind=${encodeURIComponent(kind)}&q=${encodeURIComponent(q.trim())}`)
  }

  async function search(url, again = false) {
    const mine = ++asked.current
    last.current = url
    setBusy(true)
    setError(null)
    const r = await authFetch(url)
    if (mine !== asked.current) return
    setBusy(false)
    // A refresh that fails keeps the rows: one may hold the result of a delete.
    if (!r.ok) { if (!again) setFound(null); setError(r.data?.error || failureText(r.status, 'find that item')); return }
    setFound(r.data?.results ?? [])
  }

  // A row leaves only when its own item was deleted. DeleteCheck also reports
  // each thing deleted inside it. After "Delete what is inside" it sends no
  // reply, so the same search runs again and shows what is left.
  function deleted(r, { id, label }) {
    if (!r) { if (last.current) search(last.current, true); return }
    if (!r.ok || !r.data || r.data.ok === false) return
    const own = !r.data.id || String(r.data.id).toLowerCase() === String(id).toLowerCase()
    const name = own ? label : r.data.label
    if (moved.current) setLeft({ what: `Delete ${name || 'an item'}`, tone: 'ok', text: r.data.already_gone ? 'It was already gone.' : 'It was deleted.' })
    setGone(r.data.already_gone ? `${name || 'That item'} was already gone.` : '')
    if (own) setFound((xs) => xs?.filter((x) => x.id !== id))
  }

  const count = !found || error ? '' : found.length === 0 ? (gone ? 'Nothing else is listed.' : 'Nothing found. Up to 25 matches are shown.')
    : `${found.length} ${found.length === 1 ? 'item' : 'items'} listed. Up to 25 matches are shown.`

  if (left) return <ChangeLeft change={{ sending: false, result: left }} onClose={() => setLeft(null)} />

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
      {/* Always here, so a screen reader hears the count when it changes. */}
      <p role="status" data-find-status="" className="text-note text-muted">{busy ? 'Finding…' : [gone, count].filter(Boolean).join(' ')}</p>
      {found?.length > 0 && (
          <ul data-found="">
            {found.map((f) => (
              <li key={f.id} onClickCapture={(e) => pick(e, f.id)} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2 border-t border-border text-note">
                <span className="flex-1 min-w-[12rem] break-words">
                  {f.label}
                  <span className="block text-muted">{f.made_on ? `Made by Bloxsmith, ${when(f.made_on)}` : 'Not made by Bloxsmith'}</span>
                </span>
                <DeleteCheck key={turns[f.id] ?? 0} kind={kind} id={f.id} what={f.label} ro={ro} onDone={(r) => deleted(r, f)} />
              </li>
            ))}
          </ul>
      )}
    </Card>
  )
}

// This page's address for one of its two views, keeping every other field.
function viewHref(params, other) {
  const { other: _, ...rest } = params
  const qs = new URLSearchParams(other ? { ...rest, other: '1' } : rest).toString()
  return qs ? `#made?${qs}` : '#made'
}

const LINK = `text-copy text-link underline underline-offset-2 ${FOCUS_RING}`

function Note({ ro, what }) {
  return !!ro.off && <div className="[&_.text-note]:text-copy"><ReadOnlyNote ro={ro} what={what} /></div>
}

function History({ params }) {
  const ro = useReadOnly()
  return (
    <>
      <div>
        <PageTitle className="mb-1">Undo a job</PageTitle>
        <AboutPage page="Undo a job" />
        <p className="text-copy text-txt">Not made with Bloxsmith? <a href={viewHref(params, true)} className={LINK}>Delete another item</a></p>
        {/* A change that came back with no id cannot be listed here to delete. */}
        <p className="text-copy text-txt">Not sure a change went through? It may be missing here. <a href="#audit" className={LINK}>Look in Activity</a> at the time you made it.</p>
      </div>
      <Note ro={ro} what="Delete and Restore still show their previews. Their final buttons are off." />
      <Card panelId="made-all" title="What Bloxsmith made and deleted" span={6} note="from every page that makes or changes items">
        <MadeList ro={ro.off} empty="Nothing made with Bloxsmith yet." />
      </Card>
    </>
  )
}

// onAccount: the Infoblox account changed under the same saved connection. The
// page then starts this view afresh, which reads the permission again too.
function DeleteAnother({ params, onAccount, left }) {
  const { checking, data } = useWriteTarget()
  const account = useReadOnly()
  const tenant = data?.tenant || ''
  const first = useRef('')
  useEffect(() => {
    if (!tenant || tenant === first.current) return
    if (first.current) onAccount()
    first.current = tenant
  }, [tenant, onAccount])
  // Off until the permission is known for this account.
  const ro = checking ? { ...account, readOnly: false, off: 'Checking whether this account allows changes' } : account
  return (
    <>
      <div>
        <PageTitle className="mb-1">Delete another item</PageTitle>
        <p className="text-copy text-txt mb-2">Find any item by name or address and delete it, even if Bloxsmith did not make it. Deleting is permanent.</p>
        <a href={viewHref(params, false)} className={LINK}>Back to Undo a job</a>
      </div>
      <Note ro={ro} what="Delete still shows its check. Its final button is off." />
      {/* Off until the permission is known for this account. */}
      <FindOther ro={left ? 'The Infoblox account was switched' : ro.off} />
    </>
  )
}

export default function Made() {
  const params = useHashParams()
  const other = params.other === '1'
  // Another account is in use: what was found, and any open check, is the old one's.
  const [account, setAccount] = useState(0)
  // A delete on its way, or how it ended, stays until the next press; meanwhile
  // nothing else found on the old account can be deleted.
  const [left, setLeft] = useState(false)
  const fresh = useCallback(() => { setLeft(false); setAccount((n) => n + 1) }, [])
  const moved = useCallback(() => { setLeft(pageHeld()); whenFree(fresh) }, [fresh])
  useEffect(() => {
    window.addEventListener('bx:tenant-changed', moved)
    return () => { window.removeEventListener('bx:tenant-changed', moved); dropWaiting(fresh) }
  }, [moved, fresh])
  // The app moves focus when the page changes; this does it between the two views.
  const page = useRef(null)
  const shown = useRef(other)
  useEffect(() => {
    if (shown.current === other) return
    shown.current = other
    focusPageHeading(page.current?.querySelector('h1'))
  }, [other])

  return (
    <div ref={page} className="w-full px-6 py-5 flex flex-col gap-4">
      {other ? <DeleteAnother key={account} params={params} onAccount={moved} left={left} /> : <History params={params} />}
    </div>
  )
}
