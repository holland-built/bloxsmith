import { Component, useState } from 'react'
import { CardGrid } from './ui.jsx'
// The rules for .net-list and .net-fold, first written for Networks and DHCP.
import '../tabs/Network.css'

// What a page with one list on top and its other panels under it needs, as on
// Networks and DHCP (tabs/Network.jsx still holds its own copy of both).

/**
 * One panel behind its name, for Novice. `failed` is said on the closed name.
 * Once drawn, the panel stays, so closing the name loses nothing typed in it.
 */
export function Fold({ name, failed, children }) {
  const [drawn, setDrawn] = useState(false)
  return (
    <details className="net-fold" onToggle={(e) => { if (e.currentTarget.open) setDrawn(true) }}>
      <summary>{name}{failed && ' '}{failed && <span className="net-fold-failed">{failed}</span>}</summary>
      {drawn && <CardGrid>{children}</CardGrid>}
    </details>
  )
}

const onScreen = (el) => { const box = el.getBoundingClientRect(); return box.bottom > 0 && box.top < window.innerHeight }
// What is being looked at: the open row, its detail, or the first row or panel on screen.
function inView() {
  const all = (s) => [...document.querySelectorAll(s)].filter(onScreen)
  const rows = all('.net-list [data-ev-row]')
  return rows.find((r) => r.hasAttribute('aria-current')) ?? rows[0] ?? all('.net-list, [data-panel-id], .net-fold')[0]
}

/**
 * Keeps what is being looked at where it is on the screen when `when` changes:
 * a switch of view, or a notice above the list that comes or goes. At the top
 * of the page, the top stays in view.
 */
export class KeepPlace extends Component {
  getSnapshotBeforeUpdate(was) {
    if (window.scrollY === 0 || was.when === this.props.when) return null
    const el = inView()
    return el ? { el, top: el.getBoundingClientRect().top } : null
  }

  componentDidUpdate(_props, _state, place) {
    if (place?.el.isConnected) window.scrollBy({ top: place.el.getBoundingClientRect().top - place.top, behavior: 'instant' })
  }

  render() { return this.props.children }
}
