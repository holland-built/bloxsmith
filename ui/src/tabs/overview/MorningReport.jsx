import ItemLink from '../../components/ItemLink.jsx'
import { itemCell } from '../../components/itemCell.jsx'
import { useMemo, useState } from 'react'
import { useChartTheme, Card, CardGrid, Empty, FeedUnavailable, Skeleton, utilStatus } from '../../components/ui.jsx'
import { DataTable } from '../../components/DataTable.jsx'
import { dataVia } from '../../lib/via.js'
import { sliceState } from '../../lib/data.js'
import { sampleCountLabel, sampleScopeNote, sampleSince } from '../../lib/sampleCount.js'
import { cmpMaybe, DASH, freeOf, num } from '../../lib/measured.js'
import { UTIL_CRIT, utilBand } from '../../lib/utilBands.js'
import { hostStatusWord, issueWord } from '../../lib/plainWords.js'
import Tip from '../../components/Tip.jsx'
import { downHref, statusBucket } from '../../lib/statusBucket.js'
import { PROBLEM_SEV, SEV_WORD } from '../../lib/severity.js'
import '../Daily.css'
import { whereOf } from './model.js'
import { useLastGood } from './useLastGood.js'
import { zonesWithIssues } from '../../lib/inboxRows.js'
import { useAccountFeed } from '../../lib/useKept.js'
import { morningAnswer, morningBoard, morningCounts } from '../daily/morning.js'
import { Answer, PaperCopy, ShareButtons } from '../daily/Morning.jsx'
import { useNewSince } from '../daily/useNewSince.js'
import { formatWhen, pastSeconds } from '../../lib/dates.js'
import { useTick } from './useTick.js'
import { offlineTime } from '../../lib/serverRows.js'
import UpdatedPill from '../UpdatedPill.jsx'
// Panels without a box (.ov-flat).
import '../Overview.css'

// Per-slice status for a RAW useApi('/api/data') read.
//
// This tab reads the route directly, so it does not get the honesty rule that
// ui/src/lib/data.js applies for useData() tabs. Without it, a request that
// fails outright (a 500, or the cold-request abort) leaves data.data null =>
// _meta {} => the slice status undefined => every `=== 'error'` branch below
// falls through to <Empty/> — "all hosts online", "no DNS zone issues" — for a
// read that never happened. Same rule as lib/data.js: requested but missing =>
// 'error', whether the whole request died or the payload came back without the
// slice.
//
// The vocabulary stays exactly ok / empty / error. A first read still in flight
// is not a verdict at all — it returns undefined so the panel keeps its
// skeleton rather than accusing the feed.
function feedStatus(api, name) {
  if (api.loading && !api.data) return undefined
  if (!api.data) return 'error'
  return sliceState(api.data, name).status
}

// ---------- main ----------

// What was found, then flat panels. Each number is shown once; what is behind it
// is in a tip that opens on hover, keyboard focus or a click, never a sentence
// under every number.

