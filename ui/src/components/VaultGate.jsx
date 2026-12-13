import TextInput from './ax/TextInput.jsx'
import { Component, lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { FeedUnavailable, FieldError, FIELD_CLS } from './ui.jsx'
import { vpost } from '../lib/authFetch.js'
import { shareResult } from '../lib/api.js'
import { setGroups } from '../lib/groups.js'
import { closeSearch } from '../lib/openSearch.js'
import { setupRequired } from '../lib/wizardState.js'

// Only a first run sees it.
const GetStarted = lazy(() => import('./GetStarted.jsx'))

const inCls =
  `${FIELD_CLS} w-full`
const btnCls =
  'w-full mt-4 px-2.5 py-1.5 rounded-control bg-accent border border-accent text-on-accent text-copy font-medium disabled:opacity-50'
function Screen({ children }) {
  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-bg px-6">
      <div className="w-[360px] max-w-full bg-card border border-card-border rounded-surface p-8">{children}</div>
    </div>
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
      <TextInput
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

// A setup file that cannot be fetched must not leave a first-time user on a blank
// page. What was saved so far is kept by the server, so a reload carries on.
class SetupBoundary extends Component {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <Screen>
        <div className="text-copy font-semibold mb-5">Bloxsmith</div>
        <p role="alert" className="text-copy">Setup could not load.</p>
        <button type="button" className={btnCls} onClick={() => location.reload()}>Reload</button>
      </Screen>
    )
  }
}

export default function VaultGate({ children }) {
  const [st, setSt] = useState(null)
  const [statusError, setStatusError] = useState(false)
  const alive = useRef(true)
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

  const ready = () => {
    closeSearch() // Cmd+K pressed on the lock screen does not open later.
    refresh()
    // App's account settings were first read before the vault was unlocked.
    window.dispatchEvent(new Event('bx:write-target'))
  }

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

  if (!st.vaultMode) return children
  if (st.exists && !st.unlocked) return <Unlock onDone={ready} />
  if (!setupRequired(st)) return children
  return <SetupBoundary><Suspense fallback={<p role="status" className="px-4 py-8">Loading Get started…</p>}><GetStarted status={st} onDone={ready} /></Suspense></SetupBoundary>
}
