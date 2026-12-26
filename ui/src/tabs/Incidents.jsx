import Select from '../components/ax/Select.jsx'
import { useOnAccountChange } from '../lib/useKept.js'
import { useHashParams } from '../lib/hash.js'
import { actionRows, actionTitle, actionState, rawStatus, statusOptions } from '../lib/iq.js'
import TextInput from '../components/ax/TextInput.jsx'
import Button from '../components/ax/Button.jsx'
import '../components/ax/choices.css'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import ItemLink from '../components/ItemLink.jsx'
import { refreshFeeds, sameJson, useApi } from '../lib/api.js'
import { WRITE_UNKNOWN, writeFailureText } from '../lib/writeFailure.js'
import { useReadOnly, useWriteTarget } from '../lib/writeTarget.js'
import { getRef, getRefTenant, setRefTenant, subscribeRef, validRef } from '../lib/changeRef.js'
import { useRefGate } from '../lib/refGate.js'
import { getGroups, useGroups } from '../lib/groups.js'
import { authFetch, tokenFetch } from '../lib/authFetch.js'
import { ReadOnlyNote } from '../components/kit.jsx'
import UpdatedPill from './UpdatedPill.jsx'
import Badge from '../components/ax/Badge.jsx'
import { Card, CardGrid, Empty, FeedUnavailable, FIELD_CLS, Skeleton, useChartTheme } from '../components/ui.jsx'
import { DataTable } from '../components/DataTable.jsx'
import { fmtShortDay } from '../lib/chartFormat.js'
import Chart, { ChartLoading } from '../components/Chart.jsx'
import { unfinishedBucket } from '../charts/unfinished.js'
import { MACHINE_TEXT } from '../lib/machineText.js'
import { categoryWord, plainMessage, subjectName } from '../lib/plainWords.js'
import { Drawer } from '../components/ax/Dialog.jsx'
import './Overview.css'
import './Incidents.css'

// ---------- severity vocab ----------
// Signals carry crit/warn/ok (this app) or critical/high/medium/low (upstream) —
// normalize both into one palette so chips, KPIs, and the table agree.
function sevMeta(s, COLORS) {
  const v = String(s || '').toLowerCase()
  if (v === 'crit' || v === 'critical') return { key: 'critical', label: 'Critical', color: COLORS.crit }
  if (v === 'high') return { key: 'high', label: 'High', color: COLORS.sevHigh }
  if (v === 'warn' || v === 'medium') return { key: 'medium', label: 'Medium', color: COLORS.warn }
  // info: a minor item such as unsigned public zones (signals.go).
  if (v === 'low' || v === 'info' || v === 'ok') return { key: 'low', label: 'Low', color: 'var(--color-muted)' }
  if (v === 'not recorded') return { key: 'unknown', label: 'Not recorded', color: COLORS.other }
  return { key: 'unknown', label: v || 'Unknown', color: COLORS.other }
}

// Sort rank so Critical > High > Medium > Low (ascending puts Critical first).
const SEV_RANK = { critical: 0, high: 1, medium: 2, low: 3, unknown: 4 }
function sevRank(s, COLORS) {
  return SEV_RANK[sevMeta(s, COLORS).key] ?? 4
}

// MCP IQ Actions carry priority (low/medium/high), not this app's severity vocab.
const PRIORITY_TO_SEVERITY = { low: 'low', medium: 'medium', high: 'high' }
function mcpSeverity(row) {
  if (row?.severity) return row.severity
  const p = String(row?.priority || '').toLowerCase()
  // One with no priority is not a low one: it says so.
  return PRIORITY_TO_SEVERITY[p] || p || 'not recorded'
}

function ageLabel(epoch) {
  const t = Number(epoch)
  if (!t) return '—'
  const secs = Math.max(0, Date.now() / 1000 - t)
  if (secs < 60) return `${Math.floor(secs)}s`
  if (secs < 3600) return `${Math.floor(secs / 60)}m`
  if (secs < 86400) return `${Math.floor(secs / 3600)}h`
  return `${Math.floor(secs / 86400)}d`
}

const SEV_PILL = { critical: 'crit', high: 'crit', medium: 'warn' }

function SeverityPill({ severity }) {
  const { COLORS } = useChartTheme()
  const m = sevMeta(severity, COLORS)
  const pill = SEV_PILL[m.key] ?? 'neutral'
  return (
    <Badge style={{ background: `var(--pill-${pill}-bg)`, color: `var(--pill-${pill}-fg)` }}>
      {m.label}
    </Badge>
  )
}

// ack identity: (category, entity_id, detected_at) — a re-broken entity is a new
// problem, not the one already dismissed (old app: incAckKey)
const ackKey = (s) => `${s.category}|${s.entity_id}|${Math.floor(Number(s.detected_at) || 0)}`

// Acks are kept in this browser so a reload or a tab switch doesn't undo them.
// Each one is dropped after 14 days, so the list can't grow forever.
const ACKS_KEY = 'bx:incident-acks'
const ACK_DAYS = 14
function loadAcks() {
  try {
    const saved = JSON.parse(localStorage.getItem(ACKS_KEY) || '{}')
    const cutoff = Date.now() - ACK_DAYS * 86400000
    const out = {}
    for (const [k, at] of Object.entries(saved)) if (Number(at) > cutoff) out[k] = Number(at)
    return out
  } catch {
    return {}
  }
}
function saveAcks(acks) {
  try { localStorage.setItem(ACKS_KEY, JSON.stringify(acks)) } catch { /* storage off: acks last for this visit */ }
}

// ---------- main ----------