// The two feeds come from Overview, which this review sits inside, so they are
// read once and a refresh that fails there marks the rows here as old.
export default function MorningReport({ onOpenSettings, data: dataFeed, sec: secFeed, list }) {
  useTick() // how long things have lasted moves on
  // Nothing from the account before is shown, counted, copied or kept.
  const data = useAccountFeed(dataFeed)
  const sec = useAccountFeed(secFeed)

  const subnets = data.data?.subnets ?? []
  const hosts = data.data?.hosts ?? []
  const zones = data.data?.zones ?? []
  const totals = data.data?._totals
  // Each panel reads a DIFFERENT slice, so the status is per-slice — but a
  // failure of the whole request is a failure of all three.
  const meta = {
    subnets: feedStatus(data, 'subnets'),
    hosts: feedStatus(data, 'hosts'),
    zones: feedStatus(data, 'zones'),
  }
  // When this page last received /api/data, not the time on the clock: a
  // stalled poll must not keep claiming the figures are fresh.
  // The whole refresh failed and useApi is still holding the previous read.
  // Not the same as a slice reporting 'error': the backend can send current
  // rows for a slice it only read in part, and those are not old.
  const stale = !!data.error && !!data.data

  // Overview's own rules, over the two reads this page makes.
  const events = useLastGood(sec)
  // When the inventory was read, from the feed itself. Overview reads it, and
  // this review can be opened long after: the time it opened is not the time
  // of the reading, and across midnight it is not even the same day.
  const fetchedAt = useMemo(() => (data.data ? data.readAtRef.current ?? new Date() : null), [data.data]) // eslint-disable-line react-hooks/exhaustive-deps
  const board = morningBoard({ data, sec, events, fetchedAt })
  const counts = morningCounts(board)
  const answer = morningAnswer(board, list)
  const since = useNewSince(board)
  const ready = !data.loading && !sec.loading
  const none = { hosts: noHostsWords(hosts, totals, meta.hosts), zones: noZonesWords(zones, board.inventory.zonesCut, meta.zones) }
  // The browser's own Print works before the page is ready, when every count is still an empty list.
  const sections = () => (!ready ? STILL_CHECKING : reviewSections({ none, zonesCut: board.inventory.zonesCut, answer, since, counts, meta, totals, sec, subnets, hosts, zones, stale, at: fetchedAt }))

  return (
    <div className="ov-flat w-full pb-5" data-tip-align="start">
      <div className="page-end"><UpdatedPill api={data} /><ShareButtons ready={ready} sections={sections} /></div>
      <Answer answer={answer} since={since} onOpenSettings={onOpenSettings} />
      {/* The panelIds sit on the call sites, not only on the Card each wrapper
          returns: CardGrid reads panelId off its OWN direct children to apply a
          saved order, and a wrapper that keeps the id inside is invisible to
          that read. Each wrapper forwards it to its Card unchanged. */}
      <CardGrid>
        <IssueKpis panelId="daily-open-issues" via={dataVia(data.via, 'subnets', 'hosts', 'zones')} subnets={subnets} hosts={hosts} zones={zones} totals={totals} meta={meta} counts={counts} zonesCut={board.inventory.zonesCut} stale={stale} loading={data.loading} />
        <SecurityToday panelId="daily-security-today" sec={sec} />
        <TopCapacityRisks panelId="daily-top-capacity-risks" via={dataVia(data.via, 'subnets')} subnets={subnets} loading={data.loading} subnetsStatus={meta.subnets} stale={stale}
          cut={meta.subnets !== 'ok' || totals?.degraded === true || !(subnets.length >= totals?.subnets)} />
        <HostsAttention panelId="daily-hosts-attention" via={dataVia(data.via, 'hosts')} hosts={hosts} loading={data.loading} hostsStatus={meta.hosts} none={none.hosts} stale={stale} />
        <DnsZoneIssues panelId="daily-dns-zone-issues" via={dataVia(data.via, 'zones')} zones={zones} loading={data.loading} zonesStatus={meta.zones} none={none.zones} stale={stale} />
      </CardGrid>
      <PaperCopy sections={sections} />
    </div>
  )
}

// ---------- the whole review in lines, for Copy and Print ----------

const NOT_READ = 'Could not be read'
const OLD_READ = 'From an earlier read: the last refresh failed'
const STILL_CHECKING = [{ title: 'Morning review', lines: ['Still checking. Print again when the page has loaded.'] }]

// An empty list speaks only for what was loaded.
function noHostsWords(hosts, totals, status) {
  const total = typeof totals?.hosts === 'number' ? totals.hosts : null
  if (!hosts.length) return total ? `None of the ${total.toLocaleString()} hosts were loaded` : 'No hosts found'
  if (status !== 'error' && total !== null && hosts.length >= total) return 'All hosts online'
  return `None offline among the ${hosts.length.toLocaleString()} loaded${total !== null && total > hosts.length ? ` of ${total.toLocaleString()}` : ''}`
}
function noZonesWords(zones, cut, status) {
  if (!zones.length) return 'No DNS zones found'
  if (cut) return `None with issues among the first ${cut.toLocaleString()} zones`
  return status === 'error' ? `None with issues among the ${zones.length.toLocaleString()} loaded` : 'No DNS zone issues'
}

