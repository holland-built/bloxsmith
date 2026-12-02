// What Plan it suggested. Its own file, fetched once there is a plan.
import { COLORS } from './ui.jsx'
import { JOB_TITLES } from '../lib/automateJobs.js'

export default function PlanResults({ plan, onOpen }) {
  return (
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
  )
}
