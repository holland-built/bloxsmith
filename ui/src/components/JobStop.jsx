import { FOCUS_RING } from './ui.jsx'
import Button from './ax/Button.jsx'

const LINK = `text-link underline ${FOCUS_RING}`

// Stop a one-page form from sending a change again after an unclear reply.
export default function JobStop({ flow, onRestart }) {
  return (
    <div className="flex flex-col items-start gap-3">
      {flow.error && <p role="alert" className="text-copy text-txt">{flow.error}</p>}
      <div role="alert" className="flex flex-col gap-2 p-3 border border-warn rounded-control text-copy text-txt" data-job-stop="">
        <p className="text-warn">{flow.doubt}</p>
        <p>Look under <a className={LINK} href="#made">Made in Bloxsmith</a> and <a className={LINK} href="#automate?job=edit">Create or edit an item</a>.</p>
      </div>
      <Button label="Start another" onClick={() => { flow.forget(); onRestart?.() }} />
    </div>
  )
}
