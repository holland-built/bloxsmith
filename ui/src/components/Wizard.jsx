import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { ColumnHeading } from './kit.jsx'
import { FOCUS_RING, needsSentence } from './ui.jsx'
import { setHashParams, useHashParams } from '../lib/hash.js'
import { goBack, readDraft, saveDraft, opensJobStep, wizardStep, stepItems, stepName, wizardAction, needsFreshPreview, holdPage } from '../lib/wizardState.js'
import { firstStep, JOB_GROUPS, JOB_TITLES } from '../lib/automateJobs.js'
import { moreOptionsHref } from '../lib/quickJobs.js'
import { focusPageHeading } from '../lib/focusTrap.js'
import './wizard.css'
import './ax/choices.css'

const WizardReview = lazy(() => import('./WizardReview.jsx'))
// Its first question is the network, so it has no Job step.
const ReserveIp = lazy(() => import('../tabs/ReserveIp.jsx'))
const QuickJob = lazy(() => import('../tabs/Automate.jsx').then((m) => ({ default: m.QuickJob })))

// A finished job's answers are not the next one's.
const dropFinished = (job, account) => {
  if (readDraft(localStorage, `job-${job}`, account).completed) saveDraft(localStorage, `job-${job}`, account, {})
}

export function JobChoices({ job, account, onPick, allowed = () => true }) {
  return <><fieldset className="wizard-choices"><legend className="sr-only">What do you want to do</legend>
    {JOB_GROUPS[0][1].filter(([id]) => allowed(id)).map(([id, label]) => <label className="wizard-choice" key={id}>
      <input type="radio" className="ax-choice" name="wizard-job" checked={job === id} onChange={() => {
        dropFinished(id, account)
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
  const [started, setStarted] = useState(() => !readDraft(localStorage, `job-${job}`, account).completed)
  // Start another leaves behind what a link or a plan filled in. A finished
  // job does not: a link opened after it still says where.
  const [again, setAgain] = useState(false)
  // Set by the form while its change is on its way: it stays until the result.
  const sending = useRef(false)
  const restart = () => {
    saveDraft(localStorage, `job-${job}`, account, {})
    setAgain(true)
    setStarted(false)
    setHashParams('automate', { job, step: 1 })
  }
  const go = (id) => setHashParams('automate', { job: id, step: firstStep(id) })
  const ip = job === 'ip'
  const Form = ip ? ReserveIp : QuickJob
  // An address that names no job asks which one, whatever step it names.
  if (sending.current || (hp.job && (ip || opensJobStep(hp.step, started)))) return <Suspense fallback={<p role="status">Loading your job…</p>}><Form key={job} job={job} start={again ? {} : start} account={account}
    sending={sending} allowed={allowed} onRestart={restart} onMore={onMore} {...props} /></Suspense>
  return <Wizard id={`job-${job}`} title="Do a job" route="automate" job={job} tenant={props.tenant} maxStep={1} footer={<MoreJobOptions job={job} onOpen={() => onMore?.(start)} />} steps={[
    { title: 'What do you want to do', body: <JobChoices job={job} account={account} allowed={allowed} onPick={go} />,
      onNext: () => { dropFinished(job, account); go(job); setStarted(true); return false } },
    { title: 'Where' }, { title: 'Details' }, { title: 'Check what will be made' }, { title: 'Built' },
  ]} />
}

export default function Wizard({ id, title, steps, flow, applyLabel = 'Apply', route, job, initialStep = 1, maxStep = steps.length, onFinish, finishLabel = 'Finish', onRestart, footer, tenant: inUse, openAt }) {
  const hp = useHashParams()
  // Automate keeps the Editor mounted while another job is open. Its steps
  // and late write replies must not preview or navigate that other job.
  const active = !job || !hp.job || hp.job === job
  // openAt: the step an address without one opens, also on a later visit.
  const asked = hp.step || openAt
  const [requestedStep, setStep] = useState(asked || initialStep)
  const step = wizardStep(requestedStep, steps, maxStep, flow?.status)
  const [busy, setBusy] = useState(false)
  // Where the foot of the question takes its Apply button from the preview.
  const [foot, setFoot] = useState(null)
  // Why the review has to be made again: changes were just allowed for this
  // account, or the review turned out to be for another one.
  const [granted, setGranted] = useState('')
  const reviewedFor = useRef(null)
  const lastPress = useRef(0)
  const panel = useRef(null)
  const entered = useRef(0)
  const lastStatus = useRef(flow?.status)
  const current = steps[step - 1]
  const isWrite = !!current.write
  const why = needsSentence(current.needs)
  const flowBusy = flow?.status === 'busy'
  // A change on its way, then its result, keep this page and the account the
  // change was made on, even when another tab switches it. A failed one shows
  // the account in use, because its review has to be made again.
  const sending = !!flow?.applying, made = flow?.status === 'applied'
  const answered = useRef(false)
  if (sending) answered.current = true
  else if (!made && !flow?.told && !(isWrite && flow?.error)) answered.current = false
  const keep = sending || (active && answered.current)
  useEffect(() => (keep ? holdPage() : undefined), [keep])
  const named = useRef(inUse)
  if (!sending && !made) named.current = inUse
  const tenant = named.current
  const flowRef = useRef(flow)
  flowRef.current = flow
  const clear = () => flowRef.current?.reset?.()
  const preview = () => { setGranted(''); flowRef.current?.onPreview?.() }
  const stepsRef = useRef(steps)
  stepsRef.current = steps
  const move = (n) => {
    setStep(n)
    if (route) setHashParams(route, { ...(job ? { job } : {}), step: n })
  }
  useEffect(() => {
    if (!active || !asked) return
    // Going back while the change is on its way would hide its result, so the
    // address goes back to this step instead.
    if (sending) { move(step); return }
    const completed = flowRef.current?.status === 'applied' && entered.current === stepsRef.current.length
    const next = wizardStep(asked, stepsRef.current, maxStep, flowRef.current?.status, completed)
    if (completed && next === 1 && onRestart) { clear(); onRestart(); return }
    if (next < entered.current) clear()
    setStep(completed ? next : asked)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, asked, maxStep])
  useEffect(() => {
    if (!active) return
    const heading = panel.current?.querySelector('h2')
    focusPageHeading(heading)
    if (entered.current !== step && isWrite && flowRef.current?.status !== 'applied') preview()
    entered.current = step
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, step, isWrite])
  useEffect(() => {
    if (!active) return
    const was = lastStatus.current
    lastStatus.current = flow?.status
    if (isWrite && flow?.status === 'applied' && was !== 'applied' && step < steps.length) move(step + 1)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, flow?.status, isWrite])
  // A preview is thrown away once the account or its permission is another, so
  // Apply always follows a check made with the permission it will use. Only a
  // finished read counts: one that failed allows nothing.
  useEffect(() => {
    if (tenant?.read && tenant.read !== 'known') return
    const was = reviewedFor.current, now = { id: tenant?.id, readOnly: !!flow?.readOnly }
    reviewedFor.current = now
    if (!active || !isWrite || !needsFreshPreview(was, now, flow?.status, sending)) return
    clear()
    setGranted(was.id === now.id && tenant?.writable ? 'Changes are allowed now.' : '')
    focusPageHeading(panel.current?.querySelector('h2'))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, flow?.readOnly, tenant?.id, tenant?.read, isWrite])
  // The server names the account each preview was made for. When that is not the
  // one named here, another tab has switched it: ask again whose name to show,
  // and make the review again. A failed change asks too, as it may be why.
  const moved = !!flow?.account && !!tenant?.id && flow.account !== tenant.id
  useEffect(() => {
    if (!tenant || !active || !isWrite || !(flow?.error || (moved && tenant.read === 'known' && flow.status === 'previewed'))) return
    if (!flow.error) { clear(); setGranted('The account was switched.') }
    window.dispatchEvent(new Event('bx:write-target'))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, isWrite, flow?.error, flow?.status, moved, tenant?.read])
  const back = (n = step - 1) => {
    if (flowRef.current?.status === 'applied' && onRestart) { clear(); onRestart(); return }
    goBack(step, () => { clear(); flowRef.current?.markStale?.() })
    move(n)
  }
  const next = async () => {
    if (why || busy) return
    setBusy(true)
    try { if (await current.onNext?.() !== false) move(step + 1) } finally { setBusy(false) }
  }
  const action = wizardAction({ step, total: steps.length, isWrite, flow, finish: !!onFinish, read: tenant?.read })
  const done = action === 'finish'
  const again = /\banother\b/.test(finishLabel)
  const account = tenant?.name && tenant.name !== 'This tenant' ? tenant.name : ''
  // The second click of a double-click lands on whatever the first one put
  // there, so it does nothing. A phone counts no clicks, so there it is time.
  const ignoreSecond = (e) => {
    if (!e.target.closest('.wizard-nav button')) return
    const since = e.timeStamp - lastPress.current
    lastPress.current = e.timeStamp
    if (e.detail > 1 || (e.detail && e.nativeEvent.pointerType !== 'mouse' && since < 400)) e.stopPropagation()
  }
  // Every footer button: its look, its words and what it does.
  const press = (look, label, onClick, props) => <button type="button" className={`wizard-${look} ${FOCUS_RING}`} onClick={onClick} {...props}>{label}</button>
  return <section className="wizard" data-wizard={id} aria-label={title} onClickCapture={ignoreSecond} onKeyDown={(e) => {
    if (current.submitOnEnter && e.key === 'Enter' && !e.repeat && !e.nativeEvent.isComposing && e.target.tagName === 'INPUT') { e.preventDefault(); next() }
  }}><div className="wizard-split">
    <div className="wizard-side">
      <div className="wizard-about"><p className="wizard-name">{(job && JOB_TITLES[job]) || title}</p>
        {account && <p className="wizard-fact"><span>Account</span> <strong>{account}</strong></p>}</div>
      <ol className="wizard-bar" aria-label="Steps">
        {stepItems(steps.length, step).map(({ number, current: now, clickable }) => <li key={number} aria-current={now ? 'step' : undefined}>
          <button type="button" disabled={!clickable || busy || flowBusy} onClick={() => back(number)} className={FOCUS_RING}
            aria-label={`${number}. ${stepName(steps[number - 1])}${now ? ', current step' : ''}`}>
            <span className="wizard-num" aria-hidden="true">{number}</span><span className="wizard-step-name">{stepName(steps[number - 1])}</span></button>
        </li>)}
      </ol>
    </div>
    <div className="wizard-main">
      <div className="wizard-question" tabIndex={0} role="region" aria-label={`Step ${step}: ${current.title}`}>
        <div className="wizard-count">Step <strong>{step} of {steps.length}</strong></div>
        <div ref={panel} className="wizard-body"><ColumnHeading id={`${id}-title`}>{current.title}</ColumnHeading>
          {account && <p className="wizard-account">{account}{tenant.readOnly ? ' · Look only' : ''}</p>}
          {current.body}</div>
        {isWrite && flow && <div className="wizard-preview"><Suspense fallback={<p role="status">Loading the check…</p>}>
          <WizardReview {...{ id, applyLabel, flow, foot, action, account, granted }} /></Suspense></div>}
        {step < steps.length && footer && <div className="wizard-extra">{footer}</div>}
      </div>
      <div className="wizard-nav" ref={setFoot}>
        <div className="wizard-lines" />
        {why && <p className="wizard-reason" id={`${id}-needs`}>{why}</p>}
        {done ? again && press('back', finishLabel, onFinish)
          : press('back', 'Back', () => back(), { 'data-wizard-back': '', disabled: step === 1 || busy || flowBusy || (isWrite && flow?.status === 'applied') })}
        <div className="wizard-next">
          {action === 'next' && current.skip && press('back', 'Skip for now', () => move(step + 1))}
          {action === 'next' && press('primary', busy ? 'Saving…' : current.next || 'Next', next, { disabled: !!why || busy, 'aria-describedby': why ? `${id}-needs` : undefined })}
          {action === 'preview' && press('primary', 'Preview', preview)}
          {action === 'unread' && press('primary', 'Check again', tenant.reload)}
          {action === 'busy' && press('primary', 'Working…', undefined, { disabled: true })}
          {action === 'off' && press('primary', 'Preview only, changes are off', undefined, { disabled: true, 'aria-describedby': `${id}-off` })}
          {done && (again ? <a className={`wizard-primary ${FOCUS_RING}`} href="#overview">Overview</a> : press('primary', finishLabel, onFinish))}
        </div>
        <div className="wizard-apply" />
      </div>
    </div>
  </div></section>
}
