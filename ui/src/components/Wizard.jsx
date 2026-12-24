import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { ColumnHeading } from './kit.jsx'
import { FOCUS_RING, needsSentence } from './ui.jsx'
import { setHashParams, useHashParams } from '../lib/hash.js'
import { dropFinished, goBack, readDraft, saveDraft, opensJobStep, wizardStep, stepItems, stepName, wizardAction, needsFreshPreview, holdPage, moreOptionsHref } from '../lib/wizardState.js'
import { firstStep, JOB_TITLES, opensAt } from '../lib/automateJobs.js'
import { focusPageHeading } from '../lib/focusTrap.js'
import './wizard.css'
import './ax/choices.css'

const WizardReview = lazy(() => import('./WizardReview.jsx'))
// These start with a question of their own, so they have no Job step.
const ReserveIp = lazy(() => import('../tabs/ReserveIp.jsx'))
const BuildJob = lazy(() => import('../tabs/BuildJob.jsx'))
// The list of jobs, for an address that names none.
const JobChoices = lazy(() => import('./JobChoices.jsx'))
const QuickJob = lazy(() => import('../tabs/Automate.jsx').then((m) => ({ default: m.QuickJob })))

export function MoreJobOptions({ job, onOpen }) {
  const href = moreOptionsHref(job)
  return href && <a className={`text-copy text-link underline ${FOCUS_RING}`} href={href} onClick={onOpen}>More options</a>
}

// What an address fills in: everything in it but the job and the step.
const linkIn = () => /[?&](?!job=|step=)[^&=]+=/.test(window.location.hash)

// Only the chooser loads on a fresh visit. The forms and write flow arrive at
// step two, keeping the chart-free route within its download budget.
// Every new link, and Start another, opens a form of its own. One that is
// sending a change stays, so its result is seen, and the link waits (held).
// `link` is the address `start` came from. Reserve an IP does this itself.
export function JobWizardStart({ job, start, link, allowed, account, onMore, ...props }) {
  const hp = useHashParams()
  // Build a demo opens on its own first question, so no chooser drops its last answers.
  const named = opensAt(job) > 1
  const [started, setStarted] = useState(() => {
    if (named) dropFinished(localStorage, job, account)
    return !readDraft(localStorage, `job-${job}`, account).completed
  })
  // Set by the form while its change is on its way.
  const sending = useRef(false)
  const ip = job === 'ip', own = firstStep(job) === 1
  const key = JSON.stringify(start)
  const [form, setForm] = useState({ n: 0, key, start, held: false })
  if (!ip && form.key !== key && sending.current) setForm({ ...form, key, held: true })
  else if (!ip && !sending.current && (form.key !== key || (form.held && linkIn()))) {
    dropFinished(localStorage, job, account)
    setForm({ n: form.n + 1, key, start, held: false })
  }
  const restart = () => {
    saveDraft(localStorage, `job-${job}`, account, {})
    setStarted(false)
    // A link opened after the job finished, or held until then, is where the
    // next one starts. Otherwise the address keeps no step, so opening the
    // same link again is a new address and is followed.
    const linked = linkIn()
    setForm((f) => ({ n: f.n + 1, key, start: linked || f.held ? start : {}, held: false }))
    if (linked) return
    if (form.held && link) window.location.hash = link
    else setHashParams('automate', { job })
  }
  const go = (id) => setHashParams('automate', { job: id, step: firstStep(id) })
  const Form = ip ? ReserveIp : own ? BuildJob : QuickJob
  // An address that names no job asks which one, whatever step it names.
  if (sending.current || (hp.job && (own || named || opensJobStep(hp.step, started)))) return <Suspense fallback={<p role="status">Loading your job…</p>}><Form key={`${job}:${form.n}`} job={job} start={ip ? start : form.start} account={account}
    sending={sending} allowed={allowed} onRestart={restart} onMore={onMore} {...props} /></Suspense>
  return <Wizard id={`job-${job}`} title="Do a job" route="automate" job={job} tenant={props.tenant} maxStep={1} footer={<MoreJobOptions job={job} onOpen={() => onMore?.(start)} />} steps={[
    { title: 'What do you want to do', body: <Suspense fallback={<p role="status">Loading the jobs…</p>}><JobChoices job={job} account={account} allowed={allowed} onPick={go} /></Suspense>,
      onNext: () => { dropFinished(localStorage, job, account); go(job); setStarted(true); return false } },
    { title: 'Where' }, { title: 'Details' }, { title: 'Check what will be made' }, { title: 'Built' },
  ]} />
}

