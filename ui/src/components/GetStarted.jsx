import TextInput from './ax/TextInput.jsx'
import { lazy, Suspense, useRef, useState } from 'react'
import { FIELD_CLS } from './ui.jsx'
import { API_KEY_BOX } from '../lib/secretBox.js'
import { vpost } from '../lib/authFetch.js'
import { readDraft, saveDraft, setupSteps } from '../lib/wizardState.js'

const Wizard = lazy(() => import('./Wizard.jsx'))
const WizardAccess = lazy(() => import('./WizardAccess.jsx'))
const AiProviderForm = lazy(() => import('./AiProviderForm.jsx'))
const inCls = `${FIELD_CLS} w-full`

// The first run, before there is a saved key (VaultGate.jsx).
export default function GetStarted({ status, onDone }) {
  const [p1, setP1] = useState('')
  const [p2, setP2] = useState('')
  const [key, setKey] = useState('')
  const [label, setLabel] = useState('')
  const [created, setCreated] = useState(!!status.exists)
  const [connected, setConnected] = useState(!!status.ready)
  const [account, setAccount] = useState(status.active || '')
  const [llm, setLlm] = useState(status.llm)
  const [test, setTest] = useState({ state: '', text: '' })
  const [error, setError] = useState('')
  const [writable, setWritable] = useState(false)
  const saved = readDraft(localStorage, 'get-started', status.active)
  const keyRef = useRef(key)
  keyRef.current = key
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
    if (!key.trim()) return false
    setError('')
    setTest({ state: 'busy', text: 'Testing the key…' })
    const checked = await vpost('/api/vault/test-key', { key })
    // Editing while the request runs cannot save or approve the old key.
    if (keyRef.current !== key) return false
    if (!checked.ok || !checked.data?.ok) {
      setTest(checked.data?.unverified
        ? { state: 'unknown', text: 'Could not verify the key. Check your connection and press Next to try again.' }
        : { state: 'error', text: 'Infoblox rejected this key. Copy a new key from the Portal and try again.' })
      return false
    }
    setTest({ state: 'ok', text: 'The key works. Saving your connection…' })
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
        <TextInput id="vs-pass" className={inCls} type="password" autoComplete="new-password" value={p1} onChange={(e) => setP1(e.target.value)} /></label>
        <label className="flex flex-col gap-1 text-copy" htmlFor="vs-confirm">Type it again
          <TextInput id="vs-confirm" className={inCls} type="password" autoComplete="new-password" value={p2} onChange={(e) => setP2(e.target.value)} /></label>
        <p>Use at least 12 characters. A short sentence is easy to remember.</p></>}</>,
    <><p>In the Infoblox Portal, open your name at the top right, then User API Keys, then Create. Paste the key here. A Token or Bearer prefix is optional. Press Next to test and save it.</p>
      {connected ? <p>Your Infoblox connection is saved.</p> : <><label className="flex flex-col gap-1 text-copy" htmlFor="vat-key">Infoblox key
        <TextInput id="vat-key" className={inCls} type="password" {...API_KEY_BOX} value={key} onChange={(e) => { setKey(e.target.value); setTest({ state: '', text: '' }) }} /></label>
        <label className="flex flex-col gap-1 text-copy" htmlFor="vat-name">Name (optional)
          <TextInput id="vat-name" className={inCls} value={label} onChange={(e) => setLabel(e.target.value)} /></label>
        {test.text && <p role="status" className={test.state === 'error' ? 'text-crit' : ''}>{test.text}</p>}</>}</>,
    <><p>Look only is the default. You can change this later in Settings.</p><WizardAccess onChanged={setWritable} /></>,
    <><p>Add an AI key to ask questions in plain words. Everything else works without it.</p><AiProviderForm llm={llm} inContainer={status.inContainer} idPrefix="setup-ai"
      onSaved={async () => { const r = await fetch('/api/vault/status'); if (r.ok) setLlm((await r.json()).llm) }} /></>,
    <><p>Bloxsmith is set up{writable ? '' : ' to look only'}. Overview shows how your network is doing right now.</p><p>Demo server, logo and name, and site templates are optional. Find Finish setting up in Settings, under Connections.</p></>,
  ]
  const steps = setupSteps.map((title, i) => ({ title, short: ['Passphrase', 'Infoblox key', 'Permission'][i], body: <>{bodies[i]}{error && <p role="alert" className="text-crit">{error}</p>}</> }))
  steps[0].needs = created ? [] : [p1.length < 12 && 'use at least 12 characters', p1 !== p2 && 'type the same passphrase again']
  steps[0].onNext = create
  steps[0].submitOnEnter = true
  steps[1].needs = connected ? [] : [!key.trim() && 'paste your Infoblox key']
  steps[1].onNext = connect
  steps[1].submitOnEnter = true
  steps[2].onNext = rememberAI
  steps[3].skip = true
  return <div className="fixed inset-0 z-[200] overflow-y-auto bg-bg px-4 py-8"><Suspense fallback={<p role="status">Loading Get started…</p>}>
    <Wizard id="get-started" title="Get started" route="overview" steps={steps} initialStep={saved.setupStep || (connected ? 3 : created ? 2 : 1)}
      onFinish={finish} finishLabel="Open Overview" />
  </Suspense></div>
}