export default function Incidents({ incApi }) {
  const title = useRef(null)
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      title.current?.focus()
      title.current?.scrollIntoView({ block: 'center' })
    })
    return () => cancelAnimationFrame(frame)
  }, [])
  const account = useListAccount()
  const actionsApi = useApi(account.current ? '/api/actions' : null, { poll: 30000, waitForRefetch: true })

  const [acks, setAcks] = useState(loadAcks)
  const [category, setCategory] = useState('')
  // A severity tile filters Triage the way a category chip does.
  const [severity, setSeverity] = useState('')
  // Kept with its account, so a switch closes it: the same id there is another action.
  const [openAction, setOpenAction] = useState(null)
  const openActionId = openAction && account.current && openAction.tenant === account.tenant ? openAction.id : null
  const setOpenActionId = (id) => setOpenAction(id == null ? null : { id, tenant: account.tenant })

  const categories = incApi.data?.incidents ?? []
  const signals = Array.isArray(incApi.data?.signals) ? incApi.data.signals : []
  // signals is capped server-side (SignalsCap); signals_total is the true pre-cap count.
  const signalsTotal = Number.isFinite(incApi.data?.signals_total) ? incApi.data.signals_total : signals.length
  const signalsTruncated = !!incApi.data?.signals_truncated
  // true when subnets/zones/leases — the feeds BuildSignals reads — didn't all
  // read cleanly; a zero-signal result under this condition is NOT a clean
  // estate, it's an unverified one (see dashboard.SignalsMeta).
  const signalsDegraded = !!incApi.data?.signals_degraded
  const incidentsMeta = incApi.data?._meta ?? {}

  const actionsRows = actionRows(actionsApi.data)
  // A search pick opens the same drawer as a row click. Only accept an open
  // action in this account's list. Consume the pick once so closing sticks.
  const params = useHashParams()
  const [checked, setChecked] = useState(null)
  const [missing, setMissing] = useState(false)
  useOnAccountChange(() => {
    setMissing(false)
    if (params.action && location.hash.startsWith('#incidents?')) history.replaceState(history.state, '', '#incidents')
  })
  const { data: list, refetch: refreshActions } = actionsApi
  useEffect(() => {
    if (!params.action || !location.hash.startsWith('#incidents?')) return
    setMissing(false)
    if (!account.current || actionsApi.error || !list || list.availability === 'error') return
    const row = actionRows(list).find(r => String(r.id) === params.action)
    // The palette may have read a newer list than this already-open page.
    if (!row && checked !== params) {
      let cancelled = false
      Promise.resolve(refreshActions()).then(() => { if (!cancelled) setChecked(params) })
      return () => { cancelled = true }
    }
    history.replaceState(history.state, '', '#incidents')
    if (row && actionState(row).open) setOpenAction({ id: row.id, tenant: account.tenant })
    else setMissing(true)
  }, [params, account.current, account.tenant, actionsApi.error, list, checked, refreshActions])
  // FetchActions degrades to {actions:[], availability:"error"} on a
  // dead upstream — a genuinely empty tenant stays availability:"ok" with its
  // own "unavailable" NOTE string, so only the availability flag disambiguates.
  const actionsUnavailable = actionsApi.data?.availability === 'error'
  const actionsReason = actionsUnavailable ? actionsApi.data?.unavailable : undefined
  const retryActions = () => actionsApi.refetch()
  const statusReview = useStatusReview(actionsApi, actionsRows, account)

  function toggleAck(s) {
    const k = ackKey(s)
    setAcks((p) => {
      const n = { ...p }
      if (n[k]) delete n[k]
      else n[k] = Date.now()
      saveAcks(n)
      return n
    })
  }

  return (
    <div data-layout="record" className="ov-flat w-full py-5">
      <div className="page-head inc-head">
        <h2 className="page-title" ref={title} tabIndex={-1}>Incidents</h2>
        <UpdatedPill api={incApi} />
      </div>
      {missing && <p role="status" className="text-copy text-muted">This IQ action is no longer in the open list.</p>}
      <CardGrid>
        {/* The severity counts lead (owner, 2026-11-10): they sat under the
            whole Triage table, so the page's answer was the last thing on it.
            panelId sits on the wrapper, not on the Card: SeverityKpis renders a
            different Card on its error branch, and both are the same panel. */}
        <SeverityKpis panelId="incidents-severity" via={incApi.via} signals={signals} truncated={signalsTruncated} loading={incApi.loading} error={incApi.data ? null : incApi.error} severity={severity} onSeverity={setSeverity} degraded={signalsDegraded} />
        <CategoryChips panelId="incidents-categories" via={incApi.via} categories={categories} signals={signals} truncated={signalsTruncated} loading={incApi.loading} error={incApi.data ? null : incApi.error} category={category} onCategory={setCategory} degraded={signalsDegraded} meta={incidentsMeta} />
        {/* What to do comes before the rest (the picked look): suggested actions before every incident, beside them where both tables fit. */}
        <SocQueue
          panelId="incidents-soc-queue"
          via={actionsApi.via}
          rows={actionsRows}
          loading={actionsApi.loading}
          error={actionsApi.data ? null : actionsApi.error}
          unavailable={actionsUnavailable}
          reason={actionsReason}
          onRetry={retryActions}
          statusReview={statusReview}
          openActionId={openActionId}
          onOpenAction={setOpenActionId}
        />
        <IncidentsTable
          panelId="incidents-triage"
          via={incApi.via}
          signals={signals}
          signalsTotal={signalsTotal}
          signalsTruncated={signalsTruncated}
          loading={incApi.loading}
          error={incApi.data ? null : incApi.error}
          degraded={signalsDegraded}
          meta={incidentsMeta}
          category={category}
          onCategory={setCategory}
          severity={severity}
          onSeverity={setSeverity}
          acks={acks}
          onToggleAck={toggleAck}
          onClearAcks={() => { setAcks({}); saveAcks({}) }}
        />
        <ActionTrendStrip panelId="incidents-action-volume" via={actionsApi.via} rows={actionsRows} loading={actionsApi.loading} error={actionsApi.data ? null : actionsApi.error} unavailable={actionsUnavailable} reason={actionsReason} onRetry={retryActions} />
      </CardGrid>
      {statusReview.review && <StatusReviewDrawer {...statusReview} rows={actionsRows} />}
    </div>
  )
}

// ---------- category chips ----------

// How a category's total splits by severity, counted from the same rows the
// Severity panel counts. The chip used to show only its worst severity beside
// the total, so "C 1,745" read as 1,745 critical when the Severity panel said
// 953. Null when the loaded rows cannot account for the whole total (the
// server capped the list, or the two disagree): a split that does not add up
// to the number beside it would be a second disagreement.
function categorySplit(category, count, signals, truncated, COLORS) {
  if (truncated) return null
  const n = { critical: 0, high: 0, medium: 0, low: 0, unknown: 0 }
  let total = 0
  for (const s of signals) {
    if (s.category !== category) continue
    n[sevMeta(s.severity, COLORS).key]++
    total++
  }
  // Severity Counts has no cell for an unknown severity, so a split naming
  // one would count rows the panel beside it does not.
  if (total !== count || n.unknown) return null
  return Object.keys(n)
    .filter((k) => n[k])
    .map((k) => `${n[k].toLocaleString()} ${k}`)
    .join(', ')
}

