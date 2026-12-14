import TextInput from './ax/TextInput.jsx'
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
import { Component, Fragment, lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useApi } from '../lib/api.js'
import { COLORS, Empty, FetchError, FIELD_CLS } from './ui.jsx'
import DeleteCheck from './DeleteCheck.jsx'
import UndoAll from './UndoAll.jsx'
import ScrollBox from './ScrollBox.jsx'
import { DemoServerLine, JobLine, OlderDemos } from './RunRow.jsx'
import { canDelete, when } from '../lib/madeDelete.js'
import { arrange, buildItems, counts, jobHasLine, kindsPresent, SORTS } from '../lib/madeItems.js'
import { MACHINE_TEXT } from '../lib/machineText.js'
import { reloadList } from '../lib/listChange.js'
import { pageHeld } from '../lib/wizardState.js'
import { deletedWhen, RESTORE_KINDS } from '../lib/madeRestore.js'
import Select from './ax/Select.jsx'

const LEFT = 'The Infoblox account was switched'
const RestoreCheck = lazy(() => import('./RestoreCheck.jsx'))

// The restore check loads when it is asked for. When its file cannot be had,
// the list stays and says so, instead of the whole page reloading by itself.
class RestoreFile extends Component {
  state = { error: null }
  static getDerivedStateFromError(error) { return { error } }
  render() {
    const { error } = this.state
    if (!error) return this.props.children
    // Any other fault may come after a restore was sent, so it is not called harmless here.
    if (!/dynamically imported module|Importing a module script failed/i.test(String(error.message))) throw error
    return (
      <p className="flex flex-wrap items-center gap-3 py-2 text-copy text-txt">
        <span role="alert">The restore check could not load. Nothing was restored.</span>
        <button type="button" className="text-link underline" onClick={() => location.reload()}>Reload the page</button>
        <button type="button" className="text-link underline" onClick={this.props.onClose}>Close</button>
      </p>
    )
  }
}

const PAGE_WORDS = { address: 'Reserve an IP', dns: 'Add a DNS record', lists: 'Block or allow websites', editor: 'Create or edit an item', delete: 'Delete', restore: 'Restore' }
const CHIPS = [['there', 'Still there'], ['gone', 'Deleted'], ['all', 'All']]
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

function Chip({ on, onClick, children }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      className={`text-copy px-3 py-1.5 rounded-control border ${on ? 'bg-pick-bg border-border font-medium text-txt' : 'border-border text-muted hover:border-border-hover'}`}>
      {children}
    </button>
  )
}

