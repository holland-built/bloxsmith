import { Component, lazy, Suspense, useCallback, useLayoutEffect, useRef } from 'react'
import './Button.css'

// Forms and error states load the button when it first appears; the dashboard
// shell does not need its tooltip and interaction code before then.
const AstryxButton = lazy(() => import('@astryxdesign/core/Button').then(({ Button }) => ({ default: Button })))

// Shown while the Astryx file loads, and kept if it cannot load at all. Error
// states are often the first place a button appears, which is exactly when
// Bloxsmith may not answer; a failed download must not replace the whole tab.
// If it has keyboard focus when the Astryx button replaces it, it says so in
// `focusMoves`, so the new button takes the focus instead of the page losing it.
function PlainButton({ label, onClick, disabled, variant = 'secondary', className, isLoading, focusMoves, ...rest }) {
  const self = useRef(null)
  useLayoutEffect(() => {
    // Mounted in place of a focused button (the Astryx file failed): take it.
    const el = self.current
    if (focusMoves?.current && el) {
      focusMoves.current = false
      el.focus()
    }
    return () => {
      if (focusMoves && el && document.activeElement === el) focusMoves.current = true
    }
  }, [focusMoves])
  const aria = Object.fromEntries(Object.entries(rest).filter(([k]) => k.startsWith('aria-')))
  return (
    <button ref={self} type="button" onClick={onClick} disabled={disabled || isLoading}
      aria-busy={isLoading || undefined} data-variant={variant}
      className={`ax-button ax-button-plain ${className}`} {...aria}>
      {label}
    </button>
  )
}

class LoadGuard extends Component {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() { return this.state.failed ? this.props.fallback : this.props.children }
}

// Keep native disabled semantics for forms and existing callers. Astryx's
// isDisabled also guards keyboard and synthetic clicks; title uses its tooltip.
export default function Button({ size = 'sm', disabled = false, title, tooltip = title, className = '', ...props }) {
  const focusMoves = useRef(false)
  const takeFocus = useCallback((el) => {
    if (el && focusMoves.current) {
      focusMoves.current = false
      el.focus()
    }
  }, [])
  const plain = <PlainButton {...props} disabled={disabled} className={className} focusMoves={focusMoves} />
  return <LoadGuard fallback={plain}>
    <Suspense fallback={plain}>
      <AstryxButton {...props} ref={takeFocus} size={size} disabled={disabled} isDisabled={disabled}
        tooltip={tooltip} className={`ax-button ${className}`} />
    </Suspense>
  </LoadGuard>
}
