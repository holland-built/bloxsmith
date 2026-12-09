import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { ColumnHeading } from './kit.jsx'
import { FOCUS_RING, needsSentence, PreviewApply } from './ui.jsx'
import { authFetch } from '../lib/authFetch.js'
import { setHashParams, useHashParams } from '../lib/hash.js'
import { goBack, resumeStep, stepItems } from '../lib/wizardState.js'
import { JOB_GROUPS } from '../lib/automateJobs.js'
import './wizard.css'

const ReadOnlySwitch = lazy(() => import('./ReadOnlySwitch.jsx'))
const QuickJob = lazy(() => import('../tabs/Automate.jsx').then((m) => ({ default: m.QuickJob })))

// The named account is carried through the confirmation, just as on Provision.
export function WizardAccess({ onChanged }) {
  const [target, setTarget] = useState(null)
  const [error, setError] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const load = async () => {
    const r = await authFetch('/api/vault/write-target', { cache: 'no-store' })
    if (r.ok && r.data?.known) { setTarget(r.data); setError(''); onChanged?.(!!r.data.writable) }
    else setError('Could not check this account’s permission. Try again.')
  }
  useEffect(() => { load() }, []) // Read afresh each time this step opens.
  const makeReadOnly = async () => {
    setBusy(true)
    const r = await authFetch('/api/vault/tenant-writable', { method: 'POST', body: JSON.stringify({ id: target.tenant, writable: false }) })
    setBusy(false)
    if (r.ok && r.data?.ok) { await load(); window.dispatchEvent(new Event('bx:write-target')) }
    else setError('Could not change this permission. Try again.')
  }
  return <div className="wizard-access">
    <p>{target?.writable ? 'Changes are allowed for this account.' : 'Look only. Preview works because it changes nothing.'}</p>
    {error && <p role="alert">{error} <button type="button" onClick={load}>Retry</button></p>}
    <button type="button" role="switch" aria-checked={!!target?.writable} disabled={!target || busy} className={`wizard-choice ${FOCUS_RING}`}
      onClick={() => target.writable ? makeReadOnly() : setConfirming(true)}>Allow changes</button>
    {confirming && target && <Suspense fallback={<p>Loading…</p>}><ReadOnlySwitch
      wt={{ data: target, name: target.label || target.tenant, reload: load }} onClose={() => setConfirming(false)} /></Suspense>}
  </div>
}

export function JobChoices({ job, onPick, allowed = () => true }) {
  return <fieldset className="wizard-choices"><legend className="sr-only">What do you want to do</legend>
    {JOB_GROUPS[0][1].filter(([id]) => allowed(id)).map(([id, label]) => <label className="wizard-choice" key={id}>
      <input type="radio" name="wizard-job" checked={job === id} onChange={() => onPick(id)} />{label}
    </label>)}
  </fieldset>
}

// Only the chooser loads on a fresh visit. The forms and write flow arrive at
// step two, keeping the chart-free route within its download budget.
export function JobWizardStart({ job, start, allowed, ...props }) {
  const hp = useHashParams()
  const [opened, setOpened] = useState(Number(hp.step) > 1)
  if (opened) return <Suspense fallback={<p role="status">Loading your job…</p>}><QuickJob key={job} job={job} start={start} allowed={allowed} {...props} /></Suspense>
  return <Wizard id={`job-${job}`} title="Do a job" route="automate" job={job} steps={[
    { title: 'What do you want to do', body: <JobChoices job={job} allowed={allowed} onPick={(id) => setHashParams('automate', { job: id, step: 1 })} />,
      onNext: () => { setHashParams('automate', { job, step: 2 }); setOpened(true); return false } },
    { title: 'Where' }, { title: 'Details' }, { title: 'Check what will be made' }, { title: 'Built' },
  ]} />
}

