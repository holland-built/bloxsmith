import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { ColumnHeading } from './kit.jsx'
import { FOCUS_RING, needsSentence, PreviewApply } from './ui.jsx'
import { authFetch } from '../lib/authFetch.js'
import { setHashParams, useHashParams } from '../lib/hash.js'
import { goBack, readDraft, saveDraft, opensJobStep, wizardStep, stepItems } from '../lib/wizardState.js'
import { JOB_GROUPS } from '../lib/automateJobs.js'
import { moreOptionsHref } from '../lib/quickJobs.js'
import { focusPageHeading } from '../lib/focusTrap.js'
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
  // eslint-disable-next-line react-hooks/exhaustive-deps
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

export function JobChoices({ job, account, onPick, allowed = () => true }) {
  return <><fieldset className="wizard-choices"><legend className="sr-only">What do you want to do</legend>
    {JOB_GROUPS[0][1].filter(([id]) => allowed(id)).map(([id, label]) => <label className="wizard-choice" key={id}>
      <input type="radio" name="wizard-job" checked={job === id} onChange={() => {
        if (readDraft(localStorage, `job-${id}`, account).completed) saveDraft(localStorage, `job-${id}`, account, {})
        onPick(id)
      }} />{label}
    </label>)}
  </fieldset>
    <nav aria-label="Other things you can do" className="flex flex-col gap-2 text-copy">
      <p>Other things you can do</p>
      {[['describe', 'Describe a job'], ['giveback', 'Give back an address'], ['records', 'Change a DNS record']].filter(([id]) => allowed(id)).map(([id, label]) =>
        <a key={id} className={`text-link underline ${FOCUS_RING}`} href={`#automate?job=${id}`}>{label}</a>)}
    </nav></>
}

export function MoreJobOptions({ job, onOpen }) {
  const href = moreOptionsHref(job)
  return href && <a className={`text-copy text-link underline ${FOCUS_RING}`} href={href} onClick={onOpen}>More options</a>
}

// Only the chooser loads on a fresh visit. The forms and write flow arrive at
// step two, keeping the chart-free route within its download budget.
export function JobWizardStart({ job, start, allowed, account, onMore, ...props }) {
  const hp = useHashParams()
  const [fresh, setFresh] = useState(() => !!readDraft(localStorage, `job-${job}`, account).completed)
  const [started, setStarted] = useState(!fresh)
  const opened = opensJobStep(hp.step, started)
  const restart = () => {
    saveDraft(localStorage, `job-${job}`, account, {})
    setFresh(true)
    setStarted(false)
    setHashParams('automate', { job, step: 1 })
  }
  if (opened) return <Suspense fallback={<p role="status">Loading your job…</p>}><QuickJob key={job} job={job} start={fresh ? {} : start} account={account}
    allowed={allowed} onRestart={restart} onMore={onMore} {...props} /></Suspense>
  return <Wizard id={`job-${job}`} title="Do a job" route="automate" job={job} maxStep={1} footer={<MoreJobOptions job={job} onOpen={() => onMore?.(start)} />} steps={[
    { title: 'What do you want to do', body: <JobChoices job={job} account={account} allowed={allowed} onPick={(id) => setHashParams('automate', { job: id, step: 2 })} />,
      onNext: () => { if (fresh && !started) saveDraft(localStorage, `job-${job}`, account, {}); setHashParams('automate', { job, step: 2 }); setStarted(true); return false } },
    { title: 'Where' }, { title: 'Details' }, { title: 'Check what will be made' }, { title: 'Built' },
  ]} />
}

export default function Wizard({ id, title, steps, flow, applyLabel = 'Apply', route, job, initialStep = 1, maxStep = steps.length, onFinish, finishLabel = 'Finish', onRestart, footer }) {
  const hp = useHashParams()
  // Automate keeps the Editor mounted while another job is open. Its steps
  // and late write replies must not preview or navigate that other job.
  const active = !job || !hp.job || hp.job === job
  const [requestedStep, setStep] = useState(hp.step || initialStep)
  const step = wizardStep(requestedStep, steps, maxStep, flow?.status)
  const [busy, setBusy] = useState(false)
  const panel = useRef(null)
  const entered = useRef(0)
  const lastStatus = useRef(flow?.status)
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
    if (!active || !hp.step) return
    const completed = flowRef.current?.status === 'applied' && entered.current === stepsRef.current.length
    const next = wizardStep(hp.step, stepsRef.current, maxStep, flowRef.current?.status, completed)
    if (completed && next === 1 && onRestart) { flowRef.current?.reset?.(); onRestart(); return }
    if (next < entered.current) flowRef.current?.reset?.()
    setStep(completed ? next : hp.step)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, hp.step, maxStep])
  useEffect(() => {
    if (!active) return
    const heading = panel.current?.querySelector('h2')
    focusPageHeading(heading)
    if (entered.current !== step && isWrite && flowRef.current?.status !== 'applied') flowRef.current?.onPreview?.()
    entered.current = step
  }, [active, step, isWrite])
  useEffect(() => {
    if (!active) return
    const was = lastStatus.current
    lastStatus.current = flow?.status
    if (isWrite && flow?.status === 'applied' && was !== 'applied' && step < steps.length) move(step + 1)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, flow?.status, isWrite])
  const back = (n = step - 1) => {
    if (flowRef.current?.status === 'applied' && onRestart) { flowRef.current?.reset?.(); onRestart(); return }
    goBack(step, () => { flowRef.current?.reset?.(); flowRef.current?.markStale?.() })
    move(n)
  }
  const next = async () => {
    if (why || busy) return
    setBusy(true)
    try { if (await current.onNext?.() !== false) move(step + 1) } finally { setBusy(false) }
  }
  return <section className="wizard" data-wizard={id} aria-label={title} onKeyDown={(e) => {
    if (current.submitOnEnter && e.key === 'Enter' && !e.repeat && !e.nativeEvent.isComposing && e.target.tagName === 'INPUT') { e.preventDefault(); next() }
  }}>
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
      {flow.status === 'previewed' && !flow.stale && flow.recipe}
      {(flow.status === 'busy') && <p role="status">Checking what will be made…</p>}
      {(flow.status === 'idle' || flow.stale) && <button type="button" className={`wizard-primary ${FOCUS_RING}`} onClick={flow.onPreview}>Preview</button>}
    </div>}
    {why && <p className="wizard-reason" id={`${id}-needs`}>{why}</p>}
    <div className="wizard-nav">
      {step > 1 && (step < steps.length || (isWrite && flow?.status !== 'applied')) ? <button type="button" className={`wizard-back ${FOCUS_RING}`} disabled={busy || flow?.status === 'busy'} onClick={() => back()}>Back</button> : <span />}
      {!isWrite && step < steps.length && <div className="wizard-next">
        {current.skip && <button type="button" className={`wizard-back ${FOCUS_RING}`} onClick={() => move(step + 1)}>Skip for now</button>}
        <button type="button" className={`wizard-primary ${FOCUS_RING}`} disabled={!!why || busy} aria-describedby={why ? `${id}-needs` : undefined} onClick={next}>{busy ? 'Saving…' : 'Next'}</button>
      </div>}
      {step === steps.length && onFinish && <button type="button" className={`wizard-primary ${FOCUS_RING}`} onClick={onFinish}>{finishLabel}</button>}
    </div>
    {step < steps.length && footer && <div className="mt-4">{footer}</div>}
  </section>
}
