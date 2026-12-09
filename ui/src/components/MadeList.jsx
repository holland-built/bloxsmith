// What Bloxsmith made and deleted, from the runs record (go/internal/runs).
// The caller wraps it in its own <Card> with a literal title, so "Arrange this
// page" can name the panel (arrangeNames.test.js).
// One line per thing (lib/madeItems.js): its name, when and where it was made,
// its kind, and whether it is still there. A delete record is folded into the
// item it deleted. Lines are grouped under headings that open and close (by day,
// or by kind), with a search, a Still there / Deleted / All choice, a kind
// filter and a sort above them. Delete is on each item still there. An
// Automate job's whole Remove is on a line of its own at the head of the job's
// items in its group; the older demo servers follow the list.
// Delete is offered only on items recorded on the tenant in use now: a list id
// from another tenant could name a different list here, and a run with no
// tenant recorded (before 2026-11-13) could be from any of them.
import { Fragment, useState } from 'react'
import { useApi } from '../lib/api.js'
import { COLORS, Empty, FetchError, FIELD_CLS } from './ui.jsx'
import DeleteCheck from './DeleteCheck.jsx'
import UndoAll from './UndoAll.jsx'
import { DemoServerLine, JobLine, OlderDemos } from './RunRow.jsx'
import { canDelete, when } from '../lib/madeDelete.js'
import { arrange, buildItems, counts, jobHasLine, kindsPresent, SORTS } from '../lib/madeItems.js'
import { MACHINE_TEXT } from '../lib/machineText.js'

const PAGE_WORDS = { address: 'Automate', dns: 'Automate', lists: 'Site lists', editor: 'Automate', delete: 'Delete' }
const CHIPS = [['there', 'Still there'], ['gone', 'Deleted'], ['all', 'All']]
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

function Chip({ on, onClick, children }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      className={`text-copy px-3 py-1.5 rounded-control border ${on ? 'bg-field font-medium text-txt' : 'border-border text-muted hover:border-border-hover'}`}
      style={on ? { borderColor: COLORS.link } : undefined}>
      {children}
    </button>
  )
}