export default function Wizard({ id, title, steps, flow, applyLabel = 'Apply', route, job, initialStep = 1, maxStep = steps.length, onFinish, finishLabel = 'Finish' }) {
  const hp = useHashParams()
  const [step, setStep] = useState(() => resumeStep(hp.step || initialStep, steps.map((s) => s.needs || []), maxStep))
  const [busy, setBusy] = useState(false)
  const panel = useRef(null)
  const entered = useRef(0)
  const current = steps[step - 1]
  const isWrite = !!current.write
  const why = needsSentence(current.needs)
  const flowRef = useRef(flow)
  flowRef.current = flow
  const stepsRef = useRef(steps)
  stepsRef.current = steps
  const move = (n) => {
    setStep(n)
    if (route) setHashParams(route, { ...(job ? { job } : {}), step: n })
  }
  useEffect(() => {
    if (!hp.step) return
    const next = resumeStep(hp.step, stepsRef.current.map((s) => s.needs || []), maxStep)
    setStep(next)
  }, [hp.step, maxStep])
  useEffect(() => {
    const heading = panel.current?.querySelector('h2')
    if (heading) { heading.tabIndex = -1; heading.focus() }
    if (entered.current !== step && isWrite) flowRef.current?.onPreview?.()
    entered.current = step
  }, [step, isWrite])
  useEffect(() => {
    if (isWrite && flow?.status === 'applied' && step < steps.length) move(step + 1)
  }, [flow?.status, isWrite])
  const back = (n = step - 1) => {
    goBack(step, () => { flowRef.current?.reset?.(); flowRef.current?.markStale?.() })
    move(n)
  }
  const next = async () => {
    if (why || busy) return
    setBusy(true)
    try { if (await current.onNext?.() !== false) move(step + 1) } finally { setBusy(false) }
  }
  return <section className="wizard" data-wizard={id} aria-label={title}>
    <div className="wizard-count"><strong>{step} of {steps.length}</strong> <span>{current.title}</span></div>
    <ol className="wizard-bar" aria-label="Steps" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
      {stepItems(steps.length, step).map(({ number, current: now, clickable }) => <li key={number} aria-current={now ? 'step' : undefined}>
        <button type="button" disabled={!clickable || busy || flow?.status === 'busy'} onClick={() => back(number)} className={FOCUS_RING}
          aria-label={`${number}. ${steps[number - 1].title}${now ? ', current step' : ''}`} data-done={number <= step}><span className="sr-only">{steps[number - 1].title}</span></button>
      </li>)}
    </ol>
    <div ref={panel} className="wizard-body"><ColumnHeading id={`${id}-title`}>{current.title}</ColumnHeading>{current.body}</div>
    {isWrite && flow && <div className="wizard-preview">
      {flow.readOnly && <WizardAccess />}
      <PreviewApply {...flow} applyLabel={applyLabel} applyDisabled={flow.readOnly || flow.applyDisabled} part="outcome"
        error={flow.error} message={flow.status === 'applied' ? flow.message : null}>
        {flow.renderPreview}
      </PreviewApply>
      {(flow.status === 'busy') && <p role="status">Checking what will be made…</p>}
      {(flow.status === 'idle' || flow.stale) && <button type="button" className={`wizard-primary ${FOCUS_RING}`} onClick={flow.onPreview}>Preview</button>}
    </div>}
    {why && <p className="wizard-reason" id={`${id}-needs`}>{why}</p>}
    <div className="wizard-nav">
      {step > 1 && step < steps.length ? <button type="button" className={`wizard-back ${FOCUS_RING}`} disabled={busy || flow?.status === 'busy'} onClick={() => back()}>Back</button> : <span />}
      {!isWrite && step < steps.length && <div className="wizard-next">
        {current.skip && <button type="button" className={`wizard-back ${FOCUS_RING}`} onClick={() => move(step + 1)}>Skip for now</button>}
        <button type="button" className={`wizard-primary ${FOCUS_RING}`} disabled={!!why || busy} aria-describedby={why ? `${id}-needs` : undefined} onClick={next}>{busy ? 'Saving…' : 'Next'}</button>
      </div>}
      {step === steps.length && onFinish && <button type="button" className={`wizard-primary ${FOCUS_RING}`} onClick={onFinish}>{finishLabel}</button>}
    </div>
  </section>
}
