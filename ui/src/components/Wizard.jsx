import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ColumnHeading } from './kit.jsx'
import { FOCUS_RING, needsSentence, PreviewApply } from './ui.jsx'
import { setHashParams, useHashParams } from '../lib/hash.js'
import { goBack, readDraft, saveDraft, opensJobStep, wizardStep, stepItems, stepName, wizardAction, needsFreshPreview } from '../lib/wizardState.js'
import { JOB_GROUPS, JOB_TITLES } from '../lib/automateJobs.js'
import { moreOptionsHref } from '../lib/quickJobs.js'
import { focusPageHeading } from '../lib/focusTrap.js'
import './wizard.css'
import './ax/choices.css'

const WizardAccess = lazy(() => import('./WizardAccess.jsx'))
const QuickJob = lazy(() => import('../tabs/Automate.jsx').then((m) => ({ default: m.QuickJob })))

export function JobChoices({ job, account, onPick, allowed = () => true }) {
  return <><fieldset className="wizard-choices"><legend className="sr-only">What do you want to do</legend>
    {JOB_GROUPS[0][1].filter(([id]) => allowed(id)).map(([id, label]) => <label className="wizard-choice" key={id}>
      <input type="radio" className="ax-choice" name="wizard-job" checked={job === id} onChange={() => {
        if (readDraft(localStorage, `job-${id}`, account).completed) saveDraft(localStorage, `job-${id}`, account, {})
        onPick(id)
      }} />{label}
    </label>)}
  </fieldset>
    <nav aria-label="Other things you can do" className="flex flex-col gap-2 text-copy">
      <p>Other things you can do</p>
      {['describe', 'giveback', 'records'].filter((id) => allowed(id)).map((id) =>
        <a key={id} className={`text-link underline ${FOCUS_RING}`} href={`#automate?job=${id}`}>{JOB_TITLES[id]}</a>)}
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
  return <Wizard id={`job-${job}`} title="Do a job" route="automate" job={job} tenant={props.tenant} maxStep={1} footer={<MoreJobOptions job={job} onOpen={() => onMore?.(start)} />} steps={[
    { title: 'What do you want to do', body: <JobChoices job={job} account={account} allowed={allowed} onPick={(id) => setHashParams('automate', { job: id, step: 2 })} />,
      onNext: () => { if (fresh && !started) saveDraft(localStorage, `job-${job}`, account, {}); setHashParams('automate', { job, step: 2 }); setStarted(true); return false } },
    { title: 'Where' }, { title: 'Details' }, { title: 'Check what will be made' }, { title: 'Built' },
  ]} />
}

