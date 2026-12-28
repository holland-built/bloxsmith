import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { dossierHasVerdict, dossierVerdict } from '../lib/dossierVerdict.js'
import AddressResult, { AddressSpaces } from './AddressResult.jsx'
import DossierPanel from './DossierPanel.jsx'
import Button from './ax/Button.jsx'
import { PageTitle } from './kit.jsx'
import ItemLink from './ItemLink.jsx'
import { Paged } from './ListParts.jsx'
import ItemPage, { ownDelete } from './ItemPage.jsx'
import DeleteCheck from './DeleteCheck.jsx'
import RowMenu from './RowMenu.jsx'
import { addressEntries } from '../lib/deleteWords.js'
import { useReadOnly } from '../lib/writeTarget.js'
import { dropWaiting, whenFree } from '../lib/wizardState.js'
import WebsiteCheck from './WebsiteCheck.jsx'
import { useGroups } from '../lib/groups.js'
import { deleteHref, itemActions } from '../lib/itemActions.js'
import { itemHref, parseItem } from '../lib/itemHref.js'
import { Empty, FeedUnavailable, Skeleton, useChartTheme } from './ui.jsx'
import { abortAfter, failureText, isNoPermission, useApi } from '../lib/api.js'
import { dossierSummary } from '../lib/dossierSummary.js'
import { useHashParams } from '../lib/hash.js'
import { dossierMoreLine } from '../lib/dossierMore.js'
import { announceResolved, canAuditAnswer, classifyIndicator, isCIDR, isIPQuery } from '../lib/indicator.js'
import { DASH } from '../lib/measured.js'
import { MACHINE_TEXT } from '../lib/machineText.js'
import { formatTime, formatWhen, zoneName } from '../lib/dates.js'
import { seenOn } from '../lib/ipHistory.js'
import { searchAddress } from '../lib/historyAddress.js'
import { countOf } from '../lib/plainWords.js'
import { checkedLine, cutShort, dotOf, readingOf, refused } from '../lib/searchReadings.js'
import { isWebsite } from '../lib/websiteBlock.js'
import { internalName } from '../lib/internalName.js'
import './SearchResult.css'

// Everything about one thing — the page a palette search lands on.
//
// LAYOUT (new look, step 19): what was found beside one line per source, then
// for a full address who has had it beside the device (AddressResult.jsx), then
// every source in full. The page draws the sources as one ruled ledger: one row
// per source, three fixed left lanes (jack, name, state), then an identity and
// exactly three fields. Each source opens behind its name.
//
// FIVE SOURCES, FIVE INDEPENDENT FETCHES. This is decision D3 and it is the
// reason this file has no combined loading state anywhere in it: each source
// owns its own useState and its own effect, so a source that takes eight
// seconds cannot keep the other four off the screen. The five stub rows are
// painted on the first render, before any fetch has been issued, and each row
// swaps its own cells in place when its own answer lands.
//
// WHY "NOTHING FOUND" IS NOT THE DEFAULT FAILURE. Four of these endpoints
// answer 200 for their own failures and put the verdict in the body
// (go/internal/server/search.go documents the contract; csp.go:76-82 documents
// the older half of it). That means a section has FOUR outcomes to tell apart,
// not two:
//
//   ok          we asked, and here are the rows
//   none        we asked, and this tenant genuinely holds no match
//   unsupported this tenant's API refused the question — the answer is
//               UNKNOWN, and rendering it as "none" would tell an operator
//               "this IP has no DNS record" when the truth is "we could not
//               ask"
//   error       the feed is down — also unknown, and also not "none"
//   na          the source cannot be asked this question, so it was never
//               asked. Not a failure and not an empty result. Two sources have
//               this outcome, for two different reasons:
//                 IPAM, whose upstream filter is address=="<q>" and which
//                 therefore answers 500 for a hostname — painting that 500 as
//                 "Unavailable" told an operator a healthy system was broken;
//                 Recent changes, whose upstream filter is
//                 (user_name~q or resource_type~q) and which therefore cannot
//                 match the changed object at all — its 200 with zero rows was
//                 being printed as "we asked, and the log holds none", the
//                 proven-absence reading this header exists to forbid, on every
//                 indicator search rather than on any failure
//               In both cases the fix is not a softer label, it is not asking.
//
// `unsupported` and `error` — the two UNKNOWN outcomes, and only those two —
// get the mockup's `why` block: a struck-through "Not this" line
// naming the reading that would be wrong, and a "This" line naming what is
// actually true. It is verbose on purpose; it is the one place on this page
// where a misread is expensive.

// ---------------------------------------------------------------------------
// small formatting helpers
// ---------------------------------------------------------------------------


function fmt(v) {
  if (v == null || v === '') return null
  return String(v)
}

function fmtTime(v) {
  if (!v) return null
  const t = Date.parse(v)
  if (Number.isNaN(t)) return String(v)
  return formatWhen(t)
}

// CSP object ids read "ipam/ip_space/22222222-3b18-11f0-…". The lane is 226px
// and the prefix is the same on every row, so the discriminating tail is what
// gets shown; the whole id stays in the title for anyone who needs to paste it.
function shortId(v) {
  if (!v) return null
  const tail = String(v).split('/').pop()
  return tail.length > 12 ? tail.slice(0, 8) + '…' : tail
}

// A value as a link to its own item page, or null when there is no value. An
// id is passed only when the row really carries one of that kind.
function linkTo(kind, v, extra = {}) {
  if (v == null) return null
  return <ItemLink kind={kind} value={v} {...extra} />
}

const idOfKind = (v, prefix) => (typeof v === 'string' && v.startsWith(prefix) ? v : undefined)

// ---------------------------------------------------------------------------
// availability -> one of the four states
// ---------------------------------------------------------------------------
//
// `availability` is what the search and asset routes carry; `status` is what
// the older csp-audit route carries (dashboard/csp.go rowsResp: ok | empty |
// error). Both are read here so neither route needed changing for this page.
//
// A body carrying NEITHER key is treated as an error, not as ok. That is
// deliberate: an unrecognised shape is a body we cannot judge, and the safe
// reading of "I don't know what this is" is "I don't know", never "clean".
function stateOf(body, rows) {
  if (!body || typeof body !== 'object') return 'error'
  const a = body.availability ?? body.status
  if (a === 'unsupported') return 'unsupported'
  if (a === 'ok') return rows.length ? 'ok' : 'none'
  if (a === 'empty') return 'none'
  return 'error'
}

function rowsOf(body) {
  return Array.isArray(body?.rows) ? body.rows : []
}

// ---------------------------------------------------------------------------
// the five sources
// ---------------------------------------------------------------------------
//
// Each entry owns its URL, its identity/field extraction, and the two sentences
// its `why` block needs.
// `noneText` is the wording for a genuine zero-row
// answer and is written per source, because "no matching DNS records" and "no
// assets carry this address" are different facts and collapsing them into one
// "no data" is exactly the failure this page is guarding against.