// The chips, built from the rows Triage lists whenever those are the whole
// list, so a chip's count, worst severity and category always match the table
// under it. Until 2026-11-24 they came from the server's own grouping, which
// could say "2 Capacity, worst: high" over a table holding one critical
// Capacity row and a DNS row with no chip at all. When the server capped the
// rows, the table is not the whole list and the server's totals are kept.
// Server order first, then any category only the rows name.
function chipsFromRows(categories, signals, truncated) {
  if (truncated) return categories
  const by = new Map()
  for (const s of signals) {
    const c = by.get(s.category)
    if (!c) by.set(s.category, { category: s.category, count: 1, severity: s.severity })
    else {
      c.count++
      if (sevRank(s.severity, {}) < sevRank(c.severity, {})) c.severity = s.severity
    }
  }
  const order = categories.map((c) => c.category)
  const at = (k) => (order.includes(k) ? order.indexOf(k) : order.length)
  return [...by.values()].sort((a, b) => at(a.category) - at(b.category) || b.count - a.count)
}

function CategoryChips({ categories: fromServer, signals = [], truncated = false, loading, error, category, onCategory, degraded, meta = {}, panelId }) {
  const { COLORS } = useChartTheme()
  const categories = chipsFromRows(fromServer, signals, truncated)
  const failed = Object.entries(meta).filter(([, v]) => v === 'error').map(([k]) => k)
  return (
    <Card panelId={panelId} span={6} title="Categories">
      {loading ? (
        <Skeleton h={40} />
      ) : error ? (
        // A failed /api/incidents leaves categories at [] — without this branch
        // a dead backend rendered "No open incidents", i.e. all-clear.
        <FeedUnavailable
          label="Couldn't load Categories"
          reason={error.message || 'The incidents could not be loaded.'}
        />
      ) : categories.length === 0 && degraded ? (
        <FeedUnavailable
          label="Categories could not all be checked"
          reason={failed.length ? `Information unavailable for: ${failed.join(', ')}` : undefined}
        />
      ) : categories.length === 0 ? (
        <Empty>No open incidents</Empty>
      ) : (
        <div className="flex flex-wrap gap-2">
          {categories.map((c) => {
            const on = category === c.category
            const m = sevMeta(c.severity, COLORS)
            const count = Number(c.count) || 0
            const split = categorySplit(c.category, count, signals, truncated, COLORS)
            return (
              <button
                key={c.category}
                type="button"
                aria-pressed={on}
                onClick={() => onCategory(on ? '' : c.category)}
                className="inc-chip rounded-full"
              >
                {/* Hidden from screen readers: the dot is the worst severity, and
                    read first it would say "Critical" ahead of the split. */}
                <i aria-hidden="true" className="w-2 h-2 rounded-mark inline-block" style={{ background: m.color }} title={m.label} />
                <b>{count.toLocaleString()}</b>
                <span className="text-muted">{categoryWord(c.category)}</span>
                <span className="text-muted">· {split ?? `worst: ${m.label.toLowerCase()}`}</span>
              </button>
            )
          })}
        </div>
      )}
    </Card>
  )
}

// ---------- severity tiles ----------

const SEV_TILES = [
  { key: 'critical', label: 'Critical', tone: 'crit' },
  { key: 'high', label: 'High', tone: 'high' },
  { key: 'medium', label: 'Medium', tone: 'warn' },
  { key: 'low', label: 'Low', tone: 'low' },
]

// The page's answer, first: how many incidents at each severity. Critical and
// high are the loudest marks on the page when they are above zero; medium is
// plain ink with an amber dot; low and every zero stay grey. A tile picks the
// severity Triage shows, the way a category chip picks a category.
function SeverityKpis({ signals, truncated, loading, error, panelId, severity, onSeverity, degraded }) {
  const { COLORS } = useChartTheme()
  const counts = { critical: 0, high: 0, medium: 0, low: 0 }
  for (const s of signals) {
    const m = sevMeta(s.severity, COLORS)
    if (counts[m.key] != null) counts[m.key]++
  }
  const total = counts.critical + counts.high + counts.medium + counts.low
  const tiles = SEV_TILES.map((c) => {
    const n = counts[c.key]
    const on = severity === c.key
    // A check failed, so nothing found is not a count of none.
    const unknown = degraded && !n
    const tip = unknown ? `Not known: a check could not finish, so ${c.label.toLowerCase()} incidents may be missing.` : `${n.toLocaleString()} ${c.label.toLowerCase()} of ${total.toLocaleString()}${truncated ? ' shown' : degraded ? ' found' : ''}.${on ? ' The list shows only these; select again to show all.' : n ? ' Select to show only these in the list.' : ''}`
    return { c, n, on, unknown, tone: n > 0 ? c.tone : 'none', tip }
  })

  // A failed fetch leaves `signals` at [], so every count is 0. Printing those
  // zeros asserts "no critical incidents" on the strength of a dead backend.
  // The failure box says the counts are unknown; tiles of dashes under it were
  // pushed half out of the panel (GUI audit C2), so none are drawn.
  if (error) {
    return (
      <Card panelId={panelId} span={6} panelName="Severity Counts" note="counts not known">
        <FeedUnavailable
          label="Couldn't load Severity counts"
          reason={error.message || 'The incidents could not be loaded.'}
        />
      </Card>
    )
  }

  return (
    <Card
      panelId={panelId}
      span={6}
      // Both branches of this component are one panel and share the name: the
      // four tiles are their own labels, so there is no heading to read and the
      // popup used to list it as "incidents-severity".
      panelName="Severity Counts"
    >
      {loading ? (
        <Skeleton h={88} />
      ) : (
        <div className="ov-look inc-look">
          {(degraded || truncated) && <p role="status" data-counts-note="" className="text-note mb-1.5">{degraded ? `Counts not known${total ? ' in full' : ''}: a check could not finish.` : 'Counted from the incidents listed below. There are more.'}</p>}
          <div className="inc-kpis" role="group" aria-label="Incidents by severity">
            {tiles.map(({ c, n, on, unknown, tone, tip }) => {
              return (
                <button
                  key={c.key}
                  type="button"
                  className="ov-kpi"
                  aria-pressed={on}
                  disabled={!n && !on}
                  onClick={() => onSeverity(on ? '' : c.key)}
                  title={tip}
                  aria-describedby={`inc-sev-tip-${c.key}`}
                >
                  <span className="ov-kpi-in">
                    <span className="ov-kpi-top inc-sev"><i aria-hidden="true" className={`ov-dot ${tone === 'none' ? '' : tone}`} />{c.label}</span>
                    <span className={`ov-num inc-num ${tone}`}>{unknown ? '—' : n.toLocaleString()}</span>
                    <span className="ov-muted ov-small">{unknown ? 'Not known' : `of ${total.toLocaleString()}${degraded ? ' found' : ''}`}</span>
                  </span>
                </button>
              )
            })}
          </div>
          {/* Outside the buttons, so each tile's name stays short, and hidden,
              so it is read only as the tile's description, not again as text. */}
          {tiles.map(({ c, tip }) => <span key={c.key} id={`inc-sev-tip-${c.key}`} hidden>{tip}</span>)}
        </div>
      )}
    </Card>
  )
}

