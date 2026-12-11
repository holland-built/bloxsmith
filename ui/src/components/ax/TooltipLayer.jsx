import { Tooltip } from '@astryxdesign/core/Tooltip'
import { useCallback, useState } from 'react'
import { tooltipPosition } from './tooltipPosition.js'

export default function TooltipLayer({ content, anchorRef, isOpen, place, ...props }) {
  const [placement, setPlacement] = useState(place.placement || 'above')
  const measure = useCallback(body => {
    if (!body || !isOpen) return
    const observer = new ResizeObserver(() => {
      const surface = body.closest('[role="tooltip"]')
      if (!surface?.getClientRects().length) return
      const anchor = anchorRef.current
      const panelTop = anchor.closest('[data-panel-id]')?.getBoundingClientRect().top
      setPlacement(tooltipPosition(anchor.getBoundingClientRect(), surface.getBoundingClientRect(), innerWidth, innerHeight, panelTop, place).placement)
    })
    observer.observe(body)
    return () => observer.disconnect()
  }, [anchorRef, isOpen, place])
  return <Tooltip {...props} anchorRef={anchorRef} isOpen={isOpen} placement={placement} alignment={place.alignment}
    content={<span ref={measure} data-tip-side={placement}>{content}</span>} delay={0} focusTrigger="always" touchTrigger="none" hasHoverIndication={false} />
}
