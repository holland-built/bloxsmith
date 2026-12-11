import { lazy } from 'react'
import ControlBoundary from './ControlBoundary.jsx'
import './status.css'

const AstryxStatusBanner = lazy(() => import('./StatusBannerControl.jsx'))

// Keep the caller's role, copy and retry control together in either version.
export default function StatusBanner(props) {
  return <ControlBoundary fallback={<div {...props} />}>
    <AstryxStatusBanner {...props} />
  </ControlBoundary>
}
