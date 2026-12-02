// Automate: one page and one list of jobs (owner's pick, mockup A 1,
// 2026-12-01). Get an address, Provision and the Editor used to be pages of
// their own; their forms are jobs here. Each job's form is fetched when its job
// is first opened, and stays, hidden, while another is open, so nothing typed
// is lost by looking at another job.
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { failureText, useApi } from '../lib/api.js'
import { authFetch } from '../lib/authFetch.js'
import { useReadOnly } from '../lib/writeTarget.js'
import { useHashParams } from '../lib/hash.js'
import { JOB_GROUPS, JOB_TITLES } from '../lib/automateJobs.js'
import { PageTitle, ReadOnlyNote } from '../components/kit.jsx'
import { COLORS, FIELD_CLS, FOCUS_RING, TabIntro } from '../components/ui.jsx'

const form = (load, name) => lazy(() => load().then((m) => ({ default: m[name] })))
const addressForms = () => import('./SelfService.jsx')
const buildForms = () => import('./Automate.jsx')
const fullForms = () => import('./Provision.jsx')
const FORMS = {
  ip: form(addressForms, 'AllocatePanel'),
  dns: form(addressForms, 'DnsPanel'),
  network: form(buildForms, 'NetworkJob'),
  branch: form(buildForms, 'BranchJob'),
  demo: form(buildForms, 'DemoJob'),
  giveback: form(addressForms, 'ManageAddressesPanel'),
  records: form(addressForms, 'ManageRecordsPanel'),
  edit: lazy(() => import('./Editor.jsx')),
}
// The jobs with a longer form under More options: which one, and what it adds.
const FullForm = lazy(fullForms)
const FULL = {
  network: ['subnet', 'Any size, a comment, or a matching DNS zone.'],
  branch: ['site', 'Build a template as it is, or tear a site down.'],
  demo: ['seed', 'Demo data for several regions or clouds, or tear it down.'],
}
const Recent = lazy(() => import('../components/AutomateRecent.jsx'))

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
  const { job: want, ...params } = hp
  const job = isJob(want) ? want : state.job
  const given = isJob(want) ? params : {}
  const old = state.slots[job]
  let slot
  if (!old) slot = { n: 0, given, answers: answersFor(job, given) }
  else if (JSON.stringify(old.given) === JSON.stringify(given)) slot = old
  // A plain #automate takes back what a link filled in.
  else if (Object.keys(given).length === 0) slot = { ...old, given, answers: { clear: (old.answers.clear || 0) + 1 } }
  else slot = { n: old.n + (needsFresh(job, old.given, given) ? 1 : 0), given, answers: answersFor(job, given) }
  if (job === state.job && slot === old) return state
  return { job, slots: { ...state.slots, [job]: slot } }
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
      <form aria-label="Describe the job" className="flex flex-wrap items-center gap-2" onSubmit={ask}>
        <label htmlFor="automate-describe" className="text-copy">Describe the job</label>
        <input id="automate-describe" aria-label="Describe the job" className={`${FIELD_CLS} flex-1 min-w-0 basis-48`} value={text}
          onChange={(e) => setText(e.target.value)} placeholder="e.g. a demo for acme-bank in Europe" />
        <button type="submit" disabled={off} className="text-copy font-medium px-4 py-1.5 rounded-control min-w-[7.5rem] disabled:cursor-not-allowed"
          style={off
            ? { background: 'var(--color-field)', color: 'var(--color-dim)', boxShadow: 'inset 0 0 0 1px var(--color-border)' }
            : { background: COLORS.accent, color: COLORS.onAccent }}>{busy ? 'Planning…' : 'Plan it'}</button>
      </form>
      {error && <p role="alert" className="text-note" style={{ color: COLORS.crit }}>{error}</p>}
      {plan && (
        <div data-plan="" className="rounded-control border border-border bg-field px-3 py-2 flex flex-col gap-2 text-copy">
          {plan.jobs.length === 0
            ? <p>No job matched that. Pick one from the list below.</p>
            : <p className="text-note text-muted">The AI filled in what it could. Nothing is built until you preview and build each job.</p>}
          {plan.jobs.map((j, i) => (
            <div key={i} className="flex items-start gap-3">
              <div className="flex-1">
                <p className="font-medium text-txt">{JOB_TITLES[j.job] || j.job}</p>
                {j.says && <p className="text-note text-muted">{j.says}</p>}
              </div>
              <button type="button" onClick={() => onOpen(j)} className="text-note font-medium underline underline-offset-2"
                style={{ color: COLORS.link }}>Open this job</button>
            </div>
          ))}
          {plan.unclear && <p className="text-note" style={{ color: COLORS.warn }}>Not planned: {plan.unclear}</p>}
        </div>
      )}
    </div>
  )
}

// ---------- a job with a longer form ----------

// More options swaps the short form for the full one, which starts with what
// was already typed. Both stay, so going back loses nothing.
function ShortOrFull({ job, start, ...props }) {
  const [mode, says] = FULL[job]
  const Short = FORMS[job]
  const [open, setOpen] = useState(!!start.more)
  const [seed, setSeed] = useState(open ? {} : null)
  const [short, setShort] = useState(!open)
  const box = useRef(null)
  const moved = useRef(false)
  useEffect(() => {
    if (moved.current) box.current?.querySelector(`[data-more="${open ? 'fewer' : 'more'}"]`)?.focus()
    moved.current = true
  }, [open])
  const toggle = (data, label, onClick, note) => (
    <div className="flex flex-wrap items-baseline gap-x-3">
      <button type="button" data-more={data} aria-expanded={open} onClick={onClick} className={`text-copy text-link underline underline-offset-2 ${FOCUS_RING}`}>{label}</button>
      {note && <span className="text-note text-muted">{note}</span>}
    </div>
  )
  const more = (typed = {}) => toggle('more', 'More options', () => { setSeed((s) => s ?? typed); setOpen(true) }, says)
  return (
    <div ref={box}>
      {short && <div hidden={open}><Suspense fallback={Wait}><Short start={start} more={more} {...props} /></Suspense></div>}
      {seed && (
        <div hidden={!open}>
          {toggle('fewer', 'Fewer options', () => { setShort(true); setOpen(false) })}
          <Suspense fallback={Wait}><FullForm mode={mode} seed={seed} /></Suspense>
        </div>
      )}
    </div>
  )
}

