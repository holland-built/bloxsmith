import { lazy, useId, useState } from 'react'
import ControlBoundary from './ControlBoundary.jsx'
import './switches.css'

const AstryxSwitch = lazy(() => import('./SwitchControl.jsx'))

export default function Switch({ checked, onChange, label, description, disabled = false, disabledMessage, className = '', ...props }) {
  const id = useId()
  const [showReason, setShowReason] = useState(false)
  const reason = disabled && disabledMessage
  const onKeyDown = (event) => {
    if (event.key === 'Enter' && !disabled && event.target.matches('input')) {
      event.preventDefault()
      onChange(!checked)
    }
  }
  const fallback = <div className={`ax-switch ax-switch-fallback ${className}`}>
    <label className="ax-switch-row">
      <span className="ax-switch-hit">
        <input {...props} type="checkbox" role="switch" aria-label={typeof label === 'string' ? label : undefined}
          aria-labelledby={typeof label === 'string' ? undefined : `${id}-label`} checked={checked} aria-checked={checked}
          aria-disabled={disabled || undefined} aria-describedby={[props['aria-describedby'], description ? id : null, reason ? `${id}-reason` : null].filter(Boolean).join(' ') || undefined}
          onKeyDown={onKeyDown} onChange={() => { if (!disabled) onChange(!checked) }} />
        <span className="ax-switch-track" aria-hidden="true"><span /></span>
      </span>
      <span className="ax-switch-copy"><span id={`${id}-label`} className="ax-switch-label">{label}</span>
        {description && <span id={id} className="ax-switch-description">{description}</span>}
      </span>
    </label>
  </div>
  const control = <ControlBoundary fallback={fallback}>
    <AstryxSwitch {...props} checked={checked} onChange={onChange} label={label} description={description}
      disabledReasonId={reason ? `${id}-reason` : undefined} disabled={disabled} className={className} onKeyDown={onKeyDown} />
  </ControlBoundary>
  // One tooltip stays mounted through either download outcome, so the reason
  // has the same presentation and description in both versions of the control.
  return reason ? <div className="relative" onFocus={() => setShowReason(true)} onBlur={() => setShowReason(false)}
    onPointerEnter={() => setShowReason(true)} onPointerLeave={() => setShowReason(false)}
    onKeyDown={event => { if (event.key === 'Escape' && showReason) { event.preventDefault(); event.stopPropagation(); setShowReason(false) } }}>
    {control}<span id={`${id}-reason`} role="tooltip" hidden={!showReason}
      className="absolute bottom-full left-0 z-30 mb-2 px-3 py-2 rounded-control bg-card text-txt text-note"
      style={{ boxShadow: 'var(--shadow-overlay)' }}>{reason}</span>
  </div> : control
}
