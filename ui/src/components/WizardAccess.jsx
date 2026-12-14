import { lazy, Suspense, useEffect, useState } from 'react'
import Switch from './ax/Switch.jsx'
import { authFetch } from '../lib/authFetch.js'
import { writeFailureText } from '../lib/writeFailure.js'

const ReadOnlySwitch = lazy(() => import('./ReadOnlySwitch.jsx'))

// again: shown over a review, where allowing changes means previewing again.
// The named account is carried through the confirmation, just as on Provision.
// named: say which account it is, where nothing else on screen does.
export default function WizardAccess({ onChanged, again = false, named = false }) {
  const [target, setTarget] = useState(null)
  const [error, setError] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const load = async () => {
    const r = await authFetch('/api/vault/write-target', { cache: 'no-store' })
    if (r.ok && r.data?.known) { setTarget(r.data); setError(''); onChanged?.(!!r.data.writable) }
    else { setTarget(null); setError('Could not check this account’s permission. Try again.') }
  }
  useEffect(() => { load()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []) // Read afresh each time this step opens.
  const makeReadOnly = async () => {
    setBusy(true)
    const r = await authFetch('/api/vault/tenant-writable', { method: 'POST', body: JSON.stringify({ id: target.tenant, writable: false }) })
    setBusy(false)
    if (r.ok && r.data?.ok) { await load(); window.dispatchEvent(new Event('bx:write-target')) }
    else setError(writeFailureText(r.status, r.data, 'change this permission'))
  }
  return <div className="wizard-access">
    {named && target && <p>Account: <strong>{target.label || target.tenant}</strong></p>}
    {target ? <p>{target.writable ? 'Changes are allowed for this account.' : again
      ? `Look only. To continue, allow changes for ${target.label || target.tenant} and preview again.`
      : named ? 'Look only. Nothing in Infoblox can be changed.' : 'Look only. Preview works because it changes nothing.'}</p>
      : !error && <p>Checking…</p>}
    {error && <p role="alert">{error} <button type="button" onClick={load}>Retry</button></p>}
    <div className="wizard-choice">
      <Switch checked={!!target?.writable} disabled={!target || busy} label="Allow changes"
        onChange={() => target.writable ? makeReadOnly() : setConfirming(true)} />
    </div>
    {confirming && target && <Suspense fallback={<p>Loading…</p>}><ReadOnlySwitch
      wt={{ data: target, name: target.label || target.tenant, reload: load }} onClose={() => setConfirming(false)} /></Suspense>}
  </div>
}

