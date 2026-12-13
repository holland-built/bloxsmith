import { setView, useView } from '../lib/view.js'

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