function reviewSections({ none, zonesCut, answer, since, counts, meta, totals, sec, subnets, hosts, zones, stale, at }) {
  const all = (status, rows, words, line) => [
    ...(status === 'error' ? [rows.length ? 'Partly read' : NOT_READ] : stale ? [OLD_READ] : []),
    ...(rows.length ? rows.map(line) : status === 'error' ? [] : [words]),
  ]
  const of = (n) => (typeof n === 'number' ? ` of ${n.toLocaleString()}` : '')
  const count = (status, n, total, unit) => (status === 'error' || n === null ? NOT_READ.toLowerCase() : `${n.toLocaleString()}${of(total)} ${unit}`)
  const note = counts.subnets.note ? `, ${counts.subnets.note}` : ''
  return [
    { title: 'Morning review', lines: [at ? `Inventory read ${formatWhen(at)}` : 'The inventory could not be read', answer.words, ...answer.problems.map((p) => (p.time ? `${p.title} (${p.time})` : p.title)), ...answer.notes, 'Services, incidents and licenses are checked on Overview.'] },
    ...(since ? [{ title: since.heading, lines: [since.compared, ...since.kinds.flatMap((k) => [`${k.label}: ${k.words}`, ...k.rows.map((r) => `New: ${r.name}`)])] }] : []),
    { title: 'Open issues', lines: [
      ...(stale ? [OLD_READ] : []),
      `Networks: ${count(meta.subnets, counts.subnets.n, totals?.subnets, `${UTIL_CRIT}% full or more`)}${note}`,
      `Hosts: ${count(meta.hosts, counts.hosts.n, counts.hosts.of, 'not online')}`,
      `DNS zones: ${count(meta.zones, zonesWithIssues(zones).length, zones.length, `with issues${zonesCut ? `, counted in the first ${zonesCut.toLocaleString()} only` : ''}`)}`,
    ] },
    { title: 'Security, last hour', lines: secDown(sec) ? [NOT_READ] : [...(secStale(sec) ? [OLD_READ] : []), ...secCounts(sec).map((c) => `${c.label[0].toUpperCase()}${c.label.slice(1)}: ${c.value.toLocaleString()}`), ...[sampleScopeNote(sec.data, 'events')].filter(Boolean)] },
    { title: 'Networks with the fewest free addresses', lines: all(meta.subnets, capacityRows(subnets).slice(0, 10), 'No networks to list', (s) => `${cidr(s)}${s.where ? ` (${s.where})` : ''}${s.site ? `, ${s.site}` : ''}: ${s.util === null ? 'fullness unknown' : `${s.util}% full`}, ${s.free === null ? 'free addresses unknown' : `${s.free.toLocaleString()} free`}`) },
    { title: 'Hosts needing attention', lines: all(meta.hosts, attentionRows(hosts), none.hosts, (h) => `${h.name || h.ip || DASH}: ${hostStatusWord(h.status) || h.status || 'state unknown'}${offlineLine(h)}`) },
    { title: 'DNS zone issues', lines: all(meta.zones, zonesWithIssues(zones), none.zones, (z) => `${z.fqdn}: ${z.issues.map(issueWord).join(', ')}`) },
  ]
}
const offlineLine = (h) => { const t = offlineTime(h); return t ? `, ${t.long}, ${t.small}` : '' }
const cidr = (s) => (s.addr && s.cidr != null && s.cidr !== '' ? `${s.addr}/${s.cidr}` : s.network)

// ---------- KPI cards ----------

const PARTLY = 'Partly checked'

