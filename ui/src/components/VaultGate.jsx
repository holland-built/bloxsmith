import { useCallback, useEffect, useRef, useState } from 'react'
import { FeedUnavailable, FieldError, FIELD_CLS } from './ui.jsx'
import { API_KEY_BOX } from '../lib/secretBox.js'
import { vpost } from '../lib/authFetch.js'
import { shareResult } from '../lib/api.js'
import { setGroups } from '../lib/groups.js'

const inCls =
  `${FIELD_CLS} w-full`
const btnCls =
  'w-full mt-4 px-2.5 py-1.5 rounded-control bg-accent border border-accent text-on-accent text-copy font-medium disabled:opacity-50'
const cancelCls =
  'w-full mt-2 px-2.5 py-1.5 rounded-control border border-border text-field-txt text-copy bg-transparent disabled:opacity-50'

function Screen({ children }) {
  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-bg px-6">
      <div className="w-[360px] max-w-full bg-card border border-card-border rounded-surface p-8">{children}</div>
    </div>
  )
}

function Setup({ onDone }) {
  const [p1, setP1] = useState('')
  const [p2, setP2] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  const go = async () => {
    setErr('')
    if (p1.length < 8) return setErr('Passphrase must be at least 8 characters.')
    if (p1 !== p2) return setErr('Passphrases do not match.')
    setBusy(true)
    const { ok, data } = await vpost('/api/vault/init', { passphrase: p1 })
    setBusy(false)
    if (ok && data.ok) onDone()
    else setErr(data.error || 'Setup failed.')
  }

  return (
    <Screen>
      <div className="text-copy font-semibold mb-5">Bloxsmith</div>
      <h1 className="text-copy font-semibold mb-2">Create your vault</h1>
      <p className="text-note leading-relaxed text-muted mb-4">
        Set a passphrase to encrypt your Infoblox tenant keys at rest. It is never stored — you re-enter it after a
        restart to unlock. There is no recovery if you forget it.
      </p>
      <label className="block text-note text-dim mb-1" htmlFor="vs-pass">Passphrase</label>
      <input id="vs-pass" className={inCls} type="password" autoComplete="new-password" value={p1} onChange={(e) => setP1(e.target.value)} autoFocus />
      <label className="block text-note text-dim mt-3 mb-1" htmlFor="vs-confirm">Confirm passphrase</label>
      <input
        id="vs-confirm"
        className={inCls}
        type="password"
        autoComplete="new-password"
        value={p2}
        onChange={(e) => setP2(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && go()}
      />
      {err && <div role="alert" className="mt-2 text-note text-crit">{err}</div>}
      <button className={btnCls} onClick={go} disabled={busy || !p1 || !p2}>
        {busy ? 'Creating…' : 'Create vault'}
      </button>
    </Screen>
  )
}

function Unlock({ onDone }) {
  const [p, setP] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmReset, setConfirmReset] = useState(false)
  const [resetErr, setResetErr] = useState('')

  const passRef = useRef(null)
  const go = async () => {
    if (!p) {
      setErr('Enter your passphrase.')
      passRef.current?.focus()
      return
    }
    setErr('')
    setBusy(true)
    const { ok, data } = await vpost('/api/vault/unlock', { passphrase: p })
    setBusy(false)
    if (ok && data.ok) onDone()
    else setErr(data.error || 'Unlock failed.')
  }

  return (
    <Screen>
      <div className="text-copy font-semibold mb-5">Bloxsmith</div>
      <h1 className="text-copy font-semibold mb-2">Unlock vault</h1>
      <p className="text-note leading-relaxed text-muted mb-4">Enter your passphrase to decrypt your saved tenant keys.</p>
      <label className="block text-note text-dim mb-1" htmlFor="vu-pass">Passphrase</label>
      <input
        id="vu-pass"
        ref={passRef}
        className={inCls}
        type="password"
        autoComplete="current-password"
        value={p}
        onChange={(e) => { setP(e.target.value); if (err) setErr('') }}
        onKeyDown={(e) => e.key === 'Enter' && go()}
        aria-invalid={err ? true : undefined}
        aria-describedby={err ? 'vu-err' : undefined}
        autoFocus
      />
      {err && <div className="mt-2"><FieldError id="vu-err" alert>{err}</FieldError></div>}
      <button className={btnCls} onClick={go} disabled={busy}>
        {busy ? 'Unlocking…' : 'Unlock'}
      </button>
      <div className="text-center mt-3.5">
        <button
          className="bg-transparent border-none text-dim text-note underline underline-offset-2"
          onClick={() => setConfirmReset(true)}
        >
          Forgot passphrase? Reset vault
        </button>
      </div>
      {confirmReset && (
        <div className="mt-3 p-2.5 border border-crit/40 rounded-control bg-crit/10" role="dialog" aria-label="Confirm vault reset">
          <div className="text-note font-semibold mb-1">Reset vault?</div>
          <div className="text-note text-muted leading-relaxed mb-2">
            Permanently deletes the vault and all stored keys. No recovery. You will set a new passphrase.
          </div>
          {resetErr && <div role="alert" className="text-note text-crit mb-2">{resetErr}</div>}
          <div className="flex gap-2">
            <button
              className="px-2.5 py-1 rounded-control border border-crit text-crit text-note"
              onClick={async () => {
                setResetErr('')
                const { ok, data } = await vpost('/api/vault/reset', {})
                if (!ok || data.ok === false) {
                  setResetErr(data.error || 'Could not reset the vault.')
                  return
                }
                setConfirmReset(false)
                onDone()
              }}
            >
              Reset vault
            </button>
            <button className="px-2.5 py-1 rounded-control border border-border text-field-txt text-note" autoFocus onClick={() => { setConfirmReset(false); setResetErr('') }}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </Screen>
  )
}

function FirstTenant({ onDone }) {
  const [key, setKey] = useState('')
  const [label, setLabel] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [test, setTest] = useState('')

  const go = async () => {
    if (!key) return
    setErr('')
    setBusy(true)
    const { ok, data } = await vpost('/api/vault/tenant', { label, key })
    setBusy(false)
    if (ok && data.ok) onDone()
    else setErr(data.error || 'Could not add connection.')
  }

  const doTest = async () => {
    if (!key) return
    setTest('Testing…')
    const { ok, data } = await vpost('/api/vault/test-key', { key })
    if (ok && data.ok) setTest('Key valid' + (data.name ? ' — ' + data.name : ' (no account name)'))
    // unverified: the request never reached CSP (offline/VPN/proxy/timeout) —
    // the key was never judged, so this must not read as "rejected".
    else if (data.unverified) setTest('Unverified: could not verify — check connectivity and try again')
    else setTest('Invalid: ' + (data.error || 'rejected'))
  }

  return (
    <Screen>
      <div className="text-copy font-semibold mb-5">Bloxsmith</div>
      <h1 className="text-copy font-semibold mb-2">Add your first connection</h1>
      <p className="text-note leading-relaxed text-muted mb-4">
        Paste an Infoblox API key. The key is encrypted in your vault, and the connection is named automatically from
        its Infoblox account.
      </p>
      <label className="block text-note text-dim mb-1" htmlFor="vat-key">Infoblox API key</label>
      <input
        id="vat-key"
        className={inCls}
        type="password"
        {...API_KEY_BOX}
        value={key}
        onChange={(e) => { setKey(e.target.value); setTest('') }}
        onKeyDown={(e) => e.key === 'Enter' && go()}
        placeholder="paste token (any format — Token/Bearer prefix optional)"
        autoFocus
      />
      <label className="block text-note text-dim mt-3 mb-1" htmlFor="vat-name">Name (optional)</label>
      <input
        id="vat-name"
        className={inCls}
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && go()}
        placeholder="leave blank to use the Infoblox account name"
      />
      {test && (
        <div
          role="status"
          className={
            'mt-2 text-note ' +
            (test.startsWith('Key valid')
              ? 'text-ok'
              : test === 'Testing…' || test.startsWith('Unverified')
                ? 'text-dim'
                : 'text-crit')
          }
        >
          {test}
        </div>
      )}
      {err && <div role="alert" className="mt-2 text-note text-crit">{err}</div>}
      <button className={btnCls} onClick={go} disabled={busy || !key}>
        {busy ? 'Adding…' : 'Add connection'}
      </button>
      <button className={cancelCls} onClick={doTest} disabled={!key}>Test key</button>
    </Screen>
  )
}

export default function VaultGate({ children }) {
  const [st, setSt] = useState(null)
  const [statusError, setStatusError] = useState(false)
  const alive = useRef(true)
  // Set when the first key is saved, so the dashboard opens with the setup
  // checklist on top, once (App listens for bx:open-setup).
  const firstKey = useRef(false)
  useEffect(() => {
    if (st?.ready && firstKey.current) {
      firstKey.current = false
      window.dispatchEvent(new Event('bx:open-setup'))
    }
  }, [st])

  const refresh = useCallback(() => {
    fetch('/api/vault/status', { cache: 'no-store' })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return r.json()
      })
      .then((d) => {
        // The header's status poll mounts the moment this lets the app draw, and
        // wants this same answer; it takes it rather than asking again.
        shareResult('/api/vault/status', d)
        setGroups(d.groups) // before the app draws, so nothing off flashes up
        if (alive.current) { setSt(d); setStatusError(false) }
      })
      // A failed status read must not be treated as "no vault configured" —
      // {vaultMode:false} here used to fall straight through to `return
      // children`, rendering the full dashboard as if vault mode were off.
      .catch(() => { if (alive.current) setStatusError(true) })
  }, [])

  useEffect(() => {
    alive.current = true
    refresh()
    return () => { alive.current = false }
  }, [refresh])

  useEffect(() => {
    const on = () => refresh()
    window.addEventListener('bx:vault-locked', on)
    return () => window.removeEventListener('bx:vault-locked', on)
  }, [refresh])

  if (statusError) {
    return (
      <div className="fixed inset-0 flex flex-col items-center justify-center gap-3 bg-bg px-6">
        <div className="text-copy font-semibold">Bloxsmith</div>
        <FeedUnavailable label="Vault status unavailable" reason="Could not reach the server to confirm vault state — retry." onRetry={refresh} />
      </div>
    )
  }

  if (!st) {
    return (
      <div className="fixed inset-0 flex flex-col items-center justify-center gap-3 bg-bg">
        <div className="w-7 h-7 rounded-full border-2 border-border border-t-accent motion-safe:animate-spin" />
        <div className="text-copy font-semibold">Bloxsmith</div>
      </div>
    )
  }

  if (!st.vaultMode || st.ready) return children
  if (!st.exists) return <Setup onDone={refresh} />
  if (!st.unlocked) return <Unlock onDone={refresh} />
  return <FirstTenant onDone={() => { firstKey.current = true; refresh() }} />
}