export default function MadeList({ ro, empty }) {
  // Every 10 seconds, so something just made on the page shows without a reload.
  const api = useApi('/api/desk/runs', { poll: 10000, live: true })
  // Rows being checked, with their box open, or being deleted. Each stays, with
  // what it says, even after the list says the item is Deleted, until it is closed.
  const [held, setHeld] = useState({})
  // A switch of account empties the list. The last one stays while a change is
  // on its way or a row is held. Only the account in use now can be deleted on.
  const last = useRef(null)
  if (api.data || !(pageHeld() || Object.values(held).some(Boolean))) last.current = api.data
  const tenant = api.data?.tenant
  const runs = last.current?.runs ?? []
  const demo = last.current?.demo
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
  const [restore, setRestore] = useState(null)
  const feed = useRef(api)
  feed.current = api
  const reload = () => reloadList(feed)
  const restoreButton = useRef(null)
  const listRef = useRef(null)
  const [reveal, setReveal] = useState(null)

  function closeRestore() {
    setRestore(null)
    if (restoreButton.current?.isConnected) restoreButton.current.focus()
    else listRef.current?.focus()
  }
  function showRestored(id) {
    api.refetch()
    setStatus('there'); setQ(''); setKind(''); setSort('new'); setToggled({})
    setRestore(null)
    setReveal(id)
    listRef.current?.focus()
  }
  useEffect(() => {
    if (!reveal) return
    const target = [...(listRef.current?.querySelectorAll('[data-made-id]') || [])].find((el) => el.dataset.madeId === reveal)
    if (target) {
      target.closest('details').open = true
      target.focus()
      target.scrollIntoView({ block: 'nearest' })
      setReveal(null)
    }
  }, [reveal, api.data])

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
    const deleted = it.deletion?.object
    const hasCopy = deleted?.has_copy === true || (deleted?.before && Object.keys(deleted.before).length > 0)
    const canRestore = here(r) && deleted?.state === 'removed' && hasCopy && RESTORE_KINDS.has(it.kind)
    if (it.status === 'gone' && it.deletion && !it.jobOnly && !held[it.key]) return (
      <li key={it.key} data-made-item={it.key} data-status="gone" className="flex flex-wrap items-start gap-x-3 gap-y-1 py-3 px-3 border-t border-border text-copy">
        <div className="flex-[1_1_200px] min-w-0 [overflow-wrap:anywhere]">
          <span className="font-medium text-txt">{it.name}</span>
          <span className="block text-muted">{it.kindWord} · {hasCopy ? (it.deletedOn ? `Deleted ${deletedWhen(it.deletedOn)}` : 'Deleted · time not recorded') : 'Deleted before Bloxsmith kept a copy'}</span>
          <span className="block text-muted">{meta({ ...it, created: it.deleteRecord ? undefined : it.created, deletedOn: hasCopy ? undefined : it.deletedOn })}</span>
          {it.first && r.source && r.error && <span className="block" style={{ color: COLORS.warn }}>{r.error}</span>}
          {(it.deleteRecord || (it.first && r.source)) && r.note && <span className="block text-muted">{r.note}</span>}
          {deleted?.state === 'restored' && <span className="block text-muted">{deleted.new_id ? 'Already brought back with a new ID.' : deleted.error || 'Restore started. Check Infoblox before trying again.'}</span>}
        </div>
        {canRestore ? <button type="button" className="text-copy underline underline-offset-2 py-1 min-h-8" style={{ color: COLORS.link }} aria-label={`Restore ${it.name}`}
          onClick={(e) => { restoreButton.current = e.currentTarget; setRestore(it) }}>Restore</button>
          : <span className="text-muted">{deleted?.state === 'restored' ? 'Restore unavailable' : 'Cannot be restored'}</span>}
      </li>
    )
    return (
      <li key={it.key} data-made-item={it.key} data-made-id={it.o?.id} data-status={it.status} tabIndex={-1}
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
          {(canDel || held[it.key]) && <DeleteCheck kind={it.o.kind} id={it.o.id} what={it.name} ro={ro || (!here(r) && LEFT)} onDone={reload} onActive={(on) => setHeld((h) => ({ ...h, [it.key]: on }))} />}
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
      const job = line && <JobLine key={`job-${r.id}`} run={r} ro={ro} tenant={tenant} demo={demo} page="Make a change" onChanged={api.refetch} />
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
          <UndoAll runs={runs} tenant={tenant} ro={ro} refetch={reload} lead={lead} />
          <div className="flex flex-wrap items-center gap-2 pb-3" role="group" aria-label="Find in this list">
            <TextInput {...MACHINE_TEXT} type="search" aria-label="Search" placeholder="Search, e.g. 10.250 or db01"
              className={`${FIELD_CLS} min-w-[11rem] flex-1 max-w-xs`} value={q} onChange={(e) => setQ(e.target.value)} />
            <div className="flex gap-1.5" role="group" aria-label="Show">
              {CHIPS.map(([v, label]) => <Chip key={v} on={status === v} onClick={() => setStatus(v)}>{label}</Chip>)}
            </div>
            <Select aria-label="Kind" className={FIELD_CLS} value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="">All kinds</option>
              {kindsPresent(items).map((k) => <option key={k} value={k}>{k}</option>)}
            </Select>
            <Select aria-label="Sort" className={FIELD_CLS} value={sort} onChange={(e) => { setSort(e.target.value); setToggled({}) }}>
              {SORTS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
            </Select>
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
            <ScrollBox label="Scrollable list of what was made">
            <div ref={listRef} tabIndex={-1} data-made-list="">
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
            </ScrollBox>
            <p className="text-note text-muted pt-2" data-made-foot="">
              Showing {shown} of {c.all}. Deleted items stay in the list so you can see what was removed.
            </p>
          </>
        )}
      <OlderDemos api={{ ...api, data: last.current && { ...last.current, tenant } }} ro={ro} />
      {restore && (here(restore.run) || pageHeld()) && <RestoreFile onClose={closeRestore}><Suspense fallback={<p role="status" className="text-copy text-muted py-2">Getting the restore check…</p>}><RestoreCheck key={restore.key} item={restore} ro={ro} switched={!here(restore.run)} onClose={closeRestore} onShow={showRestored} /></Suspense></RestoreFile>}
      <FetchError error={api.error} stale={runs.length > 0} what="what was made here" />
    </>
  )
}
