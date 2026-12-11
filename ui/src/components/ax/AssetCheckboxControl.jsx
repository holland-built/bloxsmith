import { CheckboxInput } from '@astryxdesign/core/CheckboxInput'

export default function AssetCheckboxControl({ label, checked, onChange, disabled, reasonId }) {
  return <CheckboxInput size="sm" isLabelHidden label={label} value={checked}
    isDisabled={disabled} aria-describedby={reasonId} onChange={onChange} />
}
