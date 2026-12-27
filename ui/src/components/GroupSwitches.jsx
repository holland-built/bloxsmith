import { useState } from 'react'
import { authFetch } from '../lib/authFetch.js'
import { writeFailureText } from '../lib/writeFailure.js'
import { GROUP_SWITCHES, lastOn, setGroups, useGroups } from '../lib/groups.js'
import './ax/choices.css'

/** Settings, General: the three ticks. Unticked, a part's pages leave the menu
    and the server refuses its reads and changes. */
export default function GroupSwitches() {
  const groups = useGroups()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const last = lastOn(groups)
  async function flip(id, on) {
    if (busy || (id === last && !on)) return
    setBusy(true)
    setError('')
    const r = await authFetch('/api/groups', { method: 'POST', body: JSON.stringify({ [id]: on }) })
    setBusy(false)
    if (r.ok && r.data?.groups) setGroups(r.data.groups)
    else setError(writeFailureText(r.status, r.data, 'save this choice'))
  }
  return (
    <div role="group" aria-label="Turn parts on or off" data-group-switches="">
      {groups.damaged && <p role="alert" className="parts-note">The saved choices could not be read, so every part is off. Tick the ones you want.</p>}
      {GROUP_SWITCHES.map(([id, label]) => (
        <label key={id} className="parts-row" data-part={id}>
          {/* aria-disabled, not disabled: the last one keeps its place for the keyboard and says why. */}
          <input type="checkbox" className="ax-choice" checked={!!groups[id]} aria-disabled={busy || id === last || undefined}
            aria-describedby={id === last ? 'parts-last' : undefined} onChange={(e) => flip(id, e.target.checked)} />
          {label}
          {id === last && <small id="parts-last">Keep one on</small>}
        </label>
      ))}
      {error && <p role="alert" className="parts-note">{error}</p>}
    </div>
  )
}
