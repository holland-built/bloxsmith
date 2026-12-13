import { useEffect } from 'react'
import { offerSeen, setView, useOffer, useView } from '../lib/view.js'
import { FOCUS_RING } from './ui.jsx'

const VIEWS = [['novice', 'Novice'], ['advanced', 'Advanced']]
// A click leaves the keyboard focus where it was, so someone halfway through a
// form can change the view and go on typing.
const keepFocus = (e) => e.preventDefault()

/** Novice / Advanced, always in the header. */
export default function ViewSwitch() {
  const view = useView()
  return (
    <div className="frame-view" role="group" aria-label="View" data-view-switch="">
      {VIEWS.map(([id, label]) => (
        <button key={id} type="button" data-view={id} aria-pressed={view === id} onMouseDown={keepFocus} onClick={() => setView(id)}>{label}</button>
      ))}
    </div>
  )
}

/** Shown on one visit, to someone who used Bloxsmith before the switch existed. */
export function ViewOffer() {
  const offer = useOffer()
  useEffect(() => { offerSeen() }, [])
  if (!offer) return null
  const pick = (view) => {
    setView(view)
    document.querySelector(`[data-view-switch] [data-view="${view}"]`)?.focus()
  }
  const button = `frame-offer-btn ${FOCUS_RING}`
  return (
    <section className="frame-offer" aria-label="Simpler view" data-view-offer="">
      <p>There is now a simpler menu with five choices. Every page stays one click away, and you can switch back at the top.</p>
      <button type="button" className={button} onClick={() => pick('novice')}>Try the simpler view</button>
      <button type="button" className={button} onClick={() => pick('advanced')}>Keep Advanced</button>
    </section>
  )
}
