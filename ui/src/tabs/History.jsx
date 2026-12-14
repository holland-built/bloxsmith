// The top of History (new look, step 20): what happened yesterday, and the
// newest job Bloxsmith made with its check of what would be removed. Changes by
// item draws both above its own rolling 24 hours.
import { useEffect, useRef, useState } from 'react'
import { NO_PERMISSION, SLOW_COLD_TIMEOUT_MS, useApi } from '../lib/api.js'
import { formatDay, formatTime } from '../lib/dates.js'
import { KIND_WORDS } from '../lib/kindWords.js'
import { canUndo, itemsLeft, JOB_STATE, latestJob, running, runningJobs, stillThere, unclearJobs } from '../lib/latestJob.js'
import { resourceWord, resultWord } from '../lib/auditWords.js'
import { setHashParams } from '../lib/hash.js'
import { useReadOnly } from '../lib/writeTarget.js'
import { useHeld } from '../lib/useHold.js'
import { countsLine, dayName, hoursIn, needsPeople, readOf, SORTS, yesterdayGaps, yesterdayRange, yesterdayRows, yesterdayUrl } from '../lib/yesterday.js'
import DeleteCheck from '../components/DeleteCheck.jsx'
import EvidenceList from '../components/EvidenceList.jsx'
import { JobLine } from '../components/RunRow.jsx'
import { FetchError, Skeleton } from '../components/ui.jsx'
import './History.css'

const LINK = 'text-link underline underline-offset-2'
const cap = (s) => s[0].toUpperCase() + s.slice(1)

export function DaySwitch({ yesterday }) {
  const pick = (day) => { if ((day === 'yesterday') !== yesterday) setHashParams('changes', { day }) }
  return (
    <div className="hist-days" role="group" aria-label="Which changes">
      <button type="button" aria-pressed={!yesterday} onClick={() => pick('')}>Last 24 hours</button>
      <button type="button" aria-pressed={yesterday} onClick={() => pick('yesterday')}>Yesterday</button>
    </div>
  )
}

// ---------- the latest job ----------

// Single changes to show a Delete for before sending the reader to the full list.
const FEW = 3

// What a job is called, when, what became of it, and what Bloxsmith noted.
function JobFacts({ run, done }) {
  const state = JOB_STATE[run.status]?.[0] ?? done
  return (
    <div>
      <p className="text-copy font-medium text-txt break-words">{run.title}</p>
      <p className="text-note text-muted">{state ? `${state}, ` : ''}{formatDay(run.created)}, {formatTime(run.created)}, made with Bloxsmith</p>
      {run.error && <p className="text-note text-warn break-words">{run.error}</p>}
      {run.note && <p className="text-note text-muted break-words">{run.note}</p>}
    </div>
  )
}

