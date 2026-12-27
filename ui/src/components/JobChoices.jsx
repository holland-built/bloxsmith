// What an address that names no job shows: every job, one press each. Its own
// file, so a named job does not download it.
import { DESCRIBE, JOB_GROUPS } from '../lib/automateJobs.js'
import { ColumnHeading } from './kit.jsx'
import { FOCUS_RING } from './ui.jsx'
import './wizard.css'

const JOBS = [...JOB_GROUPS.flatMap(([, jobs]) => jobs).filter(([id]) => id !== 'edit'), DESCRIBE]

export default function JobChoices() {
  return <section data-job-choices="">
    <ColumnHeading id="job-choices">What do you want to do</ColumnHeading>
    <nav aria-labelledby="job-choices" className="wizard-choices">
      {JOBS.map(([id, label]) => <a key={id} className={`wizard-choice ${FOCUS_RING}`} href={`#automate?job=${id}`}>{label}</a>)}
    </nav>
  </section>
}
