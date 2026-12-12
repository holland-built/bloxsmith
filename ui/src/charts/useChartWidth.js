import { useEffect, useRef, useState } from 'react'

let context
export function measureChartText(text) {
  context ??= typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d')
  if (!context) return String(text).length * 6
  context.font = '400 11px Inter'
  return context.measureText(String(text)).width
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
