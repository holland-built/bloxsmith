import { useState } from 'react'
import { authFetch } from '../lib/authFetch.js'
import { writeFailureText } from '../lib/writeFailure.js'
import { useReadOnly } from '../lib/writeTarget.js'
import { changesLabel, tickedCount } from '../lib/writeLines.js'
import WritePreview from './WritePreview.jsx'
import { useRefGate } from '../lib/refGate.js'
import RealAccount from './RealAccount.jsx'
import { accountStop } from '../lib/realAccount.js'
import { useApi } from '../lib/api.js'
import Button from './ax/Button.jsx'

const KIND = { ip_space: 'IP space', view: 'DNS view', dns_view: 'DNS view', zone: 'DNS zone', auth_zone: 'DNS zone',
  reverse_zone: 'Reverse zone', subnet: 'Network', address_block: 'Address block' }

function lines(res) {
  const list = res?.would_remove || []
  const verb = 'Delete'
  return list.map((x, i) => {
    if (typeof x === 'string') return { key: `l${i}`, fixed: true, title: x }
    const what = `${KIND[x?.kind] || x?.kind || ''} ${x?.name || x?.label || x?.id || ''}`.trim()
    if (!what) return null
    return x?.blocked
      ? { key: `l${i}`, title: `${verb} ${what}`, off: `Kept: ${typeof x.blocked === 'string' ? x.blocked : 'something else still uses it'}` }
      : { key: `l${i}`, fixed: true, title: `${verb} ${what}` }
  }).filter(Boolean)
}

export default function OldExamples() {
  const api = useApi('/api/demo-data')
  const ro = useReadOnly()
  const refGate = useRefGate()
  const d = api.data
  const [step, setStep] = useState(null)
  // While the step is open, the name in the answer that gave its confirm code.
  const name = step?.name || d?.name
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')

  async function send(body) {
    setBusy(true)
    setError('')
    setDone('')
    const url = '/api/demo-data/remove'
    const r = await authFetch(url, { method: 'POST', body: JSON.stringify(body) })
    setBusy(false)
    if (!r.ok || r.data?.ok === false) {
      setStep(null)
      setError(writeFailureText(r.status, r.data, 'remove the demo data'))
      // A live run that failed part way has still changed something; show what is there now.
      if (!body.dry) { api.refetch() }
      return
    }
    if (body.dry) { setStep(r.data || {}); return }
    setStep(null)
    setDone('Done. Your demo data is deleted.')
    api.refetch()
  }

  if (api.error || d?.ok === false || d?.conflict) return <p role="alert">{api.error?.message || d.error || d.reason}</p>
  if (!d) return <p>Checking examples…</p>
  if (!d.ready && !d.partial && !step) return <p>{error || done || 'No examples found.'}</p>
  const canWrite = !ro.blocked && !busy
  const shown = lines(step)
  const count = tickedCount(shown)
  function stepButton() {
    if (count === 0) return <p role="status" className="text-copy text-txt">Nothing to change: everything here is kept.</p>
    const confirm = () => send({ dry: false, confirm: step.confirm })
    return (
      <>
        {refGate.box}
        <Button variant="destructive" disabled={!canWrite || !!accountStop(ro) || refGate.blocked} onClick={confirm} label={changesLabel(count)} />
      </>
    )
  }
  return (
    <div data-demo-data="" className="border border-card-border rounded-control px-3.5 py-3">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0 flex-1 basis-64">
          <strong className="text-copy font-semibold text-txt">{name}</strong>
        </div>
        {!step && <Button disabled={!canWrite} onClick={() => send({ dry: true })} label="Remove demo data" />}
      </div>
      {ro.off && (
        <p role="status" className="text-note text-warn mt-2">
          {ro.readOnly ? `${ro.name} is look only` : ro.off}, so demo data cannot be removed here.{ro.readOnly && ' An admin can allow changes in Settings.'}
        </p>
      )}
      {busy && <p role="status" className="text-copy text-muted mt-2">Checking…</p>}
      {error && <p role="alert" className="text-copy text-crit mt-2">{error}</p>}
      {done && <p role="status" className="text-copy text-ok mt-2">{done}</p>}
      {step && (
        <div className="mt-3 pt-3 border-t border-card-border">
          <RealAccount tenant={ro} />
          <WritePreview
            lines={shown}
            back={{ label: 'Cancel', onClick: () => setStep(null) }}
            tech={[`Delete the demo data named ${name}, only what Bloxsmith made`]}
            apply={stepButton()} />
        </div>
      )}
    </div>
  )
}
