import Button from '../components/ax/Button.jsx'
import TextInput from '../components/ax/TextInput.jsx'
// "Cloud: planned vs built" on the Network page: pick the IP space that holds
// the plan, and its subnets are compared with what cloud discovery found
// (GET /api/ipam/cloud-plan, go/internal/dashboard/cloudplan.go). Read-only.
//
// Nothing old is ever left on screen: the space and a refresh count are in the
// url, so useApi drops the last answer as soon as either changes, and a failed
// request shows as incomplete even when an earlier one worked.
import { useId } from 'react'
import { Card, Empty, FeedUnavailable, FIELD_CLS, FOCUS_RING, Skeleton } from '../components/ui.jsx'
import { DataTable } from '../components/DataTable.jsx'
import { setHashParams } from '../lib/hash.js'
import { DASH } from '../lib/measured.js'
import { MACHINE_TEXT } from '../lib/machineText.js'
import Select from '../components/ax/Select.jsx'

const NO_ROWS = Object.freeze([])
// Rows to a page; every row is reachable by Previous and Next or by the search.
const PAGE = 100
const SEARCHED = ['prefix', 'plan_name', 'cloud', 'account', 'network', 'cloud_name', 'owner']
const UNAVAILABLE = 'Cloud: planned vs built unavailable'
const incomplete = (api) => (api.error ? `Incomplete: ${api.error.message}. Nothing is compared.` : `Incomplete: ${api.data?.error}`)

// Shape and word as well as colour, so the state never rests on colour alone.
const STATE = {
  not_planned: { mark: '▲', word: 'Not planned', cls: 'text-warn' },
  not_built: { mark: '○', word: 'Not built', cls: 'text-muted' },
  built: { mark: '●', word: 'Built', cls: '' },
}

const FILTERS = [
  { id: 'all', word: 'All', keep: () => true },
  { id: 'not_planned', word: 'Not planned', keep: (r) => r.state === 'not_planned', warn: true },
  { id: 'not_built', word: 'Not built', keep: (r) => r.state === 'not_built' },
  { id: 'built', word: 'Built', keep: (r) => r.state === 'built' },
  { id: 'check', word: 'Check', keep: (r) => r.matches > 1, warn: true },
]

const text = (v) => v || DASH

const COLUMNS = [
  { key: 'state', label: 'State', render: (v) => <span className={`whitespace-nowrap ${STATE[v]?.cls}`}><span aria-hidden="true">{STATE[v]?.mark} </span>{STATE[v]?.word}</span> },
  { key: 'prefix', label: 'Network', mono: true },
  { key: 'plan_name', label: 'Plan name', render: text },
  { key: 'cloud', label: 'Cloud', render: (v, r) => (v ? <span title={[r.detail, r.owner && `Owner ${r.owner}`].filter(Boolean).join(' · ') || undefined}>{v}</span> : DASH) },
  { key: 'account', label: 'Account', render: text },
  { key: 'network', label: 'VPC / network', render: text, grow: true },
  { key: 'cloud_name', label: 'Cloud name', render: text },
  { key: 'check', label: 'Check', render: (v) => (v ? <span className="text-warn whitespace-nowrap" title="This planned range was found in more than one place, so the plan cannot say which one it meant.">{v}</span> : DASH) },
]

