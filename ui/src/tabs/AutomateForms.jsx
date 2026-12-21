// The jobs shown as one form, each kept while another is open (AutomatePage.jsx).
// Its own file, so a step-by-step job does not download it.
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { offNames } from '../lib/groups.js'
import { DESCRIBE, JOB_TITLES } from '../lib/automateJobs.js'
import { FORMS } from '../components/jobForms.js'
import { FOCUS_RING } from '../components/ui.jsx'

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

const Wait = <p role="status" className="text-copy text-muted">Loading…</p>

// ---------- a job with a longer form ----------

// More options swaps the short form for the full one, which starts with what
// was already typed. Both stay, so going back loses nothing.
function ShortOrFull({ job, start, onFull, ...props }) {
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
  useLayoutEffect(() => { onFull(job, open) }, [job, open, onFull]) // before it is drawn, or both notes show for a moment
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

// ---------- the forms ----------

export default function AutomateForms({ job, slots, isLong, hidden, moved, drawn, demo, roOf, pageTitle, fullOpen, openPlanned, focusJob, onBuilt }) {
  // The heading of a newly picked job takes focus, so it is read out. The first
  // one counts as picked when the page opened on another.
  const shown = useRef(moved ? '' : job)
  useEffect(() => {
    if (shown.current === job) return
    shown.current = job
    if (!hidden) focusJob(job)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job])
  return (
      <div className="min-w-0">
        {Object.entries(slots).filter(isLong).map(([id, slot]) => {
          const Form = FORMS[id]
          const ro = roOf(id)
          const props = { start: slot.answers, ro: ro.off, tenant: ro, onBuilt }
          return (
            <section key={id} data-automate-job={id} hidden={hidden || id !== job} aria-labelledby={`automate-job-${id}`}>
              {/* The same heading as every form column (ColumnHeading), focusable so a pick moves there.
                  Not drawn twice when the page title already says it. */}
              <h2 hidden={id === 'edit'} id={`automate-job-${id}`} tabIndex={-1}
                className={pageTitle === JOB_TITLES[id] ? 'sr-only' : 'text-copy font-semibold mb-3'}>{JOB_TITLES[id]}</h2>
              {/* An example fills the form the way Plan it does: a fresh form with its answers. */}
              {demo && <Suspense fallback={null}><DemoExamples job={id} onPick={(answers) => openPlanned({ job: id, answers })} /></Suspense>}
              {!drawn(id)
                ? <p className="text-copy text-txt" data-group-off="">This job is switched off. Turn on {offNames([id === 'demo' ? 'demos' : 'automation'])} in Parts and settings.</p>
                : id === DESCRIBE[0]
                ? <Suspense fallback={Wait}><PlanBox onOpen={openPlanned} /></Suspense>
                : FULL[id]
                ? <ShortOrFull key={slot.n} job={id} onFull={fullOpen} {...props} />
                : <Suspense fallback={Wait}><Form key={slot.n} {...props} /></Suspense>}
            </section>
          )
        })}
      </div>
  )
}
