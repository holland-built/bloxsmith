import ListSections from '../components/ListSections.jsx'
import { auditSection } from '../lib/listSections.js'
import PanelTabs from '../components/PanelFold.jsx'
import HistoryItem from '../components/HistoryItem.jsx'
import TextInput from '../components/ax/TextInput.jsx'
import Button from '../components/ax/Button.jsx'
import { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { failureText, NO_PERMISSION, useApi } from '../lib/api.js'
import { chainRows, eventTally, foldNightly, joinPages, olderPages, pageOf, readShortfall, truncationNote } from '../lib/auditChain.js'
import { sampleCountLabel } from '../lib/sampleCount.js'
import { Card, Empty, FeedUnavailable, FIELD_CLS, Skeleton, useChartTheme } from '../components/ui.jsx'
import { DataTable } from '../components/DataTable.jsx'
import { MACHINE_TEXT } from '../lib/machineText.js'
import { eventWord } from '../lib/plainWords.js'
import { actionWord, asLoggedReads, plainRequest, resourceWord, resultWord, whoKindWord, whoName } from '../lib/auditWords.js'
import Tip from '../components/Tip.jsx'
// The look the owner picked for dashboards (2026-11-09) lives in Overview.css;
// this page borrows its tokens and tiles so the two read as one product.
import './Overview.css'
import './Audit.css'
import { formatDay, formatTime } from '../lib/dates.js'
import { PageTitle } from '../components/kit.jsx'
import UpdatedPill from './UpdatedPill.jsx'
import Select from '../components/ax/Select.jsx'

// A refusal and an error are the two event kinds an operator scans for, so they
// are the two that get a colour. Everything else is one neutral tone rather than
// a palette: there are six event kinds on this tenant today and no fixed set, so
// colour-per-kind would mean a legend that changes shape with the data. The
// neutral tone is grey, not green (2026-11-10 review): a routine "Change
// allowed" in saturated green competed with the refusals for the eye.
function eventColor(event, COLORS) {
  if (/refused|denied|rbac/.test(event)) return COLORS.warn
  if (/error|unreadable|failed|orphaned/.test(event)) return COLORS.crit
  return COLORS.other
}

function fmtTs(ts) {
  const d = new Date(ts)
  return isNaN(d) ? String(ts ?? '—') : d.toLocaleString()
}

// mono, single-line, clipped timestamp cell (reused by both tables)
function monoTs(v) {
  const s = fmtTs(v)
  return (
    <span className="block overflow-hidden whitespace-nowrap text-ellipsis font-mono text-note" style={{ maxWidth: 180 }} title={s}>
      {s}
    </span>
  )
}

// The chain's `ts` is float epoch SECONDS and the portal feed's is an ISO
// string; lib/auditChain.js resolves both to `_ms` so the cell and the sort
// comparator can no longer disagree. A row with no usable time renders a dash
// rather than a date nobody can defend. See that file's header for the 1970 bug.
function chainTs(_v, row) {
  return row._ms == null ? <span className="text-dim">—</span> : monoTs(row._ms)
}

// ---------- main ----------

// ONE fetch of /api/audit/log, owned here and handed to both panels that read
// it, so the summary and the table can never describe different reads of the
// same log. It used to be fetched inside AuditTable for the chain verdict alone.
//
// THIS TAB NO LONGER READS /api/data (issue #168). It asked for the `auditLogs`
// slice, which is the INFOBLOX PORTAL audit feed at `_limit: 100`
// (go/internal/dashboard/dashboard.go:625, whose own comment says so) — and the
// summary and the "Bloxsmith actions" table both rendered it, under a
// chain-integrity verdict belonging to a log that was never on screen. The
// portal feed is still on this tab, once, in the panel that says it is external
// and fetches it at five times the limit with a search box.
//
// The slice itself is left alone: it is still served, still declared in
// lib/data.js, and no tab consumes it now. Wiring it up somewhere useful, or
// retiring it, is its own decision and not this fix's to take.
//
// LOAD OLDER (issue #172). The server sends the newest page; Load older asks for
// the page before whatever is on screen and joins it on. lib/auditChain.js
// olderPages owns the joining, so a gap or a changed log drops the older pages
// instead of showing a list with a hole in it. `raw` is the one entry list every
// panel below reads, so the summary, the event menu and the table always agree.
export default function Audit() {
  const chain = useApi('/api/audit/log', { poll: 30000 })
  const [older, dispatch] = useReducer(olderPages, { gen: 0, view: null })
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [olderError, setOlderError] = useState(null)
  const inFlight = useRef(null)
  const latest = useRef(null)
  latest.current = chain.data

  useEffect(() => { dispatch({ type: 'poll', data: chain.data }) }, [chain.data])
  useEffect(() => () => inFlight.current?.abort(), [])

  // The view can lag the newest poll by one render, until the effect above runs;
  // joining here too means the newest entries never disappear in that render.
  // An old row that logged a read as an allowed change is its own kind here
  // (asLoggedReads), so the summary, the latest entry and the event filter
  // call it a read as the table does. Display only: the chain is checked on
  // the server, from the file.
  const raw = useMemo(() => {
    const page = pageOf(chain.data)
    if (!older.view || !page) return asLoggedReads(chain.data?.entries)
    return asLoggedReads((joinPages(older.view, page) ?? page).entries)
  }, [older.view, chain.data])
  // A logged request reads as a sentence ("Tried to change a DNS record;
  // changes are turned off"). The record as written stays in the cell's title
  // and in what the filter box searches.
  const entries = useMemo(
    () =>
      chainRows(raw).map((r, i) => {
        const plain = plainRequest(raw[i]?.detail)
        return plain ? { ...r, detail: plain, _record: r._record ?? r.detail, _search: `${r._search} ${plain.toLowerCase()}` } : r
      }),
    [raw],
  )

  // Where the next Load older starts: before the oldest entry on screen. Null
  // when there is nothing older, or when the server cannot page.
  const cursor = older.view ? older.view.first : chain.data?.next_before
  const canLoadOlder = chain.data?.truncated === true && Number.isFinite(cursor) && cursor > 0

  async function loadOlder() {
    if (!canLoadOlder || loadingOlder) return
    const gen = older.gen
    const data = chain.data
    const ctrl = new AbortController()
    inFlight.current = ctrl
    setLoadingOlder(true)
    setOlderError(null)
    try {
      const res = await fetch(`/api/audit/log?before=${cursor}`, { cache: 'no-store', signal: ctrl.signal })
      const page = await res.json()
      if (!res.ok) throw new Error(page?.error || failureText(res.status, 'load older entries'))
      dispatch({ type: 'older', gen, data, page, latest: latest.current })
    } catch (err) {
      if (err.name !== 'AbortError') setOlderError(err.message)
    } finally {
      if (inFlight.current === ctrl) {
        inFlight.current = null
        setLoadingOlder(false)
      }
    }
  }
  const more = { canLoadOlder, loadOlder, loadingOlder, olderError }
  const portal = usePortalAudit()
  const summary = <ActivitySummary key="audit-activity-summary" panelId="audit-activity-summary" raw={raw} entries={entries} chain={chain} />
  const portalAudit = <CspAuditTable key="audit-csp-portal" panelId="audit-csp-portal" portal={portal} />

  return (
    <div data-layout="record" className="w-full px-8 pb-5">
      <PageTitle className="mb-4" end={<UpdatedPill api={chain} />}>History</PageTitle>
      <TrustStrip chain={chain} entries={entries} />
      <PanelTabs label="Audit log" tabs={[
        { id: 'log', name: 'Log', panels: [<AuditTable key="audit-log" panelId="audit-log" raw={raw} entries={entries} chain={chain} more={more} />] },
        { id: 'summary', name: 'Summary', panels: [summary] },
        { id: 'portal', name: 'Portal audit', failed: portalNote(portal), panels: [portalAudit] },
      ]} />
    </div>
  )
}

// ---------- activity summary ----------

// Every panel below distinguishes four states, and they are four because
// collapsing any pair of them is how a fault reads as a fact:
//
//   loading            — a skeleton, never an empty list
//   chain.error        — the feed is unavailable; NOT "nothing happened"
//   readShortfall(...) — the feed answered and the list under it is short
//   entries.length 0   — a log that was read and is genuinely empty
//
// The third is the one that did not exist before: /api/audit/log returned 200
// with a shortened or empty `entries` when the file could not be read or held
// lines that would not decode, and only the chain-integrity line mentioned it.
// See go/internal/server/state.go and lib/auditChain.js:readShortfall.
function ShortRead({ chain }) {
  const { COLORS } = useChartTheme()
  const note = readShortfall(chain.data)
  if (!note) return null
  return (
    <div className="text-note font-medium mb-2" style={{ color: COLORS.warn }}>
      this list is incomplete: {note}
    </div>
  )
}

// THE TRAP THIS LINE EXISTS FOR (issue #169). Both panels on this tab compute
// over the entries they were handed, in the BROWSER: AuditTable's `filtered`
// and `sorted` useMemos, and ActivitySummary's `eventTally`. The server now caps
// what it sends to the newest `auditLogReturnCap` entries
// (go/internal/server/state.go:86, currently 2000). The moment that cap bites,
// every one of those computations silently becomes page-scoped while still
// being presented as the log — and a filter matching nothing in the newest page
// renders "no entries match" with the matches sitting further back on disk.
//
// MEASURED 2026-08-21 against the live dev server: 838 entries, 380,936 bytes.
// 838 is under 2000, so `truncated` is false and NOTHING BELOW RENDERS TODAY.
// This text first appears on the day the log grows past the cap. That is also
// why the gate is absolute: tests/page-baseline.spec.ts-snapshots/audit.aria.yml
// is a committed accessibility snapshot of this page, and any string that
// renders in the un-truncated state breaks it.
//
// Styled and placed as a sibling of ShortRead above because it is the same kind
// of fact — "what you are reading is not the whole thing" — and belongs with
// that panel's other honesty lines rather than in a page-level banner this tab
// has no pattern for, or in help copy nobody reads mid-filter.
//
// The gate is `truncated === true`, checked inside truncationNote. A payload
// cached before those fields existed (a tab held open across a deploy) has no
// `truncated` key, takes the null branch, and renders byte-identically to today.
function TruncationNote({ chain, loaded }) {
  const { COLORS } = useChartTheme()
  const note = truncationNote(chain.data, loaded)
  if (!note) return null
  return (
    <div className="text-note font-medium mb-2" style={{ color: COLORS.warn }}>
      {note}
    </div>
  )
}

// A ROW PER KIND, NOT A BAR CHART, and the swap was forced by looking at it.
//
// This panel drew a CategoryBars of the tally. Rendered against the live log it
// was worse than useless: event names run to 23 characters
// ("write-refused-read-only"), recharts drops X-axis ticks that would collide,
// and what survived was three labels spread under six bars — so the 382-tall
// bar for `write-authorized` sat above the words "write-refused-read-only".
// A label under the wrong bar is the same defect this whole panel was fixed
// for, arrived at from the other direction.
//
// The old chart worked because its categories were CREATE / UPDATE / DELETE:
// three, short, and fixed. Event kinds are none of those. A ranked list keeps
// every name beside its own number at any length, and it drops recharts from
// this tab's critical path entirely.
const KINDS_SHOWN = 5

function ActivitySummary({ raw, entries, chain, panelId }) {
  const { COLORS } = useChartTheme()
  const tally = useMemo(() => eventTally(raw), [raw])

  // The kinds past the cut are summed into one row rather than dropped, so the
  // rows still add up to the count in the header. A list that silently stops at
  // five describes a subset of the number printed beside it.
  const rows = useMemo(() => {
    const shown = tally.slice(0, KINDS_SHOWN).map((t) => ({ ...t, color: eventColor(t.event, COLORS) }))
    const rest = tally.slice(KINDS_SHOWN)
    if (rest.length) {
      shown.push({
        event: `${rest.length} other kind${rest.length === 1 ? '' : 's'}`,
        count: rest.reduce((n, t) => n + t.count, 0),
        color: COLORS.other,
      })
    }
    return shown
  }, [tally, COLORS])

  const total = entries.length
  const biggest = rows.length ? Math.max(...rows.map((r) => r.count)) : 0

  return (
    <Card
      panelId={panelId}
      span={2}
      title="Activity summary"
      // `total` here is entries.length, the rows ON SCREEN, and it stays that way
      // deliberately. The comment above `rows` documents an invariant: the
      // per-kind rows are summed, including the "N other kinds" remainder, so
      // that they add up to exactly this number. Pointing this chip at
      // `data.total` while the rows keep summing to `returned` would break that
      // invariant on the very day the server's cap bites, which is the honesty
      // this panel was rewritten for, inverted.
      //
      // So when `truncated` is true this chip is the PAGE and not the log, and
      // the TruncationNote rendered below is what supplies the log-level figure,
      // in words. The cap is `auditLogReturnCap`, go/internal/server/state.go:86
      // (2000); measured live 2026-08-21 the log holds 838 entries, so today
      // this chip and the log are the same number and no note renders.
      // No count beside a read that failed: "0 recorded events" next to "Audit
      // log unavailable" says nothing happened when nothing was read (C9).
      right={(chain.error && !chain.data) || (total === 0 && readShortfall(chain.data)) ? null : <span className="text-note text-muted">{total.toLocaleString()} recorded {total === 1 ? 'event' : 'events'}</span>}
    >
      <ShortRead chain={chain} />
      <TruncationNote chain={chain} loaded={entries.length} />
      {chain.loading ? (
        <Skeleton h={200} />
      ) : (chain.error && !chain.data) || (total === 0 && readShortfall(chain.data)) ? (
        <FeedUnavailable label="Couldn't load Audit log" />
      ) : total === 0 ? (
        <Empty>No audit entries yet</Empty>
      ) : (
        <div className="flex flex-col gap-2">
          {rows.map((r) => (
            <div key={r.event}>
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-note truncate" title={r.event}>{eventWord(r.event)}</span>
                {/* Only a refusal or a failure gets a coloured number; a routine
                    kind's grey is for its bar, and as text it would be too faint. */}
                <span className="text-copy font-semibold tabular-nums" style={r.color === COLORS.other ? undefined : { color: r.color }}>
                  {r.count.toLocaleString()}
                </span>
              </div>
              {/* Proportion of the largest row, so the shape of the log is
                  readable at a glance. It is scaled to the biggest kind rather
                  than to the total: with one kind at 382 and four at 1, bars
                  scaled to 837 would all render as the same invisible sliver. */}
              <div className="h-1.5 rounded-full bg-field overflow-hidden">
                <div
                  className="h-full rounded-full"
                  // A routine kind's bar is pale, so the refusals and failures lead.
                  style={{ width: `${biggest ? Math.max((r.count / biggest) * 100, 1) : 0}%`, background: r.color }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}

// ---------- local audit log table ----------

function EventPill({ event }) {
  const { COLORS } = useChartTheme()
  const color = eventColor(event || '', COLORS)
  // Routine kinds are a plain grey chip; only a refusal or a failure is tinted.
  const routine = color === COLORS.other
  const pill = color === COLORS.crit || color === COLORS.sevHigh ? 'crit' : color === COLORS.warn ? 'warn' : color === COLORS.ok ? 'ok' : 'neutral'
  return (
    <span
      title={event || undefined}
      className="inline-block rounded-full px-2.5 py-0.5 text-note font-medium"
      style={{ background: `var(--pill-${routine ? 'neutral' : pill}-bg)`, color: `var(--pill-${routine ? 'neutral' : pill}-fg)` }}
    >
      {event ? eventWord(event) : '—'}
    </span>
  )
}

// ---------- the trust strip ----------

// The audit chain hashes each entry to the one before it AND signs each entry
// with a key held outside the log's directory, with a separately sealed record
// of how many entries there should be — so an edited, deleted or truncated log
// is detectable by something an attacker with write access cannot recompute.
// /api/audit/log carries that verdict as three states: chain_valid true
// (intact), chain_valid false + broken_index (tampered), or chain_verify_error
// (the check itself could not run). A fetch failure is folded into the same
// "not verified" state — it must never be allowed to read as "intact" just
// because nothing loaded.
//
// The order of the checks follows audit.Classify (go/internal/audit/verdict.go),
// so this page and `bloxsmith audit verify` cannot disagree: verify_error first,
// then valid, and a `valid: false` with no entry number is unproven, not an
// accusation.
//
// The reason strings matter. "Not verified" covers a lost or rotated key as
// well as an unreadable file, and an operator who sees it needs to know which,
// so chain_verify_error is shown, not just its existence. Likewise
// broken_reason distinguishes a forged entry from a truncated tail.
function verdictOf(result, error, loading) {
  if (loading && !result && !error) return { state: 'wait', word: 'Checking…' }
  if (result == null || result.chain_verify_error) {
    return { state: 'warn', word: 'Not verified', why: result?.chain_verify_error || (error ? 'The check could not be loaded' : undefined) }
  }
  if (result.chain_valid === true) return { state: error ? 'warn' : 'ok', word: 'Intact' }
  if (result.chain_valid === false && result.broken_index != null) {
    return { state: 'crit', word: 'Tampered', at: result.broken_index, why: result.broken_reason }
  }
  // Unrecognized shape: same rule as a fetch failure, never imply "fine".
  return { state: 'warn', word: 'Not verified', why: result.broken_reason || undefined }
}

// A shape beside the word, so the state does not rest on colour alone.
function Mark({ state }) {
  const p = { width: 22, height: 22, viewBox: '0 0 24 24', 'aria-hidden': true, className: `au-mark ${state}` }
  if (state === 'ok') return <svg {...p}><circle cx="12" cy="12" r="10" fill="currentColor" opacity=".16" /><path d="M7.5 12.5l3 3 6-6.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
  if (state === 'crit') return <svg {...p}><circle cx="12" cy="12" r="10" fill="currentColor" /><path d="M8.5 8.5l7 7M15.5 8.5l-7 7" stroke="var(--ov-card)" strokeWidth="2.2" strokeLinecap="round" /></svg>
  if (state === 'warn') return <svg {...p}><path d="M12 3l10 18H2z" fill="currentColor" /><path d="M12 10v5" stroke="var(--ov-card)" strokeWidth="2.2" strokeLinecap="round" /><circle cx="12" cy="18" r="1.3" fill="var(--ov-card)" /></svg>
  return <svg {...p}><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="3 3" /></svg>
}

// THE ANSWER TO "CAN I TRUST THIS", FIRST ON THE PAGE (2026-11-10). It used to
// be one pale line inside the Audit Log card, the palest text on the page,
// while the tampered state was the loudest. Now the verdict is the headline
// tile: pale with a tick when intact, filled red when tampered, amber when it
// could not be checked, so a broken or unknown log never looks like a good one.
//
// The entry count is `total`, the entries this read decoded (state.go). Read
// and Verify are two passes over the same file, so the count and the verdict
// agree in the ordinary case; the tip says what was checked rather than
// promising they are one snapshot.
//
// The command sits in a tip under "How to check it yourself" (GUI audit C8,
// 2026-11-25: a terminal command is not plain words). It is still there in
// every state, because the verdict comes from the same program that writes
// the log, and the command is how an operator checks it with nothing running.
//
// Not saved (append_failures) is a different fact from the verdict and stays a
// tile of its own: a refused append leaves the chain on disk genuinely intact,
// because the entry was never written. It is an in-memory counter "since this
// process started", so a restart resets it; an absent field (an older server)
// shows a dash, never a reassuring 0.
function TrustStrip({ chain, entries }) {
  const v = verdictOf(chain.data, chain.error, chain.loading)
  const total = Number.isFinite(chain.data?.total) ? chain.data.total : null
  const newest = entries.reduce((m, r) => (r._ms != null && (!m || r._ms > m._ms) ? r : m), null)
  const failed = chain.data?.append_failures
  const last = chain.data?.last_append_failure
  const failState = typeof failed === 'number' && failed > 0 ? 'crit' : ''

  return (
    <div className="ov-look au-look">
      <section className="au-strip" aria-label="Can you trust this log" data-tip-placement="below" data-tip-align="start">
        <div className={`au-tile au-verdict ${v.state}`} data-verdict={v.state}>
          <div className="au-in">
            <span className="ov-kpi-top"><span>Audit log</span></span>
            <span className="au-word"><Mark state={v.state} /><span>{v.word}</span></span>
            {chain.error && chain.data && <span className="au-sub au-why">The latest check could not be loaded. Showing the verdict from before.</span>}
            {v.state === 'ok' ? (
              <span className="au-sub">
                <Tip tip="Every entry's signature, the link to the entry before it, and the sealed count of entries were checked.">
                  {total == null ? 'Count of entries not reported' : `${total.toLocaleString()} ${total === 1 ? 'entry' : 'entries'} checked; none changed or removed`}
                </Tip>
              </span>
            ) : v.state === 'crit' ? (
              <span className="au-sub au-why"><b>Broken at entry #{v.at}</b>{v.why ? <>: {v.why}</> : null}</span>
            ) : v.state === 'warn' ? (
              v.why ? <span className="au-sub au-why">{v.why}</span> : null
            ) : null}
            <span className="ov-muted ov-small au-cmd">
              <Tip tip={<>In a terminal on this computer, run <code>bloxsmith audit verify</code>. It checks the same log without this app running.</>}>
                How to check it yourself
              </Tip>
            </span>
          </div>
        </div>
        <div className="au-tile">
          <div className="au-in">
            <span className="ov-kpi-top"><span>Last entry</span></span>
            <span className="ov-num">
              {newest ? formatTime(newest._ms) : '—'}
              {newest ? <small className="block"> {formatDay(newest._ms)}</small> : null}
            </span>
            {/* The event wraps rather than being cut: it is what this tile is for. */}
            <span className="ov-muted ov-small [overflow-wrap:anywhere]" title={newest?.event}>{newest ? eventWord(newest.event) : ' '}</span>
          </div>
        </div>
        <div className={`au-tile ${failState}`} data-failures={typeof failed === 'number' ? failed : undefined}>
          <div className="au-in">
            <span className="ov-kpi-top"><span>Couldn&apos;t be saved</span>{failState ? <span className="ov-verdict crit">Needs action</span> : null}</span>
            <span className="ov-num">{typeof failed === 'number' ? failed.toLocaleString() : '—'}</span>
            {failState ? (
              <span className="ov-small">
                <Tip tip={<>The log on disk is unaffected; the missing {failed === 1 ? 'record' : 'records'} cannot be recovered.{last?.error ? <span className="ov-tip-sub">{last.error}</span> : null}</>}>
                  {last?.event ? `log entries, since the app started · last: ${eventWord(last.event)}` : 'log entries, since the app started'}
                </Tip>
              </span>
            ) : (
              <span className="ov-muted ov-small">{typeof failed === 'number' ? 'log entries, since the app started' : 'not reported'}</span>
            )}
          </div>
        </div>
      </section>
    </div>
  )
}

// THE LOCATED LIE. When the filter box leaves nothing, this panel said "no
// entries match" — a statement about the LOG, made by a filter that only ever
// ran over the newest page the server sent. On a truncated payload that
// sentence is false whenever the match is older than the cap, and it is false
// silently: nothing else on screen tells the reader the search had a horizon.
//
// The un-truncated string is returned byte for byte unchanged, and that is
// load-bearing, not tidiness: tests/page-baseline.spec.ts-snapshots/audit.aria.yml
// is a committed accessibility snapshot that must keep passing WITHOUT being
// regenerated, and a payload cached from before these fields existed has no
// `truncated` key at all and must render exactly as it does today.
//
// N is the rows actually held: the newest page plus any Load older has added
// (issue #172). `total` is deliberately NOT used: the claim being made is about
// the reach of the filter, and the filter reached the held rows, not `total` of
// them. Once every entry is held the filter reached the whole log, and the
// plain sentence is true again. The log-level figure is the TruncationNote's job.
//
// Cap: `auditLogReturnCap`, go/internal/server/state.go:86, 2000 today.
// Measured live 2026-08-21: 838 entries, so `truncated` is false and the second
// branch renders nowhere until the log grows past the cap.
function noMatchText(data, held) {
  if (data?.truncated !== true) return 'no entries match'
  if (Number.isFinite(data?.total) && held >= data.total) return 'no entries match'
  const n = held
  return `no entries match. The filter searched only the newest ${n.toLocaleString()} entries shown here, and older entries were not searched.`
}

// The button Load older lives in, with its own in-flight and error states. It
// renders only when there is something older to fetch, which is never true on a
// log under the cap, so the committed aria snapshot is unaffected.
function LoadOlder({ more }) {
  const { COLORS } = useChartTheme()
  if (!more.canLoadOlder) return null
  return (
    <div className="flex items-center gap-2 mb-2">
      <Button onClick={more.loadOlder} disabled={more.loadingOlder}
        label={more.loadingOlder ? 'Loading older…' : 'Load older'} />
      {more.olderError ? (
        <span className="text-note" style={{ color: COLORS.warn }}>
          could not load older entries: {more.olderError}
        </span>
      ) : null}
    </div>
  )
}

function AuditTable({ raw, entries, chain, panelId, more }) {
  const [filter, setFilter] = useState('')
  const [actor, setActor] = useState('')
  const [event, setEvent] = useState('')
  const [sort, setSort] = useState({ key: 'ts', dir: 'desc' })
  const [nightlyOpen, setNightlyOpen] = useState(false)

  // The kinds actually present, so the selector cannot offer a filter that
  // matches nothing. The old one listed CREATE/UPDATE/DELETE, which are portal
  // vocabulary and appear in no entry this log has ever written.
  const kinds = useMemo(() => eventTally(raw).map((t) => t.event), [raw])

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase()
    return entries.filter((r) => {
      if (actor && r.actor !== actor) return false
      if (event && r.event !== event) return false
      return !q || r._search.includes(q)
    })
  }, [entries, filter, event, actor])

  const sorted = useMemo(() => {
    const arr = [...filtered]
    const { key, dir } = sort
    arr.sort((a, b) => {
      if (key === 'ts') {
        // Nulls last in both directions: a row with no usable time is not older
        // than everything, it is unknown, and burying it at one end under a
        // sort the reader chose would hide it.
        if (a._ms == null || b._ms == null) return a._ms == null ? (b._ms == null ? 0 : 1) : -1
        return dir === 'asc' ? a._ms - b._ms : b._ms - a._ms
      }
      const av = String(a[key] ?? ''), bv = String(b[key] ?? '')
      return dir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av)
    })
    return arr
  }, [filtered, sort])

  // Either filter lists every match on its own row, so a search finds the
  // checks the line would hide.
  const drawn = useMemo(
    () => (filter.trim() || event ? sorted : foldNightly(sorted, nightlyOpen)),
    [sorted, filter, event, nightlyOpen],
  )

  const columns = [
    // A header click on Time starts newest first: ascending would show the
    // oldest 50 entries of the log (Codex review of r3y).
    { key: 'ts', label: 'Time', sortable: true, firstDir: 'desc', render: chainTs },
    {
      key: 'actor',
      label: 'Actor',
      sortable: true,
      render: (v) => (
        <span className="block truncate max-w-[140px]" title={v}>{v ? <button className="text-link" onClick={() => { setFilter(v); setActor(v) }}>{v}</button> : '—'}</span>
      ),
    },
    { key: 'event', label: 'Event', sortable: true, render: (v) => <EventPill event={v} /> },
    {
      key: 'detail',
      label: 'Detail',
      sortable: true,
      render: (v, row) =>
        row._fold ? (
          // The div keeps the phone's "Detail:" label, which a cell holding a
          // bare button drops (.dt-stack in index.css).
          <div>
            <button
              type="button"
              aria-expanded={nightlyOpen}
              onClick={() => setNightlyOpen((o) => !o)}
              className="flex items-center gap-2 max-w-full text-note text-left rounded-control cursor-pointer hover:bg-pick-bg"
            >
              <span aria-hidden="true" className="w-3 text-muted">{nightlyOpen ? '−' : '+'}</span>
              <span>{v}</span>
            </button>
          </div>
        ) : row._record ? (
          <span className="block truncate text-note" title={row._record}>{v}</span>
        ) : (
          <span className="block truncate font-mono text-note" title={v}>{v || '—'}</span>
        ),
    },
  ]

  return (
    <Card
      panelId={panelId}
      span={4}
      title="Audit log"
      note="Bloxsmith actions"
      right={
        <div className="flex flex-wrap items-center justify-end gap-2 min-w-0 max-w-full">
          <TextInput {...MACHINE_TEXT}
            aria-label="Filter audit entries"
            placeholder="Filter…"
            value={filter}
            onChange={(e) => { setActor(''); setFilter(e.target.value) }}
            className={`${FIELD_CLS} w-[150px] max-w-full`}
          />
          <Select
            aria-label="Filter by event"
            value={event}
            onChange={(e) => setEvent(e.target.value)}
            className={`${FIELD_CLS} max-w-full`}
          >
            <option value="">All events</option>
            {kinds.map((k) => (
              <option key={k} value={k}>{eventWord(k)}</option>
            ))}
          </Select>
          {/* The filtered count, and the set it was filtered FROM when they
              differ. A bare "37" beside a filter box reads as the size of the
              log rather than as the size of what the filter left.

              BOTH numbers are page-scoped once the server's cap bites. `sorted`
              is filtered in the browser out of `entries`, and `entries` is only
              what /api/audit/log chose to send: the newest `auditLogReturnCap`
              (go/internal/server/state.go:86, 2000 today). So on a truncated
              payload "37 of 2,000" means 37 of the page, not 37 of the log.
              This is left computed from entries.length on purpose — it must
              agree with the rows the reader can actually scroll — and the
              TruncationNote below is what states the log-level figure. Swapping
              this to `data.total` would print a denominator the table cannot
              show. Measured live 2026-08-21: 838 entries, under the cap, so
              `truncated` is false and the two are currently the same set. */}
          {sorted.length > 0 && (
            <span className="text-note text-muted">
              {sorted.length.toLocaleString()}
              {sorted.length !== entries.length ? ` of ${entries.length.toLocaleString()}` : ''}
            </span>
          )}
        </div>
      }
    >
      <ShortRead chain={chain} />
      <TruncationNote chain={chain} loaded={entries.length} />
      <LoadOlder more={more} />
      {chain.loading ? (
        <Skeleton h={250} />
      ) : (chain.error && !chain.data) || (entries.length === 0 && readShortfall(chain.data)) ? (
        <FeedUnavailable label="Couldn't load Audit log" />
      ) : entries.length === 0 ? (
        <Empty>No audit entries yet</Empty>
      ) : sorted.length === 0 ? (
        <Empty>{noMatchText(chain.data, entries.length)}</Empty>
      ) : (
        <ListSections rows={drawn} classify={auditSection} expanded={!!(filter || event || actor) || sorted.length <= 3}>{batch => <DataTable
          section
          rows={batch}
          // The summary has its own disclosure. Do not add four more
          // keyboard stops to sort a single line.
          columns={batch.some(r => r._fold) ? columns.map(c => ({ ...c, sortable: false })) : columns}
          rowKey={(r) => r._key}
          narrowed={`${filter}|${event}|${actor}`}
          what="entries"
          of={`${drawn.length.toLocaleString()} lines`}
          sort={sort}
          // DataTable supplies the whole sort: a header click flips or starts
          // at the column's firstDir (Time: newest first, the rest A to Z), and
          // the phone picker names its own direction. Forcing every new column
          // to descending made "Actor, A to Z" sort Z to A.
          onSort={setSort}
        />}</ListSections>
      )}
    </Card>
  )
}

// ---------- CSP portal audit ----------

// Keep a failed read visible on the Portal audit tab.
const portalNote = ({ loading, error, result }) => (loading ? null
  : result?.permission_denied ? 'No permission' : error || result?.status === 'error' ? "Couldn't be read" : null)

function usePortalAudit() {
  const [q, setQ] = useState('')
  const [result, setResult] = useState(null)
  const [resultQuery, setResultQuery] = useState(null)
  // Starts true: the mount-time load below fires before first paint reads it,
  // so the panel shows the loading skeleton instead of a flash of "enter a
  // search" while that first fetch is in flight.
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  // The last query actually searched (not the live input) — distinguishes
  // "nothing here yet" (mount-time load, no query typed) from "your search
  // matched nothing" (the user typed a filter that matched zero rows).
  const [lastQuery, setLastQuery] = useState('')
  const asked = useRef(0) // the newest search; an older answer is dropped

  function runSearch(query) {
    const searched = query ?? q
    const mine = ++asked.current
    const newest = (fn) => (v) => { if (mine === asked.current) fn(v) }
    setLoading(true)
    setError(null)
    setLastQuery(searched)
    const params = new URLSearchParams()
    if (searched) params.set('q', searched)
    fetch(`/api/csp-audit?${params.toString()}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(Object.assign(new Error(failureText(r.status, 'search the portal audit log', { retryShown: true })), { status: r.status }))))
      .then(newest((j) => { setResultQuery(searched); setResult(j) }))
      .catch(newest(setError))
      .finally(newest(() => setLoading(false)))
  }

  // Every other panel in this tab auto-loads; this one used to sit on a
  // "enter a search" prompt until the user guessed to click Search, even
  // though an empty query returns the last 500 rows of real activity
  // (csp.go CSPAudit — no clauses added when q is blank). Load recent
  // activity on mount; the search box then FILTERS that same feed.
  useEffect(() => {
    runSearch('')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return { q, setQ, result, resultQuery, loading, error, lastQuery, runSearch }
}

function CspAuditTable({ panelId, portal }) {
  const { COLORS } = useChartTheme()
  const { q, setQ, result, resultQuery, loading, error, lastQuery, runSearch } = portal

  // Newest first, like the Audit log above it (GUI audit R2-C11). A row with
  // no readable time keeps its place at the end.
  const [person, setPerson] = useState('')
  const rows = useMemo(
    () => [...(result?.rows ?? [])].filter(r => !person || r.user === person).sort((a, b) => (Date.parse(b.ts) || 0) - (Date.parse(a.ts) || 0)),
    [result, person],
  )

  const columns = [
    { key: 'ts', label: 'Time', render: monoTs },
    {
      key: 'user',
      label: 'Who',
      keep: true,
      render: (v, r) => (
        // The whole name, wrapped when the column is narrow (UX round 5).
        <span className="block break-words" title={r.user}>
          {r.user ? <button className="text-link" onClick={() => { setPerson(r.user); setQ(r.user); runSearch(r.user) }}>{whoName(r)}</button> : '—'} {r.who_kind && <span className="text-dim text-note">({whoKindWord(r.who_kind)})</span>}
        </span>
      ),
    },
    // Plain words on screen; the Portal's own name stays in the title.
    { key: 'action', label: 'Action', render: (v) => <span title={v || undefined}>{actionWord(v) || '—'}</span> },
    { key: 'resource', label: 'Resource', render: (v, row) => <span title={v || undefined}>{resourceWord(v) || '—'}<HistoryItem row={row} /></span> },
    {
      key: 'result',
      label: 'Result',
      render: (v) => (
        // A row with no result gets no colour. It used to be green, which
        // is a claim that the action succeeded when nothing said so.
        <span className="line-clamp-2" title={v || undefined} style={{ color: !v ? COLORS.otherText : /fail/i.test(v) ? COLORS.crit : COLORS.ok }}>{resultWord(v) || '—'}</span>
      ),
    },
  ]

  return (
    <Card
      panelId={panelId}
      via={result?._via ?? null}
      span={6}
      title="Infoblox Portal audit"
      note={<>From the Infoblox Portal{error && result && !loading && resultQuery === lastQuery && result.status !== 'error' ? ' · last check failed, showing data from before' : ''}</>}
      right={
        <div className="flex flex-wrap items-center justify-end gap-2 min-w-0 max-w-full">
          <TextInput {...MACHINE_TEXT}
            aria-label="Search user or resource"
            placeholder="Search user or resource…"
            value={q}
            onChange={(e) => { setPerson(''); setQ(e.target.value) }}
            onKeyDown={(e) => e.key === 'Enter' && runSearch(q)}
            className={`${FIELD_CLS} w-[220px] max-w-full`}
          />
          <Button onClick={() => runSearch(q)} className="ax-button-field" label={loading ? 'Searching…' : 'Search'} />
          {/* `500` here is the `_limit` CSPAudit sends upstream, not a fact
              about the tenant (go/internal/dashboard/csp.go). The server has
              always returned `truncated` alongside the rows and this chip threw
              it away, printing the request cap as though it were the number of
              matching entries — the v3.67.5 defect, on a panel the sweep that
              found it had not reached.

              sampleCount.js reads `returned`, which this payload calls `count`;
              rows.length is that same number and is additionally what is on
              screen, so it is the one passed. There is no `total` to pass: the
              upstream tells us there are more and not how many. */}
          {rows.length > 0 && (
            <span className="text-note text-muted">
              {/* "5 shown, more not listed" rather than the shared "total unknown" (GUI audit R2-C4). */}
              {result?.truncated ? `${rows.length.toLocaleString()} shown, more not listed` : sampleCountLabel({ returned: rows.length, truncated: false }, 'entries')}
            </span>
          )}
        </div>
      }
    >
      {loading ? (
        <Skeleton h={250} />
      ) : error && (!result || resultQuery !== lastQuery) ? (
        // The same words the branch below uses for a search the server could
        // not run: a request that failed outright is that case too.
        // onRetry because this search is its own fetch: the page-wide Try again
        // only re-runs useApi feeds and would leave this one where it failed.
        <FeedUnavailable label="Couldn't load Portal audit information" reason={error.message || undefined} onRetry={() => runSearch(lastQuery ?? '')} />
      ) : rows.length === 0 ? (
        // csp.go:849-851 returns HTTP 200 with {rows:[],count:0,status:"error"}
        // on any upstream failure — a fetch that never actually searched must
        // not be reported with the same wording as a genuine empty result.
        result?.status === 'error' ? (
          <FeedUnavailable label="Couldn't load Portal audit information" reason={result.permission_denied === true ? NO_PERMISSION : undefined} onRetry={() => runSearch(lastQuery ?? '')} />
        ) : lastQuery ? (
          <Empty>no entries match</Empty>
        ) : (
          <Empty>nothing here yet</Empty>
        )
      ) : (
        <DataTable rows={rows} columns={columns} narrowed={lastQuery ?? ''}
          what="portal entries" of={`${rows.length.toLocaleString()} ${result?.truncated ? 'read, more not listed' : 'entries'}`} />
      )}
    </Card>
  )
}
