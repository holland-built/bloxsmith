import { Component } from 'react'
import { sheetBtn } from '../lib/sheetBtn.js'

// What opens over the page (Settings, Search, Arrange panels) loads on demand, so
// its file can fail to arrive (the app updated under an open page and the old file
// is gone). The page behind can be inert, so the message is pinned where it is seen
// and carries its own two ways out: reload, or close and carry on without it.
export default class LoadBoundary extends Component {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div data-load-failed="" className="fixed top-4 inset-x-4 z-[200] flex flex-wrap items-center gap-3 border border-border bg-card p-4 text-copy text-txt">
        <span role="alert" className="flex-1">{this.props.what || 'Settings'} could not load.</span>
        <button type="button" ref={(el) => el?.focus()} onClick={() => location.reload()} className={sheetBtn()}>Reload the page</button>
        <button type="button" onClick={this.props.onClose} className={sheetBtn()}>Close</button>
      </div>
    )
  }
}
