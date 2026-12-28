import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import Button from '../../components/ax/Button.jsx'
import { copyText } from '../../lib/itemActions.js'
import { Pager } from '../../components/ListParts.jsx'
import { pageOf } from '../../lib/evidenceRows.js'
import { asText } from './morning.js'

const NAMED = 5

/** The answer first: what was found, what could not be read, and what is new. */
export function Answer({ answer, since, onOpenSettings }) {
  const [at, setPage] = useState(0)
  const page = pageOf(answer.problems, at)
  return (
    <section className="dy-answer" aria-label="This morning">
      <div role="status"><h2 data-morning-answer={answer.state}>{answer.words}</h2></div>
      {answer.problems.length > 0 && (
        <ul className="dy-found">{page.rows.map((p) => <li key={p.key} data-morning-problem={p.key}>{p.href ? <a href={p.href}>{p.title}</a> : p.title}{p.time && <span className="dy-muted"> {p.time}</span>}</li>)}</ul>
      )}
      <Pager page={page} onPage={setPage} what="report entries" of={answer.problems.length.toLocaleString()} />
      {answer.notes.map((n) => <p key={n} className="dy-note" data-morning-note="">{n}</p>)}
      {answer.refused && <p><Button onClick={() => onOpenSettings?.('connections')} label="Open Settings" /></p>}
      {answer.state !== 'checking' && <p className="dy-muted">Services, incidents and licenses are checked on <a className="dy-act" href="#overview">Overview</a>.</p>}
      {since && (
        <div data-morning-new={since.state}>
          <h3>{since.heading}</h3>
          <p className="dy-muted">{since.compared}</p>
          {since.kinds.length > 0 && (
            <dl className="dy-new">
              {since.kinds.map((k) => (
                <div key={k.key} data-new-kind={k.key}>
                  <dt>{k.label}</dt>
                  <dd>{k.words}{k.rows.length > 0 && <span className="dy-muted">{k.rows.slice(0, NAMED).map((r) => r.name).join(', ')}{k.rows.length > NAMED ? ` and ${(k.rows.length - NAMED).toLocaleString()} more` : ''}</span>}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      )}
    </section>
  )
}

/** Copy and Print, each with every line, however many the screen shows. */
export function ShareButtons({ ready, sections }) {
  const [said, setSaid] = useState('')
  async function copy() {
    setSaid('')
    setSaid(await copyText(asText(sections())) ? 'Copied.' : 'Could not copy. Use Print instead.')
  }
  return (
    <span className="dy-share">
      <Button onClick={copy} disabled={!ready} label="Copy" />
      <Button onClick={() => window.print()} disabled={!ready} label="Print" />
      <span role="status" className="dy-muted dy-small">{said}</span>
    </span>
  )
}

/** The paper copy, also while the page still loads, when it says only that. Drawn only while printing, also from the browser's own menu. */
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
