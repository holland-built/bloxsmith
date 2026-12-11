import { lazy, useId } from 'react'
import ControlBoundary from './ControlBoundary.jsx'
import './assetTable.css'

const AstryxCheckbox = lazy(() => import('./AssetCheckboxControl.jsx'))

// This boundary surrounds one box, so a download never replaces the table,
// its measured columns, scroll position, or the focused row/sort control.
export default function AssetCheckbox({ label, checked, onChange, disabled, reason }) {
  const reasonId = useId()
  const props = { label, checked, onChange, disabled, reasonId: reason ? reasonId : undefined }
  const plain = <span className="ax-asset-checkbox-plain">
    <input type="checkbox" aria-label={label} checked={checked === true}
      ref={input => { if (input) input.indeterminate = checked === 'indeterminate' }}
      aria-disabled={disabled || undefined} aria-describedby={props.reasonId}
      onChange={event => {
        if (!disabled) onChange(event.target.checked)
        else event.target.indeterminate = checked === 'indeterminate'
      }} />
    <span className="ax-asset-checkbox-mark" aria-hidden="true" />
  </span>
  return <span className="ax-asset-checkbox" title={reason} onClick={event => event.stopPropagation()}>
    <ControlBoundary fallback={plain}><AstryxCheckbox {...props} /></ControlBoundary>
    {reason && <span id={reasonId} className="sr-only">{reason}</span>}
  </span>
}
