import { lazy, useCallback, useRef } from 'react'
import ControlBoundary from './ControlBoundary.jsx'
import './fields.css'

const FieldControl = lazy(() => import('./FieldControl.jsx'))

// Accept the native field contract so callers keep their labels, refs and
// event handlers. The stand-in is also a real input (including password hints).
export default function TextInput({ multiline = false, className = '', ref, autoFocus, ...props }) {
  const mounted = useRef(false)
  const inputRef = useCallback(element => {
    if (element && !mounted.current) {
      mounted.current = true
      if (autoFocus) element.focus()
    }
    if (typeof ref === 'function') return ref(element)
    if (ref) ref.current = element
  }, [ref, autoFocus])
  const Tag = multiline ? 'textarea' : 'input'
  const classes = `ax-field ${multiline ? 'ax-textarea' : 'ax-input'} ${className}`
  return <ControlBoundary fallback={<Tag {...props} ref={inputRef} className={`${classes} ax-field-plain`} />}>
    <FieldControl {...props} ref={inputRef} multiline={multiline} className={classes} />
  </ControlBoundary>
}
