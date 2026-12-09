import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { FeedUnavailable, FieldError, FIELD_CLS } from './ui.jsx'
import { API_KEY_BOX } from '../lib/secretBox.js'
import { vpost } from '../lib/authFetch.js'
import { shareResult } from '../lib/api.js'
import { setGroups } from '../lib/groups.js'
import { readDraft, saveDraft, setupSteps } from '../lib/wizardState.js'

const Wizard = lazy(() => import('./Wizard.jsx'))
const WizardAccess = lazy(() => import('./Wizard.jsx').then((m) => ({ default: m.WizardAccess })))
const AiProviderForm = lazy(() => import('./AiProviderForm.jsx'))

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

function GetStarted({ status, onDone }) {
  const [p1, setP1] = useState('')
  const [p2, setP2] = useState('')
  const [key, setKey] = useState('')
  const [label, setLabel] = useState('')
  const [created, setCreated] = useState(!!status.exists)
  const [connected, setConnected] = useState(!!status.ready)
  const [account, setAccount] = useState(status.active || '')
  const [llm, setLlm] = useState(status.llm)
  const [test, setTest] = useState({ state: '', text: '' })
  const [retry, setRetry] = useState(0)
  const [error, setError] = useState('')
  const [writable, setWritable] = useState(false)
  const saved = readDraft(localStorage, 'get-started', status.active)
  // This check follows the exact key on screen; an older reply is discarded.
  useEffect(() => {
    if (!key || connected) return
    let alive = true
    setTest({ state: 'busy', text: 'Testing the key…' })
    const timer = setTimeout(async () => {
      const { ok, data } = await vpost('/api/vault/test-key', { key })
      if (!alive) return
      setTest(ok && data.ok
        ? { state: 'ok', text: `The key works. Bloxsmith can reach your Infoblox${data.name ? ` (${data.name})` : ''}.` }
        : data.unverified
          ? { state: 'unknown', text: 'Could not verify the key. Check your connection and try again.' }
          : { state: 'error', text: 'Infoblox rejected this key. Copy a new key from the Portal and try again.' })
    }, 500)
    return () => { alive = false; clearTimeout(timer) }
  }, [key, connected, retry])
  const create = async () => {
    if (created) return
    if (p1.length < 12 || p1 !== p2) return false
    setError('')
    const { ok, data } = await vpost('/api/vault/init', { passphrase: p1 })
    if (!ok || !data.ok) { setError('Could not save your passphrase. Try again.'); return false }
    setCreated(true); setP1(''); setP2('')
  }
  const connect = async () => {
    if (connected) return
    if (test.state !== 'ok') return false
    setError('')
    const { ok, data } = await vpost('/api/vault/tenant', { label, key })
    if (!ok || !data.ok) { setError('Could not save this connection. Try again.'); return false }
    const r = await fetch('/api/vault/status', { cache: 'no-store' })
    const next = r.ok ? await r.json() : {}
    setAccount(next.active || ''); setLlm(next.llm); setConnected(true); setKey('')
    saveDraft(localStorage, 'get-started', next.active, { label, setupStep: 3 })
  }
  const rememberAI = () => saveDraft(localStorage, 'get-started', account, { label, setupStep: 4 })
  const finish = () => {
    saveDraft(localStorage, 'get-started', account, { label, setupStep: 5 })
    window.location.hash = 'overview'
    onDone()
  }
  const bodies = [
    <><p>Bloxsmith locks your keys on this computer with a passphrase. You type it each time you open the app. If you forget it there is no recovery.</p>
      {created ? <p>Your passphrase is saved.</p> : <><label className="flex flex-col gap-1 text-copy" htmlFor="vs-pass">Passphrase
        <input id="vs-pass" className={inCls} type="password" autoComplete="new-password" value={p1} onChange={(e) => setP1(e.target.value)} /></label>
        <label className="flex flex-col gap-1 text-copy" htmlFor="vs-confirm">Type it again
          <input id="vs-confirm" className={inCls} type="password" autoComplete="new-password" value={p2} onChange={(e) => setP2(e.target.value)} /></label>
        <p>Use at least 12 characters. A short sentence is easy to remember.</p></>}</>,
    <><p>In the Infoblox Portal, open your name at the top right, then User API Keys, then Create. Paste the key here. A Token or Bearer prefix is optional.</p>
      {connected ? <p>Your Infoblox connection is saved.</p> : <><label className="flex flex-col gap-1 text-copy" htmlFor="vat-key">Infoblox key
        <input id="vat-key" className={inCls} type="password" {...API_KEY_BOX} value={key} onChange={(e) => { setKey(e.target.value); setTest({ state: '', text: '' }) }} /></label>
        <label className="flex flex-col gap-1 text-copy" htmlFor="vat-name">Name (optional)
          <input id="vat-name" className={inCls} value={label} onChange={(e) => setLabel(e.target.value)} /></label>
        {test.text && <p role="status" className={test.state === 'error' ? 'text-crit' : ''}>{test.text}</p>}
        {['unknown', 'error'].includes(test.state) && <button type="button" className="wizard-back" onClick={() => setRetry((v) => v + 1)}>Test key again</button>}</>}</>,
    <><p>Look only is the default. You can change this later in Settings.</p><WizardAccess onChanged={setWritable} /></>,
    <><p>Add an AI key to ask questions in plain words. Everything else works without it.</p><AiProviderForm llm={llm} inContainer={status.inContainer} idPrefix="setup-ai"
      onSaved={async () => { const r = await fetch('/api/vault/status'); if (r.ok) setLlm((await r.json()).llm) }} /></>,
    <><p>Bloxsmith is set up{writable ? '' : ' to look only'}. Overview shows how your network is doing right now.</p><p>Demo server, logo and name, and site templates are optional. Find Finish setting up in Settings, under Connections.</p></>,
  ]
  const steps = setupSteps.map((title, i) => ({ title, body: <>{bodies[i]}{error && <p role="alert" className="text-crit">{error}</p>}</> }))
  steps[0].needs = created ? [] : [p1.length < 12 && 'use at least 12 characters', p1 !== p2 && 'type the same passphrase again']
  steps[0].onNext = create
  steps[1].needs = connected ? [] : [test.state !== 'ok' && 'paste a key that passes the test']
  steps[1].onNext = connect
  steps[2].onNext = rememberAI
  steps[3].skip = true
  return <div className="fixed inset-0 z-[200] overflow-y-auto bg-bg px-4 py-8"><Suspense fallback={<p role="status">Loading Get started…</p>}>
    <Wizard id="get-started" title="Get started" route="overview" steps={steps} initialStep={saved.setupStep || (connected ? 3 : created ? 2 : 1)}
      onFinish={finish} finishLabel="Open Overview" />
  </Suspense></div>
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
  if (st.exists && !st.unlocked) return <Unlock onDone={refresh} />
  const progress = readDraft(localStorage, 'get-started', st.active)
  if (st.ready && (!progress.setupStep || progress.setupStep === 5)) return children
  return <GetStarted status={st} onDone={refresh} />
}