const SOURCES = [
  {
    key: 'assets',
    label: 'Devices',
    tab: 'assets',
    tabLabel: 'Devices',
    url: (q) => `/api/csp/assets?q=${encodeURIComponent(q)}&managed=all`,
    noneText: 'no device in the inventory carries this — we asked, and the inventory holds none',
    // An IP or MAC is answered by Infoblox's asset search, which only sees
    // devices synced in the last 7 days (go/internal/dashboard/assetsearch.go),
    // so an empty answer there says only that. Same words as the Assets tab.
    noneTextFor: (body) =>
      body?.mode === 'address' ? `No managed device with that address was seen in the last ${body.window_days} days` : null,
    unknownText: 'whether any device carries it',
    shape: (body) =>
      rowsOf(body).map((r, i) => ({
        id: r.cqid ?? `assets-${i}`,
        identity: fmt(r.name),
        fields: [
          ['Type', fmt(r.type)],
          ['Provider', fmt(r.provider ?? r.vendor)],
          ['Last seen', fmtTime(r.last_seen)],
        ],
      })),
  },
  {
    key: 'dns',
    label: 'DNS records',
    tab: 'dns',
    tabLabel: 'DNS',
    url: (q) => `/api/search/dns?q=${encodeURIComponent(q)}`,
    noneText: 'no matching DNS records — we asked every zone, and none holds this name or points at it',
    unknownText: 'which DNS records name it or point at it',
    shape: (body) =>
      rowsOf(body).map((r, i) => ({
        id: r.id ?? `dns-${i}`,
        identity: linkTo('record', fmt(r.absolute_name_spec || r.name_in_zone), { id: idOfKind(r.id, 'dns/record/') }),
        fields: [
          ['Record', fmt(r.type)],
          ['TTL', fmt(r.ttl)],
          ['Zone', linkTo('zone', fmt(r.absolute_zone_name), { id: idOfKind(r.zone, 'dns/auth_zone/') }), fmt(r.absolute_zone_name)],
        ],
      })),
  },
  {
    key: 'ipam',
    label: 'IP address management',
    tab: 'network',
    tabLabel: 'Network',
    url: (q) => `/api/search/ipam?q=${encodeURIComponent(q)}`,
    // The only source with a shape gate. This route sends the query upstream
    // as address=="<q>", so a hostname is not a query that finds nothing — it
    // is a query with no meaning, and the live tenant answers HTTP 500 to it.
    // `applies` is what stops the request being made; without it the row read
    // "Unavailable · this source could not be read" for every hostname search,
    // which is this page telling an operator a working system is broken.
    applies: isIPQuery,
    naText: 'IPAM is searched by IP address, and this query is not one — so there was nothing to ask it.',
    noneText: 'no IPAM address object for this — we asked every IP space, and none holds it',
    unknownText: 'whether IPAM holds it as an address',
    shape: (body) =>
      rowsOf(body).map((r, i) => ({
        id: r.id ?? `ipam-${i}`,
        identity: linkTo('address', fmt(r.address)),
        fields: [
          ['State', fmt(r.state)],
          // `space` is carried per row by the server precisely because results
          // can span spaces (server/search.go), so it is one of the three.
          ['Space', linkTo('space', shortId(r.space), { id: idOfKind(r.space, 'ipam/ip_space/') }), fmt(r.space)],
          ['Comment', fmt(r.comment) ?? fmt(r.name)],
        ],
      })),
  },
  {
    key: 'threat',
    label: 'Threat intel',
    url: (q) => `/api/dossier?q=${encodeURIComponent(q)}`,
    noneText: 'no threat intelligence source returned anything about this',
    unknownText: 'whether any threat source knows it',
    // The dossier body has no availability field; its state IS the verdict
    // guard. See dossierState below.
    state: (body) => dossierState(body),
    shape: (body) => {
      const sources = Array.isArray(body?.sources) ? body.sources : []
      const sum = body?.summary ?? {}
      return [
        {
          id: 'threat',
          identity: fmt(body?.query),
          fields: [
            ['Verdict', dossierVerdict(sum)],
            ['Sources examined', String(sources.length)],
            // No `?? '0'` fallback. An unreported level is an em-dash like
            // every other unknown on this page; printing 0 there was the
            // render-layer half of #89.
            ['Threat level', fmt(sum.max_threat_level)],
          ],
        },
      ]
    },
  },
  // The second gated source, and the harder case: IPAM cannot be asked about a
  // hostname, but the audit log cannot be asked about any indicator at all.
  // /api/csp-audit builds exactly one clause from q (csp.go:824):
  //
  //     "(user_name~"+rest.Lit(q)+" or resource_type~"+rest.Lit(q)+")"
  //
  // — who made the change, or what kind of object it was. The changed object's
  // own name and address are in neither field, so both sides of the `or` are
  // dead for "10.4.12.7" and for "app-01-prod.acme.corp" alike. The route then
  // answers 200 with zero rows, stateOf read that as `none`, and this row
  // printed "we asked, and the log holds none" — a confident negative about a
  // question that was never asked, on every single search.
  //
  // So there is no url, no noneText and no shape here: with `applies` false for
  // every query there is no state but `na` this row can reach, and code for the
  // others would be code describing an outcome the page cannot produce.
  {
    key: 'changes',
    label: 'Recent changes',
    tab: 'audit',
    tabLabel: 'Audit',
    applies: canAuditAnswer,
    naText:
      'The audit log is searched by who made a change and what kind of object it was — never by the name or address of the thing that changed — so there was nothing to ask it. The Audit tab searches it by user and by object kind.',
  },
  // Kentik: what this address is doing on the network in the last hour, from a
  // separate vendor (server: dashboard/kentik.go). The first row is the
  // address's own totals; the rows under it are its busiest conversations.
  // Not set up reads as `unsupported` with the server's reason naming Settings,
  // so it can never pass for "no traffic". No tab to open: its login lives in
  // Settings, which the reason names.
  {
    key: 'kentik',
    label: 'Traffic (Kentik)',
    applies: isIPQuery,
    url: (q) => `/api/kentik/traffic?q=${encodeURIComponent(q)}`,
    naText: 'Kentik is searched by IP address, and this query is not one — so there was nothing to ask it.',
    noneText: 'Kentik saw no traffic to or from this address in the last hour',
    unknownText: 'what this address is doing on the network',
    unsupportedText: 'Kentik could not be asked. The reason is below.',
    shape: (body) => [
      {
        id: 'kentik-total',
        identity: fmt(body?.ip),
        fields: [
          ['Out', fmtBps(body?.bps_out)],
          ['In', fmtBps(body?.bps_in)],
          ['Window', 'last hour'],
        ],
      },
      ...rowsOf(body).map((r, i) => ({
        id: `kentik-${i}`,
        identity: linkTo('address', fmt(r.peer)),
        fields: [
          ['Direction', r.direction === 'out' ? 'sent to' : 'received from'],
          ['To port', [protoWord(r.protocol), r.port].filter((x) => x != null && x !== '').join(' ') || null],
          ['Rate', fmtBps(r.bps)],
        ],
      })),
    ],
  },
]

