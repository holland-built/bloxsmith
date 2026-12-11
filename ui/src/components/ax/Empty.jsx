import { lazy } from 'react'
import ControlBoundary from './ControlBoundary.jsx'
import './status.css'

const AstryxEmptyState = lazy(() => import('@astryxdesign/core/EmptyState').then(({ EmptyState }) => ({ default: EmptyState })))

export default function Empty({ children = 'Nothing to show' }) {
  const plain = <div className="min-h-[100px] flex items-center justify-center text-muted text-copy">{children}</div>
  // EmptyState's title is text, not an arbitrary content slot. Keep rich
  // children mounted as supplied, including any controls and their focus.
  if (typeof children !== 'string') return plain
  return <ControlBoundary fallback={plain}>
    <AstryxEmptyState title={children} isCompact className="ax-empty" />
  </ControlBoundary>
}
