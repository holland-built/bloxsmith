import { useId, useState } from 'react'
import { FIELD_CLS } from './ui.jsx'
import { validRef } from '../lib/changeRef.js'
import { useChangeRef } from '../lib/writeTarget.js'
import { MACHINE_TEXT } from '../lib/machineText.js'

// The one change-reference box, drawn by PreviewApply beside Apply on every
// page that changes the tenant. Its owner decides whether to draw it (only
// when the tenant asks for one).
export default function ChangeRefField({ value, onChange }) {
  const id = useId()
  const [touched, setTouched] = useState(false)
  const bad = touched && value.trim() !== '' && !validRef(value)
  return (
    <div className="basis-full border-t border-card-border pt-3 mt-1">
      <label htmlFor={id} className="block text-copy font-medium text-txt mb-1">Change reference</label>
      <input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => setTouched(true)}
        placeholder="CHG0012345"
        {...MACHINE_TEXT}
        maxLength={80}
        aria-invalid={bad || undefined}
        aria-describedby={`${id}-m`}
        className={`${FIELD_CLS} w-full max-w-[260px]`}
        style={bad ? { borderColor: 'var(--color-crit)' } : undefined}
      />
      {bad ? (
        <div id={`${id}-m`} role="alert" className="text-note mt-1" style={{ color: 'var(--color-crit)' }}>
          Use letters, numbers, dashes or underscores only, up to 64 characters. No spaces.
        </div>
      ) : (
        <div id={`${id}-m`} className="text-note text-dim mt-1">
          {validRef(value)
            ? 'Saved on the new items as a tag and at the start of the comment.'
            : 'Your ticket number. This tenant needs one before it will change.'}
        </div>
      )}
    </div>
  )
}

// For a page whose write buttons do not go through PreviewApply: `box` is the
// shared field (nothing when the tenant does not ask) and `blocked` says the
// buttons wait for a valid number. Every field reads one store, so they agree.
export function useRefGate() {
  const cr = useChangeRef()
  return {
    box: cr.on ? <ChangeRefField value={cr.ref} onChange={cr.change} /> : null,
    blocked: cr.on && !cr.valid,
  }
}
