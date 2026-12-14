import { Component, useState } from 'react'
import { CardGrid } from './ui.jsx'

// For a page that shows every panel in Advanced and folds them under their
// names in Novice. Networks has its own copy of both, which can move here.
// The look is .net-fold in tabs/Network.css.

// Switching between Novice and Advanced adds and takes away what is above the
// list. This keeps the row being looked at where it is on the screen, which not
// every browser does by itself. At the top of the page, the top stays in view.
export class KeepPlace extends Component {
  getSnapshotBeforeUpdate(was) {
    if (was.view === this.props.view || window.scrollY === 0) return null
    const on = [...document.querySelectorAll(`${this.props.list} [data-ev-row]`)].filter((el) => {
      const box = el.getBoundingClientRect()
      return box.bottom > 0 && box.top < window.innerHeight
    })
    const el = on.find((r) => r.hasAttribute('aria-current')) ?? on[0]
    return el ? { el, top: el.getBoundingClientRect().top } : null
  }

  componentDidUpdate(_props, _state, place) {
    if (place?.el.isConnected) window.scrollBy({ top: place.el.getBoundingClientRect().top - place.top, behavior: 'instant' })
  }

  render() { return this.props.children }
}

// One panel behind its name. `asked` changes when an address points at this
// panel: it opens by itself, and again for the next such address after somebody
// closed it. `note` sits beside the closed name, and `failed` takes its place
// when the panel's numbers could not be read. Once drawn, the panel stays, so
// closing the name loses nothing typed in it.
export function Fold({ name, asked, failed, note, children }) {
  const [state, setState] = useState({ open: !!asked, drawn: !!asked, asked })
  if (asked !== state.asked) setState({ open: !!asked || state.open, drawn: !!asked || state.drawn, asked })
  return (
    <details className="net-fold" open={state.open} onToggle={(e) => { const open = e.currentTarget.open; setState((s) => ({ ...s, open, drawn: s.drawn || open })) }}>
      <summary>{name}{failed ? <span className="net-fold-failed">{failed}</span> : note && <span className="fold-note">{note}</span>}</summary>
      {state.drawn && <CardGrid>{children}</CardGrid>}
    </details>
  )
}
