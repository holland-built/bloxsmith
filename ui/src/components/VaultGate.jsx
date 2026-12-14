import { Component, lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import GateScreen, { btnCls } from './GateScreen.jsx'
import { FeedUnavailable } from './ui.jsx'
import { shareResult } from '../lib/api.js'
import { setGroups } from '../lib/groups.js'
import { closeSearch } from '../lib/openSearch.js'
import { setupRequired } from '../lib/wizardState.js'

// Only a first run sees it.
const GetStarted = lazy(() => import('./GetStarted.jsx'))
// Only a locked vault.
const Unlock = lazy(() => import('./Unlock.jsx'))

// A file that cannot be fetched must not leave anybody on a blank page. What was
// saved so far is kept by the server, so a reload carries on.
class GateBoundary extends Component {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <GateScreen>
        <div className="text-copy font-semibold mb-5">Bloxsmith</div>
        <p role="alert" className="text-copy">{this.props.what} could not load.</p>
        <button type="button" className={btnCls} onClick={() => location.reload()}>Reload</button>
      </GateScreen>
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
  if (st.exists && !st.unlocked) return <GateBoundary key="unlock" what="The unlock page"><Suspense fallback={<p role="status" className="px-4 py-8">Loading the unlock page…</p>}><Unlock onDone={ready} /></Suspense></GateBoundary>
  if (!setupRequired(st)) return children
  return <GateBoundary key="setup" what="Setup"><Suspense fallback={<p role="status" className="px-4 py-8">Loading Get started…</p>}><GetStarted status={st} onDone={ready} /></Suspense></GateBoundary>
}
