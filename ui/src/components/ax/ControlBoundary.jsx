import { Component, Suspense, useLayoutEffect, useRef } from 'react'

// Keep a failed component download local to its control, including future edits
// to its value. The rest of the tab must remain usable.
export default function ControlBoundary({ fallback, children }) {
  // This host lives outside the error boundary so it also survives rejection.
  return <span className="ax-control-boundary"><CatchControl fallback={fallback}>{children}</CatchControl></span>
}

class CatchControl extends Component {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    const fallback = <StandIn failed={this.state.failed}>{this.props.fallback}</StandIn>
    return this.state.failed ? fallback : <Suspense fallback={fallback}>{this.props.children}</Suspense>
  }
}

function StandIn({ children, failed }) {
  const ref = useRef(null)
  useLayoutEffect(() => () => {
    const active = document.activeElement
    const parent = ref.current?.parentElement
    if (!ref.current?.contains(active)) return
    const value = active.getAttribute('data-value')
    const selection = 'selectionStart' in active ? [active.selectionStart, active.selectionEnd, active.selectionDirection] : null
    // Suspense replaces the stand-in's DOM. Restore the same control's focus
    // after that commit, without stealing focus if the person moved elsewhere.
    queueMicrotask(() => {
      if (!parent?.isConnected || document.activeElement !== document.body) return
      const controls = [...parent.querySelectorAll('button, input, textarea')]
      const next = controls.find(el => el.getAttribute('data-value') === value)
      next?.focus({ preventScroll: true })
      if (selection?.[0] != null && next?.setSelectionRange) next.setSelectionRange(...selection)
    })
  }, [])
  return <span ref={ref} className="ax-control-stand-in" data-ax-failed={failed || undefined}>{children}</span>
}
