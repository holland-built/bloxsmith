import TextInput from './ax/TextInput.jsx'
import { useId, useState } from 'react'
import { FIELD_CLS } from './ui.jsx'
import { validRef } from '../lib/changeRef.js'
import { MACHINE_TEXT } from '../lib/machineText.js'

// The one change-reference box, drawn by PreviewApply beside Apply on every
// page that changes the tenant. Its owner decides whether to draw it (only
// when the tenant asks for one).
export default function ChangeRefField({ value, onChange, optional = false, hint }) {
  const id = useId()
  const [touched, setTouched] = useState(false)
  const bad = touched && value.trim() !== '' && !validRef(value)
  return (
    <div className="basis-full border-t border-card-border pt-3 mt-1">
      <label htmlFor={id} className="block text-copy font-medium text-txt mb-1">Change reference</label>
      <TextInput
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => setTouched(true)}
        placeholder={optional ? 'CHG0012345 (optional)' : 'CHG0012345'}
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
          {hint || (validRef(value)
            ? 'Saved on the new items as a tag and at the start of the comment.'
            : 'Your ticket number. This account needs one before it will change.')}
        </div>
      )}
    </div>
  )
}
