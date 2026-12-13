import AboutPage from '../components/AboutPage.jsx'
// Automate: one page and one list of jobs (owner's pick, mockup A 1,
// 2026-12-01). Self-Service, Provision and the Editor used to be pages of
// their own; their forms are jobs here. Each job's form is fetched when its job
// is first opened, and stays, hidden, while another is open, so nothing typed
// is lost by looking at another job.
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { useApi } from '../lib/api.js'
import { useReadOnly } from '../lib/writeTarget.js'
import { setHashParams, useHashParams } from '../lib/hash.js'
import { usePurpose } from '../lib/purpose.js'
import { jobOn, useGroups } from '../lib/groups.js'
import { firstStep, JOB_TITLES, jobPageTitle } from '../lib/automateJobs.js'
import { dropWaiting, pageHeld, quickJobAccount, saveDraft, scopeWizardAccount, whenFree } from '../lib/wizardState.js'
import { PageTitle, ReadOnlyNote } from '../components/kit.jsx'
import { focusPageHeading, visibleJobHeading } from '../lib/focusTrap.js'
import { FOCUS_RING } from '../components/ui.jsx'

const AutomateForms = lazy(() => import('./AutomateForms.jsx'))
const JobWizardStart = lazy(() => import('../components/Wizard.jsx').then((m) => ({ default: m.JobWizardStart })))
const QUICK = new Set(['ip', 'dns', 'network', 'branch', 'demo'])

const Recent = lazy(() => import('../components/AutomateRecent.jsx'))
// Demo mode's examples above each form; never fetched on My real network.
const DemoExamples = lazy(() => import('../components/DemoExamples.jsx'))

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

// Whether new answers need a fresh form here. The step-by-step jobs take a new
// link themselves (JobWizardStart), after any change they are sending. The long
// address form and the Editor's DHCP range follow their link in place and keep
// what was typed by hand.
function needsFresh(job, was, now) {
  if (job === 'ip' || (QUICK.has(job) && !was.more && !now.more)) return false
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

// ---------- the page ----------

// Says once that a job's form is on screen, so the made list waits for it.
function Shown({ on }) {
  useEffect(() => { on() }, [on])
  return null
}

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
    setHashParams('automate', { job, ...(hp.more ? { more: hp.more } : QUICK.has(job) ? { step: firstStep(job) } : {}) })
    setState((s) => ({ ...s, slots: { [s.job]: { n: (s.slots[s.job]?.n ?? 0) + 1, given: {}, answers: {} } } }))
  }
  useEffect(() => {
    const fresh = () => startAfresh.current()
    const moved = () => whenFree(fresh)
    window.addEventListener('bx:tenant-changed', moved)
    return () => { window.removeEventListener('bx:tenant-changed', moved); dropWaiting(fresh) }
  }, [])

  const opened = useRef(job) // the job the page came up with
  // The jobs that are not answered step by step here are in AutomateForms.jsx.
  const isLong = ([id, slot]) => !QUICK.has(id) || !!slot?.given.more || !jobOn(switches, id)
  const focusJob = (id) => focusPageHeading(visibleJobHeading(document.getElementById(`automate-job-${id}`), document.getElementById('automate-page-title')))
  // The heading of a newly picked job takes focus, so it is read out.
  const shown = useRef(job)
  useEffect(() => {
    if (shown.current === job) return
    shown.current = job
    if (!isLong([job, slots[job]])) focusJob(job)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job])

  const openPlanned = (j) => {
    saveDraft(localStorage, `job-${j.job}`, account, {})
    setState((s) => ({ ...s, job: j.job, slots: { ...s.slots, [j.job]: { n: (s.slots[j.job]?.n ?? -1) + 1, given: {}, answers: j.answers || {} } } }))
    if (j.job === job) focusJob(job)
    window.location.hash = hrefOf(j.job, QUICK.has(j.job) ? { step: firstStep(j.job) } : {})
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
            job={job} start={slots[job]?.answers || {}} link={hrefOf(job, slots[job]?.given)} account={account}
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
      {/* The list and the longer forms: not fetched while only step-by-step jobs were open. */}
      {(!quickForm || Object.entries(slots).some(isLong)) && <div hidden={!!quickForm}>
        <Suspense fallback={Wait}><AutomateForms {...{ job, slots, isLong, hidden: !!quickForm, moved: opened.current !== job, switches, demo, ro, pageTitle, formShown, fullOpen, openPlanned, focusJob, hrefOf }} onBuilt={runsApi.refetch} /></Suspense>
      </div>}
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
