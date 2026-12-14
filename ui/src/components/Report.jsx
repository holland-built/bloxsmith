import { useEffect, useId, useState } from 'react'
import './report.css'

// The parts the four reports share: what was read, for whom, when and how long
// it took; and a section that folds on screen and never on paper.

const seconds = (ms) => (ms < 100 ? 'less than 0.1 seconds' : `${(ms / 1000).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} seconds`)

function Elapsed({ from }) {
  const [now, setNow] = useState(() => performance.now())
  useEffect(() => {
    const id = setInterval(() => setNow(performance.now()), 1000)
    return () => clearInterval(id)
  }, [])
  return <span aria-hidden="true"> · {Math.max(0, Math.floor((now - from) / 1000))} s</span>
}

/**
 * `reads` what the report asks for; `account` from useReportAccount; `at` when it
 * was read; `limit` how long it can take; `took` how long it did (ms); `since`
 * performance.now() of a read in progress; `meanwhile` said only during one.
 */
export function ReportFacts({ reads, account, at, limit, took, since, meanwhile }) {
  const facts = [
    ['What it reads', reads],
    ['Account', account.name || (account.error ? 'Could not check which account' : 'Checking…')],
    ['Last read', at ?? (since == null ? 'Not read' : 'Not yet')],
    ['How long it takes', since != null ? <>Reading now<Elapsed from={since} />. {limit} {meanwhile}</> : took != null ? <>Took {seconds(took)}. {limit}</> : limit ?? 'Not known until it is read'],
  ]
  return (
    <dl className="rp-facts" data-report-facts="">
      {facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
    </dl>
  )
}

/**
 * A section of a report. `fold` puts it behind its name on screen; `note` is said
 * beside the name, such as "Couldn't read all of it", so a closed section never
 * hides a failed read. Printing always shows what is inside. `headId` names the
 * heading for a jump to it; `opened` and `onOpen` let the page open it.
 */
export function ReportSection({ name, fold, note, headId, opened, onOpen, children }) {
  const [own, setOwn] = useState(false)
  const open = opened ?? own
  const setOpen = onOpen ?? setOwn
  const id = useId()
  return (
    <section className="rp-section" aria-labelledby={headId ?? `${id}-name`} data-fold={fold ? (open ? 'open' : 'closed') : undefined}>
      <h2 id={headId ?? `${id}-name`}>
        {fold ? <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>{name}{note && <span className="rp-note">{note}</span>}</button> : name}
      </h2>
      <div id={id} className="rp-body">{children}</div>
    </section>
  )
}
