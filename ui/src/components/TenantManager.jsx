import TextInput from './ax/TextInput.jsx'
import { useEffect, useRef, useState } from 'react'
import { FeedUnavailable, FIELD_CLS } from './ui.jsx'
import { API_KEY_BOX } from '../lib/secretBox.js'
import { MACHINE_TEXT } from '../lib/machineText.js'
import ThemeSwitch from './ThemeSwitch.jsx'
import DensitySwitch from './DensitySwitch.jsx'
import { UpdateCheck } from './UpdateCheck.jsx'
import AiProviderForm from './AiProviderForm.jsx'
import PurposeChoice from './PurposeChoice.jsx'
import GroupSwitches from './GroupSwitches.jsx'
import Switch from './Switch.jsx'
import { dialogKeyDown } from '../lib/focusTrap.js'
import { authFetch, tokenFetch, vpost } from '../lib/authFetch.js'
import { failureText, refreshFeeds } from '../lib/api.js'
import { writeFailureText } from '../lib/writeFailure.js'

const inCls =
  `${FIELD_CLS} w-full`
const rowBtn = 'flex-1 min-w-0 flex items-center gap-2 px-2.5 py-1.5 rounded-control text-left text-copy text-field-txt hover:bg-bg'
const miniBtn = 'px-2 py-1 rounded-control border border-border text-note text-muted hover:text-txt hover:border-border-hover'

// The seven sections of the drawer, in the order they are listed.
const SECTIONS = [
  { id: 'connections', label: 'Connections' },
  { id: 'pages', label: 'Pages' },
  { id: 'purpose', label: "What it's for" },
  { id: 'write', label: 'Write access' },
  { id: 'integrations', label: 'Integrations' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'updates', label: 'Updates' },
  { id: 'security', label: 'Security' },
]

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
      <button
        type="button"
        onClick={run}
        disabled={state.busy}
        className="px-2.5 py-1.5 rounded-control border border-border text-copy text-field-txt disabled:opacity-50"
      >
        {state.busy ? 'Testing…' : 'Test MCP'}
      </button>
      {state.message && (
        <p role="status" className="text-note mt-1.5" style={{ color: state.ok ? 'var(--color-ok)' : 'var(--color-muted)' }}>
          {state.message}
          {state.access && <span className="block text-muted">{state.access}</span>}
        </p>
      )}
    </div>
  )
}