// Bits per second in the units a network engineer reads them in.
function fmtBps(v) {
  if (typeof v !== 'number' || !isFinite(v)) return null
  if (v >= 1e9) return `${(v / 1e9).toFixed(1)} Gb/s`
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)} Mb/s`
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)} kb/s`
  return `${Math.round(v)} b/s`
}

// Kentik names protocols "UDP (17)"; the number adds nothing on screen.
function protoWord(p) {
  return typeof p === 'string' ? p.replace(/\s*\(\d+\)$/, '') : p
}

// The verdict guard, mirrored — NOT re-implemented and NOT edited.
// DossierPanel.jsx:282-293 refuses to paint a verdict unless the body carries a
// summary object AND at least one examined source, because a body with
// summary:{malicious:false} and sources:[] once painted a false CLEAN for an
// indicator nothing had actually checked. The ledger row above the panel shows
// a Verdict field, so it has to refuse the same bodies the panel refuses, on
// the same predicate. If that predicate ever changes, it changes in the panel
// and this must follow it — the panel is the original, this is the copy.
function dossierState(body) {
  if (!body || typeof body !== 'object') return 'error'
  const hasSummary = body.summary != null && typeof body.summary === 'object'
  const sources = Array.isArray(body.sources) ? body.sources : null
  const hasVerdictShape = hasSummary && sources != null && sources.length > 0
  if (body.unavailable || body.error != null || body.locked === true || !hasVerdictShape) return 'error'
  return 'ok'
}

// ---------------------------------------------------------------------------
// one source, one fetch, one piece of state
// ---------------------------------------------------------------------------

const WAITING = { state: 'loading', rows: [], reason: null, body: null }
const NOQUERY = { state: 'noquery', rows: [], reason: null, body: null }
const NOTAPPLICABLE = { state: 'na', rows: [], reason: null, body: null }

// What this source is before any network happens. Computed for the FIRST
// render as well as inside the effect, so a gated source never flashes a
// loading jack for a request that is not going to be made.
function settledBefore(src, q) {
  if (!q) return NOQUERY
  if (src.applies && !src.applies(q)) return NOTAPPLICABLE
  return null
}

// How long a section waits before it gives up and says so.
//
// The shared useApi budget (lib/api.js, 12s) is far too short for this page and
// applying it would abort answers that were on their way. Measured against the
// dev server on the live tenant on 2026-08-07, every sample in seconds:
//   /api/search/dns    n=4   0.15 0.16 0.19 0.20
//   /api/search/ipam   n=4   0.10 0.10 0.10 0.14
//   /api/csp/assets    n=4   1.59 1.59 1.97 5.60
//   /api/dossier       n=7   0.0007 0.001 1.55 1.66 2.27 30.28 30.28
// The two 30.28s samples are cold fan-outs to real threat sources for an
// indicator the tenant had never seen (8.8.8.8, 1.1.1.1) and they ANSWERED 200 —
// a 12s budget would have thrown both away and reported "unknown" about a
// working source, which is the same lie this page exists to avoid, told the
// other way round.
//
// So the floor is not the measurement, it is the server's own ceiling: the Go
// REST client is built with a 35s per-call timeout (go/internal/rest/rest.go:23,
// which is also why /api/csp-audit came back in exactly 35.0s), so nothing
// upstream of a single call can outlive 35s and a client budget below that would
// be giving up on requests the server was still going to answer. 45_000 is that
// 35s ceiling plus 10s of handler and fan-out headroom. It is a hang guard, not
// a latency target — the point is that a section that will never answer says so
// in 45 seconds instead of showing a skeleton for ever.
const DOSSIER_TIMEOUT_MS = 45000

function useSource(src, q, run) {
  const [res, setRes] = useState(() => settledBefore(src, q) ?? WAITING)

  useEffect(() => {
    const before = settledBefore(src, q)
    if (before) {
      setRes(before)
      return undefined
    }
    // `live` is what makes a stale answer harmless: change the query mid-flight
    // and the previous request's resolution is dropped rather than painted over
    // the new one.
    let live = true
    setRes(WAITING)
    // Borrowed from lib/api.js rather than re-implemented — same helper, same
    // discipline, its own budget for the reason above.
    const { signal, cancel } = abortAfter(DOSSIER_TIMEOUT_MS)
    fetch(src.url(q), { cache: 'no-store', signal })
      .then(async (r) => {
        const body = await r.json().catch(() => null)
        if (!live) return
        // The locked vault, handled the way every other panel in this app
        // handles it (lib/api.js:75-86). A 503 with locked:true is not this feed
        // failing — it is the whole app having no credentials — and the event is
        // what raises the unlock prompt. The row still reads `error`, because
        // for THIS section the answer is genuinely unknown.
        if (r.status === 503 && body && (body.locked === true || body.error === 'vault locked')) {
          window.dispatchEvent(new Event('bx:vault-locked'))
          setRes({ q, state: 'error', rows: [], reason: 'vault locked', body: null, at: new Date() })
          return
        }
        // A non-200 has no availability body to read (that is the whole reason
        // these routes answer 200), so it can only be an error — and it must
        // never fall through to a "none" reading.
        if (!r.ok) {
          setRes({ q, state: 'error', rows: [], reason: (body && (body.error || body.reason)) || failureText(r.status, 'run this lookup'), body: null, status: r.status })
          return
        }
        const state = src.state ? src.state(body) : stateOf(body, rowsOf(body))
        setRes({
          q,
          state,
          rows: state === 'ok' ? src.shape(body) : [],
          reason: body?.reason ?? body?.upstream ?? body?.unavailable ?? null,
          body,
          // When this answer arrived, for the page's own "Checked" line.
          at: new Date(),
        })
      })
      .catch((e) => {
        if (!live) return
        // The abort is named in the reason. "This source could not be read" with
        // no cause invites the reading that the feed is broken; what actually
        // happened is that we stopped waiting, and the row's why block prints
        // this sentence verbatim.
        const gaveUp = e?.name === 'AbortError'
        setRes({
          q,
          state: 'error',
          rows: [],
          reason: gaveUp
            ? `no answer in ${DOSSIER_TIMEOUT_MS / 1000}s, so the page stopped waiting`
            : String(e?.message || e),
          body: null,
        })
      })
      .finally(cancel)
    return () => {
      live = false
      cancel()
    }
    // `run` goes up when the same search is asked again.
  }, [src, q, run])

  return res
}

// ---------------------------------------------------------------------------
// threat lookup: the matches
// ---------------------------------------------------------------------------
//
// Moved here from the AI page (2026-12-01). It asks one thing of its own, the
// entity search. The dossier beside it is the ledger's one request, handed in.

