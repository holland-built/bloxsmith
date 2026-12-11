import TextInput from '../components/ax/TextInput.jsx'
import AboutPage from '../components/AboutPage.jsx'
// Made with Bloxsmith (owner, 2026-11-13): everything Bloxsmith made and
// deleted, with Delete on each item still there, and a finder to delete other
// items of the same kinds. Every delete asks once, and says whether Bloxsmith
// made the item. See go/internal/server/made.go.
import { useState } from 'react'
import { authFetch } from '../lib/authFetch.js'
import { useReadOnly } from '../lib/writeTarget.js'
import { PageTitle, ReadOnlyNote } from '../components/kit.jsx'
import { Card, COLORS, FIELD_CLS } from '../components/ui.jsx'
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

  async function find(e) {
    e.preventDefault()
    if (!q.trim()) return
    setBusy(true)
    setError(null)
    const r = await authFetch(`/api/made/find?kind=${encodeURIComponent(kind)}&q=${encodeURIComponent(q.trim())}`)
    setBusy(false)
    if (!r.ok) { setFound(null); setError(r.data?.error || failureText(r.status, 'find that item')); return }
    setFound(r.data?.results ?? [])
  }

  return (
    <Card panelId="made-find" title="Delete something else" span={6}
      note="any item of these kinds, made with Bloxsmith or not; each delete asks first">
      <form role="search" aria-label="Find something to delete" onSubmit={find} className="flex flex-wrap items-end gap-2 pb-3">
        <label className="flex flex-col gap-1 text-note text-muted">
          What
          <Select className={FIELD_CLS} value={kind} onChange={(e) => { setKind(e.target.value); setFound(null) }}>
            {FIND_KINDS.map((k) => <option key={k} value={k}>{KIND_WORDS[k][0].toUpperCase() + KIND_WORDS[k].slice(1)}</option>)}
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-note text-muted flex-1 min-w-[12rem]">
          Name or address
          <TextInput {...MACHINE_TEXT} className={FIELD_CLS} value={q} placeholder={HINTS[kind]}
            onChange={(e) => setQ(e.target.value)} />
        </label>
        {/* Greyed while the box is empty, not the bright accent that looked pressable. */}
        <button type="submit" disabled={!q.trim() || busy} className="text-copy font-medium px-4 py-1.5 rounded-control disabled:cursor-not-allowed"
          style={!q.trim() || busy
            ? { background: 'var(--color-field)', color: 'var(--color-dim)', boxShadow: 'inset 0 0 0 1px var(--color-border)' }
            : { background: COLORS.accent, color: COLORS.onAccent }}>{busy ? 'Finding…' : 'Find item'}</button>
      </form>
      {error && <p role="alert" className="text-note" style={{ color: COLORS.crit }}>{error}</p>}
      {found && (found.length === 0
        ? <p className="text-note text-muted">Nothing found. Up to 25 matches are shown.</p>
        : (
          <ul data-found="">
            {found.map((f) => (
              <li key={f.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2 border-t border-border text-note">
                <span className="flex-1 min-w-[12rem] break-words">
                  {f.label}
                  <span className="block text-muted">{f.made_on ? `Made by Bloxsmith, ${when(f.made_on)}` : 'Not made by Bloxsmith'}</span>
                </span>
                <DeleteCheck kind={kind} id={f.id} what={f.label} ro={ro} onDone={(r) => { if (r.ok && r.data && r.data.ok !== false) setFound((xs) => xs.filter((x) => x.id !== f.id)) }} />
              </li>
            ))}
          </ul>
        ))}
    </Card>
  )
}

export default function Made() {
  const ro = useReadOnly()
  return (
    <div className="w-full px-6 py-5 flex flex-col gap-4">
      <div>
        <PageTitle className="mb-1">Undo and history</PageTitle>
        <AboutPage page="Undo and history" />
      </div>
      {ro.readOnly && <div className="[&_.text-note]:text-copy"><ReadOnlyNote ro={ro} what="Delete and Restore still show their previews. Their final buttons are off." /></div>}
      <Card panelId="made-all" title="What Bloxsmith made and deleted" span={6} note="from Automate and Site lists">
        <MadeList ro={ro.readOnly} empty="Nothing made with Bloxsmith yet." />
      </Card>
      <FindOther ro={ro.readOnly} />
    </div>
  )
}
