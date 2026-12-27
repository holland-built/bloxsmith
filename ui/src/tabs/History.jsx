import HistoryItem from '../components/HistoryItem.jsx'
// What happened yesterday, on All changes (Changes.jsx), and the choice of day.
import { useRef, useState } from 'react'
import { NO_PERMISSION, SLOW_COLD_TIMEOUT_MS, useApi } from '../lib/api.js'
import { formatTime } from '../lib/dates.js'
import { KIND_WORDS } from '../lib/kindWords.js'
import { resourceWord, resultWord } from '../lib/auditWords.js'
import { setHashParams } from '../lib/hash.js'
import { countsLine, dayName, hoursIn, needsPeople, readOf, SORTS, yesterdayGaps, yesterdayRange, yesterdayRows, yesterdayUrl } from '../lib/yesterday.js'
import EvidenceList from '../components/EvidenceList.jsx'
import './History.css'

const LINK = 'text-link underline underline-offset-2'
const cap = (s) => s[0].toUpperCase() + s.slice(1)

const DAYS = [['', 'Last 24 hours'], ['today', 'Today'], ['yesterday', 'Yesterday']]

// day: '' for the last 24 hours, 'today' or 'yesterday'.
// partial: the list was cut off before its window starts, so the choice says so.
export function DaySwitch({ day, partial = false }) {
  return (
    <div className="hist-days" role="group" aria-label="Which changes">
      {DAYS.map(([id, name]) => (
        <button key={id} type="button" aria-pressed={day === id} onClick={() => { if (day !== id) setHashParams('history', { day: id }) }}>{day === id && partial ? `${name} (partial)` : name}</button>
      ))}
    </div>
  )
}

// ---------- yesterday ----------

export const Fact = ({ name, children }) => <div><dt>{name}</dt><dd>{children}</dd></div>
export const exact = (t) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short' })

function detail(r, pick) {
  if (r.source === 'bloxsmith') {
    const items = r.run.objects ?? []
    return (
      <>
        <dl className="item-facts">
          <Fact name="Changed by">A Bloxsmith job</Fact>
          <Fact name="Started">{exact(r.t)}</Fact>
          <Fact name="Recorded in">Bloxsmith</Fact>
          {items.slice(0, 5).map((o) => <Fact key={o.kind + o.id} name={cap(KIND_WORDS[o.kind] || 'item')}>{o.label || o.id}</Fact>)}
          {items.length > 5 && <Fact name="More items">{items.length - 5} more</Fact>}
        </dl>
        {(r.run.error || r.run.note) && <p className="ev-note">{r.run.error || r.run.note}</p>}
        <p className="ev-note">This record does not name the person. <a className={LINK} href="#audit">History</a> lists who used Bloxsmith at that time.</p>
        <p className="item-actions"><a className={LINK} href="#made">Open Made in Bloxsmith</a></p>
      </>
    )
  }
  return (
    <>
      <dl className="item-facts">
        <Fact name="Changed by">{r.row.user ? <button className={LINK} onClick={() => pick(r.row.user)}>{r.who}</button> : r.who}</Fact>
        <Fact name="Kind of account">{cap(r.kind)}</Fact>
        <Fact name="Time">{Number.isFinite(r.t) ? exact(r.t) : 'Unknown'}</Fact>
        <Fact name="Kind of item">{resourceWord(r.row.resource) || 'Not recorded'}<HistoryItem row={r.row} /></Fact>
        <Fact name="Result">{['', 'Unknown'].includes(resultWord(r.row.result)) ? 'Not recorded' : resultWord(r.row.result)}</Fact>
        <Fact name="Recorded in">Infoblox Portal</Fact>
      </dl>
      <p className="ev-note">A change made through Bloxsmith can also be listed here.</p>
    </>
  )
}

export function Yesterday({ nowMs, runs }) {
  // The day that was yesterday when the button was pressed. Midnight passing
  // does not swap the list under its reader.
  const [range, setRange] = useState(() => yesterdayRange(Date.now()))
  return <Day key={range.startMs} range={range} runs={runs} next={yesterdayRange(nowMs)} onNext={setRange} />
}

// The last answer that brought changes back. The server says a read failed in an
// answer of its own, so without this a failed refresh would empty the list.
function useLastGood(api) {
  const good = useRef(null)
  const bad = ['failed', 'refused'].includes(readOf(api))
  if (!bad && api.data) good.current = { data: api.data, at: api.readAtRef.current }
  return bad && good.current ? { data: good.current.data, at: good.current.at, read: readOf(good.current), old: true }
    : { data: api.data, at: bad ? null : api.readAtRef.current, read: readOf(api), old: !bad && !!api.error }
}

