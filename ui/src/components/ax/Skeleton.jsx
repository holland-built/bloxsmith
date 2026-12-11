import { lazy } from 'react'
import ControlBoundary from './ControlBoundary.jsx'
import './status.css'

const AstryxSkeleton = lazy(() => import('@astryxdesign/core/Skeleton').then(({ Skeleton }) => ({ default: Skeleton })))

// A blank grey box reads as broken, so the placeholder says what it is doing.
// role=status stays on the outer box, so the stand-in and the Astryx part
// share one announcement and the same height.
export default function Skeleton({ h = 140 }) {
  const shape = 'absolute inset-0 animate-pulse motion-reduce:animate-none bg-fill-quiet rounded-control'
  return <div role="status" className="relative w-full" style={{ height: h }}>
    <ControlBoundary fallback={<div aria-hidden="true" className={shape} />}>
      <AstryxSkeleton height="100%" radius={2} className={`ax-skeleton ${shape}`} />
    </ControlBoundary>
    <span className="absolute inset-0 grid place-items-center text-copy sm:text-note text-muted">Loading…</span>
  </div>
}
