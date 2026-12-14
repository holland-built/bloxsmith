// Make a change, the part that is not step by step: the list of jobs, and the
// jobs shown as one form, each kept while another is open (AutomatePage.jsx).
// Its own file, so a step-by-step job does not download it.
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { jobOn, offNames } from '../lib/groups.js'
import { DESCRIBE, JOB_GROUPS, JOB_TITLES } from '../lib/automateJobs.js'
import { FORMS } from '../components/jobForms.js'
import { useDraftAccount } from '../lib/draftAccount.js'
import JobStop from '../components/JobStop.jsx'
import { DOUBT, useSentMark } from '../lib/sentMark.js'
import { COLORS, FOCUS_RING } from '../components/ui.jsx'

const fullForms = () => import('./Provision.jsx')
// The jobs with a longer form under More options: which one, and what it adds.
const FullForm = lazy(fullForms)
const FULL = {
  network: ['subnet', 'Any size, a comment, or a matching DNS zone.'],
  branch: ['site', 'Build a template as it is, or tear a site down.'],
  demo: ['seed', 'Sample sites for several regions or clouds, or tear them down.'],
}
// Demo mode's examples above each form; never fetched on My real network.
const DemoExamples = lazy(() => import('../components/DemoExamples.jsx'))
const PlanBox = lazy(() => import('../components/PlanBox.jsx'))

// Deleting an item Bloxsmith did not make has its own view (Made.jsx).
const DELETE_OTHER = '#made?other=1'
const Wait = <p role="status" className="text-copy text-muted">Loading…</p>

// Says once that a job's form is on screen, so the made list waits for it.
function Shown({ on }) {
  useEffect(() => { on() }, [on])
  return null
}

// ---------- a job with a longer form ----------

// More options swaps the short form for the full one, which starts with what
// was already typed. Both stay, so going back loses nothing.
function ShortOrFull({ job, start, onShown, onFull, ...props }) {
  const [mode, says] = FULL[job]
  const Short = FORMS[job]
  const [open, setOpen] = useState(!!start.more)
  const [seed, setSeed] = useState(open ? start : null)
  const [short, setShort] = useState(!open)
  // A change of this job in doubt, from any form or tab, stops the full form too.
  const sent = useSentMark(job, useDraftAccount(), true)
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
          {sent.stuck && <JobStop flow={{ doubt: DOUBT, forget: sent.forget }} />}
          <div hidden={sent.stuck}><Suspense fallback={Wait}><FullForm mode={mode} seed={seed} /><Shown on={onShown} /></Suspense></div>
        </div>
      )}
    </div>
  )
}

// ---------- the list and its forms ----------

export default function AutomateForms({ job, slots, isLong, hidden, moved, switches, demo, ro, pageTitle, formShown, fullOpen, openPlanned, focusJob, hrefOf, onBuilt }) {
  // The list is always there from 768px up; on a phone it opens on request.
  const [listOpen, setListOpen] = useState(false)
  // The heading of a newly picked job takes focus, so it is read out. The first
  // one counts as picked when the page opened on another.
  const shown = useRef(moved ? '' : job)
  useEffect(() => {
    if (shown.current === job) return
    shown.current = job
    setListOpen(false)
    if (!hidden) focusJob(job)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job])
  return (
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
        {Object.entries(slots).filter(isLong).map(([id, slot]) => {
          const Form = FORMS[id]
          const props = { start: slot.answers, ro: ro.readOnly, tenant: ro, onBuilt }
          return (
            <section key={id} data-automate-job={id} hidden={hidden || id !== job} aria-labelledby={`automate-job-${id}`}>
              {/* The same heading as every form column (ColumnHeading), focusable so a pick moves there.
                  Not drawn twice when the page title already says it. */}
              <h2 hidden={id === 'edit'} id={`automate-job-${id}`} tabIndex={-1}
                className={pageTitle === JOB_TITLES[id] ? 'sr-only' : 'text-copy font-semibold mb-3'}>{JOB_TITLES[id]}</h2>
              {/* An example fills the form the way Plan it does: a fresh form with its answers. */}
              {demo && <Suspense fallback={null}><DemoExamples job={id} onPick={(answers) => openPlanned({ job: id, answers })} /></Suspense>}
              {!jobOn(switches, id)
                ? <><p className="text-copy text-txt" data-group-off="">This job is switched off. Turn on {offNames([id === 'demo' ? 'demo' : 'product'])} in Settings.</p><Shown on={formShown} /></>
                : id === DESCRIBE[0]
                ? <Suspense fallback={Wait}><PlanBox onOpen={openPlanned} /><Shown on={formShown} /></Suspense>
                : FULL[id]
                ? <ShortOrFull key={slot.n} job={id} onShown={formShown} onFull={fullOpen} {...props} />
                : <Suspense fallback={Wait}><Form key={slot.n} {...props} /><Shown on={formShown} /></Suspense>}
            </section>
          )
        })}
      </div>
    </div>
  )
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