export default function Wizard({ id, title, steps, flow, applyLabel = 'Apply', route, job, initialStep = 1, maxStep = steps.length, onFinish, finishLabel = 'Finish', onRestart, footer, tenant: inUse, openAt, params }) {
  const hp = useHashParams()
  // Automate keeps the Editor mounted while another job is open. Its steps
  // and late write replies must not preview or navigate that other job.
  const active = !job || !hp.job || hp.job === job
  // openAt: the step an address without one opens, also on a later visit.
  const asked = hp.step || (openAt && opensAt(job))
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
  const why = current.why ?? needsSentence(current.needs)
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
  // Some routes require the ticket even for the automatic preview on entry.
  const preview = () => {
    if (flowRef.current?.previewGate?.blocked) return
    setGranted('')
    flowRef.current?.onPreview?.()
  }
  // Apply is off (flow.readOnly) unless the last read said yes. Only a look-only
  // account gets the look-only words and its switch; not being able to tell does not.
  const lookOnly = !!flow?.readOnly && inUse?.readOnly !== false
  const stepsRef = useRef(steps)
  stepsRef.current = steps
  const move = (n) => {
    setStep(n)
    if (route) setHashParams(route, { ...params, ...(job ? { job } : {}), step: n })
  }
  useEffect(() => {
    if (!active || !asked) return
    // Going back while the change is on its way would hide its result, so the
    // address goes back to this step instead.
    if (sending) { move(step); return }
    const completed = flowRef.current?.status === 'applied' && entered.current === stepsRef.current.length
    const next = wizardStep(asked, stepsRef.current, maxStep, flowRef.current?.status, completed)
    if (completed && (next === 1 || !hp.step) && onRestart) { clear(); onRestart(); return }
    if (next < entered.current) clear()
    setStep(completed ? next : asked)
  // hp is new for every move of the address: a Back that lands before the page
  // has noticed its own step forward names the same step as before.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, asked, hp, maxStep])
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
    const was = reviewedFor.current, now = { id: tenant?.id, readOnly: lookOnly || !!inUse?.partOff }
    reviewedFor.current = now
    if (!active || !isWrite || !needsFreshPreview(was, now, flow?.status, sending)) return
    clear()
    setGranted(was.id === now.id && tenant?.writable ? 'Changes are allowed now.' : '')
    focusPageHeading(panel.current?.querySelector('h2'))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, lookOnly, inUse?.partOff, tenant?.id, tenant?.read, isWrite])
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
  const action = wizardAction({ step, total: steps.length, isWrite, flow: flow && { ...flow, readOnly: lookOnly }, finish: !!onFinish, read: tenant?.read })
  const done = action === 'finish'
  const again = /\banother\b/.test(finishLabel)
  const stuck = action === 'stuck'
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
          <WizardReview {...{ id, applyLabel, flow, lookOnly, foot, action, account, granted }} /></Suspense></div>}
        {step < steps.length && footer && !sending && <div className="wizard-extra">{footer}</div>}
      </div>
      <div className="wizard-nav" ref={setFoot}>
        <div className="wizard-lines">{action === 'preview' && flow?.previewGate?.box}</div>
        {stuck ? <p className="wizard-reason" role="status">{flow.doubt}</p> : why && <p className="wizard-reason" id={`${id}-needs`}>{why}</p>}
        {done ? again && press('back', finishLabel, onFinish)
          : press('back', 'Back', () => back(), { 'data-wizard-back': '', disabled: step === 1 || busy || flowBusy || (isWrite && flow?.status === 'applied') })}
        <div className="wizard-next">
          {action === 'next' && current.skip && press('back', 'Skip for now', () => move(step + 1))}
          {action === 'next' && press('primary', busy ? 'Saving…' : current.next || 'Next', next, { disabled: !!why || busy, 'aria-describedby': why ? `${id}-needs` : undefined })}
          {stuck && press('primary', 'Start another', () => { flow.forget(); onRestart() })}
          {action === 'preview' && press('primary', 'Preview', preview, { disabled: flow?.previewGate?.blocked })}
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
