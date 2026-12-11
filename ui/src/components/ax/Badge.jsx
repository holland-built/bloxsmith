import { lazy } from 'react'
import ControlBoundary from './ControlBoundary.jsx'
import './badges.css'

const AstryxBadge = lazy(() => import('./BadgeControl.jsx'))

// Read-only labels share their geometry and colour tokens with the stand-in.
export default function Badge({ children, className = '', ...props }) {
  const classes = `ax-badge ${className}`
  const fallback = <span {...props} className={`${classes} ax-badge-plain`}><span>{children}</span></span>
  return <ControlBoundary fallback={fallback}>
    <AstryxBadge {...props} className={classes} label={children} title={undefined} />
  </ControlBoundary>
}