function IssueKpis({ counts, subnets, hosts, zones, totals, meta = {}, zonesCut, stale, loading, panelId }) {
  const { COLORS } = useChartTheme()
  // `subnets` (data.subnets) is the union of the first-5,000 page and every
  // subnet with util >= 70, deduped. That union is COMPLETE for any threshold
  // >= 70 — a subnet in the red band is necessarily >= 70, so it cannot be
  // missing from the union. Counting rows here is therefore an exact
  // whole-network figure for this tile, not a coverage-set sample.
  //
  // It agrees with `_totals.subnetsCrit` (same threshold since 2026-10-04,
  // /29-/32 links included since 2026-11-10).
  //
  // The red band is inclusive at its lower edge (lib/utilBands.js), which
  // agrees with the drill-down this row links to: Network.jsx keeps
  // `u >= minUtil`, and `links=1` there keeps the /29-/32 links this counts.
  // Every subnet ≥90%, /29-/32 links included, so this is the same number
  // Network and Overview show (owner, 2026-11-10). How many of them are real
  // subnets, not links, is offered underneath.
  const critSubnets = subnets.filter((s) => utilBand(Number(s.util) || 0) === 'crit')
  const critReal = critSubnets.filter((s) => (Number(s.cidr) || 0) <= 28)
  // Offline or in error, the same rule as Overview's Hosts row, the list
  // both link to (downHref) and the Best practices check, so the four agree.
  // Pending, degraded and unknown hosts are not counted as down.
  const badHosts = hosts.filter((h) => statusBucket(h.status) === 'offline')
  const badZones = zonesWithIssues(zones)

  // The line under each number says what is behind it, from the same rows the
  // number counts.
  const byStatus = {}
  for (const h of badHosts) {
    const k = (h.status || 'unknown').toLowerCase()
    byStatus[k] = (byStatus[k] || 0) + 1
  }
  const issueTypes = {}
  for (const z of badZones) for (const t of z.issues) issueTypes[t] = (issueTypes[t] || 0) + 1
  const commonTypes = Object.entries(issueTypes).sort((a, b) => b[1] - a[1]).slice(0, 3)

  // Each KPI reads a DIFFERENT feed (subnets/hosts/zones) — one can be dead
  // while the other two are fine, so the gate is per-tile, not per-card.
  // `detail` is what is behind the number, from the same rows it counts; it
  // is the number's tip. `of` is what the number is out of.
  // A count that was not read in full is "unavailable", never 0 or the rows in
  // hand, and one over part of the list is not "None found".
  const unread = (status, n) => (n === null && status !== undefined ? 'error' : status)
  const cells = [
    {
      key: 'subnets', name: 'Networks', unit: `${UTIL_CRIT}% full or more`, value: counts.subnets.n, ok: counts.subnets.partial ? PARTLY : `None ≥${UTIL_CRIT}% full`, note: counts.subnets.note, sev: PROBLEM_SEV.subnetsFull, hash: `network?minUtil=${UTIL_CRIT}&links=1`, status: unread(meta.subnets, counts.subnets.n),
      of: typeof totals?.subnets === 'number' ? totals.subnets : null,
      detail: `${critReal.length.toLocaleString()} without tiny networks (8 addresses or fewer).`,
    },
    {
      key: 'hosts', name: 'Hosts', unit: 'not online', value: counts.hosts.n, ok: counts.hosts.word, sev: PROBLEM_SEV.hostsDown, hash: downHref(hosts).slice(1), status: unread(meta.hosts, counts.hosts.n),
      of: hosts.length,
      detail: `${hosts.length.toLocaleString()} hosts loaded.` +
        (badHosts.length ? ' ' + Object.entries(byStatus).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n.toLocaleString()} ${k}`).join(', ') + '.' : ''),
    },
    {
      key: 'zones', name: 'DNS zones', unit: 'with issues', value: badZones.length, ok: zonesCut ? PARTLY : undefined, note: zonesCut ? 'the first ones only' : '', sev: PROBLEM_SEV.zoneIssues, hash: 'dns?issues=1', status: meta.zones,
      of: zones.length,
      detail: commonTypes.length ? `Most common: ${commonTypes.map(([t, n]) => `${issueWord(t)} (${n.toLocaleString()})`).join(', ')}.` : '',
    },
  ]
  const tone = { crit: COLORS.crit, warn: COLORS.warn }
  // Every count failed: one message with its Try again, as the other panels
  // give, not three red words with none (screen audit A11). When only some
  // fail, each failed tile keeps its own word and the rest stay real.
  const allDead = cells.every((c) => c.status === 'error')

  return (
    <Card span={4} panelId={panelId} title="Open issues">
      {loading ? (
        <Skeleton h={110} />
      ) : allDead ? (
        <FeedUnavailable label="Couldn't load Inventory information" />
      ) : (
        <>
        {stale && <StaleNote what="numbers" />}
        <div className="dy-tiles-box">
        <div className="dy-tiles">
          {cells.map((c) => {
            const unavailable = c.status === 'error'
            const bad = !unavailable && c.value > 0
            const word = unavailable ? '' : bad ? SEV_WORD[c.sev] : c.ok ?? 'None found'
            // A click anywhere on the tile opens the list behind it, except on
            // the number, where a tap opens its tip. The name is the link a
            // keyboard or screen reader uses.
            return (
              <div
                key={c.key}
                data-daily-tile={c.key}
                className="dy-tile"
                onClick={(e) => { if (!e.target.closest('.dy-tipwrap, a')) location.hash = c.hash }}
              >
                <div className="dy-tile-top">
                  <a href={`#${c.hash}`} className="dy-name">{c.name}</a>
                  {word && <span className={`dy-verdict ${bad ? c.sev : 'ok'}`}>{word}</span>}
                </div>
                {unavailable ? (
                  <Tip tip="Infoblox did not answer for this item." prefix="dy" className="dy-num-word">
                    <span style={{ color: COLORS.crit }}>unavailable</span>
                  </Tip>
                ) : (
                  <Tip tip={c.detail || null} prefix="dy" className="dy-num">
                    <span style={{ color: bad ? tone[c.sev] : undefined }}>{c.value.toLocaleString()}</span> <small>{c.unit}</small>
                  </Tip>
                )}
                <span className="dy-muted dy-small">{!unavailable && typeof c.of === 'number' ? `of ${c.of.toLocaleString()}${c.note ? `, ${c.note}` : ''}` : '\u00a0'}</span>
              </div>
            )
          })}
        </div>
        </div>
        </>
      )}
    </Card>
  )
}

