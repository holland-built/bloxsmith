import { PURPOSE_NAMES, PURPOSES, setPurpose, usePurpose } from '../lib/purpose.js'
import { useGroups } from '../lib/groups.js'
import { NavIcon } from './JobNav.jsx'

// Like the view switch: a click leaves the cursor in the form it was in.
const keepFocus = (e) => e.preventDefault()

/** My real network / Demos and practice, in the header: the same saved answer as
    "What is this Bloxsmith for?" in Settings (PurposeChoice.jsx). With Demo
    switched off there is no choice, so it only says where you are. */
export default function PurposeSwitch() {
  const purpose = usePurpose()
  const { demo } = useGroups()
  const words = (id) => <><NavIcon name={id} />{PURPOSE_NAMES[id]}</>
  if (!demo) return <p className="frame-purpose" data-purpose-switch=""><span aria-current="true">{words('network')}</span></p>
  return (
    <div className="frame-purpose" role="group" aria-label="What this Bloxsmith is for" data-purpose-switch="">
      {PURPOSES.map((id) => (
        <button key={id} type="button" data-purpose={id} aria-pressed={purpose === id} onMouseDown={keepFocus} onClick={() => setPurpose(id)}>{words(id)}</button>
      ))}
    </div>
  )
}
