import { Tooltip } from '@astryxdesign/core/Tooltip'
import { useCallback, useState } from 'react'
import { tooltipPosition } from './tooltipPosition.js'

export default function TooltipLayer({ content, anchorRef, isOpen, ...props }) {
  const [placement, setPlacement] = useState('above')
  const measure = useCallback(body => {
    if (!body || !isOpen) return
    const observer = new ResizeObserver(() => {
      const surface = body.closest('[role="tooltip"]')
      if (!surface?.getClientRects().length) return
      const anchor = anchorRef.current
      const panelTop = anchor.closest('[data-panel-id]')?.getBoundingClientRect().top
      setPlacement(tooltipPosition(anchor.getBoundingClientRect(), surface.getBoundingClientRect(), innerWidth, innerHeight, panelTop).placement)
    })
    observer.observe(body)
    return () => observer.disconnect()
  }, [anchorRef, isOpen])
  return <Tooltip {...props} anchorRef={anchorRef} isOpen={isOpen} placement={placement}
    content={<span ref={measure}>{content}</span>} delay={0} focusTrigger="always" touchTrigger="none" hasHoverIndication={false} />
}