// ---------- security, last hour ----------

// A dead threat feed is not a quiet day. The fetch failing, or finishing with
// no body at all, is the same "we do not know" as an explicit
// availability:"error" — never four zeros and "0 events".
// An answer marked ok without its counts has not said there were none.
const noSecCounts = (sec) => !Number.isFinite(sec.data?.counts?.critical) || !Number.isFinite(sec.data?.counts?.high)
const secDown = (sec) => !sec.loading && (!sec.data || sec.data.availability === 'error' || noSecCounts(sec))
const secStale = (sec) => !!sec.error && !!sec.data

function secCounts(sec, COLORS = {}) {
  const counts = sec.data?.counts ?? {}
  // No `events` binding any more. This panel only ever read its LENGTH, to print
  // it as the hour's event count, and that is the number issue #157 was about:
  // the server's `returned` and `truncated` are what the heading is built from
  // now, so counting the rows here would just be the old answer arrived at a
  // second way.
  return [
    { label: 'critical', value: Number(counts.critical) || 0, color: COLORS.crit },
    // The high colour Security uses for the same events (GUI audit R2-A9).
    { label: 'high', value: Number(counts.high) || 0, color: COLORS.sevHigh },
    { label: 'medium', value: Number(counts.medium) || 0 },
    { label: 'low', value: Number(counts.low) || 0 },
    // Blocked is good news, so it stays plain: only what needs a look is
    // coloured, and a green 33 would outshine a red 1.
    { label: 'blocked', value: Number(sec.data?.blocked) || 0 },
    { label: 'logged', value: Number(sec.data?.logged) || 0 },
  ]
}