function EntitiesTable({ entities }) {
  if (entities == null) return null
  if (Array.isArray(entities)) {
    if (!entities.length) return <div className="text-copy text-muted">No matches</div>
    if (typeof entities[0] === 'object' && entities[0]) {
      const cols = Object.keys(entities[0])
      return (
        // Scrolls sideways rather than clipping: on a narrow screen a column
        // cut off at the edge could not be reached at all.
        // Focusable so the keyboard can scroll it too.
        <Paged rows={entities} what="matches">{(on) => <div tabIndex={0} aria-label="Lookup matches" className="overflow-x-auto">
          <table className="w-full text-note font-mono">
            <thead>
              <tr className="text-muted text-left">
                {cols.map((c) => (
                  <th key={c} className="pr-3 pb-1 font-medium">{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {on.map((row, i) => (
                <tr key={i} className="border-t border-border">
                  {cols.map((c) => {
                    const v = typeof row[c] === 'object' && row[c] != null ? JSON.stringify(row[c]) : String(row[c] ?? '—')
                    return (
                      <td key={c} className="pr-3 py-1 text-field-txt align-top">
                        <span className="block overflow-hidden whitespace-nowrap" style={{ maxWidth: 180 }} title={v}>
                          {v}
                        </span>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>}</Paged>
      )
    }
  }
  return (
    <pre className="font-mono text-note text-muted whitespace-pre-wrap p-2 rounded-control border border-border bg-field max-h-[300px] overflow-auto">
      {JSON.stringify(entities, null, 2)}
    </pre>
  )
}

// "from your earlier lookup of X, at HH:MM": a result kept from the last good
// lookup of the same search, shown under that part's failure.
function KeptResult({ kept, children }) {
  const t = new Date(kept.at)
  const hhmm = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`
  return (
    <div data-kept-result="" className="mt-2 pl-3 border-l border-border">
      <div className="text-note text-muted mb-1">from your earlier lookup of {kept.q}, at {hhmm}</div>
      {children}
    </div>
  )
}

const ENTITIES = {
  url: (q) => `/api/threat-lookup?q=${encodeURIComponent(q)}`,
  // A body that is not readable JSON is a failure, not "No matches".
  state: (body) => (!body || body.error || body.availability === 'error' ? 'error' : 'ok'),
  shape: () => [],
}

function ThreatLookup({ q, run, threat, onResult, onAgain, onKept }) {
  const { COLORS } = useChartTheme()
  const res = useSource(ENTITIES, q, run)
  useEffect(() => { onResult('entities', res) }, [onResult, res])
  // Right after the query changes both results are still the previous query's.
  const entities = res.q === q ? res : WAITING
  const dossier = threat?.q === q ? threat : WAITING
  // The last good answer of each part, with the search that produced it. Shown
  // only when a retry of that SAME search fails; a different search shows only
  // its own result or error.
  const [kept, setKept] = useState({ entities: null, dossier: null })
  useEffect(() => {
    if (res.state === 'ok') setKept((k) => ({ ...k, entities: { q: res.q, at: Date.now(), data: res.body } }))
  }, [res])
  useEffect(() => {
    if (threat?.state === 'ok') setKept((k) => ({ ...k, dossier: { q: threat.q, at: Date.now(), data: threat.body } }))
  }, [threat])

  const failed = entities.state === 'error'
  const keptEntities = failed && kept.entities?.q === q ? kept.entities : null
  const keptDossier = dossier.state === 'error' && kept.dossier?.q === q ? kept.dossier : null
  // Blocking is off while any part of the page is an earlier answer (the website
  // card): no change to the account on evidence this lookup did not return.
  const anyKept = !!(keptEntities || keptDossier)
  useEffect(() => { onKept(anyKept) }, [onKept, anyKept])
  // The search answered, and said it could not be done.
  const unavailable = failed && entities.body?.availability === 'error'

  return (
    <>
    <div data-threat-lookup className="ledger-cell px-[var(--sp-ledger-inset)] py-3 border-b border-line bg-card">
      <div className="flex flex-wrap items-baseline gap-x-4 mb-2">
        <h2 className="text-copy font-semibold">Threat record matches</h2>
        <button type="button" className="text-note text-link underline underline-offset-2 disabled:opacity-50" disabled={entities.state === 'loading'} onClick={onAgain}>
          {entities.state === 'loading' ? 'Looking up…' : 'Look up again'}
        </button>
      </div>
      {entities.state === 'loading' && <Skeleton h={60} />}
      {unavailable && <FeedUnavailable reason={entities.body.reason} label="Threat lookup unavailable" onRetry={onAgain} />}
      {failed && !unavailable && (
        <div role="alert" className="text-copy mb-2" style={{ color: COLORS.sevHigh }}>{entities.body?.error || entities.reason || 'unreadable response'}</div>
      )}
      {entities.state === 'ok' && <EntitiesTable entities={entities.body.entities} />}
      {keptEntities && (
        <KeptResult kept={keptEntities}><EntitiesTable entities={keptEntities.data.entities} /></KeptResult>
      )}
    </div>
    <div data-dossier-panel className="ledger-cell px-[var(--sp-ledger-inset)] py-3 border-b border-line bg-card">
      <h2 className="text-note text-dim font-semibold mb-2">
        Threat intel — full detail
      </h2>
      {dossier.state === 'loading'
        ? <Skeleton h={140} />
        : <DossierPanel data={dossier.body ?? { unavailable: dossier.reason || 'unreadable response' }} />}
      {keptDossier && (
        <KeptResult kept={keptDossier}><DossierPanel data={keptDossier.data} /></KeptResult>
      )}
    </div>
    </>
  )
}

// ---------------------------------------------------------------------------
// the jack: colour AND fill shape, so it survives greyscale
// ---------------------------------------------------------------------------

const JACK = {
  ok: { border: 'var(--color-ok)', fill: 'var(--color-ok)', label: 'Loaded' },
  none: { border: 'var(--color-dim)', fill: 'transparent', label: 'None' },
  loading: { border: 'var(--color-muted)', fill: 'transparent', label: 'Loading' },
  unsupported: { border: 'var(--color-warn)', fill: 'var(--color-warn)', label: 'Unavailable' },
  error: { border: 'var(--color-warn)', fill: 'var(--color-warn)', label: 'Unavailable' },
  noquery: { border: 'var(--color-dim)', fill: 'transparent', label: 'No query' },
  // Deliberately the dim hollow ring, NOT the barred warn ring: the mockup
  // reserves barred+warn for "unavailable", and this state is the opposite of
  // an alarm. It shares its shape with `none` and `noquery` — the two other
  // outcomes that are calm and complete — and the state word tells the three
  // apart, exactly as the mockup already tells "None" from "No query".
  // Spelled out for a screen reader, since "N/A" is read as two letters.
  na: { border: 'var(--color-dim)', fill: 'transparent', label: 'N/A', aria: 'Not applicable' },
  // Read, but nobody graded it: hollow and grey, never the green of a clean check.
  unassessed: { border: 'var(--color-dim)', fill: 'transparent', label: 'Not assessed' },
}

function Jack({ state }) {
  const j = JACK[state] ?? JACK.error
  const barred = state === 'unsupported' || state === 'error'
  return (
    <span
      role="img"
      aria-label={j.aria ?? j.label}
      className={'relative block w-[11px] h-[11px] rounded-full border-[1.5px] ' + (state === 'loading' ? 'motion-safe:animate-pulse' : '')}
      style={{ borderColor: j.border }}
    >
      <span
        aria-hidden="true"
        className={'absolute ' + (barred ? 'inset-y-1 inset-x-0' : 'inset-0 rounded-full')}
        style={{ background: j.fill }}
      />
    </span>
  )
}

// `ledger-cell` is a MARKER, not a style. Tailwind emits nothing for it and it
// changes no pixel; it exists so tests/dossier-page.spec.ts can select every
// cell that is supposed to sit on the shared inset, including the eleven that
// reach it through this constant. Selecting them by a styling class instead
// (`div.h-6`, say) couples the guard to how the ledger happens to look this
// week, and selecting them by their words couples it to the copy.
const CELL =
  'ledger-cell col-start-2 @ledger:col-start-auto px-2 py-2 border-b border-line min-w-0 ' +
  '@ledger:py-0 @ledger:px-[var(--sp-ledger-inset)] @ledger:min-h-[34px] @ledger:border-b-0 @ledger:border-r @ledger:border-line ' +
  'flex items-center'

function FieldCell({ k, v, title }) {
  return (
    <div className={CELL + ' gap-2 overflow-hidden'}>
      <span className="text-note text-dim font-medium whitespace-nowrap">{k}</span>
      <span className="font-mono text-copy text-field-txt truncate" title={title || undefined}>
        {v ?? <span className="text-dim">{DASH}</span>}
      </span>
    </div>
  )
}

function SkeletonCell({ w }) {
  return (
    <div className={CELL}>
      <span className="block h-[9px] bg-fill-quiet" style={{ width: w }} />
    </div>
  )
}

// The left-hand three lanes: jack, source name, state word. Shared by every row
// shape below so the three can never drift apart between states.
function MessageCell({ tone = 'warn', children }) {
  return (
    <div
      className={
        CELL +
        ' text-copy ' +
        (tone === 'warn' ? 'text-[var(--pill-warn-fg)]' : 'text-muted')
      }
    >
      {children}
    </div>
  )
}

// The mockup's `why` block: the wrong reading, then the right one. It exists
// only for the two unknown states, and it is the reason this page cannot be
// misread as a clean bill of health for a source that was never reached.
function Why({ src, q, state, reason, denied, onRetry }) {
  const subject = q || 'this query'
  return (
    <div className="sr-why grid grid-cols-[30px_1fr] border-b border-line bg-card" data-dossier-why={src.key}>
      <div className="border-r border-line" />
      <div className="px-3 pt-2 pb-3" style={{ background: 'var(--pill-warn-bg)' }}>
        <div className="flex flex-col min-[561px]:flex-row gap-2 items-baseline text-note leading-[1.5] mb-1 text-dim">
          <span className="text-note font-bold w-auto min-[561px]:w-[118px] shrink-0">Not this</span>
          <span>
            Nothing found — we asked a source and it told us {subject} has none.
          </span>
        </div>
        <div className="flex flex-col min-[561px]:flex-row gap-2 items-baseline text-note leading-[1.5] text-field-txt">
          <span className="text-note font-bold w-auto min-[561px]:w-[118px] shrink-0 text-[var(--pill-warn-fg)]">This</span>
          <span>
            {state === 'unsupported'
              ? 'We could not ask. The question never reached a source, so for '
              : 'The source did not answer. Nothing was read, so for '}
            <span className="font-mono">{subject}</span>, {src.unknownText} is <b>unknown</b>, not clean.
            {reason ? <> Reported reason: <span className="font-mono text-note">{reason}</span></> : null}
          </span>
        </div>
        {denied && <p className="mt-1 text-note">This account may not read it. Check the key in Settings.</p>}
        {(src.tab || onRetry) && <div className="mt-2 flex gap-2">
          {onRetry && <button type="button" className="inline-flex items-center h-[23px] px-2 text-note border border-border bg-field text-field-txt hover:border-border-hover" onClick={onRetry}>Try again</button>}
          {src.tab && <a
            href={`#${src.tab}`}
            className="inline-flex items-center h-[23px] px-2 text-note no-underline border border-border bg-field text-field-txt hover:border-border-hover"
          >
            Open {src.tabLabel} tab
          </a>}
        </div>}
      </div>
    </div>
  )
}

const partId = (key) => `sr-${key}`

// A source behind its name, which says what it found or that it failed.
function FoldName({ id, name, res, open, onToggle }) {
  const { word, tone } = readingOf(id, res)
  return (
    <h3 className="sr-fold">
      <button type="button" aria-expanded={!!open} aria-controls={`${partId(id)}-body`} onClick={() => onToggle(id)}>
        {name} <span data-tone={tone}>{word}</span>
      </button>
    </h3>
  )
}

const MAX_ROWS = 6

function SourceSection({ src, q, run, onResult, onRetry, open, onToggle }) {
  const res = useSource(src, q, run)
  const { state, rows, reason } = res

  // Reported UP, never fetched twice: the ribbon needs this section's state,
  // and the threat panel below the ledger needs this section's body. `onResult`
  // is a useCallback in the page below precisely so this effect fires when the
  // result object actually changes and not on every render. (`res` is a new
  // object only when a fetch resolves — the loading and no-query values are
  // module constants.)
  useEffect(() => {
    onResult(src.key, res)
  }, [onResult, src.key, res])

  const shown = rows.slice(0, MAX_ROWS)
  // NOT `rows.length - shown.length`. That arithmetic is only right while the
  // server handed over everything it found, and search.go caps at its own
  // searchLimit and says so in the payload (#153). The rows in hand are not the
  // rows that matched, so the count of one is not the count of the other.
  const moreLine = dossierMoreLine(res.body, rows.length, shown.length)

  return (
    <div data-dossier-section={src.key} id={partId(src.key)} className="sr-part" tabIndex={-1}>
      <FoldName id={src.key} name={src.label} res={res} open={open} onToggle={onToggle} />
      <div id={`${partId(src.key)}-body`} className="sr-body" hidden={!open}>
      <div
        className="grid sr-row border-b border-line bg-card hover:bg-fill-row-hover"
        data-dossier-source={src.key}
        data-dossier-state={state}
      >

        {state === 'loading' && (
          <>
            <SkeletonCell w="172px" />
            <SkeletonCell w="92px" />
            <SkeletonCell w="78px" />
            <SkeletonCell w="104px" />
          </>
        )}

        {state === 'ok' && shown[0] && (
          <>
            <div className={CELL + ' font-mono text-copy font-semibold text-txt truncate'}>
              {shown[0].identity ?? DASH}
            </div>
            {shown[0].fields.map(([k, v, title]) => (
              <FieldCell key={k} k={k} v={v} title={title} />
            ))}
          </>
        )}

        {state === 'none' && <MessageCell tone="muted">{src.noneTextFor?.(res.body) ?? src.noneText}</MessageCell>}
        {state === 'na' && <MessageCell tone="muted">{src.naText}</MessageCell>}
        {state === 'noquery' && <MessageCell tone="muted">No query yet.</MessageCell>}
        {state === 'unsupported' && <MessageCell>{src.unsupportedText ?? <>This account&rsquo;s API can&rsquo;t be asked for this.</>}</MessageCell>}
        {state === 'error' && <MessageCell>This source could not be read.</MessageCell>}
      </div>

      {state === 'ok' &&
        shown.slice(1).map((r) => (
          <div key={r.id} className="grid sr-row border-b border-line bg-card hover:bg-fill-row-hover" data-dossier-extra={src.key}>
            <div className={CELL + ' font-mono text-copy font-semibold text-txt truncate'}>{r.identity ?? DASH}</div>
            {r.fields.map(([k, v, title]) => (
              <FieldCell key={k} k={k} v={v} title={title} />
            ))}
          </div>
        ))}

      {state === 'ok' && moreLine && (
        <div className="grid sr-row border-b border-line bg-card">
          <div className={CELL + ' text-note text-muted'}>
            {moreLine}
          </div>
        </div>
      )}

      {(state === 'unsupported' || state === 'error') && <Why src={src} q={q} state={state} reason={reason} denied={refused(res)} onRetry={state === 'error' && !refused(res) ? () => onRetry(src.key) : undefined} />}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Recent readings: every source's answer in a few words, beside what was found.
// Pressing one goes to that source below
// ---------------------------------------------------------------------------

// A section that has not reported yet is LOADING, not unavailable. `results` is
// {} until each section's onResult effect runs, which is after the first paint,
// so `results[key]?.state` is undefined on that frame — and Jack's own fallback
// for an unrecognised state is `error`, which is right for a state we cannot
// judge and wrong for one that simply has not arrived. Left undefaulted the
// ribbon opened with five warn rings labelled "Unavailable" beside five blank
// state words: one frame to an eye, the whole story to a screen reader.
// dotOf (searchReadings.js) keeps that default.

function Ribbon({ results, onOpen }) {
  return (
    <ul className="sr-readings">
      {SOURCES.map((s) => {
        const { word, tone } = readingOf(s.key, results[s.key])
        return (
          <li key={s.key} data-dossier-ribbon={s.key}>
            <button type="button" onClick={() => onOpen(s.key)}>
              <Jack state={dotOf(s.key, results[s.key])} />
              <span>{s.label}</span>
              <strong data-tone={tone}>{word}</strong>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

// ---------------------------------------------------------------------------
// what the page says out loud
// ---------------------------------------------------------------------------
//
// Nothing on this page was announced. The five state words are real text, so a
// screen-reader user could go and read them — but nothing said that anything had
// CHANGED, so there was no reason to go and look, and pressing Enter in the
// query box produced silence.
//
// The pacing is the whole difficulty, and it is set by measurement, not taste.
// Four of the five sections settle within milliseconds of each other (three fast
// fetches plus the ungated "Recent changes" row, which never waits on a network
// at all) while /api/dossier has been measured at 30.3s cold. One announcement
// per section would therefore be a four-message burst, each overwriting the
// previous before a screen reader could finish speaking it, followed half a
// minute later by a fifth. So:
//
//   COLLECT  everything that settles inside this window becomes ONE sentence.
//   HOLD     a message is never replaced sooner than this after it appeared,
//            so a straggler cannot cut short the batch before it.
//
// Both are floors, not schedules: the queue drains as fast as the hold allows,
// and a section that settles alone is announced on its own.
const ANNOUNCE_COLLECT_MS = 400
const ANNOUNCE_HOLD_MS = 1600

function useAnnouncer(q, run, results) {
  const [message, setMessage] = useState('')
  // Bumped by a flush so this effect re-runs and drains whatever settled while
  // the previous message was holding.
  const [flushes, setFlushes] = useState(0)
  const announced = useRef(new Set()) // settled AND already spoken
  const pending = useRef(new Set()) // settled, waiting for the next flush
  const holdUntil = useRef(0)
  const lastQ = useRef(null)

  useEffect(() => {
    // A new query resets everything and says so. This branch returns without
    // reading `results`, which still describes the PREVIOUS query at this point
    // — the sections have not re-reported yet, and treating their old resolved
    // states as this query's answers would announce results nothing has fetched.
    if (lastQ.current !== `${run}:${q}`) {
      lastQ.current = `${run}:${q}`
      announced.current = new Set()
      pending.current = new Set()
      holdUntil.current = Date.now() + ANNOUNCE_HOLD_MS
      setMessage(q ? `Searching everything for ${q}.` : '')
      return undefined
    }

    for (const src of SOURCES) {
      const state = results[src.key]?.state
      // Asked again on its own: its next answer is news.
      if (state === 'loading') announced.current.delete(src.key)
      if (!state || state === 'loading' || announced.current.has(src.key)) continue
      announced.current.add(src.key)
      pending.current.add(src.key)
    }
    if (!pending.current.size) return undefined

    const wait = Math.max(ANNOUNCE_COLLECT_MS, holdUntil.current - Date.now())
    const t = setTimeout(() => {
      // Built in ledger order at flush time, so the sentence reads down the page
      // in the order the rows are printed rather than in the order they landed.
      const batch = SOURCES.filter((s) => pending.current.has(s.key)).map((s) => ({
        label: s.label,
        state: results[s.key]?.state,
      }))
      pending.current = new Set()
      holdUntil.current = Date.now() + ANNOUNCE_HOLD_MS
      setMessage(announceResolved(batch, SOURCES.length - announced.current.size))
      setFlushes((n) => n + 1)
    }, wait)
    // Cleared and rescheduled whenever another section lands inside the collect
    // window — that is what merges the burst into one sentence.
    return () => clearTimeout(t)
  }, [q, run, results, flushes])

  return message
}

// ---------------------------------------------------------------------------
// the page
// ---------------------------------------------------------------------------

// One page per item. A network, IP space, DNS zone or site gets its own
// details page (ItemPage); an address, a host name, and every old #dossier?q=
// link that is not a network keep the search ledger below.
export default function DossierPage() {
  const params = useHashParams()
  const item = parseItem(params)
  if (item.kind !== 'address') {
    return (
      <>
        <ItemPage key={`${item.kind}|${item.q}|${item.space}|${item.view}|${item.id}|${item.ip}|${item.pick}|${item.at}`} {...item} />
        {item.kind === 'network' && isCIDR(item.q) && (
          <a href={itemHref({ kind: 'address', value: item.q })} className="inline-block px-6 pb-5 text-copy text-link underline underline-offset-2">
            Look for {item.q} in threat records
          </a>
        )}
      </>
    )
  }
  return <SearchPage params={params} />
}

// What you can do next with the thing searched for: the same actions an item
// page offers. Return is inside the ••• menu after Copy, one entry for
// each IP space that holds it (UX round 5, A 1); `onPick` opens its step.
// `names` is the account's IP spaces, the one read the IP space lines use too.
function SearchActions({ q, ipam, names, onPick }) {
  useGroups()
  const remove = deleteHref({ kind: 'address', q })
  const [copied, setCopied] = useState(false)
  const copy = itemActions({ kind: 'address', q }).find((a) => a.key === 'copy')
  if (!copy) return null
  const entries = remove ? addressEntries(q, ipam?.body?.rows, names?.data?.spaces, names?.loading) : []
  // Until IPAM answers, or when it holds no address object, the menu says why it has nothing to return.
  const why = !remove || entries.length ? '' : !ipam || ipam.state === 'loading' ? 'Checking which IP spaces hold it'
    : ipam.state === 'ok' || ipam.state === 'none' ? `No IP space holds ${q} as an IPAM address` : 'IPAM could not be read, so this address cannot be returned here'
  const items = entries.length ? entries.map((e) => ({ key: e.key, label: e.menu, disabled: !!e.off, note: e.off, onClick: () => onPick(e) }))
    : [{ key: 'delete', label: `Return ${q}…`, disabled: true, note: why }]
  return (
    <div data-item-actions className="flex items-center gap-4">
      <button
        type="button"
        className="text-copy text-link underline underline-offset-2"
        onClick={() => navigator.clipboard?.writeText(copy.copy).then(() => setCopied(true), () => setCopied(false))}
      >
        {copied ? 'Copied' : copy.label}
      </button>
      {remove && <RowMenu label={`Actions for ${q}`} className="sr-more-btn" items={items} />}
    </div>
  )
}

// The step Return in the ••• menu opens, under the search box, and what it
// left. `onDeleted` reads IPAM again, so the address leaves the page.
function SearchDelete({ entry, onClose, onDeleted }) {
  const ro = useReadOnly()
  const [done, setDone] = useState(false)
  if (done) return <p role="status" className="sr-delete text-copy" data-item-deleted="">{entry.done}</p>
  return (
    <div className="sr-delete" data-item-delete="">
      <DeleteCheck key={entry.id} auto kind={entry.kind} id={entry.id} what={entry.ask.lead} entry={entry} ro={ro.off}
        onCancel={onClose} onDone={(r) => { if (ownDelete(r, entry.id)) { setDone(true); onDeleted() } }} />
    </div>
  )
}

// What was searched for, as the tag over its name. A website has its own card.
function tagOf(q, address) {
  if (address) return 'IP address'
  return /^([\da-f]{2}[:-]){5}[\da-f]{2}$/i.test(q) ? 'Hardware address' : 'Name'
}

function SearchPage({ params }) {
  const typed = (params.q || '').trim()
  // A full address is asked about in one spelling, however it was typed.
  const address = searchAddress(typed)
  const q = address || typed
  const [draft, setDraft] = useState(typed)
  const kind = classifyIndicator(q)
  // Opened from a blocked request on Security: when, and by which policy (UX round 5).
  // It is true of the account it was read on only, and any new search drops it:
  // another name by its own hash, the same name through dropPrior.
  const here = useReadOnly().id
  const [dropped, setDropped] = useState(null)
  const prior = params.blocked !== dropped && Number.isFinite(Date.parse(params.blocked)) && !!here && params.account === here
    ? { at: params.blocked, policy: (params.policy || '').trim() } : null
  function dropPrior() {
    if (!params.blocked) return
    setDropped(params.blocked)
    // Out of the address too, so a reload does not bring it back.
    window.history.replaceState(window.history.state, '', `#dossier?q=${encodeURIComponent(typed)}`)
  }
  // Another account is in use: the line goes for good, so switching back does not bring it back.
  useEffect(() => { if (here && params.account !== here) dropPrior() }, [here]) // eslint-disable-line react-hooks/exhaustive-deps
  // Return picked in the ••• menu: its step shows until it is closed, the search changes or another account is in use.
  const [del, setDel] = useState(null)

  // The hash is the source of truth: arriving from the palette, from the AI
  // tab, or from a pasted URL all have to fill the box the same way.
  useEffect(() => {
    setDraft(typed)
  }, [typed])

  const submit = () => {
    const v = draft.trim()
    // The address is already this search, so it would not ask again by itself.
    if (v && v === typed) { dropPrior(); again(); return }
    window.location.hash = v ? `dossier?q=${encodeURIComponent(v)}` : 'dossier'
  }

  // Six states, lifted only so the readings beside the answer can show what the
  // sources below show. Each source still owns its own fetch; this is a mirror,
  // not a coordinator, and nothing waits on it.
  const [results, setResults] = useState({})
  // useCallback with an empty dep list: `setStates` is stable, so this identity
  // never changes, so the effect in each section fires on a real state change
  // rather than on every render of this page (which would be an endless loop —
  // report -> setResults -> re-render -> new report identity -> report).
  const report = useCallback(
    (key, res) => setResults((s) => (s[key] === res ? s : { ...s, [key]: res })),
    [],
  )
  // Right after the query changes these are still the query before's.
  const mine = Object.fromEntries(Object.entries(results).filter(([, r]) => r.q === undefined || r.q === q))
  // The account's IP spaces, read once when IPAM holds the address: the Return
  // entries and the IP space lines both name the spaces from it.
  const holds = address ? addressEntries(address, mine.ipam?.body?.rows, null).length > 0 : false
  const spaceNames = useApi(holds ? '/api/ipam/spaces' : null)

  // Ask the same search again. Never while its lookup is still running.
  const [run, setRun] = useState(0)
  const again = () => { if (results.entities?.state !== 'loading') setRun((n) => n + 1) }
  // Or only the one source that failed.
  const [tries, setTries] = useState({})
  const retry = useCallback((key) => setTries((t) => ({ ...t, [key]: (t[key] ?? 0) + 1 })), [])
  // Another Infoblox account: nothing read from the one before may stay.
  const [account, setAccount] = useState(0)

  const [kept, setKept] = useState(false)
  const announcement = useAnnouncer(q, `${run}|${account}`, results)

  // Who the address's history says had it. Kept with what it was read for.
  const historyFor = `${account}|${address}`
  const [history, setHistory] = useState(null)
  const onHistory = useCallback((read) => setHistory({ for: historyFor, ...read }), [historyFor])
  const past = history?.for === historyFor ? history : null

  // The subnet an IPv4 address sits in. A free address has no IPAM record, so
  // without this the page said "none" and never named where the address lives.
  const subnetApi = useApi(kind?.kind === 'ipv4' ? `/api/search/subnet?q=${encodeURIComponent(q)}` : null)
  const placing = kind?.kind === 'ipv4' && (subnetApi.loading || (!subnetApi.data && !subnetApi.error))
  const subnets = subnetApi.data?.availability === 'ok' ? subnetApi.data.rows : null
  const subnet = {
    state: kind?.kind !== 'ipv4' ? 'v6' : placing ? 'reading' : ['ok', 'empty'].includes(subnetApi.data?.availability) ? 'ok'
      : isNoPermission(subnetApi.error) || refused({ body: subnetApi.data, reason: subnetApi.data?.reason }) ? 'refused' : 'failed',
    truncated: cutShort(subnetApi.data),
    rows: subnets,
    retry: () => subnetApi.refetch(),
  }
  useEffect(() => {
    // A return on its way, or how it ended, is read first.
    const closeDelete = () => setDel(null)
    const changed = () => {
      whenFree(closeDelete)
      // The page's own sources ask again on this. Its shared reads (the subnet,
      // the history and the open device) are asked by the shared refresh.
      setAccount((n) => n + 1)
      // Sources that are never asked (no q) have nothing of the old account.
      setResults((s) => Object.fromEntries(Object.entries(s).filter(([, r]) => r.q === undefined)))
    }
    window.addEventListener('bx:tenant-changed', changed)
    return () => { window.removeEventListener('bx:tenant-changed', changed); dropWaiting(closeDelete) }
  }, [])
  const summary = dossierSummary(
    q,
    { assets: mine.assets?.state, dns: mine.dns?.state, ipam: mine.ipam?.state },
    placing ? undefined : subnets,
    mine.threat?.state === 'ok' && dossierHasVerdict(mine.threat.body) ? dossierVerdict(mine.threat.body.summary) : undefined,
    address ? seenOn(past) : null,
  )
  const checked = checkedLine(SOURCES.map((s) => mine[s.key]))
  const inside = isWebsite(q) && internalName(q, mine.dns?.state === 'ok' ? rowsOf(mine.dns.body) : [])
  // Where Block this website goes. It leads only once DNS has answered and the
  // name is not inside the network; a DNS read that failed leaves it second.
  // Until that is known it is not shown. After another account is switched to,
  // it is not known again: the card keeps its place, so an open check is not
  // thrown away, but Block does not lead until DNS has answered for that account.
  const settled = inside || ['ok', 'none', 'error', 'unsupported', 'na'].includes(mine.dns?.state)
  const decided = !isWebsite(q) ? null : !settled ? undefined : !inside && ['ok', 'none'].includes(mine.dns?.state) ? 'main' : 'minor'
  const [placed, setPlaced] = useState({ q: null, at: null, account: 0 })
  if (decided !== undefined && (placed.q !== q || placed.at !== decided || placed.account !== account)) setPlaced({ q, at: decided, account })
  const blockAt = placed.q === q ? placed.at : null
  const publicSite = blockAt === 'main' && placed.account === account
  const blockOff = kept ? 'Off while an earlier result is shown. Look it up again first.' : ''

  // Which sources are open. A reading opens its own and goes to it.
  const [open, setOpen] = useState({})
  const toggle = useCallback((key) => setOpen((o) => ({ ...o, [key]: !o[key] })), [])
  const goTo = (key) => {
    flushSync(() => setOpen((o) => ({ ...o, [key]: true })))
    const part = document.getElementById(partId(key))
    part?.scrollIntoView({ block: 'start' })
    part?.focus({ preventScroll: true })
  }

  return (
    <div className="sr w-full px-6 py-5">
      <PageTitle>Search result<span className="sr-only"> — everything about {q || 'one thing'}</span></PageTitle>

      {/* The one thing on this page that is for listening rather than reading.
          It is in the tree from the first render — an aria-live region added at
          the same moment as its first message is announced by nothing. */}
      <div data-dossier-live role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </div>

      <div className="sr-find">
        <label className="sr-box">
          <span className="sr-only">Search everything</span>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M7 12.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11Zm4-1.5 3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
          <input {...MACHINE_TEXT}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submit()
            }}
          />
        </label>
        <Button label="Search again" onClick={submit} />
        <span className="sr-kind">
          Recognised as <b>{kind ? kind.label : q ? 'Free text' : DASH}</b>
          {address && address !== typed && <> · searched as {address}</>}
        </span>
        {q && <SearchActions key={q} q={q} ipam={mine.ipam} names={holds ? spaceNames : null} onPick={(entry) => setDel({ q, entry })} />}
      </div>
      {del?.q === q && <SearchDelete key={del.entry.id} entry={del.entry} onClose={() => setDel(null)} onDeleted={() => retry('ipam')} />}

      {q && (
        <div className="sr-top">
          <div className="sr-main">
            {/* A name inside the network leads with its DNS answer; blocking it
                as a website is offered below, not as the main button. */}
            {blockAt === 'main' && <WebsiteCheck q={q} off={blockOff} minor={!publicSite} prior={prior} />}
            {!publicSite && <><span className="site-tag">{inside ? 'Internal name' : tagOf(q, address)}</span><h2>{q}</h2></>}
            {summary && !placing && (
              <p data-dossier-summary className="sr-answer">
                {summary}
              </p>
            )}
            {/* The line keeps its place while sources are still read, so what is
                under it does not jump as the last one answers (UX round 4). */}
            {checked ? (
              <p className="sr-checked" data-checked="">
                {checked.at ? `Checked ${formatTime(checked.at)}` : 'Nothing could be read'}
                {checked.at && checked.missing > 0 && <span data-tone="warn"> · {countOf(checked.missing, 'source')} could not be read</span>}
                {checked.at && ` · Times on this page are in ${zoneName()}.`}
              </p>
            ) : <p className="sr-checked" data-checked="pending">Checking…</p>}
            {blockAt === 'minor' && <WebsiteCheck q={q} off={blockOff} minor prior={prior} />}
            {address && <AddressSpaces key={historyFor} ipam={mine.ipam} subnet={subnet} names={holds ? spaceNames : null} />}
          </div>
          <div className="sr-side">
            <h2>Recent readings</h2>
            <Ribbon results={mine} onOpen={goTo} />
            <p className="sr-note">Each source is asked on its own, so a slow one holds nothing else up.</p>
          </div>
        </div>
      )}

      {address && <AddressResult key={address} ip={address} account={account} history={past} devices={mine.assets ?? WAITING} onRetryDevices={() => retry('assets')} onHistory={onHistory} run={run} />}

      {!q && (
        <Empty>Type an IP or a hostname above and press Enter to search everything.</Empty>
      )}

      <div className="sr-sources" hidden={!q}>
      {q && <h2>Where this came from</h2>}

      <div className="@container">
      {SOURCES.map((src) => (
        <SourceSection key={src.key} src={src} q={q} run={`${run}|${account}|${tries[src.key] ?? 0}`} onResult={report} onRetry={retry} open={open[src.key]} onToggle={toggle} />
      ))}
      </div>

      {/* Threat intel is the one source with more than three fields worth
          reading, so its ledger row is the summary and this is the detail. It
          sits BELOW the whole ledger rather than inside it: a 300px panel
          between rows 4 and 5 breaks the single vertical scan of five jacks
          that is the point of the ledger. */}
      {q && (
        <div className="sr-part" id={partId('lookup')}>
          <FoldName id="lookup" name="Threat matches and full report" res={mine.entities} open={open.lookup} onToggle={toggle} />
          <div id={`${partId('lookup')}-body`} className="sr-body" hidden={!open.lookup}>
            {address && <p className="sr-more">This is about the address itself. It does not say which device had it at the time: compare the dates with Who has had {address}.</p>}
            <ThreatLookup key={account} q={q} run={run} threat={results.threat} onResult={report} onAgain={again} onKept={setKept} />
          </div>
        </div>
      )}
      </div>
    </div>
  )
}
