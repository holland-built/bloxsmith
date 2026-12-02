import { useState } from 'react'
import { authFetch } from '../lib/authFetch.js'
import { demoDataChanged, useDemoData } from '../lib/demoData.js'
import { demoName, demoState } from '../lib/demoExamples.js'
import { writeFailureText } from '../lib/writeFailure.js'
import { useReadOnly } from '../lib/writeTarget.js'

// "Your demo data": the one IP space, DNS view, zone and network named after
// the person (mockup demo.html, C 1). Set up previews first, then makes it, and
// can be pressed again to make whatever is missing. Remove (Settings only)
// previews what it would delete, then deletes exactly that. Choosing My real
// network never removes it; only Remove does.

export const BTN = 'px-4 py-2 rounded-control text-copy font-medium disabled:opacity-50 disabled:cursor-not-allowed'
const PRIMARY = `${BTN} bg-accent text-on-accent`
const SECOND = `${BTN} bg-line text-txt`
const LINK = 'text-copy text-link underline underline-offset-2'

export function Code({ children }) {
  return <code className="font-mono text-copy text-txt bg-line px-1.5 py-0.5 rounded-mark">{children}</code>
}

// What a preview says it would make (would_make: {kind, name}) or delete
// (would_remove: {kind, label, blocked}), as lines.
const KIND = { ip_space: 'IP space', view: 'DNS view', dns_view: 'DNS view', zone: 'DNS zone', auth_zone: 'DNS zone', subnet: 'Network', address_block: 'Address block' }
function lines(res) {
  const list = [res?.would_make, res?.would_remove].find(Array.isArray) || []
  return list.map((x) => {
    if (typeof x === 'string') return x
    const what = `${KIND[x?.kind] || x?.kind || ''} ${x?.name || x?.label || x?.id || ''}`.trim()
    return x?.blocked ? `${what} (kept: ${typeof x.blocked === 'string' ? x.blocked : 'something else still uses it'})` : what
  }).filter(Boolean)
}

const madeOn = (run) => {
  const t = Date.parse(run?.created || run?.made || '')
  return Number.isNaN(t) ? '' : ` Made ${new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}.`
}

// missing: a part the caller found gone although the server reports it made
// (the demo zone absent from the zone list); the row then reads as partial.
export default function DemoDataRow({ removable = false, missing = '' }) {
  const api = useDemoData()
  const ro = useReadOnly()
  const d = api.data
  const read = demoState(d)
  const { state, text } = missing && read.state === 'ready' ? { state: 'partial', text: missing } : read
  const name = demoName(d)
  const [step, setStep] = useState(null) // { kind: 'make' | 'remove', res }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')

  async function send(kind, body) {
    setBusy(true)
    setError('')
    setDone('')
    const url = kind === 'make' ? '/api/demo-data' : '/api/demo-data/remove'
    const r = await authFetch(url, { method: 'POST', body: JSON.stringify(body) })
    setBusy(false)
    if (!r.ok || r.data?.ok === false) {
      setStep(null)
      setError(writeFailureText(r.status, r.data, kind === 'make' ? 'set up the demo data' : 'remove the demo data'))
      // A live run that failed part way has still changed something; show what is there now.
      if (!body.dry) { demoDataChanged(); api.refetch() }
      return
    }
    if (body.dry) { setStep({ kind, res: r.data || {} }); return }
    setStep(null)
    setDone(kind === 'make' ? 'Done. Your demo data is ready.' : 'Done. Your demo data is deleted.')
    demoDataChanged()
    api.refetch()
  }

  const canWrite = !ro.readOnly && !busy
  let title
  let says
  let action = null
  if (state === 'checking') {
    title = 'Your demo data'
    says = <p className="text-copy text-muted">Checking your demo data…</p>
  } else if (state === 'unknown') {
    title = 'Your demo data'
    says = (
      <p role="alert" className="text-copy text-muted">
        {text} Until Bloxsmith knows who is signed in, it cannot make or find your demo data.
      </p>
    )
  } else if (state === 'conflict') {
    title = 'Your demo data'
    says = <p role="alert" className="text-copy text-muted">{text}</p>
  } else if (state === 'ready') {
    title = 'Your demo data'
    says = (
      <p className="text-copy text-muted">
        IP space <Code>{d.space.name || name}</Code>, DNS view <Code>{d.view.name || name}</Code>, zone{' '}
        <Code>{String(d.zone.fqdn).replace(/\.$/, '')}</Code>, address block <Code>{d.block.cidr}</Code>, network <Code>{d.subnet.cidr}</Code>.{madeOn(d.run)}
      </p>
    )
    if (removable) action = <button type="button" className={SECOND} disabled={!canWrite} onClick={() => send('remove', { dry: true })}>Remove demo data</button>
  } else {
    title = state === 'partial' ? 'Your demo data is only partly made' : 'No demo data yet'
    says = state === 'partial'
      ? <p className="text-copy text-muted">{text} Set up demo data makes what is missing, in <Code>{name}</Code>.</p>
      : <p className="text-copy text-muted">Makes an IP space with an address block and one network, a DNS view and a zone, all named <Code>{name}</Code>. Nothing else is touched.</p>
    action = <button type="button" className={PRIMARY} disabled={!canWrite} onClick={() => send('make', { dry: true })}>Set up demo data</button>
  }

  const shown = step && lines(step.res)
  return (
    <div data-demo-data="" data-demo-state={state} className="border border-card-border rounded-control px-3.5 py-3">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0 flex-1 basis-64">
          <strong className="text-copy font-semibold text-txt">{title}</strong>
          {says}
        </div>
        {!step && action}
      </div>
      {ro.readOnly && action && (
        <p role="status" className="text-note text-warn mt-2">
          {ro.name} is read-only, so demo data cannot be made or removed here. An admin can switch it to read-write in Settings.
        </p>
      )}
      {busy && <p role="status" className="text-copy text-muted mt-2">Checking…</p>}
      {error && <p role="alert" className="text-copy text-crit mt-2">{error}</p>}
      {done && <p role="status" className="text-copy text-ok mt-2">{done}</p>}
      {step && (
        <div className="mt-3 pt-3 border-t border-card-border flex flex-col gap-2">
          <p className="text-copy text-txt">{step.kind === 'make' ? 'This will make:' : 'This will delete:'}</p>
          {shown.length > 0
            ? <ul className="list-disc pl-5 text-copy text-txt">{shown.map((l) => <li key={l}>{l}</li>)}</ul>
            : <p className="text-copy text-muted">Everything named <Code>{name}</Code>.</p>}
          <div className="flex flex-wrap items-center gap-4 mt-1">
            {step.kind === 'make'
              ? <button type="button" className={PRIMARY} disabled={!canWrite} onClick={() => send('make', { dry: false, confirm: step.res.confirm })}>Make it</button>
              : <button type="button" className={`${BTN} bg-crit text-on-crit`} disabled={!canWrite} onClick={() => send('remove', { dry: false, confirm: step.res.confirm })}>Delete demo data</button>}
            <button type="button" className={LINK} disabled={busy} onClick={() => setStep(null)}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  )
}
