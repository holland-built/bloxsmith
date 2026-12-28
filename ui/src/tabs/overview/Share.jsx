import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import Button from '../../components/ax/Button.jsx'
import { copyText } from '../../lib/itemActions.js'
import { asText } from './share.js'

/** Copy and Print, each with every line, however many the screen shows. */
export function ShareButtons({ ready, sections }) {
  const [said, setSaid] = useState('')
  async function copy() {
    setSaid('')
    setSaid(await copyText(asText(sections())) ? 'Copied.' : 'Could not copy. Use Print instead.')
  }
  return (
    <span className="flex flex-wrap items-center gap-2 mb-3">
      <Button onClick={copy} disabled={!ready} label="Copy" />
      <Button onClick={() => window.print()} disabled={!ready} label="Print" />
      <span role="status" className="text-muted text-copy">{said}</span>
    </span>
  )
}

/** Render only while printing, including from the browser menu. */
export function PaperCopy({ sections }) {
  const [on, setOn] = useState(false)
  useEffect(() => {
    const before = () => flushSync(() => setOn(true))
    const after = () => setOn(false)
    window.addEventListener('beforeprint', before)
    window.addEventListener('afterprint', after)
    return () => { window.removeEventListener('beforeprint', before); window.removeEventListener('afterprint', after) }
  }, [])
  if (!on) return null
  return (
    <div className="dy-paper">
      {sections().map((s, i) => (
        <section key={s.title}>
          {i === 0 ? <h1>{s.title}</h1> : <h2>{s.title}</h2>}
          <ul>{s.lines.map((l, n) => <li key={n}>{l}</li>)}</ul>
        </section>
      ))}
    </div>
  )
}
