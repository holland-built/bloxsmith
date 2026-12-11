import { lazy } from 'react'
import ControlBoundary from './ControlBoundary.jsx'
import './badges.css'

const AstryxStatusDot = lazy(() => import('./StatusDotControl.jsx'))

// The adjacent update words carry the status; hide the duplicate dot from AT.
export default function StatusDot({ state = '', label }) {
  const className = `ax-status-dot ov-live ${state}`
  const fallback = <span className={`${className} ax-status-dot-plain`} aria-hidden="true" />
  return <ControlBoundary fallback={fallback}>
    <AstryxStatusDot className={className} variant={state === 'down' ? 'error' : state === 'wait' ? 'neutral' : 'success'}
      label={label} aria-hidden="true" />
  </ControlBoundary>
}
