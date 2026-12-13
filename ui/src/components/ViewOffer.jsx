import { useEffect } from 'react'
import { offerSeen, setView } from '../lib/view.js'
import { FOCUS_RING } from './ui.jsx'
import './novice.css'

/** Shown on one visit, to someone who used Bloxsmith before the switch existed. */
export default function ViewOffer() {
  useEffect(() => { offerSeen() }, [])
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
