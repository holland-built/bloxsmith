import { createElement } from 'react'
import ChangeRefField from '../components/ChangeRefField.jsx'
import { useChangeRef } from './writeTarget.js'

// For a page whose write buttons do not go through PreviewApply: `box` is the
// shared field (nothing when the tenant does not ask) and `blocked` says the
// buttons wait for a valid number. Every field reads one store, so they agree.
// A plain .js file so ChangeRefField.jsx exports only its component.
export function useRefGate() {
  const cr = useChangeRef()
  return {
    box: cr.on ? createElement(ChangeRefField, { value: cr.ref, onChange: cr.change }) : null,
    blocked: cr.on && !cr.valid,
  }
}