function SingleChange({ run, ro, onChanged }) {
  const left = itemsLeft(run)
  // An item being checked or just deleted keeps its line, so its answer stays.
  const [held, setHeld] = useState({})
  const shown = run.objects.filter((o) => left.slice(0, FEW).includes(o) || held[o.id])
  return (
    <li data-latest-change={run.id} className="flex flex-col gap-2">
      <JobFacts run={run} />
      {shown.map((o) => (
        <div key={o.kind + o.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 text-copy">
          <span className="flex-1 min-w-[12rem] break-words">{cap(KIND_WORDS[o.kind])}: {o.label}</span>
          <div className="max-w-full has-[[data-delete-open]]:basis-full">
            <DeleteCheck kind={o.kind} id={o.id} what={o.label} ro={ro} onDone={onChanged} onActive={(on) => setHeld((h) => ({ ...h, [o.id]: on }))} />
          </div>
        </div>
      ))}
      {shown.length === 0 && !running(run) && <p className="text-note text-muted">Nothing from this change is left to remove.</p>}
      {left.length > FEW && <p className="text-note text-muted">{left.length - FEW} more on <a className={LINK} href="#made">Undo a job</a>.</p>}
    </li>
  )
}

export function LatestJob({ api: feed, hidden }) {
  const ro = useReadOnly()
  const api = useHeld(feed)
  const tenant = api.data?.tenant
  const runs = api.data?.runs
  // The job first shown stays, so a newer one never takes the place of a check
  // somebody is reading, and the answer to a removal is not swapped away.
  const [heldId, setHeldId] = useState(null)
  const newest = latestJob(runs, tenant)
  const held = runs?.find((r) => r.id === heldId && r.tenant === tenant)
  const job = held ?? newest
  const jobId = job?.id ?? null
  useEffect(() => { if (held === undefined && jobId !== heldId) setHeldId(jobId) }, [held, jobId, heldId])

  // The held job keeps its own card while its removal runs.
  const others = runningJobs(runs, tenant).filter((r) => r.id !== job?.id)
  // A job seen running stays here once it ends, so how it ended can be read. It
  // goes when the page is left or the account changes (Changes starts afresh).
  const [seen, setSeen] = useState([])
  const unseen = others.filter((r) => !seen.includes(r.id)).map((r) => r.id)
  if (unseen.length > 0) setSeen([...seen, ...unseen])
  const ended = (runs ?? []).filter((r) => seen.includes(r.id) && r.tenant === tenant && !running(r) && r.id !== job?.id)
  const rest = api.data && !job ? stillThere(api.data) : ''
  const unclear = unclearJobs(runs, tenant).length

  // Read once, as the page opens. Only a job still going is looked at again.
  const going = running(job) || others.length > 0
  const { refetch } = api
  useEffect(() => {
    if (!going) return undefined
    const id = setInterval(() => { if (!document.hidden) refetch() }, 10000)
    return () => clearInterval(id)
  }, [going, refetch])

  return (
    <section className="hist-job" aria-label="Latest job" hidden={hidden}>
      {api.loading && !api.data && <Skeleton h={74} />}
      <FetchError error={api.error} stale={!!api.data} what="what Bloxsmith made" />
      {others.length > 0 && (
        <>
          <h2>{others.length === 1 ? 'Job still running' : 'Jobs still running'}</h2>
          <ul>{others.map((r) => <li key={r.id} data-running-job={r.id}><JobFacts run={r} /></li>)}</ul>
        </>
      )}
      {ended.length > 0 && (
        <>
          <h2>{ended.length === 1 ? 'Job that just ended' : 'Jobs that just ended'}</h2>
          <ul>{ended.map((r) => <li key={r.id} data-ended-job={r.id}><JobFacts run={r} done="Finished" /></li>)}</ul>
        </>
      )}
      {api.data && (job ? (
        <>
          <h2>{running(job) ? 'Job still running' : canUndo(job) ? 'Latest job you can undo' : 'Latest job'}</h2>
          <ul>
            {job.source
              ? <SingleChange key={job.id} run={job} ro={ro.readOnly || api.kept} onChanged={refetch} />
              : <JobLine key={job.id} run={job} ro={ro.readOnly} tenant={feed.data?.tenant} demo={api.data.demo} page="made with Bloxsmith" removeLabel="Review removal" onChanged={refetch} />}
          </ul>
          <p className="hist-job-foot">
            {newest && newest.id !== job.id && <>{Date.parse(newest.created) > Date.parse(job.created) ? 'There is a newer one' : 'The next one you can undo'}: {newest.title}. <button type="button" className={LINK} onClick={() => setHeldId(newest.id)}>Show it</button>. </>}Every other job is on <a className={LINK} href="#made">Undo a job</a>.
          </p>
        </>
      ) : (
        <p className="hist-job-foot">
          {!tenant ? 'Cannot tell which account this is, so no job is offered to undo.'
            : others.length > 0 ? 'No finished job to undo here.'
            : rest || unclear > 0 ? `No job to undo here. ${rest}`.trim() : 'Nothing Bloxsmith made on this account is left to undo.'}
          {unclear > 0 && <> {unclear === 1 ? 'One job' : `${unclear} jobs`} ended without a clear record. Look in <a className={LINK} href="#audit">Activity</a>.</>} Every job is on <a className={LINK} href="#made">Undo a job</a>.
        </p>
      ))}
    </section>
  )
}

// ---------- yesterday ----------

const Fact = ({ name, children }) => <div><dt>{name}</dt><dd>{children}</dd></div>
const exact = (t) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short' })

function detail(r) {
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
        <p className="ev-note">This record does not name the person. <a className={LINK} href="#audit">Activity</a> lists who used Bloxsmith at that time.</p>
        <p className="item-actions"><a className={LINK} href="#made">Open Undo a job</a></p>
      </>
    )
  }
  return (
    <>
      <dl className="item-facts">
        <Fact name="Changed by">{r.who}</Fact>
        <Fact name="Kind of account">{cap(r.kind)}</Fact>
        <Fact name="Time">{exact(r.t)}</Fact>
        <Fact name="Kind of item">{resourceWord(r.row.resource) || 'Not recorded'}</Fact>
        <Fact name="Result">{['', 'Unknown'].includes(resultWord(r.row.result)) ? 'Not recorded' : resultWord(r.row.result)}</Fact>
        <Fact name="Recorded in">Infoblox Portal</Fact>
      </dl>
      <p className="ev-note">Infoblox records the kind of item, not its name. A change made through Bloxsmith can also be listed here.</p>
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
  const rows = list?.rows ?? []

  return (
    <section data-yesterday="" aria-label="Yesterday">
      <EvidenceList
        label="yesterday's changes" heading={dayName(range)}
        summary={list ? <>Midnight to midnight, your local time{hours === 24 ? '' : ` (the clocks changed, so this day had ${hours} hours)`}{readAt ? `. Read at ${formatTime(readAt)}` : ''}{rows.length > 0 && <><br />{countsLine(list.counts)}</>}</> : 'Midnight to midnight, your local time'}
        rows={rows} sorts={SORTS} firstSort={{ key: 'who', dir: 'desc' }} groupLabel="Everyone" findLabel="Find a person or kind of item" alwaysFind
        renderDetail={detail} stateKey={`yesterday-${range.startMs}`} hold loading={loading}
        stale={failedNow ? "Couldn't refresh. This is what was read before." : undefined}
        failed={rows.length === 0 ? nothing : null} onRetry={allRead === 'refused' ? undefined : () => { all.refetch(); if (wanted) people.refetch() }}
        emptyText={portalGap ? 'No change was found in the part that could be read.' : gaps.length ? 'No changes in the Infoblox Portal yesterday.' : 'No changes in the Infoblox Portal and no Bloxsmith jobs started yesterday.'}
        footer={list && <p className="hist-note">Removing a whole Bloxsmith job is not listed by day. <a className={LINK} href="#made">Undo a job</a> shows what is gone.</p>}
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