// ---------- incidents table ----------


// The subject as a link to its item page, when the signal names a zone or a
// subnet by its real id. Anything else stays plain text.
const SUBJECT_KIND = { zone: ['zone', 'dns/auth_zone/'], subnet: ['network', 'ipam/subnet/'] }
function subjectLink(s) {
  const name = subjectName(s)
  const [kind, prefix] = SUBJECT_KIND[s.entity_type] || []
  if (!kind || !String(s.entity_id || '').startsWith(prefix)) return name
  return <ItemLink kind={kind} value={name} id={s.entity_id} />
}

function IncidentsTable({ signals, signalsTotal, signalsTruncated, loading, error, degraded, meta = {}, category, onCategory, severity, onSeverity, acks, onToggleAck, onClearAcks, panelId }) {
  const [confirmClear, setConfirmClear] = useState(false)
  const { COLORS } = useChartTheme()
  const [filter, setFilter] = useState('')
  const failedFeeds = Object.entries(meta).filter(([, v]) => v === 'error').map(([k]) => k)

  // Filter, then default-order newest-first; DataTable takes over once a header is clicked.
  const rows = useMemo(() => {
    const q = filter.trim().toLowerCase()
    return signals
      .filter((s) => {
        if (category && s.category !== category) return false
        if (severity && sevMeta(s.severity, COLORS).key !== severity) return false
        if (!q) return true
        return [s.category, s.entity_id, s.message].filter(Boolean).some((v) => String(v).toLowerCase().includes(q))
      })
      // Worst first, then newest: the one critical used to sit under eleven
      // identical mediums because the order was newest only.
      .sort((a, b) => sevRank(a.severity, COLORS) - sevRank(b.severity, COLORS) || (Number(b.detected_at) || 0) - (Number(a.detected_at) || 0))
  }, [signals, category, severity, filter, COLORS])
  // A filter never hides an incident without saying how many (checks-23, 5).
  const hidden = signals.length - rows.length
  const showAll = () => { setFilter(''); onCategory(''); onSeverity('') }
  const filteredBy = [category && categoryWord(category), severity && SEV_TILES.find((t) => t.key === severity)?.label].filter(Boolean).join(' · ')

  const columns = [
    {
      key: 'ack',
      label: 'Seen',
      keep: true,
      render: (_v, s) => (
        <input
          type="checkbox"
          className="inc-seen ax-choice"
          checked={!!acks[ackKey(s)]}
          onChange={() => onToggleAck(s)}
          aria-label={`Mark ${subjectName(s) === '—' ? ackKey(s) : subjectName(s)} as seen`}
        />
      ),
    },
    { key: 'category', label: 'Category', sortable: true, render: (v) => categoryWord(v) },
    // What it is about, by name. The id stays on hover for anyone matching it
    // against Infoblox; a zone's name is the start of its message.
    // A zone or a subnet opens its own page, read by its id.
    { key: 'entity_id', label: 'What', sortable: true, render: (v, s) => <span title={v || undefined}>{subjectLink(s)}</span> },
    {
      key: 'severity',
      label: 'Severity',
      sortable: true,
      comparator: (a, b) => sevRank(a.severity, COLORS) - sevRank(b.severity, COLORS),
      render: (_v, s) => <SeverityPill severity={s.severity} />,
    },
    { key: 'message', label: 'Message', grow: true, render: (v) => plainMessage(v) },
    {
      key: 'detected_at',
      label: 'Age',
      mono: true,
      sortable: true,
      comparator: (a, b) => (Number(a.detected_at) || 0) - (Number(b.detected_at) || 0),
      // first_seen_unknown (store.go's degraded StampFirstSeen branch) means
      // detected_at was deliberately never stamped — rendering a computed age
      // here would print a confident-looking "0s"/"—" for a value that is
      // genuinely unknown, not zero.
      render: (v, s) => (s.first_seen_unknown ? 'unknown' : ageLabel(v)),
    },
  ]

  return (
    <Card
      panelId={panelId}
      span={4}
      title="Open incidents"
      note={filteredBy ? `only ${filteredBy}` : undefined}
      right={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <TextInput {...MACHINE_TEXT}
            aria-label="Filter incidents"
            placeholder="Filter…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className={`${FIELD_CLS} w-[150px]`}
          />
          {filteredBy && (
            <Button onClick={() => { onCategory(''); onSeverity('') }} className="ax-button-field" label="Clear filter" />
          )}
          {confirmClear ? (
            <span role="group" aria-label="Clear seen marks?" className="flex items-center gap-2 px-2.5 py-1 rounded-control bg-fill-quiet border border-crit">
              <span className="text-note text-crit">Clear all seen marks?</span>
              <Button aria-label="Confirm clear seen marks" variant="destructive" onClick={() => { setConfirmClear(false); onClearAcks() }} label="Clear" />
              <Button aria-label="Keep seen marks" onClick={() => setConfirmClear(false)} label="Keep seen marks" />
            </span>
          ) : (
            <Button onClick={() => setConfirmClear(true)} className="ax-button-field whitespace-nowrap" label="Clear seen marks" />
          )}
          {/* No count for a read that failed or has not arrived: it would be a 0
              beside the error, not a number of signals. */}
          {!loading && !error && <span data-triage-count="" className="text-note text-muted">{signalsTotal.toLocaleString()}</span>}
        </div>
      }
    >
      {loading ? (
        <Skeleton h={280} />
      ) : error ? (
        <FeedUnavailable label="Couldn't load Incidents information" reason={error.message || undefined} />
      ) : signals.length === 0 && degraded ? (
        <FeedUnavailable
          label="Check could not be completed"
          reason={failedFeeds.length ? `Information unavailable for: ${failedFeeds.join(', ')}` : 'one or more checks failed'}
        />
      ) : signals.length === 0 ? (
        <Empty>Nothing needs attention right now.</Empty>
      ) : (
        <>
          {hidden > 0 && (
            <p role="status" data-hidden-incidents="" className="text-note mb-1.5">
              {rows.length === 0 ? 'No incidents match. ' : ''}{hidden.toLocaleString()} {signalsTruncated ? `of the ${signals.length.toLocaleString()} loaded` : 'open'} {hidden === 1 && !signalsTruncated ? 'incident' : 'incidents'} {hidden === 1 ? 'is' : 'are'} hidden by the filter. <button type="button" className="inc-link" onClick={showAll}>Show all</button>
            </p>
          )}
          {degraded && (
            <div className="text-note mb-1.5" style={{ color: COLORS.warn }}>
              Not everything could be checked: {failedFeeds.length ? `could not read ${failedFeeds.join(', ')}` : 'one or more checks failed'}. Some incidents may be missing.
            </div>
          )}
          {signalsTruncated && (
            <div className="text-note text-muted mb-1.5">
              Showing {signals.length.toLocaleString()} of {signalsTotal.toLocaleString()} incidents. Filter to narrow.
            </div>
          )}
          {rows.length > 0 && <DataTable
            rows={rows}
            columns={columns}
            maxHeight={420}
            rowCap={150}
            rowKey={(s) => ackKey(s)}
            rowStyle={(s) => ({ opacity: acks[ackKey(s)] ? 0.45 : 1 })}
          />}
        </>
      )}
    </Card>
  )
}

