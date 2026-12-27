import TextInput from './ax/TextInput.jsx'
import { useEffect, useRef, useState } from 'react'
import { FeedUnavailable, FIELD_CLS } from './ui.jsx'
import { API_KEY_BOX } from '../lib/secretBox.js'
import { MACHINE_TEXT } from '../lib/machineText.js'
import ThemeSwitch from './ThemeSwitch.jsx'
import DensitySwitch from './DensitySwitch.jsx'
import { UpdateCheck } from './UpdateCheck.jsx'
import AiProviderForm from './AiProviderForm.jsx'
import GroupSwitches from './GroupSwitches.jsx'
import Switch from './Switch.jsx'
import { Drawer } from './ax/Dialog.jsx'
import { authFetch, tokenFetch, vpost } from '../lib/authFetch.js'
import { failureText, refreshFeeds } from '../lib/api.js'
import Button from './ax/Button.jsx'
import './settings.css'

const inCls =
  `${FIELD_CLS} w-full`

// The six sections of the drawer, in the order they are listed.
const SECTIONS = [
  { id: 'general', label: 'General' },
  { id: 'connections', label: 'Connections' },
  { id: 'write', label: 'Allow changes' },
  { id: 'integrations', label: 'Integrations' },
  { id: 'updates', label: 'Updates' },
  { id: 'security', label: 'Security' },
]

// What a section is called and what it is for.
function SectionTitle({ children, says }) {
  return (
    <div className="mb-4">
      <h3 className="text-[length:var(--text-title)] font-semibold leading-snug tracking-tight text-txt">{children}</h3>
      <p className="text-copy text-muted mt-1">{says}</p>
    </div>
  )
}

// Test MCP: forget what Bloxsmith remembered about the Infoblox MCP for this
// key (a refusal, timeouts), ask it once with a call that reads and writes
// nothing, and say how that went. The panels then read again, MCP first.
// `access` says whether this key can read and write through the MCP or only
// read, from its Infoblox groups (go/internal/server/via.go readMCPAccess).
function McpTest() {
  const [state, setState] = useState({ busy: false, ok: null, message: '', access: '' })
  const run = async () => {
    setState({ busy: true, ok: null, message: '', access: '' })
    try {
      const r = await fetch('/api/mcp/test', { cache: 'no-store' })
      const j = await r.json()
      setState({ busy: false, ok: !!j.ok, message: j.message || '', access: j.access || '' })
      refreshFeeds()
    } catch {
      setState({ busy: false, ok: false, message: 'Bloxsmith could not reach its own server to run the test.', access: '' })
    }
  }
  return (
    <div className="mt-2">
      <div className="text-copy font-medium mb-1">Infoblox MCP</div>
      <p className="text-note text-dim mb-2">
        Bloxsmith reads through the Infoblox MCP first and uses the Infoblox API only when it has to. The line under each panel says which.
      </p>
      <Button onClick={run} disabled={state.busy} label={state.busy ? 'Testing…' : 'Test MCP'} />
      {state.message && (
        <p role="status" className="text-note mt-1.5" style={{ color: state.ok ? 'var(--color-ok)' : 'var(--color-muted)' }}>
          {state.message}
          {state.access && <span className="block text-muted">{state.access}</span>}
        </p>
      )}
    </div>
  )
}