function SecurityToday({ sec, panelId }) {
  const { COLORS } = useChartTheme()
  const chips = secCounts(sec, COLORS)

  const secDead = !sec.loading && (!sec.data || sec.data.availability === 'error')
  const unread = secDead || secDown(sec)

  // The four chips are counted from the rows the server had in hand, and until
  // 2026-08-20 nothing said so: the feed is fetched with a row limit, and on a
  // busy hour "blocked 50" meant "all 50 rows I looked at were blocked", not
  // "50 threats blocked this hour". Measured live that day, the cap was being
  // hit. The heading now names the sample and this line names its scope.
  const scopeNote = sampleScopeNote(sec.data, 'events')
  // When the sample starts, so a figure that moves between loads reads as a
  // moving window rather than a change in the day.
  const since = scopeNote ? sampleSince(sec.data) : null

  // The count by the title is the sample it was counted from; its tip says
  // so, and when the sample started, instead of two lines under the figures.
  const scopeTip = [scopeNote, since && `The oldest is from ${since}.`].filter(Boolean).join(' ') || null
  // This panel lists no events, only totals. So the count by the title is the
  // server's `counted`, the events those totals cover, and there is no line
  // about rows "shown". A payload without `counted` cannot say what its totals
  // cover, so it gets no count rather than a wrong one (screen audit A5).
  const countLabel = !Number.isFinite(sec.data?.counted) ? null : sampleCountLabel(sec.data, 'events')

  return (
    <Card
      span={2}
      panelId={panelId}
      title="Security, last hour"
      // No count at all while it is unknown, rather than "— events".
      right={sec.loading || unread || !countLabel ? null : (
        <Tip tip={scopeTip} prefix="dy" className="text-note text-muted" data-tip-align="end">
          <span>{countLabel}</span>
        </Tip>
      )}
    >
      {sec.loading ? (
        <Skeleton h={160} />
      ) : unread ? (
        <FeedUnavailable reason={sec.data?.reason} label="Couldn't load Threat information" />
      ) : (
        <>
        {secStale(sec) && <StaleNote what="numbers" />}
        <dl className="dy-sec">
          {chips.map((c) => (
            <div key={c.label}>
              <dt className="capitalize">{c.label}</dt>
              <dd style={{ color: c.value > 0 ? c.color : undefined }}>{c.value.toLocaleString()}</dd>
            </div>
          ))}
        </dl>
        </>
      )}
    </Card>
  )
}

// ---------- networks with the fewest free addresses ----------
// Ranked by free addresses at first, not by how full: the title says so, so a
// 25% full /16 above a 79% full /24 is not read as a contradiction (UX round
// 4). Pressing Used % ranks by how full instead, and the title follows (round 5).

// A refresh that fails after a good one leaves the last rows in place (useApi
// keeps its data on error). Those rows are still worth seeing, but not as if
// they were current.
function StaleNote({ what = 'rows' }) {
  return <p className="text-note text-warn mb-2">The last refresh failed. These {what} are from the previous read.</p>
}

function capacityRows(subnets) {
  const rows = [...subnets]
    .filter((s) => (s.addr || s.cidr) && (Number(s.cidr) || 0) <= 28)
    .map((s) => ({
      ...s,
      network: s.addr || s.cidr,
      // null when the row reported no figure. `Number(x) || 0` used to turn
      // that into 0% used with 0 free, which is the TOP of a list ranked by
      // least free space, under a Healthy pill: the subnet nobody measured,
      // shown as the worst one and as fine at once.
      // A reported total of 0 is the same as no figure: an empty block (seen
      // live as IPv6 0 / 0 rows) has no room to run out of.
      util: (num(s.total) ?? 0) > 0 ? num(s.util) : null,
      free: (num(s.total) ?? 0) > 0 ? freeOf(s) : null,
    }))
    // Unmeasured last. A subnet with no figure is not the one with least room.
    .sort((a, b) => cmpMaybe(a.free, b.free, 'asc'))
  // Two with one address: the name given to each says which is which.
  const where = whereOf(rows.slice(0, 10))
  return rows.map((r) => ({ ...r, where: where(r) }))
}