// ---------- the page ----------

export default function AutomatePage() {
  const ro = useReadOnly()
  const hp = useHashParams()
  const [state, setState] = useState(() => follow({ job: 'ip', slots: {} }, hp))
  const { job, slots } = state
  const hpKey = JSON.stringify(hp)
  useEffect(() => { setState((s) => follow(s, JSON.parse(hpKey))) }, [hpKey])
  const runsApi = useApi('/api/desk/runs', { poll: 10000, live: true })
  // The list is always there from 768px up; on a phone it opens on request.
  const [listOpen, setListOpen] = useState(false)

  const focusJob = (id) => document.getElementById(`automate-job-${id}`)?.focus()
  // The heading of a newly picked job takes focus, so it is read out.
  const shown = useRef(job)
  useEffect(() => {
    if (shown.current === job) return
    shown.current = job
    setListOpen(false)
    focusJob(job)
  }, [job])

  const openPlanned = (j) => {
    setState((s) => ({ job: j.job, slots: { ...s.slots, [j.job]: { n: (s.slots[j.job]?.n ?? -1) + 1, given: {}, answers: j.answers || {} } } }))
    if (j.job === job) focusJob(job)
    window.location.hash = hrefOf(j.job)
  }

  return (
    <div className="w-full px-6 py-5 flex flex-col gap-4">
      <div>
        <PageTitle className="mb-1">Automate</PageTitle>
        <TabIntro>Pick a job, answer a few questions, and check what will happen before anything changes.</TabIntro>
      </div>
      <PlanBox onOpen={openPlanned} />
      <ReadOnlyNote ro={ro} what="Preview works, because it changes nothing. Build, Apply, Delete and Remove are off." />
      <div className="grid gap-7 md:grid-cols-[minmax(230px,1fr)_minmax(0,2.2fr)]">
        <div className="md:hidden text-copy">
          {JOB_TITLES[job]}{' '}
          <button type="button" aria-expanded={listOpen} aria-controls="automate-jobs" onClick={() => setListOpen((v) => !v)}
            className="ml-2 underline underline-offset-2" style={{ color: COLORS.link }}>Pick another job</button>
        </div>
        <nav id="automate-jobs" aria-label="Automate jobs" className={`${listOpen ? '' : 'hidden'} md:block self-start md:border-r md:border-border md:pr-3`}>
          {JOB_GROUPS.map(([group, jobs]) => (
            <div key={group} role="group" aria-label={group}>
              <p aria-hidden="true" className="text-copy text-muted mt-4 mb-1">{group}</p>
              <ul>
                {jobs.map(([id, title]) => (
                  <li key={id}>
                    <JobLink href={hrefOf(id, slots[id]?.given)} current={id === job}
                      onClick={() => { setListOpen(false); if (id === job) focusJob(id) }}>{title}</JobLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <div role="group" aria-label="What was made">
            <p aria-hidden="true" className="text-copy text-muted mt-4 mb-1">What was made</p>
            <ul><li><JobLink href="#made">Made with Bloxsmith</JobLink></li></ul>
          </div>
        </nav>
        <div className="min-w-0">
          {Object.entries(slots).map(([id, slot]) => {
            const Form = FORMS[id]
            const props = { start: slot.answers, ro: ro.readOnly, onBuilt: runsApi.refetch }
            return (
              <section key={id} data-automate-job={id} hidden={id !== job} aria-labelledby={`automate-job-${id}`}>
                {/* The same heading as every form column (ColumnHeading), focusable so a pick moves there. */}
                <h2 id={`automate-job-${id}`} tabIndex={-1} className="text-copy font-semibold mb-3 focus:outline-none">{JOB_TITLES[id]}</h2>
                {FULL[id]
                  ? <ShortOrFull key={slot.n} job={id} {...props} />
                  : <Suspense fallback={Wait}><Form key={slot.n} {...props} /></Suspense>}
              </section>
            )
          })}
        </div>
      </div>
      <RecentWhenSeen api={runsApi} ro={ro.readOnly} />
    </div>
  )
}

// The made list is fetched when it scrolls into view, so a long job form does
// not wait on it. Its records are already being read (runsApi).
function RecentWhenSeen(props) {
  const ref = useRef(null)
  const [seen, setSeen] = useState(typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    if (seen || !ref.current) return undefined
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) setSeen(true) })
    io.observe(ref.current)
    return () => io.disconnect()
  }, [seen])
  return seen ? <Suspense><Recent {...props} /></Suspense> : <div ref={ref} className="h-px" />
}

// One line of the list. The picked one is bold with a bar down its left edge.
function JobLink({ href, current = false, onClick, children }) {
  return (
    <a href={href} aria-current={current ? 'page' : undefined} onClick={onClick}
      className={`block px-3 py-2 text-copy text-txt no-underline hover:bg-line ${FOCUS_RING} ${current ? 'font-semibold' : ''}`}
      style={{ borderLeftStyle: 'solid', borderLeftWidth: 3, borderLeftColor: current ? COLORS.accent : 'transparent' }}>
      {children}
    </a>
  )
}
