import { TextInput } from '@astryxdesign/core/TextInput'
import { TextArea } from '@astryxdesign/core/TextArea'

export default function FieldControl({ multiline, className, style, ref, onChange, name, spellCheck, readOnly, disabled, maxLength, ...props }) {
  const Control = multiline ? TextArea : TextInput
  return <Control {...props} label="" isLabelHidden size="sm"
    containerClassName="ax-field-container" controlClassName={className} controlStyle={style}
    htmlName={name} hasSpellCheck={spellCheck}
    {...(multiline ? { htmlMaxLength: maxLength } : { maxLength })}
    isReadOnly={readOnly} disabled={disabled} isDisabled={disabled}
    onChange={(_, event) => onChange?.(event)}
    ref={element => {
      // Astryx owns these attributes internally; retain the caller's existing
      // external labels and errors without adding a second validation message.
      if (element) {
        for (const key of ['aria-invalid', 'aria-labelledby']) {
          if (props[key] != null) element.setAttribute(key, String(props[key]))
          else element.removeAttribute(key)
        }
      }
      if (typeof ref === 'function') return ref(element)
      if (ref) ref.current = element
    }} />
}
