import Button from '../components/ax/Button.jsx'
import TextInput from '../components/ax/TextInput.jsx'
import AboutPage from '../components/AboutPage.jsx'
// Automate: one page and one list of jobs (owner's pick, mockup A 1,
// 2026-12-01). Self-Service, Provision and the Editor used to be pages of
// their own; their forms are jobs here. Each job's form is fetched when its job
// is first opened, and stays, hidden, while another is open, so nothing typed
// is lost by looking at another job.
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { failureText, useApi } from '../lib/api.js'
import { authFetch } from '../lib/authFetch.js'
import { useReadOnly } from '../lib/writeTarget.js'
import { setHashParams, useHashParams } from '../lib/hash.js'
import { usePurpose } from '../lib/purpose.js'
import { jobOn, offNames, useGroups } from '../lib/groups.js'
import { DESCRIBE, JOB_GROUPS, JOB_TITLES, jobPageTitle } from '../lib/automateJobs.js'
import { quickJobAccount } from '../lib/quickJobs.js'
import { dropWaiting, pageHeld, saveDraft, scopeWizardAccount, whenFree } from '../lib/wizardState.js'
import { PageTitle, ReadOnlyNote } from '../components/kit.jsx'
import { FORMS } from '../components/jobForms.js'
import { focusPageHeading, visibleJobHeading } from '../lib/focusTrap.js'
import { COLORS, FIELD_CLS, FOCUS_RING } from '../components/ui.jsx'

const JobWizardStart = lazy(() => import('../components/Wizard.jsx').then((m) => ({ default: m.JobWizardStart })))
const QUICK = new Set(['ip', 'dns', 'network', 'branch', 'demo'])

const fullForms = () => import('./Provision.jsx')
// The jobs with a longer form under More options: which one, and what it adds.
const FullForm = lazy(fullForms)
const FULL = {
  network: ['subnet', 'Any size, a comment, or a matching DNS zone.'],
  branch: ['site', 'Build a template as it is, or tear a site down.'],
  demo: ['seed', 'Sample sites for several regions or clouds, or tear them down.'],
}
const Recent = lazy(() => import('../components/AutomateRecent.jsx'))
// Demo mode's examples above each form; never fetched on My real network.
const DemoExamples = lazy(() => import('../components/DemoExamples.jsx'))
const PlanResults = lazy(() => import('../components/PlanResults.jsx'))

// Deleting an item Bloxsmith did not make has its own view (Made.jsx).
const DELETE_OTHER = '#made?other=1'

const isJob = (id) => Object.hasOwn(JOB_TITLES, id ?? '')
const Wait = <p role="status" className="text-copy text-muted">Loading…</p>

// ---------- what each job was opened with ----------

// The address's answers in the form's own words.
function answersFor(job, given) {
  if (job === 'edit') return given
  const { zone, ...rest } = given
  return Object.fromEntries(Object.entries({ ...rest, zone_name: zone }).filter(([, v]) => v))
}

// Whether new answers need a fresh form. The address form follows its link in
// place, and so does the Editor's DHCP range, which keeps what was typed by hand.
function needsFresh(job, was, now) {
  if (job === 'ip') return false
  if (job !== 'edit') return true
  const same = ({ space: _s, subnet: _n, network: _w, ...rest }) => JSON.stringify(rest)
  return now.type === 'dhcp_range' ? same(was) !== same(now) : true
}

// The page after the address changed to hp. slots holds every job opened so far.
function follow(state, hp) {
  const { job: want, step, ...params } = hp
  const job = isJob(want) ? want : state.job
  const given = isJob(want) ? params : {}
  const old = state.slots[job]
  if (step && !Object.keys(params).length && old) return job === state.job ? state : { ...state, job }
  let slot
  if (!old) slot = { n: 0, given, answers: answersFor(job, given) }
  else if (JSON.stringify(old.given) === JSON.stringify(given)) slot = old
  // A plain #automate takes back what a link filled in.
  else if (Object.keys(given).length === 0) slot = { ...old, given, answers: { clear: (old.answers.clear || 0) + 1 } }
  else slot = { n: old.n + (needsFresh(job, old.given, given) ? 1 : 0), given, answers: answersFor(job, given) }
  if (job === state.job && slot === old) return state
  return { ...state, job, slots: { ...state.slots, [job]: slot } }
}

const hrefOf = (id, given = {}) => `#automate?${new URLSearchParams({ job: id, ...given })}`

// ---------- describe the job ----------