// `cut`: the list is not shown to hold every network, so nothing here speaks for them all.
function TopCapacityRisks({ subnets, loading, subnetsStatus, stale, panelId, cut }) {
  const feedDead = subnetsStatus === 'error' && subnets.length === 0
  const [sort, setSort] = useState({ key: 'free', dir: 'asc' })
  // Unmeasured networks stay last in either direction.
  const rows = capacityRows(subnets).map((r) => ({ ...r, network: cidr(r) })).sort((a, b) => cmpMaybe(a[sort.key], b[sort.key], sort.dir)).slice(0, 10)
  const ranked = { 'free asc': ['Networks with the fewest free addresses', 'The 10 with the fewest free addresses.'], 'free desc': [cut ? 'Most free addresses, of the networks read' : 'Networks with the most free addresses', 'The 10 with the most free addresses.'],
    'util desc': ['Fullest networks', 'The 10 with the highest use.'], 'util asc': [cut ? 'Emptiest of the networks read' : 'Emptiest networks', 'The 10 with the lowest use.'] }[`${sort.key} ${sort.dir}`]

  const columns = [
    { key: 'network', label: 'Network', mono: true, render: itemCell('network', (r) => ({ id: r.id, value: r.addr && r.cidr != null && r.cidr !== '' ? `${r.addr}/${r.cidr}` : undefined }), { mono: true }) },
    { key: 'site', label: 'Site', keep: true, render: itemCell('site') },
    {
      key: 'util',
      label: 'Used %',
      keep: true,
      sortable: true,
      firstDir: 'desc', // fullest first
      render: (v) => {
        // utilStatus(null) would answer Healthy. Not measured is its own word.
        const st = v === null ? { bg: 'var(--pill-neutral-bg)', fg: 'var(--pill-neutral-fg)' } : utilStatus(v)
        return (
          <span className="inline-block rounded-full px-2 py-0.5 text-note font-medium" style={{ background: st.bg, color: st.fg }}>
            {v === null ? 'Unknown' : `${v}%`}
          </span>
        )
      },
    },
    { key: 'used', label: 'Used', align: 'right', render: (v, s) => <span className="text-muted tabular-nums">{num(v) === null || num(s.total) === null ? DASH : `${num(v).toLocaleString()} / ${num(s.total).toLocaleString()}`}</span> },
    { key: 'free', label: 'Free', align: 'right', sortable: true, render: (v) => <span className="tabular-nums">{v === null ? DASH : v.toLocaleString()}</span> },
  ]

  return (
    <Card
      span={2}
      panelId={panelId}
      title={ranked[0]}
      panelName="Networks with the fewest free addresses"
      right={<Tip tip={`${ranked[1]} Tiny networks (8 addresses or fewer) are left out.`} prefix="dy" className="text-note text-muted" data-tip-align="end"><span>{cut ? 'top 10 of the networks read' : 'top 10'}</span></Tip>}
    >
      {!loading && stale && !feedDead && <StaleNote />}
      {loading ? (
        <Skeleton h={220} />
      ) : feedDead ? (
        <FeedUnavailable label="Couldn't load Network information" />
      ) : rows.length === 0 ? (
        <Empty>{subnets.length > 0 ? 'No networks of /28 or larger in the loaded data' : 'No networks found'}</Empty>
      ) : (
        <DataTable
          rows={rows}
          columns={columns}
          what="networks"
          sort={sort}
          onSort={setSort}
          onRowClick={(s) => { location.hash = 'network?subnet=' + encodeURIComponent(s.addr || s.cidr || '') }}
        />
      )}
    </Card>
  )
}

// ---------- hosts needing attention ----------

function attentionRows(hosts) {
  // Offline or in error first, then degraded, then the rest (pending,
  // unknown). Only the first are what the Hosts tile counts, so only they get
  // a red dot; degraded is amber and the rest grey.
  const rank = { offline: 0, degraded: 1 }
  return hosts
    // Not online by the shared rule, the same set the Open hosts link shows.
    .filter((h) => statusBucket(h.status) !== 'active')
    .map((h, i) => ({ h, i, r: rank[statusBucket(h.status)] ?? 2, at: pastSeconds(h.offline_since) ?? 1e12 }))
    // Of those not online, the longest offline first.
    .sort((a, b) => a.r - b.r || a.at - b.at || a.i - b.i)
    .map(({ h }) => h)
}

