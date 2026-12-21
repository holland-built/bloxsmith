import { FOCUS_RING } from './ui.jsx'
import Button from './ax/Button.jsx'

const LINK = `text-link underline ${FOCUS_RING}`

// In place of Preview and Build on a one-page form, once its change was made
// without a record (unsaved) or may have been made (stuck).
export default function JobStop({ flow, onRestart }) {
  return (
    <div className="flex flex-col items-start gap-3">
      {flow.error && <p role="alert" className="text-copy text-txt">{flow.error}</p>}
      <div role="alert" className="flex flex-col gap-2 p-3 border border-warn rounded-control text-copy text-txt" data-job-stop="">
        <p className="text-warn">{flow.unsaved || flow.doubt}</p>
        {flow.unsaved
          ? <p>History has no record of it. Remove it by hand: <a className={LINK} href="#automate?job=edit">Open Create or edit an item</a></p>
          : <p>Look under <a className={LINK} href="#made">Made in Bloxsmith</a> and <a className={LINK} href="#automate?job=edit">Create or edit an item</a>.</p>}
      </div>
      <Button label="Start another" onClick={() => { flow.forget(); onRestart?.() }} />
    </div>
  )
}
