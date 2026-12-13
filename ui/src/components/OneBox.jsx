import TextInput from './ax/TextInput.jsx'
import { useId, useState } from 'react'
import { FIELD_CLS } from './ui.jsx'
import { searchHits } from '../lib/searchRows.js'

// One box for what people type: the name of a page or job, something to look up
// (an IP, a subnet, a name) or a question. Enter opens the first thing Cmd+K
// would list (lib/searchRows.js), and the hint says which before it is pressed.
export default function OneBox({ tabs, jobs, opens }) {
  const id = useId()
  const [v, setV] = useState('')
  const { hits: [hit], says } = v.trim() ? searchHits(tabs, jobs, v, opens) : { hits: [] }
  // A page or job is named; the last resort says what it does with the words.
  const hint = hit ? `Enter: ${hit.hash ? hit.note : hit.label}` : says
  return (
    <form
      role="search"
      aria-label="Search or ask"
      onSubmit={(e) => {
        e.preventDefault()
        if (hit?.url) location.assign(hit.url)
        else if (hit) location.hash = hit.hash || hit.id
      }}
      className="w-full"
    >
      <label htmlFor={id} className="sr-only">Search or ask</label>
      <div className="relative">
        <TextInput
          id={id}
          data-onebox=""
          value={v}
          onChange={(e) => setV(e.target.value)}
          placeholder="Search or ask"
          // A held Enter opens it once.
          onKeyDown={(e) => { if (e.key === 'Enter' && e.repeat) e.preventDefault() }}
          aria-describedby={hint ? `${id}-hint` : undefined}
          className={`${FIELD_CLS} w-full h-9 ${hint ? 'pr-48' : ''}`}
        />
        {hint && (
          <span
            id={`${id}-hint`}
            className={`absolute right-3 top-1/2 -translate-y-1/2 max-w-44 truncate text-note pointer-events-none ${hit ? 'text-link' : 'text-crit'}`}
          >
            {hint}
          </span>
        )}
      </div>
    </form>
  )
}