export default function TenantManager({ onClose, onOpenHelp, onOpenSetup, initialSection = 'connections' }) {
  const [section, setSection] = useState(initialSection)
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
  const [accounts, setAccounts] = useState([])
  const [accountsError, setAccountsError] = useState(null)
  // 401/403 from the server's account list: the key lacks the scope. Not a
  // fault, so it is said calmly; any other failure keeps the red warning.
  const [accountsNoScope, setAccountsNoScope] = useState(false)
  // /api/accounts returns {accounts, active} and the active id was being
  // dropped, which is why the picker could not show which one you were on.
  const [activeAccount, setActiveAccount] = useState('')
  const [acctSwitchErr, setAcctSwitchErr] = useState('')
  const [dashToken, setDashToken] = useState(() => localStorage.getItem('dashToken') || '')
  const [confirmRm, setConfirmRm] = useState(null)
  const [locking, setLocking] = useState(false)
  const [switchingAcct, setSwitchingAcct] = useState(false)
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
    // go/internal/server/account.go:51 already computes {error,status} on a CSP
    // failure (HTTP 200, accounts:[]) — read and surface them instead of
    // silently collapsing to an empty switcher indistinguishable from "no
    // other accounts".
    fetch('/api/accounts', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        setAccounts(d.accounts || [])
        setActiveAccount(d.active || '')
        setAccountsError(d && d.error ? d.error : null)
        setAccountsNoScope(!!(d && d.error && (d.status === 401 || d.status === 403)))
      })
      .catch(() => { setAccountsError('network error'); setAccountsNoScope(false) })
  }

  useEffect(() => { load() }, [])

  // ---- modal behaviour -----------------------------------------------------
  //
  // This sheet is the only route to tenant switching, the version, the theme
  // switch and the density switch below `lg`, and it shipped as a bare
  // div.fixed: no dialog role, no focus move, no trap, and Escape did nothing.
  // Measured before this change: 177 Tab presses from the "…" that opens it to
  // its own ✕. On a phone that is not a slow route, it is no route.
  //
  // Focus goes to the panel itself rather than to the first control, so what a
  // screen reader reads on open is the dialog and its name, not "Close button"
  // with no idea what would be closed. App.jsx owns the other half — the
  // background goes inert, and focus returns to the "…" on close.
  const panelRef = useRef(null)
  useEffect(() => { panelRef.current?.focus() }, [])

  // Closing unmounts the sheet and with it every busy guard, so a reopened sheet
  // could remove a key that is still being saved. It stays open during a save.
  const saving = reportBusy || add.busy || !!edit?.busy || axur.busy || kentik.busy
  const closeIfIdle = () => { if (!saving) onClose() }
  // The pressed button is disabled during a save, which drops keyboard focus out
  // of the sheet. Bring it back, or Escape stops working once the save ends.
  useEffect(() => {
    if (!saving && document.activeElement === document.body) panelRef.current?.focus()
  }, [saving])
  const onKeyDown = (e) => dialogKeyDown(e, panelRef.current, closeIfIdle)

  const tenants = (status && status.tenants) || []
  const activeId = status && status.active
  // "Is the connection I am ON right now actually working?" — a different
  // question from the per-key Test buttons below, which judge a key the operator
  // has just typed into the add/edit form. /api/vault/conn-test runs TestKey
  // against the ACTIVE stored key, and until #152 nothing in the UI asked it, so
  // an operator staring at a wall of "feed unavailable" panels had no way to
  // tell a broken tenant from a broken upstream.
  const [connTest, setConnTest] = useState({ busy: false, result: '' })
  // Why the last remove or switch of a saved tenant failed.
  const [tenantErr, setTenantErr] = useState('')
  // Which saved integration login is waiting on Remove / Keep.
  const [confirmKey, setConfirmKey] = useState(null)

  const saveToken = (v) => {
    setDashToken(v)
    if (v) localStorage.setItem('dashToken', v)
    else localStorage.removeItem('dashToken')
    // Provision reads the caller's role with this token; tell it to read again.
    window.dispatchEvent(new Event('bx:token-changed'))
  }

  const setActive = async (id) => {
    if (id === activeId) return
    setSwitchingAcct(true)
    setTenantErr('')
    const { ok, data } = await vpost('/api/vault/active', { id })
    if (ok && data.ok) {
      // RELOAD, not load(). load() refreshes this sheet's own state and nothing
      // else, so every panel behind it kept the PREVIOUS tenant's rows until its
      // own poll came round — 15s on some tabs, 60s on others. The server side
      // was never the problem: main.go's authReset rotates the cache, so the
      // next fetch is correct. It is the browser that goes on drawing the
      // account you just left, which is indistinguishable from a frozen
      // dashboard. Same reason ConnStatus reloads.
      window.location.reload()
      return
    }
    setTenantErr(data.error || 'Could not switch to that connection.')
    setSwitchingAcct(false)
  }

  const switchCspAccount = async (id) => {
    setAcctSwitchErr('')
    const r = await tokenFetch('/api/switch-account', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    }).catch(() => null)
    const d = r ? await r.json().catch(() => null) : null
    if (d?.ok) {
      window.location.reload()
      return
    }
    // It used to be `if (d.ok) reload()` and nothing else, so a refusal did
    // NOTHING AT ALL: no reload, no message, the dropdown snapping back to
    // where it was. Measured against the live tenant on 2026-08-20, CSP answers
    // this key with 403 "Account switching requires an interactive User API key
    // with multi-account access" — so the common case was the silent one, and
    // it reads exactly like the dashboard being frozen on stale numbers. The
    // server already puts a plain-English reason in `error`; this shows it.
    // Name the account that was attempted. The select is controlled on the
    // ACTIVE id, so a refusal leaves it showing where you already were — and a
    // bare "could not switch" under a control that looks untouched reads as a
    // click that never registered.
    const attempted = accounts.find((a) => a.id === id)?.name
    const why = writeFailureText(r?.status ?? 0, d, 'switch account')
    setAcctSwitchErr(attempted ? `${attempted}: ${why}` : why)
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
    await tokenFetch('/api/vault/lock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    setLocking(false)
    window.dispatchEvent(new Event('bx:vault-locked'))
    onClose()
  }

  return (
    <div className="fixed inset-0 z-[200] flex justify-end bg-[var(--color-scrim)]" onClick={closeIfIdle} onKeyDown={onKeyDown}>
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tm-title"
        tabIndex={-1}
        className="flex flex-col w-[760px] max-w-full h-full bg-card border-l border-card-border shadow-[var(--shadow-overlay)] outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shrink-0 flex items-center px-5 py-3 border-b border-line-2">
          <h2 id="tm-title" className="text-copy font-semibold">Settings</h2>
          <span className="flex-1" />
          <button className="w-8 h-8 text-muted text-copy hover:text-txt disabled:opacity-50" disabled={saving} onClick={onClose} aria-label="Close">✕</button>
        </div>

        <div className="flex-1 min-h-0 flex flex-col sm:flex-row">
          {/* The section list. A column at `sm` and up, rows of tabs below it that
              wrap, so all six sections are in view on a 320px phone. A row
              that scrolled sideways hid four of them behind a cut-off word. */}
          <nav
            aria-label="Settings sections"
            className="shrink-0 flex flex-wrap sm:flex-nowrap sm:flex-col gap-1 p-3 sm:overflow-y-auto sm:w-[200px] border-b sm:border-b-0 sm:border-r border-line-2"
          >
            {SECTIONS.map((s) => (
              <button
                key={s.id}
                type="button"
                aria-current={section === s.id ? 'true' : undefined}
                onClick={() => setSection(s.id)}
                className={
                  'shrink-0 h-8 px-3 rounded-control text-copy text-left whitespace-nowrap ' +
                  (section === s.id ? 'bg-pick-bg text-txt font-medium' : 'text-muted hover:bg-bg hover:text-txt')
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
            <section className={section === 'connections' ? '' : 'hidden'} aria-label="Connections">
            <h3 className="text-copy font-semibold mb-3">Connections</h3>
            {onOpenSetup && (
              <p className="text-note text-muted mb-3">
                AI answers, the demo server, your logo and templates are on one list:{' '}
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
                <button className="flex-1 px-2.5 py-1.5 rounded-control bg-accent border border-accent text-on-accent text-copy disabled:opacity-50" onClick={submitAdd} disabled={add.busy || !add.key} aria-describedby={add.key ? undefined : 'tm-add-why'}>
                  {add.busy ? 'Adding…' : 'Add'}
                </button>
                <button className="px-2.5 py-1.5 rounded-control border border-border text-copy text-field-txt" onClick={testAddKey} disabled={!add.key}>Test</button>
                <button className="px-2.5 py-1.5 rounded-control border border-border text-copy text-field-txt disabled:opacity-50" disabled={add.busy} onClick={() => setAdd({ open: false, label: '', key: '', groq: '', err: '', busy: false, test: '' })}>Cancel</button>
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
                <button className="flex-1 px-2.5 py-1.5 rounded-control bg-accent border border-accent text-on-accent text-copy disabled:opacity-50" onClick={submitEdit} disabled={edit.busy || !edit.key}>
                  {edit.busy ? 'Replacing…' : 'Replace key'}
                </button>
                <button className="px-2.5 py-1.5 rounded-control border border-border text-copy text-field-txt" onClick={testEditKey} disabled={!edit.key}>Test</button>
                <button className="px-2.5 py-1.5 rounded-control border border-border text-copy text-field-txt disabled:opacity-50" disabled={edit.busy} onClick={() => setEdit(null)}>Cancel</button>
              </div>
            </div>
              ) : (
                <>
                <div className="text-note text-dim mb-2">Tenants in this vault. The filled dot is the one the dashboard reads.</div>
                {statusError ? (
                  <div className="mb-3">
                    <FeedUnavailable label="Tenant status unavailable" reason="Could not read saved tenants — retry." onRetry={load} />
                  </div>
                ) : (
                <div className="space-y-1 mb-3">
                  {tenants.map((t) => (
                    <div key={t.id} className="flex items-center gap-1">
                      {confirmRm === t.id ? (
                        <div className="flex-1 flex items-center gap-2 px-2.5 py-1.5 rounded-control bg-[var(--pill-crit-bg)] border border-crit">
                          <span className="flex-1 text-note text-crit">Remove {t.label}?</span>
                          <button className="px-2 py-0.5 rounded-control border border-crit text-crit text-note" aria-label={`Confirm remove ${t.label}`} onClick={() => remove(t.id)}>Remove</button>
                          <button className="px-2 py-0.5 rounded-control border border-border text-note text-field-txt" aria-label={`Keep ${t.label}`} onClick={() => setConfirmRm(null)}>Keep account</button>
                        </div>
                      ) : (
                        <>
                          <button className={rowBtn} disabled={switchingAcct} onClick={() => setActive(t.id)}>
                            <span>{t.id === activeId ? '●' : '○'}</span>
                            <span className="min-w-0 break-words">{t.label}</span>
                          </button>
                          <button className={miniBtn} aria-label={`Change key for ${t.label}`} onClick={() => openEdit(t)}>Change key</button>
                          <button className={miniBtn + ' hover:text-crit hover:border-crit'} aria-label={`Remove ${t.label}`} onClick={() => setConfirmRm(t.id)}>Remove</button>
                        </>
                      )}
                    </div>
                  ))}
                  {tenants.length === 0 && <div className="text-note text-dim px-1">No tenants saved.</div>}
                </div>
                )}
                {tenantErr && <div role="alert" className="mb-3 text-note text-crit">{tenantErr}</div>}
                {activeId && (
                  <div className="mb-3">
                    <button
                      className="w-full px-2.5 py-1.5 rounded-control border border-border text-copy text-field-txt hover:border-border-hover disabled:opacity-60"
                      disabled={connTest.busy}
                      onClick={testConnection}
                    >
                      {connTest.busy ? 'Testing connection…' : 'Test active connection'}
                    </button>
                    {connTest.result && <div role="status" className="text-note text-muted px-1 pt-1.5">{connTest.result}</div>}
                  </div>
                )}
                <button className="w-full px-2.5 py-1.5 rounded-control border border-border text-copy text-field-txt hover:border-border-hover mb-4" onClick={() => setAdd((a) => ({ ...a, open: true }))}>
                  + Add connection
                </button>

                {accountsError ? (
                  <div className="mb-4">
                    {accountsNoScope ? (
                      // Not red: the key simply lacks the scope, and switching
                      // between the connections listed above still works.
                      <p className="text-note text-muted">
                        This key can't list the other Infoblox accounts it may reach, so you can't pick one of those here. Switching between the connections above still works.
                      </p>
                    ) : (
                      <FeedUnavailable label="Account switching unavailable" reason={accountsError} onRetry={load} />
                    )}
                  </div>
                ) : accounts.length > 0 && (
                  <>
                    <label htmlFor="tm-csp" className="block text-copy font-medium mb-2">Infoblox account</label>
                    {/* CONTROLLED, on the active id. It was `defaultValue=""` over a
                        disabled "Switch active account…" placeholder, so the list
                        never showed which account you were actually on — the one
                        thing a picker has to say. */}
                    <select
                      id="tm-csp"
                      aria-label="Active Infoblox account"
                      className={inCls}
                      value={activeAccount}
                      onChange={(e) => e.target.value && e.target.value !== activeAccount && switchCspAccount(e.target.value)}
                    >
                      {!activeAccount && <option value="" disabled>Switch active account…</option>}
                      {/* PLAIN NAMES. These rows are not dimmed, which was one
                          correction, and they no longer carry " — no key saved",
                          which is the other.

                          That label was true and answered the wrong question. It
                          said whether the vault holds a key labelled like this
                          account; what stops a switch here is the CURRENT key
                          lacking multi-account access, which CSP refuses with a 403
                          regardless of what is saved — measured 2026-08-20 against
                          both a keyed and an unkeyed account. So the picker was
                          accurate about keys and silent about the blocker, and the
                          one true-looking note on screen pointed away from the
                          cause.

                          It was also a guess: nothing links the two lists, so it
                          matched CSP account names against vault labels. */}
                      {accounts.map((a) => (
                        <option key={a.id} value={a.id}>{a.name}</option>
                      ))}
                    </select>
                    {/* WHAT THIS SAYS AND WHAT IT REFUSES TO SAY. It states the
                        requirement, which is always true, and it does NOT say this
                        key fails it — that is not knowable here. /api/accounts
                        returns `{id, name}` and no capability field, and listing
                        accounts works on a key that cannot switch between them, so
                        a standing "your key cannot do this" would be exactly the
                        unmeasured claim this panel was fixed for. The measured
                        version appears below, from CSP, once an attempt is made. */}
                    <div className="text-note text-dim mt-1.5">
                      Switching needs a User API key with multi-account access. Without it Infoblox refuses
                      the change and the list stays where it was.
                    </div>
                    {acctSwitchErr && (
                      <div role="alert" className="text-note mt-1.5 mb-3" style={{ color: 'var(--color-crit)' }}>{acctSwitchErr}</div>
                    )}
                    {!acctSwitchErr && <div className="mb-4" />}
                  </>
                )}

                </>
              )}
              <McpTest />
            </section>

            <section className={section === 'write' ? '' : 'hidden'} aria-label="Write access">
            <h3 className="text-copy font-semibold mb-3">Write access</h3>
              {/* Per-tenant write lock. Tenants are read-only until opted in, so
                  this is the only place the dangerous routes can be turned on.
                  See go/internal/vault/writelock.go. */}
              <div className="text-note text-dim mb-2">Changing this tenant</div>
              {writeTargetError ? (
                <div className="mb-4">
                  <FeedUnavailable label="Write permission unknown" reason={writeTargetError} />
                </div>
              ) : !writeTarget ? (
                <div className="text-note text-dim px-1 mb-4">Checking…</div>
              ) : !writeTarget.known ? (
                <div className="mb-4">
                  <FeedUnavailable
                    label="Cannot tell which tenant a change would hit"
                    reason={(writeTarget.reason || '') + ' — changes are refused until this resolves.'}
                  />
                </div>
              ) : (
                <div className="mb-4 rounded-control border border-border bg-field p-3">
                  <div className="flex items-center gap-2">
                    <span className="text-note" style={{ color: writeTarget.writable ? 'var(--color-warn)' : 'var(--color-ok)' }}>
                      {writeTarget.writable ? '● Changes allowed' : '● Read-only'}
                    </span>
                    <span className="flex-1" />
                    <span className="text-note text-dim truncate" title={writeTarget.tenant}>
                      {writeTarget.label || writeTarget.tenant}
                    </span>
                  </div>
                  <div className="text-note text-dim mt-1.5">
                    {writeTarget.writable
                      ? 'Provisioning, teardown and record edits will really change this tenant.'
                      : 'Provisioning, teardown and record edits are refused. Nothing here can change this tenant.'}
                  </div>
                  {grantErr && <div role="alert" className="mt-2 text-note text-crit">{grantErr}</div>}
                  <fieldset disabled={reportBusy || !isAdmin} className="mt-3 pt-3 border-t border-card-border text-copy">
                    <Switch checked={!!writeTarget.health_report} onChange={setHealthReport}
                      label={<span className="font-medium">Show the Health Check report</span>} />
                    <p className="text-copy text-muted mt-1">
                      {writeTarget.health_report
                        ? 'On: the Health Check report page shows in the menu. It reads your Infoblox Portal and changes nothing.'
                        : 'Off: the page is hidden from the menu. Nothing is read until you turn it on.'}
                    </p>
                    {!isAdmin && <p className="text-copy text-muted mt-1">Only an admin can change this</p>}
                    {reportBusy && <p role="status">Saving…</p>}
                    {reportErr && <p role="alert" className="text-crit">{reportErr}</p>}
                  </fieldset>
                  {writeTarget.writable ? (
                    <>
                    <button
                      className="w-full mt-2.5 px-2.5 py-1.5 rounded-control border border-border text-copy text-field-txt hover:border-border-hover disabled:opacity-50"
                      disabled={grantBusy}
                      onClick={() => setWritable(false)}
                    >
                      {grantBusy ? 'Saving…' : 'Make read-only'}
                    </button>
                    <div className="mt-3 pt-3 border-t border-card-border">
                      <Switch
                        checked={!!writeTarget.require_ref}
                        onChange={setRequireRef}
                        label={<span className="font-medium">Ask for a change reference</span>}
                      />
                      <div className="text-note text-dim mt-1">
                        {writeTarget.require_ref
                          ? 'Every change to this tenant needs a ticket number, such as CHG0012345. It is saved on what you make, and in the history. Previews never ask.'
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
                        This lets teardown delete real DNS zones, subnets and address blocks in{' '}
                        {writeTarget.label || writeTarget.tenant}. Only do this on a tenant you own.
                      </div>
                      <div className="flex gap-2">
                        <button
                          className="flex-1 px-2.5 py-1.5 rounded-control border text-copy disabled:opacity-50"
                          style={{ borderColor: 'var(--color-crit)', color: 'var(--color-crit)' }}
                          disabled={grantBusy}
                          onClick={() => setWritable(true)}
                        >
                          {grantBusy ? 'Saving…' : 'Yes, allow changes'}
                        </button>
                        <button
                          className="px-2.5 py-1.5 rounded-control border border-border text-copy text-field-txt"
                          onClick={() => { setConfirmGrant(false); setGrantErr('') }}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      className="w-full mt-2.5 px-2.5 py-1.5 rounded-control border border-border text-copy text-field-txt hover:border-border-hover"
                      onClick={() => setConfirmGrant(true)}
                    >
                      Allow changes to this tenant…
                    </button>
                  )}
                </div>
              )}

            </section>

            <section className={section === 'integrations' ? '' : 'hidden'} aria-label="Integrations">
            <h3 className="text-copy font-semibold mb-3">Integrations</h3>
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
                  <button
                    className="flex-1 px-2.5 py-1.5 rounded-control bg-accent border border-accent text-on-accent text-copy disabled:opacity-50"
                    onClick={saveAxur}
                    disabled={axur.busy || !axur.key}
                  >
                    {axur.busy ? 'Saving…' : 'Save Axur key'}
                  </button>
                  {axur.stored && confirmKey !== 'axur' && (
                    <button
                      className="px-2.5 py-1.5 rounded-control border border-border text-copy text-field-txt disabled:opacity-50"
                      onClick={() => setConfirmKey('axur')}
                      disabled={axur.busy}
                    >
                      Remove Axur key
                    </button>
                  )}
                </div>
                {axur.stored && confirmKey === 'axur' && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 px-2.5 py-1.5 rounded-control bg-[var(--pill-crit-bg)] border border-crit">
                    <span className="flex-1 text-note text-crit">Remove the saved Axur key?</span>
                    <button disabled={axur.busy} className="px-2 py-0.5 rounded-control border border-crit text-crit text-note disabled:opacity-50" aria-label="Confirm remove Axur key" onClick={() => { setConfirmKey(null); clearAxur() }}>Remove</button>
                    <button className="px-2 py-0.5 rounded-control border border-border text-note text-field-txt" aria-label="Keep Axur key" onClick={() => setConfirmKey(null)}>Keep key</button>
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
                  <button
                    className="flex-1 px-2.5 py-1.5 rounded-control bg-accent border border-accent text-on-accent text-copy disabled:opacity-50"
                    onClick={() => putKentik(kentik.email, kentik.token, 'Kentik login saved.')}
                    disabled={kentik.busy || !kentik.email || !kentik.token}
                  >
                    {kentik.busy ? 'Saving…' : 'Save Kentik login'}
                  </button>
                  {kentik.stored && confirmKey !== 'kentik' && (
                    <button
                      className="px-2.5 py-1.5 rounded-control border border-border text-copy text-field-txt disabled:opacity-50"
                      onClick={() => setConfirmKey('kentik')}
                      disabled={kentik.busy}
                    >
                      Remove Kentik login
                    </button>
                  )}
                </div>
                {kentik.stored && confirmKey === 'kentik' && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 px-2.5 py-1.5 rounded-control bg-[var(--pill-crit-bg)] border border-crit">
                    <span className="flex-1 text-note text-crit">Remove the saved Kentik login?</span>
                    <button disabled={kentik.busy} className="px-2 py-0.5 rounded-control border border-crit text-crit text-note disabled:opacity-50" aria-label="Confirm remove Kentik login" onClick={() => { setConfirmKey(null); putKentik('', '', 'Kentik login removed from the vault.') }}>Remove</button>
                    <button className="px-2 py-0.5 rounded-control border border-border text-note text-field-txt" aria-label="Keep Kentik login" onClick={() => setConfirmKey(null)}>Keep login</button>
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

            <section className={section === 'pages' ? '' : 'hidden'} aria-label="Pages">
            <h3 className="text-copy font-semibold mb-3">Pages</h3>
              <GroupSwitches />
            </section>

            <section className={section === 'purpose' ? '' : 'hidden'} aria-label="What it's for">
            <h3 className="text-copy font-semibold mb-3">What it&apos;s for</h3>
              {/* The same question as Finish setting up; here demo data can also be removed. */}
              <PurposeChoice idPrefix="tm" removable headingLevel={4} />
            </section>

            <section className={section === 'appearance' ? '' : 'hidden'} aria-label="Appearance">
            <h3 className="text-copy font-semibold mb-3">Appearance</h3>
              {/* Theme and spacing live only here: the top bar no longer carries
                  them. ONE link to the "What these controls do" dialog, where
                  explanation paragraphs under each switch used to be — a settings
                  panel holds controls, and the manual is a click away. The
                  sentences exist in exactly one place (lib/controlHelp.js),
                  rendered by exactly one component (HeaderHelp.jsx). This row is
                  that dialog's only door, at every width. It closes this sheet and
                  opens the dialog rather than stacking two modals; App.jsx owns
                  the other half and sends focus back to the Settings button. */}
              <button
                type="button"
                disabled={saving}
                onClick={onOpenHelp}
                aria-haspopup="dialog"
                className="block mb-3 text-left text-note font-medium text-link hover:underline underline-offset-2"
              >
                What these controls do
              </button>
              <div className="mb-3 flex items-center gap-2">
                <ThemeSwitch />
                <span className="text-note text-dim">Light · Auto · Dark</span>
              </div>
              <div className="mb-4 flex items-center gap-2">
                <DensitySwitch />
                <span className="text-note text-dim">Comfortable · Compact</span>
              </div>

            </section>

            <section className={section === 'updates' ? '' : 'hidden'} aria-label="Updates">
            <h3 className="text-copy font-semibold mb-3">Updates</h3>
              {/* Same shape as Appearance above — section label, then controls.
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
            <h3 className="text-copy font-semibold mb-3">Security</h3>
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

              <button className="w-full px-2.5 py-1.5 rounded-control border border-border text-copy text-field-txt hover:border-crit hover:text-crit disabled:opacity-50" onClick={lockNow} disabled={locking}>
                {locking ? 'Locking…' : 'Lock vault now'}
              </button>
            </section>
          </div>
        </div>
      </div>
    </div>
  )
}
