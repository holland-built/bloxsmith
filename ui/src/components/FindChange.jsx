import { useEffect, useRef } from 'react'
import TextInput from './ax/TextInput.jsx'
import { MACHINE_TEXT } from '../lib/machineText.js'
import './automation.css'

const TYPING = 'input, textarea, select, [contenteditable], [role="textbox"]'

/** "Find a change" beside the title. A slash goes to it from anywhere on the page. */
export default function FindChange({ value, onChange }) {
  const input = useRef(null)
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== '/' || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.target.closest?.(TYPING)) return
      // Behind an open dialog the box cannot be used.
      if (document.querySelector('[aria-modal="true"]')) return
      e.preventDefault()
      input.current?.focus()
      input.current?.select()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
  return (
    <search className="find-change">
      <TextInput {...MACHINE_TEXT} ref={input} type="search" aria-label="Find a change" aria-keyshortcuts="/" placeholder="Find a change"
        value={value} onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape' && value) { e.stopPropagation(); onChange('') } }} />
      {!value && <kbd aria-hidden="true">/</kbd>}
    </search>
  )
}
