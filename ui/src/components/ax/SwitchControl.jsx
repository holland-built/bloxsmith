import { Switch } from '@astryxdesign/core/Switch'

export default function SwitchControl({ checked, disabled, disabledReasonId, className, ...props }) {
  return <Switch {...props} size="sm" value={checked} isDisabled={disabled} className={`ax-switch ${className}`}
    ref={input => {
      if (!input) return
      input.setAttribute('aria-checked', String(checked))
      if (disabledReasonId) {
        const ids = new Set((input.getAttribute('aria-describedby') || '').split(' ').filter(Boolean))
        ids.add(disabledReasonId)
        input.setAttribute('aria-describedby', [...ids].join(' '))
      }
    }} />
}
