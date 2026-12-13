// The first question when an address names no job: which one, and the other
// things on Make a change. Its own file, so a named job does not download it.
import { JOB_GROUPS, JOB_TITLES } from '../lib/automateJobs.js'
import { dropFinished } from '../lib/wizardState.js'
import { FOCUS_RING } from './ui.jsx'
import './ax/choices.css'

export default function JobChoices({ job, account, onPick, allowed = () => true }) {
  return <><fieldset className="wizard-choices"><legend className="sr-only">What do you want to do</legend>
    {JOB_GROUPS[0][1].filter(([id]) => allowed(id)).map(([id, label]) => <label className="wizard-choice" key={id}>
      <input type="radio" className="ax-choice" name="wizard-job" checked={job === id} onChange={() => {
        dropFinished(localStorage, id, account)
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
