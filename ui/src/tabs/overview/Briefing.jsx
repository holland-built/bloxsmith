import { Fragment, useEffect, useRef, useState } from 'react'
import { PageTitle } from '../../components/kit.jsx'
import { PAGE_NAMES } from '../../lib/pageNames.js'
import { allClear, emptyListWords, pageVerdict, problemCells, provenVerdict, quietRows, rankProblems, securityWords, uncheckedServices, withNetworks } from './model.js'
import { Evidence, FailedSource } from './Evidence.jsx'
import KeyNumbers, { Mark } from './KeyNumbers.jsx'
import { useTick } from './useTick.js'
import './Briefing.css'

// The row that is open, kept while the app is open, so Back finds it as it was.
let keptOpen = null
// One account's row is not the next one's, also while another page is open.
if (typeof window !== 'undefined') window.addEventListener('bx:tenant-changed', () => { keptOpen = null })

const needWords = (n) => `${n.toLocaleString('en-US')} ${n === 1 ? 'needs' : 'need'} a look`
const names = (all, words) => (all.length > 2 ? `${all.length} readings ${words}` : `${all.join(' and ')} ${words}`)

/**
 * The page's answer at the end of the title line. Amber only when something
 * needs a look. What could not be read is said beside it, so a short list never
 * reads as a full one.
 */
function Status({ need, verdict, calm, services, failed }) {
  const checking = verdict.word === 'Checking'
  const down = failed.filter((s) => s.state === 'failed').map((s) => s.title)
  const old = failed.filter((s) => s.state === 'stale').map((s) => s.title)
  const unchecked = uncheckedServices(services)
  const beside = down.length ? names(down, 'could not be read')
    : old.length ? names(old, 'could not be refreshed')
      : unchecked.length > 2 ? `${unchecked.length} services not fully checked`
        : unchecked.length ? `${unchecked.join(' and ')} not fully checked`
          : need || calm || checking || verdict.tone !== 'none' ? '' : verdict.line
  return (
    <>
      {beside && <span className="ov-beside" data-beside="">{beside}</span>}
      {need ? <span className="ov-need" data-verdict=""><Mark />{needWords(need)}</span>
        : <span className="ov-fine" data-verdict="">{checking ? 'Checking…' : calm || verdict.tone === 'ok' ? 'Nothing needs a look' : 'Nothing found so far'}</span>}
    </>
  )
}

function Group({ name, rows, need, board, open, onOpen, now, onLicenses }) {
  if (!rows.length) return null
  return (
    <>
      <tr className="calm-group"><th colSpan="5" scope="colgroup">{name}<span>{rows.length.toLocaleString('en-US')}</span></th></tr>
      {rows.map((r) => {
        const cells = problemCells(r, board, now)
        const on = open === r.key
        const id = `ov-row-${r.key.replace(/[^\w-]/g, '-')}`
        return (
          <Fragment key={r.key}>
            <tr data-problem={r.key} data-open={on || undefined}>
              <th scope="row">{need && <span className="ov-sign"><Mark /></span>}{cells.what}</th>
              <td>{cells.where}</td>
              <td className="calm-num">{cells.count}</td>
              <td>{cells.since}</td>
              <td className="calm-act"><button type="button" aria-expanded={on} aria-controls={on ? id : undefined} onClick={() => onOpen(on ? null : r.key)}>{on ? 'Close' : 'Open'}<span className="sr-only">: {cells.what}, {cells.where}</span></button></td>
            </tr>
            {on && <tr className="ov-more-row" id={id}><td colSpan="5"><Evidence r={r} board={board} onLicenses={onLicenses} /></td></tr>}
          </Fragment>
        )
      })}
    </>
  )
}

/** The top of Overview: the answer, five numbers, and the one table of what was found. */
export default function Briefing({ board, services, licenses, dns, threats, onLicenses }) {
  useTick()
  const now = new Date()
  const [open, setKept] = useState(keptOpen)
  const setOpen = (key) => { keptOpen = key; setKept(key) }
  useEffect(() => {
    const clear = () => setOpen(null)
    window.addEventListener('bx:tenant-changed', clear)
    return () => window.removeEventListener('bx:tenant-changed', clear)
  }, [])

  // The open row stays while it is still true, so a network that slips to sixth does not close.
  const ranked = withNetworks(rankProblems(board, now.getTime() / 1000), board, open)
  const need = ranked.filter((r) => r.sev !== 'note')
  const quiet = [...ranked.filter((r) => r.sev === 'note'), ...quietRows(board, licenses, now.getTime())]
  const sources = board.sources ?? []
  const raw = pageVerdict(services, board.board.find((b) => b.name === 'Other')?.issues)
  const calm = allClear({ verdict: raw, problems: ranked, board })
  const verdict = provenVerdict(raw, { calm, sources, problems: ranked, hosts: board.inventory?.hosts })
  const failed = sources.filter((s) => s.state === 'failed' || s.state === 'stale' || (s.state === 'partial' && Array.isArray(s.partial)))
  const aged = securityWords({ services, security: { readAt: board.security?.readAtRef?.current, stale: board.security?.stale } })

  // Said out loud, because a line that goes away says nothing by itself.
  const [retried, setRetried] = useState(null)
  const [said, setSaid] = useState('')
  const listRef = useRef(null)
  const stillFailed = retried && failed.some((s) => s.id === retried.id)
  useEffect(() => {
    if (!retried) return
    setSaid(stillFailed ? `${retried.title} still could not be read.` : `${retried.title} was read.`)
    // Said once. What an automatic check does later is not this retry's, and
    // must not move the keyboard or the page.
    setRetried(null)
    if (stillFailed) return
    // The line took the button away, and the keyboard's place with it.
    if (document.activeElement === document.body) listRef.current?.querySelector('[data-failed-source] button, .calm-act button')?.focus({ preventScroll: true })
  }, [retried, stillFailed])

  const table = { board, open, onOpen: setOpen, now, onLicenses }
  return (
    <>
      <PageTitle end={<Status need={need.length} verdict={verdict} calm={calm} services={services} failed={failed} />}>Overview</PageTitle>
      <KeyNumbers board={board} services={services} dns={dns} threats={threats} />
      <div ref={listRef}>
        <span role="status" className="sr-only" data-retry-said="">{said}</span>
        {failed.map((s) => <FailedSource key={s.id} source={s} aged={s.id === 'security' && aged ? <span data-security-reading="">{aged}</span> : null}
          onRetried={({ id, title }) => setRetried({ id, title })} />)}
        {need.length + quiet.length > 0 ? (
          <table className="calm ov-table" aria-label="What was found">
            <colgroup><col /><col /><col /><col /><col /></colgroup>
            <thead><tr><th scope="col">What</th><th scope="col">Where</th><th scope="col" className="calm-num">Count</th><th scope="col">Since</th><th><span className="sr-only">Open</span></th></tr></thead>
            <tbody>
              <Group name="Needs a look" rows={need} need {...table} />
              <Group name="Good to know" rows={quiet} {...table} />
            </tbody>
          </table>
        ) : <p className="ov-none" data-empty-list="">{verdict.word === 'Checking' ? 'Checking…' : calm ? 'Nothing needs a look.' : emptyListWords(services, verdict)}</p>}
        <nav className="ov-foot" aria-label="More about today"><a href="#daily">{PAGE_NAMES.daily}</a><a href="#incidents">{PAGE_NAMES.incidents}</a></nav>
      </div>
    </>
  )
}
