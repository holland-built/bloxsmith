import { Component, lazy, Suspense } from 'react'
import './Button.css'

// Forms and error states load the button when it first appears; the dashboard
// shell does not need its tooltip and interaction code before then.
const AstryxButton = lazy(() => import('@astryxdesign/core/Button').then(({ Button }) => ({ default: Button })))

// Shown while the Astryx file loads, and kept if it cannot load at all. Error
// states are often the first place a button appears, which is exactly when
// Bloxsmith may not answer; a failed download must not replace the whole tab.
function PlainButton({ label, onClick, disabled, variant = 'secondary', className, isLoading, ...rest }) {
  const aria = Object.fromEntries(Object.entries(rest).filter(([k]) => k.startsWith('aria-')))
  return (
    <button type="button" onClick={onClick} disabled={disabled || isLoading}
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
  const plain = <PlainButton {...props} disabled={disabled} className={className} />
  return <LoadGuard fallback={plain}>
    <Suspense fallback={plain}>
      <AstryxButton {...props} size={size} disabled={disabled} isDisabled={disabled}
        tooltip={tooltip} className={`ax-button ${className}`} />
    </Suspense>
  </LoadGuard>
}
