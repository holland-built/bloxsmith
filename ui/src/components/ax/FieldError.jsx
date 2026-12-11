import { lazy } from 'react'
import ControlBoundary from './ControlBoundary.jsx'
import './fields.css'

const Text = lazy(() => import('@astryxdesign/core/Text').then(module => ({ default: module.Text })))

export default function FieldError({ id, children, alert = false }) {
  const props = { id, role: alert ? 'alert' : undefined, className: 'ax-field-error' }
  // Keep the existing alert timing and description ID mounted. FieldStatus
  // announces every error itself, including errors callers intentionally leave
  // passive until the input receives focus.
  return <p {...props}><ControlBoundary fallback={children}>
    <Text type="inherit" color="inherit">{children}</Text>
  </ControlBoundary></p>
}
