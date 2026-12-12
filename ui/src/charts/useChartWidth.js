import { useEffect, useRef, useState } from 'react'

let context
// Printed numbers use equal-width digits, so every digit measures as a 0.
export function measureChartText(text) {
  text = String(text).replace(/\d/g, '0')
  context ??= typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d')
  if (!context) return text.length * 6
  context.font = '600 12px Inter'
  return context.measureText(text).width
}

export function useChartWidth() {
  const ref = useRef(null)
  const [size, setSize] = useState({ width: 0 })
  useEffect(() => {
    let live = true
    const measure = () => { if (live && ref.current) setSize({ width: ref.current.getBoundingClientRect().width }) }
    const observer = new ResizeObserver(measure)
    observer.observe(ref.current)
    measure()
    document.fonts?.ready.then(measure)
    return () => { live = false; observer.disconnect() }
  }, [])
  return { ref, width: size.width, measure: measureChartText }
}