// ---------- SOC action queue ----------

function SocQueue({ rows, loading, error, unavailable, reason, onRetry, statusReview, openActionId, onOpenAction, panelId }) {
  const ro = useReadOnly()
  const gate = useRefGate()
  // Resolve and Reopen are Automation's, so with that part off they are not offered.
  const changes = useGroups().automation
  const { COLORS } = useChartTheme()
  // Open first, then worst first, so what still needs doing leads.
  const ordered = useMemo(
    () =>
      rows
        .map((r, i) => ({ r, i }))
        .sort((a, b) => Number(actionState(a.r).resolved) - Number(actionState(b.r).resolved) || sevRank(mcpSeverity(a.r), COLORS) - sevRank(mcpSeverity(b.r), COLORS) || a.i - b.i)
        // The name as its own field, so a phone's stacked row finds it as the
        // row's heading and draws it first (GUI audit R3-C3).
        .map(({ r }) => ({ ...r, actionName: actionTitle(r) })),
    [rows, COLORS],
  )
  const open = rows.filter((r) => actionState(r).open).length
  const modern = rows.some(r => r.status_category || r.status_key)
  const done = rows.filter((r) => actionState(r).resolved).length
  const other = rows.length - open - done
  const columns = [
    {
      key: 'sev',
      label: 'Priority',
      sortable: true,
      comparator: (a, b) => sevRank(mcpSeverity(a), COLORS) - sevRank(mcpSeverity(b), COLORS),
      render: (_v, r) => <SeverityPill severity={mcpSeverity(r)} />,
    },
    {
      key: 'actionName',
      label: 'Action',
      keep: true,
      grow: true,
      // The span keeps the name out of the phone rule that moves a cell
      // holding only a button to the bottom of its block (index.css .dt-stack).
      render: (v, r) => (
        <span className="block">
          <button
            type="button"
            className="line-clamp-2 text-left underline decoration-dotted underline-offset-2 hover:text-link"
            onClick={() => onOpenAction(r.id)}
          >
            {v}
          </button>
        </span>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      render: (_v, r) => {
        const st = rowResult(statusReview, r)
        const s = actionState(r)
        return (
          <div className="flex flex-col gap-0.5">
            <div className="inc-status">
              <span className={`inc-state rounded-full ${s.cls}`}>{s.word}</span>
              {changes && <button
                type="button"
                data-action-status={r.id}
                disabled={!statusReview.ready || st.pending || st.stale || ro.blocked || gate.blocked}
                title={ro.off || undefined}
                onClick={() => { if (!gate.blocked) statusReview.open(r.id) }}
                data-busy={st.pending || st.note ? '' : undefined}
                className={s.resolved ? 'inc-quiet' : 'inc-act'}
              >
                {st.pending ? 'saving…' : modern ? 'Change status' : s.resolved ? 'Reopen' : 'Resolve'}
              </button>}
            </div>
            {changes && gate.blocked && <span className="text-note text-muted">Add a change reference to {modern ? 'change status' : s.resolved ? 'reopen' : 'resolve'}.</span>}
            {st.note && <span role="status" className="text-note whitespace-normal" style={{ color: st.bad ? COLORS.crit : COLORS.warn }}>{st.note}</span>}
          </div>
        )
      },
    },
  ]

  // Open and resolved add up to the rows the queue and the Action Volume
  // chart both count, so the three numbers agree.
  const right =
    rows.length > 0 ? (
      <span className="text-note text-muted">
        {open.toLocaleString()} open · {done.toLocaleString()} {modern ? 'closed' : 'resolved'}{other ? ` · ${other.toLocaleString()} unknown` : ''}
      </span>
    ) : undefined

  return (
    <Card panelId={panelId} span={2} title="Suggested actions" note="From Infoblox threat insights" right={right}>
      {loading ? (
        <Skeleton h={280} />
      ) : unavailable ? (
        <FeedUnavailable label="Couldn't load Suggested actions" reason={reason} onRetry={onRetry} />
      ) : error ? (
        <FeedUnavailable label="Couldn't load Suggested actions" reason={error.message || undefined} onRetry={onRetry} />
      ) : rows.length === 0 ? (
        <Empty>No suggested actions</Empty>
      ) : (
        <>
          {changes && <ReadOnlyNote ro={ro} what={modern ? 'Status changes are off.' : 'Resolve and Reopen are off.'} />}
          {statusReview.closedWhy && <p role="status" className="text-note text-warn mb-2">{statusReview.closedWhy} Nothing was sent. Review it again.</p>}
          {changes && gate.box}
          <DataTable rows={ordered} columns={columns} maxHeight={420} rowCap={150} rowKey={(r, i) => `${r.id ?? r.display_id ?? ''}|${i}`} />
          {openActionId != null && <ActionDetailDrawer actionId={openActionId} onClose={() => onOpenAction(null)} />}
        </>
      )}
    </Card>
  )
}

// ---------- resolve / reopen: review, then send ----------

// Resolve and Reopen change the real Infoblox account, so neither sends on the
// first click. The row opens a review that keeps what the person is reading:
// the account, the incident row and the change reference. If any of the three
// is no longer what was read, the review closes, so an old one never sends.
// Phases: confirm -> checking -> saving -> done | failed.
const sentRef = (ref) => (validRef(ref) ? ref.trim() : '')

// Why an open review no longer matches what is there now, or '' while it does.
function reviewStale(review, { rows, target, ref, current }) {
  const now = target.data
  if (!getGroups().automation) return 'Automation was switched off.'
  if (!current) return 'The account changed.'
  const row = rows.find((r) => r.id === review.id)
  if (!row) return 'This incident is no longer in the list.'
  if (!sameJson(row, review.row)) return 'This incident changed while you were reviewing it.'
  if (sentRef(ref) !== review.ref) return 'The change reference changed.'
  if (target.checking) return ''
  if (review.tenant && !now?.known) return 'Bloxsmith can no longer tell which account this goes to.'
  if (now?.known && now.tenant !== review.tenant) return 'The account changed.'
  if (now?.known && now.writable === false) return 'This account no longer allows changes.'
  if (now?.known && !!now.require_ref !== review.needsRef) return 'This account changed whether it needs a change reference.'
  if (now?.known && now.require_ref && !validRef(ref)) return 'This account needs a change reference.'
  return ''
}

// The reply in words. `unknown` means it may have happened. The server's own
// outcome wins over its error text (go/internal/dashboard/analytics.go), and a
// success status that does not say ok is not a yes.
function statusOutcome(res, body) {
  if (res.ok && body?.ok === true && (!body.outcome || body.outcome === 'applied')) return { ok: true, old: body.old_status }
  if (res.status === 403) return { text: 'You need permission to make changes. Check Settings > Allow changes.' }
  const said = body?.refused === true || body?.outcome === 'refused' || body?.outcome === 'not-sent'
  if (!said && (body?.outcome === 'unknown' || res.ok)) return { unknown: true, text: WRITE_UNKNOWN }
  return { unknown: !said && res.status >= 500, text: writeFailureText(res.status, body, 'update this action') }
}

// What a row says about the last change sent for it. It stops applying once
// the list shows the row with another status than the one that was reviewed.
function rowResult({ results, review, listFailed, tenant }, r) {
  const st = results[resultKey(tenant, r.id)]
  if (!st) return {}
  if (st.pending) return { pending: true }
  if (rawStatus(r) !== st.was) return {}
  const stale = !st.error && (listFailed || !!st.held)
  if (review?.id === r.id) return { stale } // the open drawer says the rest
  if (st.error) return { note: st.error, bad: true }
  const word = st.label.toLowerCase()
  return stale
    ? { stale, note: `Changed to ${word}. This list does not show it yet.` }
    : { note: `Infoblox accepted the change to ${word}, but the list still shows the old status. Check in Infoblox before trying again.` }
}

// A result belongs to one row of one account.
const resultKey = (tenant, id) => `${tenant} ${id}`
// Past the 30 seconds the server keeps one read of the list (dashboard.TileTTL).
const LIST_RECHECK_MS = 35000

// Which account the action list is read for. `current` is false from the very
// render that finds another account until the list is asked for again. With no
// address, useApi holds no rows and ignores answers still on their way, so one
// account's rows never sit under another's name.
function useListAccount() {
  const target = useWriteTarget()
  const [switches, setSwitches] = useState(0)
  const [list, setList] = useState({ tenant: null, switches: 0 })
  const known = target.data?.known ? target.data : null
  // While the account cannot be read, the last one known stands.
  const tenant = known ? known.tenant : list.tenant ?? (target.checking ? null : '')
  const current = tenant !== null && list.tenant === tenant && list.switches === switches
  useEffect(() => {
    if (current || tenant === null) return
    setList({ tenant, switches })
    // Found by a poll: the read-only note and the reference box re-read too.
    if (list.tenant && list.tenant !== tenant) window.dispatchEvent(new Event('bx:write-target'))
  }, [current, tenant, switches, list])
  // Another browser tab switched the account: read it now, not at the next poll.
  useEffect(() => {
    const changed = () => {
      setSwitches((n) => n + 1)
      window.dispatchEvent(new Event('bx:write-target'))
    }
    window.addEventListener('bx:tenant-changed', changed)
    return () => window.removeEventListener('bx:tenant-changed', changed)
  }, [])
  // The remembered change reference has to be this account's as well.
  const refTenant = useSyncExternalStore(subscribeRef, getRefTenant, () => '')
  useEffect(() => { if (known && refTenant !== known.tenant) setRefTenant(known.tenant) }, [known, refTenant])
  const ready = current && !target.checking && (!known || refTenant === known.tenant)
  return { target, tenant, current, ready }
}

function useStatusReview(actionsApi, rows, { target, tenant, current, ready }) {
  useGroups() // a review closes when Automation is switched off
  const ref = useSyncExternalStore(subscribeRef, getRef, () => '')
  const [review, setReview] = useState(null)
  const [closedWhy, setClosedWhy] = useState('')
  const [results, setResults] = useState({})
  const count = useRef(0)
  const sent = useRef(0) // the review that was confirmed, so a double press sends once
  const latest = useRef(null)
  const { refetch } = actionsApi
  useEffect(() => { latest.current = { rows, current, review } })

  const setResult = (r, value) => setResults((p) => ({ ...p, [resultKey(r.tenant, r.id)]: value }))
  const patch = (n, value) => setReview((p) => (p?.n === n ? { ...p, ...value } : p))

  function drop(why) {
    setReview(null)
    setClosedWhy(why)
    window.dispatchEvent(new Event('bx:write-target')) // every part of the page reads the account again
  }

  // The button that opened the review can be gone or moved by the time it
  // closes (the list re-sorts after a change), so focus goes to this row's
  // button wherever it is now. The dialog has already put it back otherwise.
  const openId = review?.id
  useEffect(() => {
    if (openId == null) return undefined
    return () => setTimeout(() => {
      if (document.activeElement && document.activeElement !== document.body) return
      const id = CSS.escape(String(openId))
      const button = document.querySelector(`[data-action-status="${id}"]:not(:disabled)`)
      const back = button || document.querySelector('[data-panel-id="incidents-soc-queue"] tbody button:not(:disabled)')
      back?.focus({ preventScroll: true })
    }, 0)
  }, [openId])

  const waiting = review?.phase === 'confirm' || review?.phase === 'checking'
  const why = waiting ? reviewStale(review, { rows, target, ref, current }) : ''
  useEffect(() => { if (why) drop(why) }, [why])

  function open(id) {
    const row = rows.find((r) => r.id === id)
    if (!row || !ready || !getGroups().automation) return
    const known = target.data?.known ? target.data : null
    setClosedWhy('')
    const n = ++count.current
    setReview({
      n, phase: 'confirm', id, row, title: actionTitle(row),
      was: rawStatus(row), next: actionState(row).resolved ? 'active' : 'resolved',
      tenant: known?.tenant || '', account: known?.label || known?.tenant || '', needsRef: !!known?.require_ref, ref: sentRef(ref),
    })
    authFetch(`/api/actions/${encodeURIComponent(id)}/states`, { cache: 'no-store' }).then(res => {
      patch(n, statusOptions(row, res.ok ? res.data : null))
    })
  }

  async function confirm() {
    const r = review
    if (!r?.choices?.length || !r.next || r.phase !== 'confirm' || !r.tenant || !ready || why || sent.current === r.n) return
    sent.current = r.n
    patch(r.n, { phase: 'checking' })
    // The account can have been switched outside this tab since the last poll.
    const now = await authFetch('/api/vault/write-target', { cache: 'no-store' })
    const cur = latest.current
    if (cur.review?.n !== r.n) return // cancelled, or closed as out of date
    const stale = reviewStale(r, { ...cur, ref: getRef(), target: { checking: false, data: now.ok ? now.data : null } })
      || (getRefTenant() !== r.tenant && 'The account changed.')
    if (stale) {
      drop(stale)
      return
    }
    patch(r.n, { phase: 'saving' })
    setResult(r, { pending: true })
    let out
    try {
      const res = await tokenFetch(`/api/actions/${r.id}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: r.next }),
      })
      let body = null
      try { body = await res.json() } catch { /* non-json body */ }
      out = statusOutcome(res, body)
    } catch {
      out = { unknown: true, text: WRITE_UNKNOWN }
    }
    if (!out.ok) {
      setResult(r, { was: r.was, error: out.text })
      patch(r.n, { phase: 'failed', text: out.text, unknown: !!out.unknown })
      return
    }
    // Not optimistic: the row keeps what the list says until the list is read again.
    setResult(r, { was: r.was, next: r.next, label: r.choices.find(([key]) => key === r.next)[1], held: r.n })
    patch(r.n, { phase: 'done', old: out.old })
    await refetch()
    // A list that still shows the old status is read once more, past the
    // server's cache. Then its word is taken, so the row is never off for good.
    setTimeout(() => recheck(r, refetch), LIST_RECHECK_MS)
  }

  async function recheck(r, read) {
    await read()
    const key = resultKey(r.tenant, r.id)
    setResults((p) => (p[key]?.held === r.n ? { ...p, [key]: { ...p[key], held: 0 } } : p))
  }

  return { review, results, closedWhy, tenant, ready, listFailed: !!actionsApi.error, choose: next => patch(review.n, { next }), refresh: (r) => recheck(r, refreshFeeds), open, confirm, close: () => setReview(null) }
}

const BUSY = { checking: 'Checking the account…', saving: 'Sending the change to Infoblox…' }

function StatusReviewDrawer({ review: r, tenant, ready, rows, refresh, open, choose, confirm, close }) {
  const panelRef = useRef(null)
  const reopening = r.next === 'active'
  const picking = r.choices ? !r.fallback || !r.next : !!r.row.status_key
  const verb = picking ? 'Change status for' : reopening ? 'Reopen' : 'Resolve'
  // The list can lag behind the server's pre-read.
  const was = r.old && r.old !== r.was
    ? r.choices.find(([key]) => key === r.old)?.[1] || actionState({ status: r.old }).word
    : actionState(r.row).word
  const now = r.choices?.find(([key]) => key === r.next)?.[1] || (r.choices ? 'No changes available' : 'Checking…')
  const busy = BUSY[r.phase]
  const listed = rows.find((x) => x.id === r.id)
  const caughtUp = tenant === r.tenant && !!listed && rawStatus(listed) === r.next
  const result = r.phase === 'done' || r.phase === 'failed'
  const title = r.phase === 'done' ? picking ? 'Incident status changed' : `Incident ${reopening ? 'reopened' : 'resolved'}`
    : r.phase === 'failed' ? (r.unknown ? 'No clear answer from Infoblox' : 'Nothing was changed')
      : `${verb} this incident?`

  // The pressed button is disabled or gone in the next phase; keep focus here.
  useEffect(() => {
    if (r.phase !== 'confirm' || r.n > 1) panelRef.current?.focus({ preventScroll: true })
  }, [r.phase, r.n])

  const facts = [
    ['Account', r.account || 'Unknown. Nothing can be sent until Bloxsmith can read it.', r.account && r.tenant !== r.account ? r.tenant : ''],
    ['Incident', r.title],
    [result ? 'Status before' : 'Status now', was],
    [r.phase === 'failed' ? 'Status asked for' : 'Status after', picking && r.phase === 'confirm' && r.choices?.length ? (
      <Select aria-label="New status" value={r.next} onChange={e => choose(e.target.value)}>
        {r.choices.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </Select>
    ) : now],
    ...(r.needsRef && r.ref ? [['Change reference', r.ref]] : []),
    ['Sent through', 'Infoblox MCP'],
  ]
  return (
    <Drawer appearance="action" panelRef={panelRef} onClose={close} aria-label={title} aria-labelledby="status-review-title">
      <h2 id="status-review-title" className="text-copy font-semibold mb-3">{title}</h2>
      {r.phase === 'done' && (
        <p role="status" className="text-copy mb-3 break-words">{r.title} {was === now ? `was already ${now}` : `changed from ${was} to ${now}`} in {r.account}.</p>
      )}
      {r.phase === 'failed' && (
        <div role="alert" className="text-copy mb-3 text-crit break-words">
          <p>{r.text}</p>
          {!r.unknown && <p className="text-txt">The incident was not changed.</p>}
        </div>
      )}
      <dl className="text-copy space-y-2 mb-3">
        {facts.map(([k, v, more]) => (
          <div key={k} className="flex flex-col border-b border-line-2 pb-1.5">
            <dt className="text-note text-muted">{k}</dt>
            <dd className="break-words">{v}{more && <span className="block text-note text-muted break-all">{more}</span>}</dd>
          </div>
        ))}
      </dl>
      {!result && r.fallback && <p className="text-note text-muted mb-3">Could not read all status choices from Infoblox.</p>}
      {!result && !!r.next && <p className="text-note text-muted mb-3">This changes the real account. Only the incident’s status changes.</p>}
      {busy && <p role="status" className="text-note text-muted mb-3">{busy}</p>}
      {r.phase === 'done' && !caughtUp && (
        <p role="status" className="text-note text-warn mb-3">
          The list does not show this yet. Refresh it before you {picking ? 'change' : reopening ? 'resolve' : 'reopen'} this incident.
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {result ? (
          <>
            <Button onClick={close} label="Close" />
            {(r.unknown || (r.phase === 'done' && !caughtUp)) && <Button onClick={() => refresh(r)} label="Refresh the list" />}
            {r.phase === 'done' && <Button disabled={!caughtUp || !ready || !getGroups().automation} onClick={() => open(r.id)} label={picking ? 'Change status again' : reopening ? 'Resolve this incident' : 'Reopen this incident'} />}
          </>
        ) : (
          <>
            <Button onClick={close} label={r.phase === 'saving' ? 'Close' : 'Cancel'} />
            <Button variant="primary" disabled={!r.choices?.length || !!busy || !r.tenant || !ready} onClick={confirm} label={`${verb} this incident`} />
          </>
        )}
      </div>
    </Drawer>
  )
}

// ---------- action detail drawer ----------

// Infoblox sends who created an action, never who it belongs to.
const OWNER_UNKNOWN = 'Not recorded by Infoblox'

// The same modal machinery as DocsPanel, HeaderHelp and TenantManager, shared
// through lib/focusTrap.js for the reason HeaderHelp.jsx gives. Until this was added the drawer covered
// the page but took no focus: Tab kept walking the queue behind the scrim, and
// Escape did nothing.
function ActionDetailDrawer({ actionId, onClose }) {
  const detail = useApi(`/api/actions/${encodeURIComponent(actionId)}`)
  const panelRef = useRef(null)

  const action = detail.data?.action || detail.data

  // Focus goes to the panel when it opens, and back to the row that opened it
  // when it closes (the Drawer wrapper does both). The row outlives the drawer
  // (SocQueue stays mounted), so the drawer can hand focus back itself.
  return (
    <Drawer appearance="action" panelRef={panelRef} onClose={onClose} aria-label="Action detail" aria-labelledby="action-detail-title">
        <div className="flex items-center justify-between mb-3">
          <h2 id="action-detail-title" className="text-copy font-semibold">Action detail</h2>
          <Button onClick={onClose} label="Close" />
        </div>
        {detail.loading ? (
          <Skeleton h={200} />
        ) : detail.error || detail.data?.unavailable ? (
          <FeedUnavailable label="Couldn't load Action detail" reason={detail.error?.message || detail.data.unavailable} onRetry={detail.refetch} />
        ) : !action ? (
          <Empty>action not found</Empty>
        ) : (
          <>
          {/* The three a person asks about, in words, before what Infoblox sent as it is. */}
          <dl className="inc-facts" data-action-facts="">
            {[['Status', actionState(action).word], ['Priority', sevMeta(mcpSeverity(action), {}).label], ['Owner', OWNER_UNKNOWN]].map(([k, v]) => (
              <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
            ))}
          </dl>
          <dl className="text-copy space-y-2">
            {Object.entries(action).map(([k, v]) => (
              <div key={k} className="flex flex-col border-b border-line-2 pb-1.5">
                <dt className="text-note text-muted">{k}</dt>
                <dd className="font-mono break-words">{typeof v === 'object' ? JSON.stringify(v) : String(v ?? '—')}</dd>
              </div>
            ))}
          </dl>
          </>
        )}
    </Drawer>
  )
}

// ---------- action volume trend strip ----------

function ActionTrendStrip({ rows, loading, error, unavailable, reason, onRetry, panelId }) {
  const { byDay, byPriority } = useMemo(() => {
    const days = {}
    const pri = { low: 0, medium: 0, high: 0 }
    for (const r of rows) {
      const t = Date.parse(r.last_activity)
      if (!Number.isNaN(t)) {
        const d = new Date(t).toISOString().slice(0, 10)
        days[d] = (days[d] || 0) + 1
      }
      // The same mapping the queue uses, so these counts add up to the queue's
      // total and call each row what the queue calls it. Counting only
      // low/medium/high dropped every other row (225 here vs 228 in the queue).
      const sev = mcpSeverity(r)
      pri[sev] = (pri[sev] || 0) + 1
    }
    // The whole date is kept, not `date.slice(5)`: "01-27" is a machine's way of
    // writing a day, and it is also ambiguous outside the US. fmtShortDay turns
    // it into "Jan 27" for both the axis and the hover, reading the digits out of
    // the string rather than through Date, so no bar shifts by a timezone.
    const byDay = Object.entries(days)
      .sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .map(([date, count]) => ({ date, count }))
    return { byDay, byPriority: pri }
  }, [rows])
  const now = Date.now()

  return (
    <Card panelId={panelId} span={2} title="Action volume" note="by day">
      {loading ? (
        <ChartLoading type="timeBars" />
      ) : unavailable ? (
        <FeedUnavailable label="Couldn't load Action volume" reason={reason} onRetry={onRetry} />
      ) : error ? (
        <FeedUnavailable label="Couldn't load Action volume" reason={error.message || undefined} onRetry={onRetry} />
      ) : rows.length === 0 ? (
        <Empty>No suggested actions to show over time</Empty>
      ) : (
        <>
          <Chart
            type="timeBars"
            label="Action volume"
            data={byDay.map(({ date, count }) => ({
              name: date, value: count,
              ...(unfinishedBucket(date, 'day', now) ? { unfinished: true } : {}),
            }))}
            unit="actions"
            tickFormat={fmtShortDay}
          />
          <div className="flex items-center justify-between mt-2 text-note text-muted">
            <span>High {byPriority.high}</span>
            <span>Medium {byPriority.medium}</span>
            <span>Low {byPriority.low}</span>
            {Object.entries(byPriority).filter(([k, n]) => !['low', 'medium', 'high'].includes(k) && n > 0).map(([k, n]) => (
              <span key={k} className="capitalize">{k} {n}</span>
            ))}
          </div>
        </>
      )}
    </Card>
  )
}
