import { Component } from 'react'
import { onScreen } from '../lib/onScreen.js'
// The rules for .net-list, first written for Networks.
import '../tabs/Network.css'

// What is being looked at: the open row, its detail, or the first row or panel on screen.
function inView() {
  const all = (s) => [...document.querySelectorAll(s)].filter(onScreen)
  const rows = all('.net-list [data-ev-row]')
  return rows.find((r) => r.hasAttribute('aria-current')) ?? rows[0] ?? all('.net-list, [data-panel-id]')[0]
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