// `filtering` is the page's, so switching between Novice and Advanced keeps the
// filter, the search and the page. Each space starts with none.
function Report({ space, report, filtering }) {
  const [kept, setKept] = filtering
  const { filter, q, page } = kept.space === space ? kept : { filter: 'all', q: '', page: 0 }
  const change = (next) => setKept({ space, filter, q, page, ...next })
  const d = report.data
  if (report.loading) return <Skeleton h={220} />
  if (report.error || d?.status !== 'ok') {
    // An unknown space is said as it is; anything else is a read that did not finish.
    const reason = d?.status === 'error' && !report.error ? d.error : incomplete(report)
    return <FeedUnavailable label={UNAVAILABLE} reason={reason} />
  }
  const rows = (d.rows ?? NO_ROWS).map((r) => ({ ...r, check: r.matches > 1 ? `${r.matches} places` : '' }))
  const want = q.trim().toLowerCase()
  const shown = rows.filter(FILTERS.find((f) => f.id === filter).keep)
    .filter((r) => !want || SEARCHED.some((k) => String(r[k] ?? '').toLowerCase().includes(want)))
  const pages = Math.max(1, Math.ceil(shown.length / PAGE))
  // A refresh can leave fewer pages than the one being read.
  const at = Math.min(page, pages - 1)
  const pageRows = shown.slice(at * PAGE, (at + 1) * PAGE)
  return (
    <>
      {d.planned === 0 && <p className="text-copy mb-1">This IP space has no networks.</p>}
      {d.discovered === 0 && <p className="text-copy mb-1">No cloud networks have been discovered.</p>}
      {rows.length > 0 && (
        <>
          <div role="group" aria-label="Show" className="flex flex-wrap gap-1 mb-2">
            {FILTERS.map((f) => {
              const n = rows.filter(f.keep).length
              return (
                <button
                  key={f.id}
                  type="button"
                  aria-pressed={filter === f.id}
                  onClick={() => change({ filter: f.id, page: 0 })}
                  className={`px-3 py-1 rounded-control border cursor-pointer text-copy ${filter === f.id ? 'border-accent bg-accent/15' : 'border-transparent hover:bg-fill-row-hover'} ${FOCUS_RING}`}
                >
                  <b className={`text-figure tabular-nums ${f.warn && n ? 'text-warn' : ''}`}>{n.toLocaleString()}</b> {f.word}
                </button>
              )
            })}
          </div>
          <TextInput {...MACHINE_TEXT}
            type="search"
            aria-label="Search networks"
            placeholder="Address, name, account or VPC"
            value={q}
            onChange={(e) => change({ q: e.target.value, page: 0 })}
            className={`${FIELD_CLS} w-[260px] max-w-full mb-2`}
          />
          <DataTable rows={pageRows} columns={COLUMNS} rowKey={(r) => r.id} rowCap={PAGE} maxHeight={420} emptyText="No networks match" />
          {pages > 1 && (
            <div className="mt-2 flex items-center justify-end gap-3 text-note">
              <button type="button" className="text-link disabled:opacity-40 disabled:cursor-not-allowed" disabled={at === 0} onClick={() => change({ page: at - 1 })}>Previous</button>
              <span className="text-muted">Page {at + 1} of {pages} · {shown.length.toLocaleString()} networks</span>
              <button type="button" className="text-link disabled:opacity-40 disabled:cursor-not-allowed" disabled={at === pages - 1} onClick={() => change({ page: at + 1 })}>Next</button>
            </div>
          )}
        </>
      )}
      {rows.length === 0 && <Empty>Nothing to compare.</Empty>}
    </>
  )
}

// The two reads come from the page (lib/cloudPlanReads.js), each its own prop,
// so the line under the panel can say where it came from (CardGrid looks for them).
export default function CloudPlan({ panelId, hp, spaces, report, onRefresh, filtering }) {
  const id = useId()
  const space = hp.plan || ''
  const list = spaces.data?.spaces ?? NO_ROWS
  const spacesFailed = !spaces.loading && (spaces.error || spaces.data?.status !== 'ok')

  return (
    <Card panelId={panelId} span={4} title="Cloud: planned vs built">
      {spacesFailed ? (
        <FeedUnavailable label={UNAVAILABLE} reason={incomplete(spaces)} />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mb-3">
            <label htmlFor={id} className="text-copy">Planned IP space</label>
            <Select
              id={id}
              className={`${FIELD_CLS} max-w-full min-w-0`}
              value={space}
              disabled={spaces.loading}
              onChange={(e) => setHashParams('network', { ...hp, plan: e.target.value || undefined, focus: undefined })}
            >
              <option value="">{spaces.loading ? 'Loading…' : 'Choose…'}</option>
              {space && !list.some((s) => s.id === space) && <option value={space}>{space}</option>}
              {list.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
            {space && <Button onClick={onRefresh} className="ax-button-field" label="Refresh" />}
          </div>
          {space ? <Report key={space} space={space} report={report} filtering={filtering} /> : <Empty>Pick the IP space that holds your plan.</Empty>}
        </>
      )}
    </Card>
  )
}