export default function Wizard({ id, title, steps, flow, applyLabel = 'Apply', route, job, initialStep = 1, maxStep = steps.length, onFinish, finishLabel = 'Finish', onRestart, footer, tenant }) {
  const hp = useHashParams()
  // Automate keeps the Editor mounted while another job is open. Its steps
  // and late write replies must not preview or navigate that other job.
  const active = !job || !hp.job || hp.job === job
  const [requestedStep, setStep] = useState(hp.step || initialStep)
  const step = wizardStep(requestedStep, steps, maxStep, flow?.status)
  const [busy, setBusy] = useState(false)
  // Where the foot of the question takes its Apply button from the preview.
  const [foot, setFoot] = useState(null)
  const [granted, setGranted] = useState(false)
  const wasReadOnly = useRef(!!flow?.readOnly)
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
  // A preview made while changes were off is thrown away once they are allowed,
  // so Apply always follows a check made with the permission it will use.
  useEffect(() => {
    const was = wasReadOnly.current
    wasReadOnly.current = !!flow?.readOnly
    if (!active || !isWrite || !needsFreshPreview(was, flow)) return
    flowRef.current?.reset?.()
    setGranted(true)
    focusPageHeading(panel.current?.querySelector('h2'))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, flow?.readOnly, isWrite])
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
  const flowBusy = flow?.status === 'busy'
  const action = wizardAction({ step, total: steps.length, isWrite, flow, finish: !!onFinish })
  const done = action === 'finish'
  const again = /\banother\b/.test(finishLabel)
  const account = tenant?.name && tenant.name !== 'This tenant' ? tenant.name : ''
  // PreviewApply still owns Apply, its change reference and its MCP/API line.
  // They are only drawn in the footer, so Apply sits where Next was.
  const placeApply = (apply) => (label) => {
    const bits = !flow.readOnly && apply(label)
    return bits && foot ? createPortal(bits, foot) : null
  }
  const showAccess = () => {
    const box = panel.current?.closest('.wizard')?.querySelector('.wizard-access')
    box?.scrollIntoView({ block: 'nearest' })
    box?.querySelector('[role="switch"], button')?.focus()
  }
  return <section className="wizard" data-wizard={id} aria-label={title} onKeyDown={(e) => {
    if (current.submitOnEnter && e.key === 'Enter' && !e.repeat && !e.nativeEvent.isComposing && e.target.tagName === 'INPUT') { e.preventDefault(); next() }
  }}><div className="wizard-split">
    <div className="wizard-side">
      <div className="wizard-about"><p className="wizard-name">{(job && JOB_TITLES[job]) || title}</p>
        {account && <p className="wizard-fact"><span>Account</span> <strong>{account}</strong></p>}</div>
      <ol className="wizard-bar" aria-label="Steps">
        {stepItems(steps.length, step).map(({ number, current: now, clickable }) => <li key={number} aria-current={now ? 'step' : undefined}>
          <button type="button" disabled={!clickable || busy || flowBusy} onClick={() => back(number)} className={FOCUS_RING}
            aria-label={`${number}. ${stepName(steps[number - 1].title)}${now ? ', current step' : ''}`}>
            <span className="wizard-num" aria-hidden="true">{number}</span><span className="wizard-step-name">{stepName(steps[number - 1].title)}</span></button>
        </li>)}
      </ol>
    </div>
    <div className="wizard-main">
      <div className="wizard-question" tabIndex={0} role="region" aria-labelledby={`${id}-title`}>
        <div className="wizard-count">Step <strong>{step} of {steps.length}</strong></div>
        <div ref={panel} className="wizard-body"><ColumnHeading id={`${id}-title`}>{current.title}</ColumnHeading>
          {account && <p className="wizard-account">{account}{tenant.readOnly ? ' · Look only' : ''}</p>}
          {current.body}</div>
        {isWrite && flow && <div className="wizard-preview">
          {flow.readOnly && <Suspense fallback={<p role="status">Checking permission…</p>}><WizardAccess again /></Suspense>}
          {granted && !flow.readOnly && flow.status === 'idle' && !flow.error && <p role="status">Changes are allowed now. Preview again before you apply.</p>}
          <PreviewApply {...flow} applyLabel={applyLabel} applyDisabled={flow.readOnly || flow.applyDisabled} part="outcome"
            error={flow.error} message={flow.status === 'applied' ? flow.message : null}>
            {(apply) => flow.renderPreview ? flow.renderPreview(placeApply(apply)) : placeApply(apply)()}
          </PreviewApply>
          {flow.status === 'previewed' && !flow.stale && flow.recipe}
          {flowBusy && <p role="status">{flow.busyLabel || 'Checking what will be made…'}</p>}
        </div>}
        {step < steps.length && footer && <div className="wizard-extra">{footer}</div>}
      </div>
      <div className="wizard-nav">
        {why && <p className="wizard-reason" id={`${id}-needs`}>{why}</p>}
        {action === 'off' && <p className="wizard-reason" id={`${id}-off`}>This account is look only.{' '}
          <button type="button" className={`text-link underline ${FOCUS_RING}`} onClick={showAccess}>{account ? `Allow changes for ${account}` : 'Allow changes for this account'}</button></p>}
        {done ? again
          ? <button type="button" className={`wizard-back ${FOCUS_RING}`} onClick={onFinish}>{finishLabel}</button> : <span />
          : <button type="button" data-wizard-back="" className={`wizard-back ${FOCUS_RING}`} disabled={step === 1 || busy || flowBusy || (isWrite && flow?.status === 'applied')} onClick={() => back()}>Back</button>}
        <div className="wizard-next">
          {action === 'next' && <>
            {current.skip && <button type="button" className={`wizard-back ${FOCUS_RING}`} onClick={() => move(step + 1)}>Skip for now</button>}
            <button type="button" className={`wizard-primary ${FOCUS_RING}`} disabled={!!why || busy} aria-describedby={why ? `${id}-needs` : undefined} onClick={next}>{busy ? 'Saving…' : 'Next'}</button>
          </>}
          {action === 'preview' && <button type="button" className={`wizard-primary ${FOCUS_RING}`} onClick={() => { setGranted(false); flow.onPreview() }}>Preview</button>}
          {action === 'busy' && <button type="button" className="wizard-primary" disabled>Working…</button>}
          {action === 'off' && <button type="button" className="wizard-primary" disabled aria-describedby={`${id}-off`}>Preview only, changes are off</button>}
          {done && (again
            ? <a className={`wizard-primary ${FOCUS_RING}`} href="#overview">Overview</a>
            : <button type="button" className={`wizard-primary ${FOCUS_RING}`} onClick={onFinish}>{finishLabel}</button>)}
        </div>
        <div ref={setFoot} className="wizard-apply" />
      </div>
    </div>
  </div></section>
}