function HostsAttention({ hosts, loading, hostsStatus, none, stale, panelId }) {
  const { COLORS } = useChartTheme()
  const rows = attentionRows(hosts)
  const feedDead = hostsStatus === 'error' && hosts.length === 0
  const dot = { offline: COLORS.crit, degraded: COLORS.warn }

  const columns = [
    {
      key: 'name',
      label: 'Hostname',
      keep: true,
      render: (v, h) => (
        <span className="flex items-center gap-2 min-w-0">
          <i className="w-2 h-2 rounded-full inline-block shrink-0" style={{ background: dot[statusBucket(h.status)] ?? COLORS.other }} />
          <span className="font-mono truncate" style={{ maxWidth: 180 }} title={h.name || h.ip || ''}>
            <ItemLink kind="address" value={h.ip || h.name}>{h.name || h.ip || '—'}</ItemLink>
          </span>
        </span>
      ),
    },
    // Overview's and Infra's words, not Infoblox's raw "offline" (GUI audit R3-A4).
    { key: 'status', label: 'Status', align: 'right', render: (v) => hostStatusWord(v) || v || '—' },
    ...(rows.some((h) => offlineTime(h)) ? [{ key: 'offline_since', label: 'Offline for', align: 'right', render: (_, h) => { const t = offlineTime(h); return t && <>{t.long}<small className="block text-muted">{t.small}</small></> } }] : []),
  ]

  return (
    <Card
      span={2}
      panelId={panelId}
      title="Hosts needing attention"
      // Every host listed here (offline, degraded, pending, unknown), which is
      // more than the Hosts tile counts, so it is its own number. A dash, never
      // 0, while the hosts are loading or could not be read. The whole list is
      // one click away, as on DNS Zone Issues, instead of "View all N" below.
      right={
        <span className="inline-flex items-baseline gap-3">
          {loading || feedDead ? null : <span className="text-note text-muted">{rows.length.toLocaleString()} listed</span>}
          <a href="#infra?status=not-online" className="dy-act">Open hosts</a>
        </span>
      }
    >
      {!loading && stale && !feedDead && <StaleNote />}
      {loading ? (
        <Skeleton h={220} />
      ) : feedDead ? (
        <FeedUnavailable label="Couldn't load Host information" />
      ) : rows.length === 0 ? (
        <Empty>{none}</Empty>
      ) : (
        <DataTable
          rows={rows}
          columns={columns}
          what="hosts"
          onRowClick={() => { location.hash = 'infra?status=not-online' }}
        />
      )}
    </Card>
  )
}

// ---------- DNS zone issues ----------

function DnsZoneIssues({ zones, loading, zonesStatus, none, stale, panelId }) {
  const rows = zones
    .filter((z) => Array.isArray(z.issues) && z.issues.length > 0)
    // rowLabel names the row's button for the zone. Without it the name comes
    // from the first cell, which here is only the count of issues.
    .map((z) => ({ ...z, count: z.issues.length, issuesText: z.issues.map(issueWord).join(', '), rowLabel: z.fqdn }))
  const feedDead = zonesStatus === 'error' && zones.length === 0

  const columns = [
    {
      key: 'count',
      // Named, so the number is not a lone chip with no heading (GUI audit R3-A2).
      label: 'Issues found',
      keep: true,
      render: (v) => (
        <span className="inline-block rounded-full px-2 py-0.5 text-note font-medium" style={{ background: 'var(--pill-neutral-bg)', color: 'var(--pill-neutral-fg)' }}>
          {v}
        </span>
      ),
    },
    { key: 'fqdn', label: 'Zone', mono: true, grow: true, render: itemCell('zone', (r) => ({ id: r.id, view: r.view }), { mono: true }) },
    { key: 'issuesText', label: 'Issues' },
  ]

  return (
    <Card
      span={2}
      panelId={panelId}
      title="DNS zone issues"
      // No count here: the DNS zones tile above is that number. The whole
      // list is one click away instead.
      right={<a href="#dns?issues=1" className="dy-act">Open DNS</a>}
    >
      {!loading && stale && !feedDead && <StaleNote />}
      {loading ? (
        <Skeleton h={160} />
      ) : feedDead ? (
        <FeedUnavailable label="Couldn't load DNS zone information" />
      ) : rows.length === 0 ? (
        <Empty>{none}</Empty>
      ) : (
        <DataTable
          rows={rows}
          columns={columns}
          what="zones"
          onRowClick={() => { location.hash = 'dns?issues=1' }}
        />
      )}
    </Card>
  )
}