// Describe it in one sentence: the AI suggests which jobs and fills in what it
// can. It builds nothing. Each job opens in its form for the person to check,
// preview and build.
function PlanBox({ onOpen }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [plan, setPlan] = useState(null)
  const [error, setError] = useState(null)
  const off = busy || !text.trim()
  async function ask(e) {
    e.preventDefault()
    if (!text.trim()) return
    setBusy(true)
    setError(null)
    setPlan(null)
    const r = await authFetch('/api/desk/plan', { method: 'POST', body: JSON.stringify({ sentence: text.trim() }) })
    setBusy(false)
    if (!r.ok) setError(r.data?.error || failureText(r.status, 'plan this job'))
    else setPlan(r.data)
  }
  return (
    <div className="flex flex-col gap-2">
      <form className="flex flex-wrap items-center gap-2" onSubmit={ask}>
        <label htmlFor="automate-describe" className="text-copy w-full sm:w-auto">Describe the job</label>
        <TextInput id="automate-describe" className={`${FIELD_CLS} flex-1 min-w-0 basis-full sm:basis-48`} value={text}
          onChange={(e) => setText(e.target.value)} placeholder="e.g. a demo for acme-bank in Europe" />
        <Button type="submit" variant="primary" disabled={off} className="ax-button-field min-w-[7.5rem]" label={busy ? 'Planning…' : 'Plan it'} />
      </form>
      {error && <p role="alert" className="text-note" style={{ color: COLORS.crit }}>{error}</p>}
      {plan && <Suspense><PlanResults plan={plan} onOpen={onOpen} /></Suspense>}
    </div>
  )
}

// ---------- a job with a longer form ----------

// More options swaps the short form for the full one, which starts with what
// was already typed. Both stay, so going back loses nothing.
// Says once that a job's form is on screen, so the made list waits for it.
function Shown({ on }) {
  useEffect(() => { on() }, [on])
  return null
}

function ShortOrFull({ job, start, onShown, onFull, ...props }) {
  const [mode, says] = FULL[job]
  const Short = FORMS[job]
  const [open, setOpen] = useState(!!start.more)
  const [seed, setSeed] = useState(open ? start : null)
  const [short, setShort] = useState(!open)
  const box = useRef(null)
  const moved = useRef(false)
  useEffect(() => {
    if (moved.current) box.current?.querySelector(`[data-more="${open ? 'fewer' : 'more'}"]`)?.focus()
    moved.current = true
  }, [open])
  // The full form has its own read-only note, with the switch, so the page's steps aside.
  useEffect(() => { onFull(job, open) }, [job, open, onFull])
  const toggle = (data, label, onClick, note) => (
    <div className="flex flex-wrap items-baseline gap-x-3">
      <button type="button" data-more={data} aria-expanded={open} onClick={onClick} className={`text-copy text-link underline underline-offset-2 ${FOCUS_RING}`}>{label}</button>
      {note && <span className="text-note text-muted">{note}</span>}
    </div>
  )
  const more = (typed = {}) => toggle('more', 'More options', () => { setSeed((s) => s ?? typed); setOpen(true) }, says)
  return (
    <div ref={box}>
      {short && <div hidden={open}><Suspense fallback={Wait}><Short start={start} more={more} {...props} /><Shown on={onShown} /></Suspense></div>}
      {seed && (
        <div hidden={!open}>
          {toggle('fewer', 'Fewer options', () => { setShort(true); setOpen(false) })}
          <Suspense fallback={Wait}><FullForm mode={mode} seed={seed} /><Shown on={onShown} /></Suspense>
        </div>
      )}
    </div>
  )
}

// ---------- the page ----------

