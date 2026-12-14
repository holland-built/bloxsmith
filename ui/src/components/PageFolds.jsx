import { Component, useState } from 'react'
import { CardGrid } from './ui.jsx'
import { onScreen } from '../lib/onScreen.js'
// The rules for .net-list and .net-fold, first written for Networks and DHCP.
import '../tabs/Network.css'

// What a page with one list on top and its other panels under it needs, as on
// Networks and DHCP, DNS, Servers and services, and Security events.

/**
 * One panel behind its name, for Novice. `asked` changes when an address points
 * at this panel: it opens by itself, and again for the next such address after
 * somebody closed it. `note` sits beside the closed name, and `failed` takes its
 * place when the panel's numbers could not be read. Once drawn, the panel stays,
 * so closing the name loses nothing typed in it.
 */
export function Fold({ name, asked, failed, note, children }) {
  const [state, setState] = useState({ open: !!asked, drawn: !!asked, asked })
  if (asked !== state.asked) setState({ open: !!asked || state.open, drawn: !!asked || state.drawn, asked })
  return (
    <details className="net-fold" data-fold={name} open={state.open} onToggle={(e) => { const open = e.currentTarget.open; setState((s) => ({ ...s, open, drawn: s.drawn || open })) }}>
      <summary>{name}{failed ? <>{' '}<span className="net-fold-failed">{failed}</span></> : note && <>{' '}<span className="fold-note">{note}</span></>}</summary>
      {state.drawn && <CardGrid>{children}</CardGrid>}
    </details>
  )
}

// What is being looked at: the open row, its detail, or the first row or panel on screen.
function inView() {
  const all = (s) => [...document.querySelectorAll(s)].filter(onScreen)
  const rows = all('.net-list [data-ev-row]')
  return rows.find((r) => r.hasAttribute('aria-current')) ?? rows[0] ?? all('.net-list, [data-panel-id], .net-fold')[0]
}

/**
 * Keeps what is being looked at where it is on the screen when `when` changes:
 * a switch of view, or a notice above the list that comes or goes. At the top
 * of the page, the top stays in view. A page with its own idea of what is being
 * looked at passes `find`: what `when` was and is now, to an element or nothing.
 * `again` finds that element when the change draws it anew.
 */
export class KeepPlace extends Component {
  getSnapshotBeforeUpdate(was) {
    const { when, find = inView, again } = this.props
    if (window.scrollY === 0 || was.when === when) return null
    const el = find(was.when, when)
    return el ? { el, again: again?.(el), top: el.getBoundingClientRect().top } : null
  }

  componentDidUpdate(_props, _state, place) {
    const el = place && (place.el.isConnected ? place.el : place.again && document.querySelector(place.again))
    if (el) window.scrollBy({ top: el.getBoundingClientRect().top - place.top, behavior: 'instant' })
  }

  render() { return this.props.children }
}
