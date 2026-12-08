import { useState } from 'react'
import { authFetch } from '../lib/authFetch.js'
import { writeFailureText } from '../lib/writeFailure.js'
import { GROUP_SWITCHES, setGroups, useGroups } from '../lib/groups.js'

// Settings, Pages: the three group switches (mockup wizard-plan.html).
export default function GroupSwitches() {
  const groups = useGroups()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function flip(id, on) {
    setBusy(true)
    setError('')
    const r = await authFetch('/api/groups', { method: 'POST', body: JSON.stringify({ [id]: on }) })
    setBusy(false)
    if (r.ok && r.data?.groups) setGroups(r.data.groups)
    else setError(writeFailureText(r.status, r.data, 'save this switch'))
  }
  return (
    <div className="flex flex-col gap-3" data-group-switches="">
      {groups.damaged && <p role="alert" className="text-note text-txt">The saved switches could not be read, so every group is off. Tick the ones you want to save them again.</p>}
      {GROUP_SWITCHES.map(([id, title, says]) => (
        <label key={id} className="flex items-start gap-2.5 cursor-pointer">
          <input type="checkbox" className="mt-0.5" checked={!!groups[id]} disabled={busy}
            aria-labelledby={`group-${id}-name`} aria-describedby={`group-${id}-says`}
            onChange={(e) => flip(id, e.target.checked)} />
          <span>
            <strong id={`group-${id}-name`} className="block text-copy font-semibold text-txt">{title}</strong>
            <span id={`group-${id}-says`} className="text-note text-muted">{says}</span>
          </span>
        </label>
      ))}
      <p className="text-note text-muted">Switched off, a group leaves the menu and the server refuses it.</p>
      {error && <p role="alert" className="text-note text-txt">{error}</p>}
    </div>
  )
}
