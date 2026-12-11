import { lazy } from 'react'
import ControlBoundary from './ControlBoundary.jsx'
import './switches.css'

const AstryxSegmentedControl = lazy(() => import('./SegmentedControlControl.jsx'))

export default function SegmentedControl({ value, onChange, label, options, className = '' }) {
  const fallback = <div className={`ax-segments ax-segments-fallback ${className}`} role="radiogroup" aria-label={label}
    onKeyDown={event => {
      const direction = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
      if (!direction && event.key !== 'Home' && event.key !== 'End') return
      event.preventDefault()
      const index = options.findIndex(option => option.value === value)
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : (index + direction + options.length) % options.length
      onChange(options[next].value)
      event.currentTarget.querySelectorAll('button')[next].focus()
    }}>
    {options.map(option => <button type="button" key={option.value} role="radio" data-value={option.value}
      aria-checked={value === option.value} aria-label={option.label} title={option.title}
      tabIndex={value === option.value ? 0 : -1} onClick={() => onChange(option.value)}>{option.icon}</button>)}
  </div>
  return <ControlBoundary fallback={fallback}>
    <AstryxSegmentedControl value={value} onChange={onChange} label={label} options={options} className={className} />
  </ControlBoundary>
}
