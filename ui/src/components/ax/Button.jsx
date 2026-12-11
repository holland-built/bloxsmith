import { lazy, Suspense } from 'react'
import './Button.css'

// Forms and error states load the button when it first appears; the dashboard
// shell does not need its tooltip and interaction code before then.
const AstryxButton = lazy(() => import('@astryxdesign/core/Button').then(({ Button }) => ({ default: Button })))

// Keep native disabled semantics for forms and existing callers. Astryx's
// isDisabled also guards keyboard and synthetic clicks; title uses its tooltip.
export default function Button({ size = 'sm', disabled = false, title, tooltip = title, className = '', ...props }) {
  return <Suspense fallback={null}>
    <AstryxButton {...props} size={size} disabled={disabled} isDisabled={disabled}
      tooltip={tooltip} className={`ax-button ${className}`} />
  </Suspense>
}