export default function MadeList({ ro, empty }) {
  // Every 10 seconds, so something just made on the page shows without a reload.
  const api = useApi('/api/desk/runs', { poll: 10000, live: true })
  const tenant = api.data?.tenant
  const runs = api.data?.runs ?? []
  const demo = api.data?.demo
  const here = (r) => !!tenant && r.tenant === tenant
  const elsewhere = (r) => {
    if (!tenant) return 'cannot tell which account this is'
    return r.tenant ? 'another account' : 'account not recorded'
  }
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('there')
  const [kind, setKind] = useState('')
  const [sort, setSort] = useState('new')
  // Groups the person opened or closed by hand. Untouched, the first one is open.
  const [toggled, setToggled] = useState({})
  // Rows whose delete-what-is-inside box is open: the box (and its result) stays
  // even after the list says the item is Deleted, until it is closed.
  const [held, setHeld] = useState({})

  const items = buildItems(runs, demo)
  const c = counts(items)
  const { groups, shown } = arrange(items, { q, status, kind, sort, keep: held })

  const meta = (it) => {
    const r = it.run
    return [
      when(it.created), PAGE_WORDS[it.source] || (it.deleteRecord ? 'Delete' : ''),
      it.deletedOn && `deleted ${when(it.deletedOn)}`,
      !here(r) && elsewhere(r),
      it.note,
    ].filter(Boolean).join(', ')
  }

  const row = (it) => {
    const r = it.run
    const canDel = it.o && it.o.state === 'created' && canDelete(it.o.kind) && here(r) && it.status === 'there'
    // A kind with no delete on this page: say so, since there is no button to explain it.
    const noDelete = it.o && it.status === 'there' && it.o.state === 'created' && it.o.kind !== 'demo_server' && !canDelete(it.o.kind) && here(r)
    return (
      <li key={it.key} data-made-item={it.key} data-status={it.status}
        className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2 pl-8 pr-3 border-t border-border text-copy">
        <div className="flex-[3_1_16rem] min-w-0 break-words">
          <span className="text-txt">{it.name}</span>
          <span className="block text-note text-muted">{meta(it)}</span>
          {it.first && r.source && r.error && <span className="block text-note" style={{ color: COLORS.warn }}>{r.error}</span>}
          {it.first && r.source && r.source !== 'delete' && r.note && <span className="block text-note text-muted">{r.note}</span>}
          {noDelete && <span className="block text-note text-muted" data-no-delete="">Bloxsmith cannot delete this kind here. Remove it in Infoblox.</span>}
          {it.deleteRecord && r.note && <span className="block text-note text-muted">{r.note}</span>}
        </div>
        <div className="flex-[1_1_8rem] min-w-0 text-muted">{it.kindWord}</div>
        <div className="flex-[1_1_8rem] min-w-0" style={{ color: it.status === 'there' ? COLORS.ok : undefined }}>
          <span className={it.status === 'there' ? '' : 'text-muted'}>{it.statusWord || (it.status === 'there' ? 'Still there' : 'Deleted')}</span>
        </div>
        <div className="flex-[0_0_auto] min-w-[5.5rem] max-w-full flex justify-end has-[[data-delete-open]]:basis-full">
          {(canDel || held[it.key]) && <DeleteCheck kind={it.o.kind} id={it.o.id} what={it.name} ro={ro} onDone={api.refetch} onActive={(on) => setHeld((h) => ({ ...h, [it.key]: on }))} />}
        </div>
        {it.o?.kind === 'demo_server' && (
          <ul className="basis-full text-note text-muted"><DemoServerLine o={it.o} info={demo?.[it.o.id]} /></ul>
        )}
      </li>
    )
  }

  const body = (g) => {
    const seen = new Set()
    return g.items.map((it) => {
      const r = it.run
      const line = !r.source && !seen.has(r.id) && jobHasLine(r)
      seen.add(r.id)
      const job = line && <JobLine key={`job-${r.id}`} run={r} ro={ro} tenant={tenant} demo={demo} page="Automate" onChanged={api.refetch} />
      return <Fragment key={it.key}>{job}{!(it.jobOnly && !r.source) && row(it)}</Fragment>
    })
  }

  const lead = (
    <p className="text-copy text-txt" data-made-counts="">
      <b className="font-semibold" style={{ color: COLORS.warn }}>{c.there} still there</b> · {c.deleted} deleted · {c.all} made in all
    </p>
  )
  const clear = () => { setQ(''); setStatus('all'); setKind('') }

  return (
    <>
      {runs.length > 0 && (
        <>
          <UndoAll runs={runs} tenant={tenant} ro={ro} refetch={api.refetch} lead={lead} />
          <div className="flex flex-wrap items-center gap-2 pb-3" role="group" aria-label="Find in this list">
            <input {...MACHINE_TEXT} type="search" aria-label="Search" placeholder="Search, e.g. 10.250 or db01"
              className={`${FIELD_CLS} min-w-[11rem] flex-1 max-w-xs`} value={q} onChange={(e) => setQ(e.target.value)} />
            <div className="flex gap-1.5" role="group" aria-label="Show">
              {CHIPS.map(([v, label]) => <Chip key={v} on={status === v} onClick={() => setStatus(v)}>{label}</Chip>)}
            </div>
            <select aria-label="Kind" className={FIELD_CLS} value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="">All kinds</option>
              {kindsPresent(items).map((k) => <option key={k} value={k}>{k}</option>)}
            </select>
            <select aria-label="Sort" className={FIELD_CLS} value={sort} onChange={(e) => { setSort(e.target.value); setToggled({}) }}>
              {SORTS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
            </select>
          </div>
        </>
      )}
      {runs.length === 0
        ? (!api.loading && !api.error && <Empty>{empty}</Empty>)
        : (
          <>
            {groups.length === 0 && (
              <p className="text-note text-muted py-2" data-made-none="">
                Nothing matches.{' '}
                <button type="button" className="underline underline-offset-2" style={{ color: COLORS.link }} onClick={clear}>Show everything</button>
              </p>
            )}
            <div data-made-list="">
              {groups.map((g, i) => {
                const open = toggled[g.label] ?? i === 0
                return (
                  <details key={g.label} className="group border-t border-border" data-made-group={g.label} open={open}
                    onToggle={(e) => {
                      const now = e.currentTarget.open
                      if (now !== open) setToggled((t) => ({ ...t, [g.label]: now }))
                    }}>
                    <summary className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-1 py-2.5 cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                      <span aria-hidden="true" className="text-muted group-open:rotate-90 inline-block w-4">▸</span>
                      <span className="font-semibold text-txt text-copy min-w-[7rem]">{g.label}</span>
                      <span className="text-note text-muted">
                        {plural(g.items.filter((x) => !x.jobOnly).length, 'item', 'items')}
                        {g.there > 0 ? ` · ${g.there} still there` : ''}
                      </span>
                    </summary>
                    <ul>{body(g)}</ul>
                  </details>
                )
              })}
            </div>
            <p className="text-note text-muted pt-2" data-made-foot="">
              Showing {shown} of {c.all}. Deleted items stay in the list so you can see what was removed.
            </p>
          </>
        )}
      <OlderDemos api={api} ro={ro} />
      <FetchError error={api.error} stale={runs.length > 0} what="what was made here" />
    </>
  )
}