function Day({ range, runs, next, onNext }) {
  const all = useApi(yesterdayUrl(range))
  const a = useLastGood(all)
  const wanted = needsPeople(a.read)
  // The server may take 20 seconds over this one (auditCountBudget.test.js).
  const people = useApi(wanted ? yesterdayUrl(range, 'people') : null, { coldMs: SLOW_COLD_TIMEOUT_MS })
  const p = useLastGood(people)
  const peopleRead = wanted ? p.read : 'whole'
  const runsRead = readOf(runs)
  // Shown in one go, so no row arrives late above the one being read; and what
  // is shown stays while a refresh needs a second read.
  const settled = useRef(null)
  if (![a.read, peopleRead, runsRead].includes('loading')) {
    const list = yesterdayRows(range, { all: a.data, people: wanted ? p.data : null, runs: runs.data?.runs, tenant: runs.data?.tenant })
    settled.current = {
      list, allRead: a.read, readAt: a.at ?? (wanted ? p.at : null), old: a.old || (wanted && p.old) || (!!runs.error && !!runs.data),
      gaps: yesterdayGaps(range, { all: a.data, people: p.data, allRead: a.read, peopleRead, runsRead, elsewhere: list.elsewhere, tenant: runs.data?.tenant }),
      nothing: a.read === 'refused' ? NO_PERMISSION : a.read === 'failed' && ['failed', 'refused'].includes(peopleRead) ? 'The list could not be read, so it is not known what changed.' : null,
    }
  }
  const { list = null, gaps = [], allRead, readAt, old: failedNow, nothing = null } = settled.current ?? {}
  const loading = !settled.current
  const again = { all: all.refetch, people: people.refetch, runs: runs.refetch }
  const hours = hoursIn(range)
  const portalGap = gaps.some((g) => g.key !== 'runs' && g.key !== 'elsewhere')
  const [actor, setActor] = useState('')
  const rows = (list?.rows ?? []).filter(r => !actor || r.row?.user === actor)

  return (
    <section data-yesterday="" aria-label="Yesterday">
      {actor && <button className={LINK} onClick={() => setActor('')}>Showing {actor} · Show everyone</button>}
      <EvidenceList
        label="yesterday's changes" heading={dayName(range)}
        summary={list ? <>Midnight to midnight, your local time{hours === 24 ? '' : ` (the clocks changed, so this day had ${hours} hours)`}{readAt ? `. Read at ${formatTime(readAt)}` : ''}{rows.length > 0 && <><br />{countsLine(list.counts)}</>}</> : 'Midnight to midnight, your local time'}
        rows={rows} sorts={SORTS} firstSort={{ key: 'who', dir: 'desc' }} groupLabel="Everyone" findLabel="Find a person or kind of item" alwaysFind
        renderDetail={r => detail(r, setActor)} stateKey={`yesterday-${range.startMs}`} hold loading={loading}
        stale={failedNow ? "Couldn't refresh. This is what was read before." : undefined}
        failed={rows.length === 0 ? nothing : null} onRetry={allRead === 'refused' ? undefined : () => { all.refetch(); if (wanted) people.refetch() }}
        emptyText={portalGap ? 'No change was found in the part that could be read.' : gaps.length ? 'No changes in the Infoblox Portal yesterday.' : 'No changes in the Infoblox Portal and no Bloxsmith jobs started yesterday.'}
        footer={list && <p className="hist-note">Removing a whole Bloxsmith job is not listed by day. <a className={LINK} href="#made?show=deleted">Deleted</a> shows what is gone.</p>}
        notices={(gaps.length > 0 || next.startMs > range.startMs) && (
          <div className="hist-gaps" role="status" data-yesterday-gaps="">
            {next.startMs > range.startMs && <p>It is past midnight, so this is no longer yesterday. <button type="button" onClick={() => onNext(next)}>Show {dayName(next)}</button></p>}
            {gaps.filter((g) => !(nothing && rows.length === 0 && g.key !== 'runs' && g.key !== 'elsewhere')).map((g) => (
              <p key={g.key}>{g.text}{g.settings && ' Check the key in Settings.'}{g.retry && <> <button type="button" onClick={() => again[g.retry]()}>Try again</button></>}</p>
            ))}
          </div>
        )}
      />
    </section>
  )
}