export default function TenantManager({ onClose, onOpenHelp, onOpenSetup, initialSection }) {
  // Opened with no section, or by an old link to one that is gone, it shows General.
  const [section, setSection] = useState(SECTIONS.some((s) => s.id === initialSection) ? initialSection : 'general')
  const [role, setRole] = useState(null)
  const isAdmin = role === 'admin'
  useEffect(() => {
    let live = true
    let seq = 0
    const loadRole = async () => {
      const mine = ++seq
      setRole(null)
      const r = await authFetch('/api/whoami', { cache: 'no-store' })
      if (live && mine === seq) setRole(r.ok ? r.data?.role : null)
    }
    loadRole()
    window.addEventListener('bx:token-changed', loadRole)
    return () => { live = false; window.removeEventListener('bx:token-changed', loadRole) }
  }, [])
  const [status, setStatus] = useState(null)
  const [statusError, setStatusError] = useState(false)
  const [dashToken, setDashToken] = useState(() => localStorage.getItem('dashToken') || '')
  const [confirmRm, setConfirmRm] = useState(null)
  const [locking, setLocking] = useState(false)
  const [lockErr, setLockErr] = useState('')
  const [writeTarget, setWriteTarget] = useState(null)
  const [writeTargetError, setWriteTargetError] = useState(null)
  const [confirmGrant, setConfirmGrant] = useState(false)
  const [grantBusy, setGrantBusy] = useState(false)
  const [grantErr, setGrantErr] = useState('')
  const [reportBusy, setReportBusy] = useState(false)
  const reportSaving = useRef(false)
  const [reportErr, setReportErr] = useState('')

  const [add, setAdd] = useState({ open: false, label: '', key: '', groq: '', err: '', busy: false, test: '' })
  const [edit, setEdit] = useState(null) // { id, label, key, err, busy, test }
  // `key` is the typed secret and never anything the server sent — there is no
  // route that returns it. `stored` tracks only WHETHER one is saved, which is
  // all the UI needs to choose between "paste token" and "type to replace it",
  // and it is the one fact about the key that is safe to hold in React state.
  const [axur, setAxur] = useState({ key: '', stored: false, busy: false, err: '', msg: '' })
  const [kentik, setKentik] = useState({ email: '', token: '', stored: false, busy: false, err: '', msg: '' })

  const load = () => {
    // A failed status read must not read as "no tenants saved" — that's a
    // real answer ("you have zero"), this is "we don't know".
    fetch('/api/vault/status', { cache: 'no-store' })
      .then((r) => { if (!r.ok) throw new Error(failureText(r.status, 'read the saved accounts')); return r.json() })
      .then((d) => {
        setStatus(d)
        setStatusError(false)
        // Only WHETHER a key is stored — the server has no route that returns
        // the key itself. Merged rather than assigned so a reload cannot wipe a
        // secret the operator is part-way through typing.
        setAxur((a) => ({ ...a, stored: !!d.hasAxur }))
        setKentik((k) => ({ ...k, stored: !!d.hasKentik }))
      })
      .catch(() => setStatusError(true))
    // Which tenant a write would land in, and whether it has been opted in.
    // Three outcomes, kept distinct: writable, read-only, and "we could not
    // work out where a write would go" — the last is not read-only, it is
    // unknown, and it must not render as though we checked and it was fine.
    fetch('/api/vault/write-target', { cache: 'no-store' })
      .then((r) => { if (!r.ok) throw new Error(failureText(r.status, 'check where changes would go')); return r.json() })
      .then((d) => { setWriteTarget(d); setWriteTargetError(null) })
      .catch(() => setWriteTargetError('Could not read the write permission — retry.'))
  }

  useEffect(() => { load() }, [])

  // ---- modal behaviour -----------------------------------------------------
  //
  // This sheet is the only route to the version, the theme switch and the
  // density switch, and it shipped as a bare div.fixed: no dialog role, no focus move, no trap, and Escape did nothing.
  // Measured before this change: 177 Tab presses from the "…" that opens it to
  // its own ✕. On a phone that is not a slow route, it is no route.
  //
  // Focus goes to the panel itself rather than to the first control, so what a
  // screen reader reads on open is the dialog and its name, not "Close button"
  // with no idea what would be closed. App.jsx owns the other half — the
  // background goes inert, and focus returns to the "…" on close.
  const panelRef = useRef(null)

  // Closing unmounts the sheet and with it every busy guard, so a reopened sheet
  // could remove a key that is still being saved. It stays open during a save.
  const saving = reportBusy || add.busy || !!edit?.busy || axur.busy || kentik.busy
  const closeIfIdle = () => { if (!saving) onClose() }
  // The pressed button is disabled during a save, which drops keyboard focus out
  // of the sheet. Bring it back, or Escape stops working once the save ends.
  useEffect(() => {
    if (!saving && document.activeElement === document.body) panelRef.current?.focus()
  }, [saving])

  const tenants = (status && status.tenants) || []
  const activeId = status && status.active
  // "Is the connection I am ON right now actually working?" — a different
  // question from the per-key Test buttons below, which judge a key the operator
  // has just typed into the add/edit form. /api/vault/conn-test runs TestKey
  // against the ACTIVE stored key, and until #152 nothing in the UI asked it, so
  // an operator staring at a wall of "feed unavailable" panels had no way to
  // tell a broken tenant from a broken upstream.
  const [connTest, setConnTest] = useState({ busy: false, result: '' })
  // Why the last remove of a saved tenant failed.
  const [tenantErr, setTenantErr] = useState('')
  // Which saved integration login is waiting on Remove / Keep.
  const [confirmKey, setConfirmKey] = useState(null)

  const saveToken = (v) => {
    setDashToken(v)
    if (v) localStorage.setItem('dashToken', v)
    else localStorage.removeItem('dashToken')
    // Refresh the role-dependent settings when the token changes.
    window.dispatchEvent(new Event('bx:token-changed'))
  }

  const remove = async (id) => {
    setTenantErr('')
    const { ok, data } = await vpost('/api/vault/tenant-remove', { id })
    setConfirmRm(null)
    if (ok && data.ok) load()
    else setTenantErr(data.error || 'Could not remove that connection.')
  }

  const submitAdd = async () => {
    if (!add.key) return
    setAdd((a) => ({ ...a, err: '', busy: true }))
    const { ok, data } = await vpost('/api/vault/tenant', { label: add.label, key: add.key, groq: add.groq || undefined })
    if (ok && data.ok) {
      setAdd({ open: false, label: '', key: '', groq: '', err: '', busy: false, test: '' })
      load()
    } else {
      setAdd((a) => ({ ...a, busy: false, err: data.error || 'Could not add connection.' }))
    }
  }

  // saveAxur and clearAxur share one route; an empty key is how the server is
  // told to clear. They are two buttons rather than one, because "Save" with an
  // empty box is not a gesture anyone reads as "delete my key".
  const putAxur = async (key, doneMsg) => {
    setAxur((a) => ({ ...a, busy: true, err: '', msg: '' }))
    const { ok, data } = await vpost('/api/vault/axur', { key })
    if (ok && data.ok) {
      // The typed secret is dropped on success and never held for a retry: a
      // saved key has no reason to stay in memory, and the box going empty is
      // also the clearest signal that the save landed.
      setAxur({ key: '', stored: !!data.stored, busy: false, err: '', msg: doneMsg })
      return
    }
    const err =
      data.error === 'locked'
        ? 'The vault is locked — unlock it first, then save the key.'
        : data.error || 'Could not save the Axur key.'
    setAxur((a) => ({ ...a, busy: false, err }))
  }

  const saveAxur = () => putAxur(axur.key, 'Axur key saved.')

  // The wording is exact about what removal does. If AXUR_API_KEY is set in the
  // environment, clearing the vault entry falls back to it rather than turning
  // Axur off, and `stored` coming back false is the only way to see which
  // happened. Promising "Axur disabled" here would be a guess.
  const clearAxur = () => putAxur('', 'Axur key removed from the vault.')

  // Kentik's login is two values sent together; the server refuses half of one.
  // Same rules as Axur above: the typed token is dropped once saved.
  const putKentik = async (email, token, doneMsg) => {
    setKentik((k) => ({ ...k, busy: true, err: '', msg: '' }))
    const { ok, data } = await vpost('/api/vault/kentik', { email, token })
    if (ok && data.ok) {
      setKentik({ email: '', token: '', stored: !!data.stored, busy: false, err: '', msg: doneMsg })
      return
    }
    const err =
      data.error === 'locked'
        ? 'The vault is locked — unlock it first, then save the login.'
        : data.error || 'Could not save the Kentik login.'
    setKentik((k) => ({ ...k, busy: false, err }))
  }

  const testAddKey = async () => {
    if (!add.key) return
    setAdd((a) => ({ ...a, test: 'Testing…' }))
    const tested = add.key
    const { ok, data } = await vpost('/api/vault/test-key', { key: tested })
    // unverified: the request never reached CSP (offline/VPN/proxy/timeout) —
    // the key was never judged, so this must not read as "rejected".
    const test =
      ok && data.ok
        ? 'Key valid' + (data.name ? ' — ' + data.name : '')
        : data.unverified
          ? 'Unverified: could not verify — check connectivity and try again'
          : 'Invalid: ' + (data.error || 'rejected')
    // Only onto the form and key it tested.
    setAdd((a) => (a.open && a.key === tested ? { ...a, test } : a))
  }

  const testConnection = async () => {
    // Guarded rather than merely disabled: a double-press or an Enter on a
    // focused button can fire twice before React re-renders.
    if (connTest.busy) return
    setConnTest({ busy: true, result: '' })
    const { ok, data } = await vpost('/api/vault/conn-test', {})
    // The same three-way reading the per-key tests use, and for the same
    // reason. `unverified` means the request never reached CSP, so the
    // connection was never judged — reporting that as "rejected" would send
    // somebody to replace a key that is fine.
    //
    // No key material is sent or shown: the request body is empty, the server
    // reads the active key itself, and only its verdict and the tenant NAME
    // come back.
    const result =
      ok && data.ok
        ? 'Connected' + (data.name ? ' — ' + data.name : '')
        : data.unverified
          ? 'Unverified: could not reach the service — check connectivity and try again'
          : 'Not connected: ' + (data.error || 'rejected')
    setConnTest({ busy: false, result })
  }

  const openEdit = (t) => setEdit({ id: t.id, label: t.label, key: '', err: '', busy: false, test: '' })

  const submitEdit = async () => {
    if (!edit.key) return
    setEdit((e) => ({ ...e, err: '', busy: true }))
    const { ok, data } = await vpost('/api/vault/tenant-update', { id: edit.id, label: edit.label, key: edit.key })
    if (ok && data.ok) {
      setEdit(null)
      load()
    } else {
      setEdit((e) => e && { ...e, busy: false, err: data.error || 'Could not replace key.' })
    }
  }

  const testEditKey = async () => {
    if (!edit.key) return
    setEdit((e) => ({ ...e, test: 'Testing…' }))
    const { id: testedId, key: tested } = edit
    const { ok, data } = await vpost('/api/vault/test-key', { key: tested })
    // unverified: the request never reached CSP (offline/VPN/proxy/timeout) —
    // the key was never judged, so this must not read as "rejected".
    const test =
      ok && data.ok
        ? 'Key valid' + (data.name ? ' — ' + data.name : '')
        : data.unverified
          ? 'Unverified: could not verify — check connectivity and try again'
          : 'Invalid: ' + (data.error || 'rejected')
    // Only onto the form and key it tested; that form may have closed.
    setEdit((e) => (e?.id === testedId && e.key === tested ? { ...e, test } : e))
  }

  // Grant or revoke write permission for the tenant a write would currently
  // land in. No id is sent: the server resolves the same identity it enforces
  // against, so the UI cannot grant permission for a different tenant than the
  // one it is showing.
  const setWritable = async (on) => {
    setGrantBusy(true)
    setGrantErr('')
    const { ok, data } = await vpost('/api/vault/tenant-writable', { writable: on })
    setGrantBusy(false)
    setConfirmGrant(false)
    if (ok && data.ok) {
      load()
      // The tenant chip in the top bar shows this same permission; tell it now
      // rather than letting it wait out its poll with the old answer.
      window.dispatchEvent(new Event('bx:write-target'))
    } else setGrantErr(data.error || 'Could not change the write permission.')
  }

  // The change-reference switch, for the same tenant the box above names.
  const setRequireRef = async (on) => {
    setGrantErr('')
    const { ok, data } = await vpost('/api/vault/tenant-require-ref', { require_ref: on })
    if (ok && data.ok) {
      load()
      window.dispatchEvent(new Event('bx:write-target'))
    } else setGrantErr(data.error || 'Could not change the change-reference setting.')
  }

  const setHealthReport = async (on) => {
    if (!isAdmin || reportSaving.current) return
    reportSaving.current = true
    setReportBusy(true)
    setReportErr('')
    const { ok, data } = await vpost('/api/vault/tenant-health-report', { health_report: on })
    reportSaving.current = false
    setReportBusy(false)
    if (ok && data.ok) {
      setWriteTarget(t => ({ ...t, health_report: on }))
      window.dispatchEvent(new Event('bx:write-target'))
    } else setReportErr(data.error || 'Could not change the report setting.')
  }

  const lockNow = async () => {
    if (saving) return
    setLocking(true)
    setLockErr('')
    // Only a 2xx means the vault is locked. On a refusal or a dropped
    // connection the vault is still open, so the drawer stays and says so.
    let r = null
    try {
      r = await tokenFetch('/api/vault/lock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    } catch {
      r = null
    } finally {
      setLocking(false)
    }
    if (r && r.ok) {
      window.dispatchEvent(new Event('bx:vault-locked'))
      onClose()
    } else if (r && (r.status === 401 || r.status === 403)) {
      // The usual refusal: the Dashboard token above is empty or wrong.
      setLockErr('Bloxsmith refused to lock the vault, so it is still unlocked. Check the Dashboard token above and try again.')
    } else if (r) {
      setLockErr(failureText(r.status, 'lock the vault, so it is still unlocked'))
    } else {
      setLockErr('Could not reach Bloxsmith to lock the vault. It is still unlocked. Try again in a moment.')
    }
  }

  return (
    <Drawer appearance="settings" panelRef={panelRef} onClose={closeIfIdle} aria-label="Settings" aria-labelledby="tm-title">
        <div className="shrink-0 flex items-center px-5 py-3 border-b border-line-2">
          <h2 id="tm-title" className="text-[length:var(--text-title)] font-semibold">Settings</h2>
          <span className="flex-1" />
          <button className="w-8 h-8 text-muted text-copy hover:text-txt disabled:opacity-50" disabled={saving} onClick={onClose} aria-label="Close">✕</button>
        </div>

        {/* The small lines here are 12.5px, not the 11px text-note is elsewhere: these are sentences people read before they save a key or allow changes. */}
        <div className="flex-1 min-h-0 flex flex-col" style={{ '--text-note': 'var(--text-hint)' }}>
          {/* The section list: rows of tabs that wrap, so every section is in view
              on a 320px phone. A row that scrolled sideways hid four of them
              behind a cut-off word. */}
          <nav
            aria-label="Settings sections"
            className="shrink-0 flex flex-wrap gap-1 px-5 py-3 border-b border-line-2"
          >
            {SECTIONS.map((s) => (
              <button
                key={s.id}
                type="button"
                aria-current={section === s.id ? 'true' : undefined}
                onClick={() => setSection(s.id)}
                className={
                  'shrink-0 h-8 px-3 rounded-control text-copy text-left whitespace-nowrap aria-[current]:ring-1 aria-[current]:ring-inset aria-[current]:ring-accent-mark ' +
                  (section === s.id ? 'bg-pick-bg text-txt font-medium' : 'text-muted hover:bg-fill-row-hover hover:text-txt')
                }
              >
                {s.label}
              </button>
            ))}
          </nav>

          {/* ALL SIX PANES STAY MOUNTED; the five that are not showing are hidden.
              Unmounting them would throw away a half-typed connection key, an Axur
              key, an unconfirmed grant and an update check in progress every time
              the reader looked at another section. Hidden panes are display:none,
              so they are out of the Tab order (the trap below skips what is not
              displayed) and out of the accessibility tree. */}
          <div className="flex-1 min-w-0 overflow-y-auto p-5">
            <section className={section === 'general' ? '' : 'hidden'} aria-label="General">
            <SectionTitle says="Choose how Bloxsmith looks and which parts of it show.">General</SectionTitle>
              <div className="set-row"><h4>Look</h4><ThemeSwitch /></div>
              <div className="set-row"><h4>Density</h4><DensitySwitch /></div>
              <h4 className="set-parts">Parts</h4>
              <p className="text-note text-muted mb-1">Untick a part and its pages leave the menu, and the server refuses its reads and changes. Nothing is deleted.</p>
              <GroupSwitches />
              {/* The one door to the "What these controls do" dialog: a settings
                  panel holds controls, and the manual is a click away. It closes
                  this sheet and opens the dialog rather than stacking two; App.jsx
                  sends focus back to the Settings button. */}
              <button
                type="button"
                disabled={saving}
                onClick={onOpenHelp}
                aria-haspopup="dialog"
                className="block mt-4 text-left text-note font-medium text-link hover:underline underline-offset-2"
              >
                What these controls do
              </button>
            </section>

            <section className={section === 'connections' ? '' : 'hidden'} aria-label="Connections">
            <SectionTitle says="Add, change, remove or test a saved connection.">Connections</SectionTitle>
            {onOpenSetup && (
              <p className="text-note text-muted mb-3">
                AI answers and your logo are on one list:{' '}
                <button type="button" disabled={saving} onClick={onOpenSetup} className="text-link underline underline-offset-2 disabled:opacity-50">Setup checklist</button>
              </p>
            )}
              {add.open ? (
            <div>
              <h3 className="text-note font-semibold mb-2">Add a connection</h3>
              <label htmlFor="tm-add-key" className="block text-note text-dim mb-1">Infoblox API key</label>
              <TextInput
                id="tm-add-key"
                className={inCls}
                type="password"
                {...API_KEY_BOX}
                value={add.key}
                onChange={(e) => setAdd((a) => ({ ...a, key: e.target.value, test: '' }))}
                placeholder="paste token"
                autoFocus
              />
              <label htmlFor="tm-add-label" className="block text-note text-dim mt-2 mb-1">Name (optional)</label>
              <TextInput id="tm-add-label" className={inCls} value={add.label} onChange={(e) => setAdd((a) => ({ ...a, label: e.target.value }))} />
              <label htmlFor="tm-add-groq" className="block text-note text-dim mt-2 mb-1">Groq API key (optional)</label>
              <TextInput
                id="tm-add-groq"
                className={inCls}
                type="password"
                {...API_KEY_BOX}
                value={add.groq}
                onChange={(e) => setAdd((a) => ({ ...a, groq: e.target.value }))}
              />
              {add.test && (
                <div
                  role="status"
                  className={
                    'mt-2 text-note ' +
                    (add.test.startsWith('Key valid')
                      ? 'text-ok'
                      : add.test === 'Testing…' || add.test.startsWith('Unverified')
                        ? 'text-dim'
                        : 'text-crit')
                  }
                >
                  {add.test}
                </div>
              )}
              {add.err && <div role="alert" className="mt-2 text-note text-crit">{add.err}</div>}
              <div className="flex gap-2 mt-3">
                <Button variant="primary" className="flex-1" onClick={submitAdd} disabled={add.busy || !add.key} aria-describedby={add.key ? undefined : 'tm-add-why'}
                  label={add.busy ? 'Adding…' : 'Add'} />
                <Button onClick={testAddKey} disabled={!add.key} label="Test" />
                <Button disabled={add.busy} onClick={() => setAdd({ open: false, label: '', key: '', groq: '', err: '', busy: false, test: '' })} label="Cancel" />
              </div>
              {!add.key && <p id="tm-add-why" className="mt-2 text-note text-muted">Paste an API key to add the connection.</p>}
            </div>
              ) : edit ? (
            <div>
              <h3 className="text-note font-semibold mb-2">Replace key for {edit.label || 'connection'}</h3>
              <label htmlFor="tm-edit-key" className="block text-note text-dim mb-1">New Infoblox API key</label>
              <TextInput
                id="tm-edit-key"
                className={inCls}
                type="password"
                {...API_KEY_BOX}
                value={edit.key}
                onChange={(e) => setEdit((s) => ({ ...s, key: e.target.value, test: '' }))}
                autoFocus
              />
              {edit.test && (
                <div
                  role="status"
                  className={
                    'mt-2 text-note ' +
                    (edit.test.startsWith('Key valid')
                      ? 'text-ok'
                      : edit.test === 'Testing…' || edit.test.startsWith('Unverified')
                        ? 'text-dim'
                        : 'text-crit')
                  }
                >
                  {edit.test}
                </div>
              )}
              {edit.err && <div role="alert" className="mt-2 text-note text-crit">{edit.err}</div>}
              <div className="flex gap-2 mt-3">
                <Button variant="primary" className="flex-1" onClick={submitEdit} disabled={edit.busy || !edit.key}
                  label={edit.busy ? 'Replacing…' : 'Replace key'} />
                <Button onClick={testEditKey} disabled={!edit.key} label="Test" />
                <Button disabled={edit.busy} onClick={() => setEdit(null)} label="Cancel" />
              </div>
            </div>
              ) : (
                <>
                <div className="text-note text-dim mb-2">To switch account, use the account button at the bottom of the left menu.</div>
                {statusError ? (
                  <div className="mb-3">
                    <FeedUnavailable label="Saved connections unavailable" reason="Could not read the saved connections. Try again." onRetry={load} />
                  </div>
                ) : (
                <div className="space-y-1 mb-3">
                  {tenants.map((t) => (
                    <div key={t.id} className="flex items-center gap-1">
                      {confirmRm === t.id ? (
                        <div className="flex-1 flex items-center gap-2 px-2.5 py-1.5 rounded-control bg-[var(--pill-crit-bg)] border border-crit">
                          <span className="flex-1 text-note text-crit">Remove {t.label}?</span>
                          <Button variant="destructive" aria-label={`Confirm remove ${t.label}`} onClick={() => remove(t.id)} label="Remove" />
                          <Button aria-label={`Keep ${t.label}`} onClick={() => setConfirmRm(null)} label="Keep account" />
                        </div>
                      ) : (
                        <>
                          <span className="flex-1 min-w-0 py-1.5 text-copy text-field-txt">
                            <span className="block break-words">{t.label}</span>
                            {t.id === activeId && <span className="block text-note text-muted">In use now</span>}
                          </span>
                          <Button aria-label={`Change key for ${t.label}`} onClick={() => openEdit(t)} label="Change key" />
                          <Button aria-label={`Remove ${t.label}`} onClick={() => setConfirmRm(t.id)} label="Remove" />
                        </>
                      )}
                    </div>
                  ))}
                  {tenants.length === 0 && <div className="text-note text-dim px-1">No connections saved.</div>}
                </div>
                )}
                {tenantErr && <div role="alert" className="mb-3 text-note text-crit">{tenantErr}</div>}
                {activeId && (
                  <div className="mb-3">
                    <Button className="w-full" disabled={connTest.busy} onClick={testConnection}
                      label={connTest.busy ? 'Testing connection…' : 'Test active connection'} />
                    {connTest.result && <div role="status" className="text-note text-muted px-1 pt-1.5">{connTest.result}</div>}
                  </div>
                )}
                <Button className="w-full mb-4" onClick={() => setAdd((a) => ({ ...a, open: true }))} label="+ Add connection" />

                </>
              )}
              <McpTest />
            </section>

            <section className={section === 'write' ? '' : 'hidden'} aria-label="Allow changes">
            <SectionTitle says="Say whether Bloxsmith may change this account.">Allow changes</SectionTitle>
              {/* Per-tenant write lock. Tenants are read-only until opted in, so
                  this is the only place the dangerous routes can be turned on.
                  See go/internal/vault/writelock.go. */}
              <div className="text-note text-dim mb-2">Changing this account</div>
              {writeTargetError ? (
                <div className="mb-4">
                  <FeedUnavailable label="Write permission unknown" reason={writeTargetError} />
                </div>
              ) : !writeTarget ? (
                <div className="text-note text-dim px-1 mb-4">Checking…</div>
              ) : !writeTarget.known ? (
                <div className="mb-4">
                  <FeedUnavailable
                    label="Cannot tell which account a change would reach"
                    reason={(writeTarget.reason || '') + ' — changes are refused until this resolves.'}
                  />
                </div>
              ) : (
                <div className="mb-4 rounded-control border border-border bg-field p-3">
                  <div className="flex items-center gap-2">
                    <span className="text-note" style={{ color: writeTarget.writable ? 'var(--color-warn)' : 'var(--color-ok)' }}>
                      {writeTarget.writable ? '● Changes allowed' : '● Look only'}
                    </span>
                    <span className="flex-1" />
                    <span className="text-note text-dim truncate" title={writeTarget.tenant}>
                      {writeTarget.label || writeTarget.tenant}
                    </span>
                  </div>
                  <div className="text-note text-dim mt-1.5">
                    {writeTarget.writable
                      ? 'Jobs that build, edit or remove items will really change this account.'
                      : 'Jobs that build, edit or remove items are refused. Nothing here can change this account.'}
                  </div>
                  {grantErr && <div role="alert" className="mt-2 text-note text-crit">{grantErr}</div>}
                  <fieldset disabled={reportBusy || !isAdmin} className="mt-3 pt-3 border-t border-card-border text-copy">
                    <Switch checked={!!writeTarget.health_report} onChange={setHealthReport}
                      label={<span className="font-medium">Show the Grid health report</span>} />
                    <p className="text-copy text-muted mt-1">
                      {writeTarget.health_report
                        ? 'On: the Grid health report page shows in the menu. It reads your Infoblox Portal and changes nothing.'
                        : 'Off: the page is hidden from the menu. Nothing is read until you turn it on.'}
                    </p>
                    {!isAdmin && <p className="text-copy text-muted mt-1">Only an admin can change this</p>}
                    {reportBusy && <p role="status">Saving…</p>}
                    {reportErr && <p role="alert" className="text-crit">{reportErr}</p>}
                  </fieldset>
                  {writeTarget.writable ? (
                    <>
                    <Button className="w-full mt-2.5" disabled={grantBusy} onClick={() => setWritable(false)}
                      label={grantBusy ? 'Saving…' : 'Make look only'} />
                    <div className="mt-3 pt-3 border-t border-card-border">
                      <Switch
                        checked={!!writeTarget.require_ref}
                        onChange={setRequireRef}
                        label={<span className="font-medium">Ask for a change reference</span>}
                      />
                      <div className="text-note text-dim mt-1">
                        {writeTarget.require_ref
                          ? 'Every change to this account needs a ticket number, such as CHG0012345. It is saved on what you make, and in the history. Previews never ask.'
                          : 'Off. Changes can be made without a ticket number.'}
                      </div>
                      {writeTarget.require_ref && (
                        <div className="text-note text-dim mt-1.5">
                          Deleting and tearing down need one too. An edit saves the ticket at the start of the comment.
                        </div>
                      )}
                    </div>
                    </>
                  ) : confirmGrant ? (
                    <div className="mt-2.5">
                      <div className="text-note mb-2" style={{ color: 'var(--color-warn)' }}>
                        This lets Bloxsmith delete real DNS zones, networks and address blocks in{' '}
                        {writeTarget.label || writeTarget.tenant}. Only do this on an account you own.
                      </div>
                      <div className="flex gap-2">
                        <Button variant="destructive" className="flex-1" disabled={grantBusy} onClick={() => setWritable(true)}
                          label={grantBusy ? 'Saving…' : 'Yes, allow changes'} />
                        <Button onClick={() => { setConfirmGrant(false); setGrantErr('') }} label="Cancel" />
                      </div>
                    </div>
                  ) : (
                    <Button className="w-full mt-2.5" onClick={() => setConfirmGrant(true)} label="Allow changes to this account…" />
                  )}
                </div>
              )}

            </section>

            <section className={section === 'integrations' ? '' : 'hidden'} aria-label="Integrations">
            <SectionTitle says="Save the keys for the other services Bloxsmith can use.">Integrations</SectionTitle>
              {/* Axur, the brand-protection vendor. Its own section, deliberately
                  NOT a field on "Add connection" where the Groq key lives: this
                  credential belongs to the deployment, not to any one Infoblox
                  tenant, and it does not change when you switch tenants. */}
              <div className="text-copy font-medium mb-2">Axur (brand protection)</div>
              <div className="mb-4 rounded-control border border-border bg-field p-3">
                <label htmlFor="tm-axur-key" className="block text-note text-dim mb-1">Axur API key</label>
                {/* NEVER prefilled from the server, and no route would return it.
                    A password field that arrives populated invites a reader to
                    believe they can read it back, and puts a live secret in the
                    DOM for anything on the page to find. */}
                <TextInput
                  id="tm-axur-key"
                  className={inCls}
                  type="password"
                  {...API_KEY_BOX}
                  value={axur.key}
                  onChange={(e) => setAxur((a) => ({ ...a, key: e.target.value, msg: '', err: '' }))}
                  placeholder={axur.stored ? 'a key is saved — type to replace it' : 'paste token'}
                />
                <div className="text-note text-dim mt-1.5">
                  Encrypted in the vault, the way your Infoblox keys are. Paste the token on its own;
                  the &ldquo;Bearer&rdquo; word is added for you.
                </div>
                {axur.err && <div role="alert" className="mt-2 text-note text-crit">{axur.err}</div>}
                {axur.msg && <div role="status" className="mt-2 text-note text-ok">{axur.msg}</div>}
                <div className="flex gap-2 mt-2">
                  <Button variant="primary" className="flex-1" onClick={saveAxur} disabled={axur.busy || !axur.key}
                    label={axur.busy ? 'Saving…' : 'Save Axur key'} />
                  {axur.stored && confirmKey !== 'axur' && (
                    <Button onClick={() => setConfirmKey('axur')} disabled={axur.busy} label="Remove Axur key" />
                  )}
                </div>
                {axur.stored && confirmKey === 'axur' && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 px-2.5 py-1.5 rounded-control bg-[var(--pill-crit-bg)] border border-crit">
                    <span className="flex-1 text-note text-crit">Remove the saved Axur key?</span>
                    <Button variant="destructive" disabled={axur.busy} aria-label="Confirm remove Axur key" onClick={() => { setConfirmKey(null); clearAxur() }} label="Remove" />
                    <Button aria-label="Keep Axur key" onClick={() => setConfirmKey(null)} label="Keep key" />
                  </div>
                )}
              </div>

              <div className="text-copy font-medium mb-2">Kentik (network traffic)</div>
              <div className="mb-4 rounded-control border border-border bg-field p-3">
                <label htmlFor="tm-kentik-email" className="block text-note text-dim mb-1">Kentik login email</label>
                <TextInput
                  id="tm-kentik-email"
                  className={inCls}
                  type="email"
                  {...MACHINE_TEXT}
                  value={kentik.email}
                  onChange={(e) => setKentik((k) => ({ ...k, email: e.target.value, msg: '', err: '' }))}
                  placeholder={kentik.stored ? 'a login is saved — type to replace it' : 'you@example.com'}
                />
                <label htmlFor="tm-kentik-token" className="block text-note text-dim mb-1 mt-2">Kentik API token</label>
                {/* Never prefilled, for the reason given on the Axur box above. */}
                <TextInput
                  id="tm-kentik-token"
                  className={inCls}
                  type="password"
                  {...API_KEY_BOX}
                  value={kentik.token}
                  onChange={(e) => setKentik((k) => ({ ...k, token: e.target.value, msg: '', err: '' }))}
                  placeholder={kentik.stored ? 'a token is saved — type to replace it' : 'paste token'}
                />
                <div className="text-note text-dim mt-1.5">
                  Encrypted in the vault. Used by search: look up an IP to see its traffic for the last hour.
                </div>
                {kentik.err && <div role="alert" className="mt-2 text-note text-crit">{kentik.err}</div>}
                {kentik.msg && <div role="status" className="mt-2 text-note text-ok">{kentik.msg}</div>}
                <div className="flex gap-2 mt-2">
                  <Button variant="primary" className="flex-1" onClick={() => putKentik(kentik.email, kentik.token, 'Kentik login saved.')}
                    disabled={kentik.busy || !kentik.email || !kentik.token} label={kentik.busy ? 'Saving…' : 'Save Kentik login'} />
                  {kentik.stored && confirmKey !== 'kentik' && (
                    <Button onClick={() => setConfirmKey('kentik')} disabled={kentik.busy} label="Remove Kentik login" />
                  )}
                </div>
                {kentik.stored && confirmKey === 'kentik' && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 px-2.5 py-1.5 rounded-control bg-[var(--pill-crit-bg)] border border-crit">
                    <span className="flex-1 text-note text-crit">Remove the saved Kentik login?</span>
                    <Button variant="destructive" disabled={kentik.busy} aria-label="Confirm remove Kentik login" onClick={() => { setConfirmKey(null); putKentik('', '', 'Kentik login removed from the vault.') }} label="Remove" />
                    <Button aria-label="Keep Kentik login" onClick={() => setConfirmKey(null)} label="Keep login" />
                  </div>
                )}
              </div>

              {/* The AI tab's provider. Any provider that takes OpenAI-style
                  chat requests works; Claude's API does, at the address below. */}
              <div className="text-copy font-medium mb-2">AI provider (for Ask AI)</div>
              <div className="mb-4">
                <AiProviderForm llm={status?.llm} inContainer={!!status?.inContainer} idPrefix="tm-ai" />
              </div>

            </section>

            <section className={section === 'updates' ? '' : 'hidden'} aria-label="Updates">
            <SectionTitle says="See which version is running and when it updates.">Updates</SectionTitle>
              {/* Same shape as General — section label, then controls.
                  The running version lives HERE and nowhere else in this sheet:
                  it used to sit alone in the footer, and printing it twice inside
                  one 420px panel would invite the reader to check whether the two
                  agreed. `version` is the /api/vault/status reading, kept as the
                  fallback for a server too old to answer the check endpoint at
                  all — otherwise a failed check would take the version off screen
                  with it. */}
              <UpdateCheck version={(status && status.version) || ''} />

            </section>

            <section className={section === 'security' ? '' : 'hidden'} aria-label="Security">
            <SectionTitle says="Enter the token for admin actions, or lock your saved keys.">Security</SectionTitle>
              <label htmlFor="tm-dash-token" className="block text-copy font-medium mb-2">Dashboard token</label>
              <TextInput
                id="tm-dash-token"
                className={inCls + ' mb-4'}
                type="password"
                {...API_KEY_BOX}
                value={dashToken}
                onChange={(e) => saveToken(e.target.value)}
                placeholder="X-Auth-Token for lock/admin actions"
              />

              <Button className="w-full" onClick={lockNow} disabled={locking} label={locking ? 'Locking…' : 'Lock vault now'} />
              {lockErr && <div role="alert" className="mt-2 text-note text-crit">{lockErr}</div>}
            </section>
          </div>
        </div>
    </Drawer>
  )
}
