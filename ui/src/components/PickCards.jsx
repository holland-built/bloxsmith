// A short list drawn as cards, one press each (look step 9a). Arrow keys move
// along the cards without picking; Enter or Space picks; Escape goes back to
// the card that is picked. Longer lists use FilterSelect's one search box.
import { useRef } from 'react'
import { FOCUS_RING } from './ui.jsx'

export const CARDS_MAX = 6

export default function PickCards({ label, value, options, onPick }) {
  const box = useRef(null)
  const onKeyDown = (e) => {
    const cards = [...box.current.querySelectorAll('button')]
    const at = cards.indexOf(e.target)
    const to = { ArrowDown: at + 1, ArrowRight: at + 1, ArrowUp: at - 1, ArrowLeft: at - 1, Home: 0, End: cards.length - 1,
      Escape: cards.findIndex((c) => c.ariaPressed === 'true') }[e.key]
    if (to === undefined || at < 0) return
    e.preventDefault()
    cards[Math.max(0, Math.min(cards.length - 1, to))]?.focus()
  }
  return (
    <div className="ip-field">
      <span aria-hidden="true">{label}</span>
      <div ref={box} role="group" aria-label={label} className="pick-cards" onKeyDown={onKeyDown}>
        {options.map((o) => (
          <button key={o.value} type="button" data-value={o.value} aria-pressed={o.value === value} onClick={() => onPick(o.value)} className={FOCUS_RING}>
            <span className="pick-mark" aria-hidden="true" />
            <span className="pick-words"><strong>{o.title || o.label}</strong>{o.sub && <span>{o.sub}</span>}</span>
            {o.note && <span className="pick-note">{o.note}</span>}
          </button>
        ))}
      </div>
    </div>
  )
}