export default function AutomatePage() {
  const [ready, setReady] = useState(false)
  const formShown = useCallback(() => setReady(true), [])
  const [full, setFull] = useState({})
  const fullOpen = useCallback((id, on) => setFull((f) => (f[id] === on ? f : { ...f, [id]: on })), [])
  const ro = useReadOnly()
  const demo = usePurpose() === 'demo'
  const switches = useGroups()
  const hp = useHashParams()
  const runsApi = useApi('/api/desk/runs', { poll: 10000, live: true })
  const vaultApi = useApi('/api/vault/status')
  // While a change is on its way or its result is on screen, the page stays the
  // account's it was made on; the new one is taken up after that.
  const inUse = quickJobAccount(vaultApi.data, runsApi.data)
  const kept = useRef(inUse)
  if (!pageHeld()) kept.current = inUse
  const account = kept.current
  const [savedState, setState] = useState(() => follow({ account, job: switches.product ? 'ip' : 'demo', slots: {} }, hp))
  const state = scopeWizardAccount(savedState, account)
  if (state !== savedState) setState(state)
  // The made list can name a new account before the switch itself is noticed.
  const named = useRef(account)
  useEffect(() => {
    if (account && named.current && named.current !== account) window.dispatchEvent(new Event('bx:write-target'))
    if (account) named.current = account
  }, [account])
  const { job, slots } = state
  const hpKey = JSON.stringify(hp)
  useEffect(() => { setState((s) => follow(s, JSON.parse(hpKey))) }, [hpKey])
  // Another account is in use (switched in another tab): every kept form and
  // its preview belong to the old one, so the open job starts afresh and the
  // others are dropped. A preview still on its way lands in a form that is gone.
  const startAfresh = useRef(null)
  startAfresh.current = () => {
    setHashParams('automate', { job, ...(hp.more ? { more: hp.more } : QUICK.has(job) ? { step: 2 } : {}) })
    setState((s) => ({ ...s, slots: { [s.job]: { n: (s.slots[s.job]?.n ?? 0) + 1, given: {}, answers: {} } } }))
  }
  useEffect(() => {
    const fresh = () => startAfresh.current()
    const moved = () => whenFree(fresh)
    window.addEventListener('bx:tenant-changed', moved)
    return () => { window.removeEventListener('bx:tenant-changed', moved); dropWaiting(fresh) }
  }, [])
  // The list is always there from 768px up; on a phone it opens on request.
  const [listOpen, setListOpen] = useState(false)

  const focusJob = (id) => focusPageHeading(visibleJobHeading(document.getElementById(`automate-job-${id}`), document.getElementById('automate-page-title')))
  // The heading of a newly picked job takes focus, so it is read out.
  const shown = useRef(job)
  useEffect(() => {
    if (shown.current === job) return
    shown.current = job
    setListOpen(false)
    focusJob(job)
  }, [job])

  const openPlanned = (j) => {
    saveDraft(localStorage, `job-${j.job}`, account, {})
    setState((s) => ({ ...s, job: j.job, slots: { ...s.slots, [j.job]: { n: (s.slots[j.job]?.n ?? -1) + 1, given: {}, answers: j.answers || {} } } }))
    if (j.job === job) focusJob(job)
    window.location.hash = hrefOf(j.job, QUICK.has(j.job) ? { step: 2 } : {})
  }

  const quick = QUICK.has(job) && !hp.more
  const openMore = (answers = {}) => setState((s) => ({ ...s, slots: { ...s.slots,
    [job]: { n: (s.slots[job]?.n || 0) + 1, given: { more: '1' }, answers: { ...answers, more: '1' } },
  } }))
  let quickForm = null
  if (quick && jobOn(switches, job)) quickForm = (
      <section data-automate-job={job} aria-label={JOB_TITLES[job]}>
        {demo && <div><Suspense fallback={null}><DemoExamples key={job} job={job} onPick={(answers) => openPlanned({ job, answers })} /></Suspense></div>}
        {!account ? vaultApi.error || runsApi.error
          ? <p role="alert">Could not check this account. <button type="button" className={`text-link underline ${FOCUS_RING}`} onClick={() => { vaultApi.refetch(); runsApi.refetch() }}>Retry</button></p>
          : Wait
          : <Suspense fallback={Wait}><JobWizardStart key={`${job}:${slots[job]?.n}:${account}`}
            job={job} start={slots[job]?.answers || {}} account={account}
            ro={ro.readOnly} tenant={ro} onBuilt={runsApi.refetch} onMore={openMore} allowed={(id) => jobOn(switches, id)} /><Shown on={formShown} /></Suspense>}
      </section>
  )

  const pageTitle = jobPageTitle(hp.job)

  return (
    <div className={`w-full ${quickForm ? 'px-4 sm:px-6' : 'px-6'} py-5 flex flex-col gap-4`}>
      <div>
        <PageTitle id="automate-page-title" className="mb-1">{pageTitle}</PageTitle>
        <AboutPage page={pageTitle} />
      </div>
      {quickForm}
      {!quickForm && !full[job] && <ReadOnlyNote ro={ro} what="Preview works, because it changes nothing. Build, Apply, Delete and Remove are off." />}
      <div hidden={!!quickForm}>
      <div className={job === 'edit' ? 'min-w-0' : 'grid gap-7 md:grid-cols-[minmax(230px,1fr)_minmax(0,2.2fr)]'}>
        <div className={job === 'edit' ? 'hidden' : 'md:hidden text-copy'}>
          {JOB_TITLES[job]}{' '}
          <button type="button" aria-expanded={listOpen} aria-controls="automate-jobs" onClick={() => setListOpen((v) => !v)}
            className="ml-2 underline underline-offset-2" style={{ color: COLORS.link }}>Pick another job</button>
        </div>
        <nav id="automate-jobs" aria-label="Jobs" className={`${job === 'edit' ? 'hidden' : `${listOpen ? '' : 'hidden'} md:block`} self-start md:border-r md:border-border md:pr-3`}>
          <ul>
            <li hidden={!switches.product}>
              <JobLink href={hrefOf(DESCRIBE[0])} current={job === DESCRIBE[0]}
                onClick={() => { setListOpen(false); if (job === DESCRIBE[0]) focusJob(job) }}>{DESCRIBE[1]}</JobLink>
            </li>
          </ul>
          {JOB_GROUPS.map(([group, all]) => [group, all.filter(([id]) => jobOn(switches, id))]).filter(([, jobs]) => jobs.length).map(([group, jobs]) => (
            <div key={group} role="group" aria-label={group}>
              <p aria-hidden="true" className="text-copy text-muted mt-4 mb-1">{group}</p>
              <ul>
                {jobs.map(([id, title]) => (
                  <li key={id}>
                    <JobLink href={hrefOf(id, slots[id]?.given)} current={id === job}
                      onClick={() => { setListOpen(false); if (id === job) focusJob(id) }}>{title}</JobLink>
                  </li>
                ))}
                {group === 'Change or remove' && <li><JobLink href={DELETE_OTHER}>Delete another item</JobLink></li>}
              </ul>
            </div>
          ))}
          {switches.product && <div role="group" aria-label="What was made">
            <p aria-hidden="true" className="text-copy text-muted mt-4 mb-1">What was made</p>
            <ul><li><JobLink href="#made">Undo a job</JobLink></li></ul>
          </div>}
        </nav>
        <div className="min-w-0">
          {Object.entries(slots).filter(([id, slot]) => !QUICK.has(id) || slot.given.more || !jobOn(switches, id)).map(([id, slot]) => {
            const Form = FORMS[id]
            const props = { start: slot.answers, ro: ro.readOnly, tenant: ro, onBuilt: runsApi.refetch }
            return (
              <section key={id} data-automate-job={id} hidden={!!quickForm || id !== job} aria-labelledby={`automate-job-${id}`}>
                {/* The same heading as every form column (ColumnHeading), focusable so a pick moves there.
                    Not drawn twice when the page title already says it. */}
                <h2 hidden={id === 'edit'} id={`automate-job-${id}`} tabIndex={-1}
                  className={pageTitle === JOB_TITLES[id] ? 'sr-only' : 'text-copy font-semibold mb-3'}>{JOB_TITLES[id]}</h2>
                {/* An example fills the form the way Plan it does: a fresh form with its answers. */}
                {demo && <Suspense fallback={null}><DemoExamples job={id} onPick={(answers) => openPlanned({ job: id, answers })} /></Suspense>}
                {!jobOn(switches, id)
                  ? <><p className="text-copy text-txt" data-group-off="">This job is switched off. Turn on {offNames([id === 'demo' ? 'demo' : 'product'])} in Settings.</p><Shown on={formShown} /></>
                  : id === DESCRIBE[0]
                  ? <><PlanBox onOpen={openPlanned} /><Shown on={formShown} /></>
                  : FULL[id]
                  ? <ShortOrFull key={slot.n} job={id} onShown={formShown} onFull={fullOpen} {...props} />
                  : <Suspense fallback={Wait}><Form key={slot.n} {...props} /><Shown on={formShown} /></Suspense>}
              </section>
            )
          })}
        </div>
      </div>
      </div>
      {/* The quick forms and Edit hide the job list, so its link is here too. */}
      {switches.product && (quickForm || job === 'edit') && (
        // A box of its own, so a finger gets the 44px every control has on touch.
        <p><a href={DELETE_OTHER} className={`inline-flex items-center text-copy text-link underline underline-offset-2 ${FOCUS_RING}`}>Delete another item</a></p>
      )}
      <RecentWhenSeen ready={ready} api={runsApi} ro={ro.readOnly} />
    </div>
  )
}

// The made list is fetched when it scrolls into view once the job's form is on
// screen, so the form never waits on it (and a form still loading does not
// leave the list in view). Its records are already being read (runsApi).
function RecentWhenSeen({ ready, ...props }) {
  const ref = useRef(null)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    if (seen || !ready || !ref.current) return undefined
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) setSeen(true) })
    io.observe(ref.current)
    return () => io.disconnect()
  }, [seen, ready])
  return seen ? <Suspense><Recent {...props} /></Suspense> : <div ref={ref} className="h-px" />
}

// One line of the list. The picked one is bold with a bar down its left edge.
function JobLink({ href, current = false, onClick, children }) {
  return (
    <a href={href} aria-current={current ? 'page' : undefined} onClick={onClick}
      className={`block px-3 py-2 text-copy text-txt no-underline hover:bg-fill-row-hover ${FOCUS_RING} ${current ? 'font-semibold' : ''}`}
      style={{ borderLeftStyle: 'solid', borderLeftWidth: 3, borderLeftColor: current ? COLORS.accent : 'transparent' }}>
      {children}
    </a>
  )
}
