// The jobs shown as one form, each kept while another is open (AutomatePage.jsx).
// Its own file, so a step-by-step job does not download it.
import { lazy, Suspense, useEffect, useRef } from 'react'
import { offNames } from '../lib/groups.js'
import { DESCRIBE, JOB_TITLES } from '../lib/automateJobs.js'
import { FORMS } from '../components/jobForms.js'
import { FOCUS_RING } from '../components/ui.jsx'

const PlanBox = lazy(() => import('../components/PlanBox.jsx'))

const Wait = <p role="status" className="text-copy text-muted">Loading…</p>

// ---------- the forms ----------

export default function AutomateForms({ job, slots, isLong, hidden, moved, drawn, ro, pageTitle, openPlanned, focusJob, onBuilt }) {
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
          const props = { start: slot.answers, ro: ro.off, tenant: ro, onBuilt }
          return (
            <section key={id} data-automate-job={id} hidden={hidden || id !== job} aria-labelledby={`automate-job-${id}`}>
              {/* The same heading as every form column (ColumnHeading), focusable so a pick moves there.
                  Not drawn twice when the page title already says it. */}
              <h2 hidden={id === 'edit'} id={`automate-job-${id}`} tabIndex={-1}
                className={pageTitle === JOB_TITLES[id] ? 'sr-only' : 'text-copy font-semibold mb-3'}>{JOB_TITLES[id]}</h2>
              {!drawn(id)
                ? <p className="text-copy text-txt" data-group-off="">This job is switched off. Turn on {offNames(['automation'])} in Parts and settings.</p>
                : id === DESCRIBE[0]
                ? <Suspense fallback={Wait}><PlanBox onOpen={openPlanned} /></Suspense>
                : <Suspense fallback={Wait}><Form key={slot.n} {...props} /></Suspense>}
            </section>
          )
        })}
      </div>
  )
}
