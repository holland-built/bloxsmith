// What Bloxsmith made (or, with view "gone", deleted), from the runs record
// (go/internal/runs): one line per thing, newest day first. An Automate job is
// one line with its own Undo, and shows its items when asked. A delete record is
// folded into the item it deleted (lib/madeItems.js). The older demo servers
// follow the table.
// Undo is offered only on items recorded on the tenant in use now: a list id
// from another tenant could name a different list here, and a run with no
// tenant recorded (before 2026-11-13) could be from any of them.
import { Component, lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useApi } from '../lib/api.js'
import { FetchError } from './ui.jsx'
import DeleteCheck from './DeleteCheck.jsx'
import Select from './ax/Select.jsx'
import { Pager } from './ListParts.jsx'
import { PAGE_ROWS, pageOf } from '../lib/evidenceRows.js'
import UndoAll from './UndoAll.jsx'
import { DemoServerLine, JobRow, OlderDemos } from './RunRow.jsx'
import { canDelete } from '../lib/madeDelete.js'
import { formatTime, formatWhen } from '../lib/dates.js'
import { running, unclearJobs } from '../lib/latestJob.js'
import { arrange, buildItems, dayWord, jobHasLine, jobOf, jobWord, kindsPresent, listLines } from '../lib/madeItems.js'
import { reloadList } from '../lib/listChange.js'
import { pageHeld } from '../lib/wizardState.js'
import { RESTORE_KINDS } from '../lib/madeRestore.js'
import './automation.css'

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

/**
 * view: 'there' (still there) or 'gone' (deleted). `find` is what is typed in the
 * page's search, `onClear` empties it, and `onShowMade` goes to the made list.
 */
export default function MadeList({ ro, view, find, onClear, onShowMade }) {
  // Every 10 seconds, so something just made on the page shows without a reload.
  const api = useApi('/api/desk/runs', { poll: 10000, live: true })
  // Rows being checked, with their box open, or being deleted. Each stays, with
  // what it says, even after the list says the item is Deleted, until it is closed.
  const [held, setHeld] = useState({})
  // The checks whose box is open: that row's last cell takes the width of three.
  const [boxed, setBoxed] = useState({})
  // A switch of account empties the list. The last one stays while a change is
  // on its way or a row is held. Only the account in use now can be deleted on.
  const last = useRef(null)
  if (api.data || !(pageHeld() || Object.values(held).some(Boolean))) last.current = api.data
  const tenant = api.data?.tenant
  const runs = last.current?.runs ?? []
  const demo = last.current?.demo
  const here = (r) => !!tenant && r.tenant === tenant
  const elsewhere = (r, did) => {
    if (!tenant) return 'Cannot tell which account this is'
    return r.tenant ? `${did} on another account` : 'Account not recorded'
  }
  const [kind, setKind] = useState('')
  const [sort, setSort] = useState('new')
  const [asked, setPage] = useState(0)
  const [opened, setOpened] = useState({}) // jobs whose items are shown
  const [restore, setRestore] = useState(null)
  const feed = useRef(api)
  feed.current = api
  // Undo may finish after the user has left History and come back.
  // Refresh the list that is mounted when the response arrives.
  useEffect(() => {
    const refresh = () => feed.current.refetch()
    window.addEventListener('bx:undo-finished', refresh)
    return () => window.removeEventListener('bx:undo-finished', refresh)
  }, [])
  const reload = () => reloadList(feed)
  const restoreButton = useRef(null)
  const listRef = useRef(null)
  const [reveal, setReveal] = useState(null)
  // The other list starts as it comes. A restore on its way stays to the end.
  const [shownView, setShownView] = useState(view)
  if (shownView !== view) {
    setShownView(view)
    setKind(''); setSort('new')
    if (!pageHeld()) setRestore(null)
  }
  // Another list, search, kind or order starts at its first page.
  const narrowing = [view, find, kind, sort].join('|')
  const [askedFor, setAskedFor] = useState(narrowing)
  if (askedFor !== narrowing) { setAskedFor(narrowing); setPage(0) }

  function closeRestore() {
    setRestore(null)
    if (restoreButton.current?.isConnected) restoreButton.current.focus()
    else listRef.current?.focus()
  }
  function showRestored(id) {
    api.refetch()
    setKind(''); setSort('new')
    setRestore(null)
    onShowMade()
    setReveal(id)
    listRef.current?.focus()
  }
  const items = listLines(buildItems(runs, demo), view, unclearJobs(runs, tenant))
  const inView = items.filter((i) => i.status === view)
  // A row with its result open stays, even when it was the last one here.
  const nothing = inView.length === 0 && !items.some((i) => held[i.key])
  // Typing in the search or picking a kind opens the jobs that hold a match.
  const narrowed = !!find.trim() || !!kind
  const { groups } = arrange(items, { q: find, status: view, kind, sort, keep: held })
  // An item just brought back may be inside a job.
  const inJob = reveal && jobOf(items.find((i) => i.o?.id === reveal) ?? {})?.id

  useEffect(() => {
    if (!reveal) return
    if (inJob && !opened[inJob]) { setOpened((x) => ({ ...x, [inJob]: true })); return }
    const target = [...(listRef.current?.querySelectorAll('[data-made-id]') || [])].find((el) => el.dataset.madeId === reveal)
    if (target) {
      target.focus()
      target.scrollIntoView({ block: 'nearest' })
      setReveal(null)
    }
  }, [reveal, inJob, opened, api.data])

  const time = (it) => (!it.t ? 'Time not recorded' : sort === 'name' ? formatWhen(it.t) : formatTime(it.t))
  // The run's own error and note, once, on its first item; a whole job says them itself.
  const notes = (it) => {
    const r = it.run
    const own = it.deleteRecord || (it.first && r.source)
    return <>
      {it.note && <small className="calm-warn">{it.note[0].toUpperCase() + it.note.slice(1)}</small>}
      {own && r.error && <small className="calm-warn">{r.error}</small>}
      {own && r.note && <small>{r.note}</small>}
    </>
  }

  function goneRow(it) {
    const deleted = it.deletion?.object
    const hasCopy = deleted?.has_copy === true || (deleted?.before && Object.keys(deleted.before).length > 0)
    const canRestore = here(it.run) && deleted?.state === 'removed' && hasCopy && RESTORE_KINDS.has(it.kind)
    const why = !here(it.run) ? elsewhere(it.run, it.deleteRecord ? 'Deleted' : 'Made')
      : it.empty ? 'Nothing was made'
        : deleted?.state === 'restored' ? (deleted.new_id ? 'Already brought back' : 'Restore unavailable')
          : deleted && !hasCopy ? 'No copy was kept' : 'Cannot be restored'
    return (
      <tr key={it.key} data-made-item={it.key} data-status="gone">
        <th scope="row">
          {it.name}{notes(it)}
          {deleted?.state === 'restored' && !deleted.new_id && <small className="calm-warn">{deleted.error || 'Restore started. Check Infoblox before trying again.'}</small>}
        </th>
        <td>{it.kindWord}</td>
        <td>{time(it)}</td>
        <td className="calm-act">{canRestore
          ? <button type="button" aria-label={`Restore ${it.name}`} onClick={(e) => { restoreButton.current = e.currentTarget; setRestore(it) }}>Restore</button>
          : <span className="calm-why">{why}</span>}</td>
      </tr>
    )
  }

  // Why an item still there has no Undo of its own.
  function whyNot(it) {
    if (it.empty) return it.run.status === 'building' ? 'Undo comes when it ends' : 'Nothing recorded to undo'
    if (!here(it.run)) return elsewhere(it.run, it.deleteRecord ? 'Deleted' : 'Made')
    if (running(it.run)) return it.run.status === 'building' ? 'Undo comes when it ends' : 'Being removed'
    if (it.o.kind === 'demo_server') return jobOf(it) ? 'Undo the whole job' : 'See Older demo servers'
    if (it.o.state !== 'created') return jobOf(it) ? 'Undo the whole job' : 'Check it in Infoblox'
    return 'Remove it in Infoblox'
  }

  function thereRow(it, inside) {
    const r = it.run
    // Nothing is offered while a change is still running: what it makes is not all recorded yet.
    const canDel = it.o && !running(r) && it.o.state === 'created' && canDelete(it.o.kind) && here(r) && it.status === 'there'
    const undo = canDel || held[it.key]
    const wide = !!boxed[it.key]
    return (
      <tr key={it.key} data-made-item={it.key} data-made-id={it.o?.id} data-status={it.status} tabIndex={-1} className={inside ? 'calm-in' : undefined}>
        <th scope="row">
          {it.name}
          {it.status === 'gone' && <small>Deleted</small>}
          {it.empty && !['built', 'removed'].includes(r.status) && <small className={r.status === 'building' ? undefined : 'calm-warn'}>{r.status === 'building' ? 'Still running' : r.status === 'removing' ? 'Being removed' : 'Did not finish'}</small>}
          {it.empty && r.status !== 'building' && !r.error && <small className="calm-warn">It ended without a clear record. <a href="#audit">Look in History</a></small>}
          {it.empty ? <>{r.error && <small className="calm-warn">{r.error}</small>}{r.note && <small>{r.note}</small>}</> : notes(it)}
          {it.o?.kind === 'demo_server' && <ul className="calm-server"><DemoServerLine o={it.o} info={demo?.[it.o.id]} /></ul>}
        </th>
        {!wide && <td key="kind">{it.kindWord}</td>}
        {!wide && <td key="when">{time(it)}</td>}
        <td key="do" className={wide ? 'calm-open' : 'calm-act'} colSpan={wide ? 3 : 1} data-no-delete={undo ? undefined : ''}>
          {undo
            ? <DeleteCheck kind={it.o.kind} id={it.o.id} what={it.name} word="Undo" asLink ro={ro || (!here(r) && LEFT)} onDone={reload}
              onActive={(on) => setHeld((h) => ({ ...h, [it.key]: on }))} onShown={(on) => setBoxed((b) => (!!b[it.key] === on ? b : { ...b, [it.key]: on }))} />
            : <span className="calm-why">{whyNot(it)}</span>}
        </td>
      </tr>
    )
  }

  // The lines, a job with its items as one, and then the rows of this page, the only ones drawn.
  const lines = []
  for (const g of groups) {
    const jobs = new Map()
    for (const it of g.items) {
      const job = view === 'there' && !it.empty ? jobOf(it) : null
      // One item with nothing else to say is its own line, with its own Undo.
      if (job && (job.objects.length > 1 || job.status !== 'built' || job.error || job.note || it.o.kind === 'demo_server') && jobHasLine(job)) {
        const open = opened[job.id] ?? narrowed
        if (!jobs.has(job.id)) {
          const mine = g.items.filter((x) => x.run.id === job.id)
          jobs.set(job.id, { day: g.label, items: mine, draw: [() =>
            <JobRow key={`job-${job.id}`} run={job} ro={ro} tenant={tenant} demo={demo} kind={jobWord(job)} time={time(it)} onChanged={() => window.dispatchEvent(new Event('bx:undo-finished'))}
              more={<button type="button" className="calm-more" aria-expanded={open} aria-label={`${mine.length === 1 ? '1 item' : `${mine.length} items`} in ${job.title}`} onClick={() => setOpened((x) => ({ ...x, [job.id]: !open }))}>{mine.length === 1 ? '1 item' : `${mine.length} items`}</button>} />,
          ] })
          lines.push(jobs.get(job.id))
        }
        if (open || held[it.key]) jobs.get(job.id).draw.push(() => thereRow(it, true))
        continue
      }
      lines.push({ day: g.label, items: [it], draw: [() => it.status === 'gone' && view === 'gone' && !held[it.key] ? goneRow(it) : thereRow(it)] })
    }
  }
  // An item just brought back opens the page it is on.
  const found = reveal ? lines.findIndex((l) => l.items.some((i) => i.o?.id === reveal)) : -1
  const page = pageOf(lines, found < 0 ? asked : Math.floor(found / PAGE_ROWS))
  if (found >= 0 && page.at !== asked) setPage(page.at)
  // One flat list of rows, so a check that is open keeps its place and its answer
  // when the line moves to another day, and stays in sight on every page.
  const rows = []
  let day = null
  lines.forEach((l, i) => {
    if ((i < page.from - 1 || i >= page.to) && !l.items.some((it) => held[it.key])) return
    if (sort !== 'name' && l.day !== day) rows.push(<tr key={`day-${l.day}`} className="calm-group" data-made-group={l.day}><th scope="colgroup" colSpan={4}>{l.day === 'No date' ? 'Time not recorded' : dayWord(l.day)}<span>{lines.filter((x) => x.day === l.day).length}</span></th></tr>)
    day = l.day
    rows.push(...l.draw.map((row) => row()))
  })
  const flip = (to, back) => setSort(sort === to ? back : to)
  const word = view === 'gone' ? 'deleted' : 'made'

  return (
    <>
      {!nothing && <div>
        <table className="calm made-table" ref={listRef} tabIndex={-1} data-made-list={view} aria-label={view === 'gone' ? 'Deleted' : 'Made in Bloxsmith'}>
          <thead><tr>
            <th scope="col" aria-sort={sort === 'name' ? 'ascending' : undefined}><button type="button" title="Sort by name" onClick={() => flip('name', 'new')}>Item</button></th>
            <th scope="col" className="made-kind">
              <Select aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="">Kind</option>
                {kindsPresent(inView).map((k) => <option key={k} value={k}>{k}</option>)}
              </Select>
            </th>
            <th scope="col" className="made-when" aria-sort={sort === 'old' ? 'ascending' : undefined}><button type="button" title="Newest or oldest first" onClick={() => flip('old', 'new')}>{view === 'gone' ? 'Deleted' : 'When'}</button></th>
            <th scope="col" className="made-do"><span className="sr-only">{view === 'gone' ? 'Restore' : 'Undo'}</span></th>
          </tr></thead>
          <tbody>
            {rows}
            {rows.length === 0 && <tr><td colSpan={4} data-made-none="">Nothing matches. <button type="button" className="text-link" onClick={() => { onClear(); setKind('') }}>Show everything</button></td></tr>}
          </tbody>
        </table>
        <Pager page={page} onPage={setPage} what={`things ${word}`} of={lines.length.toLocaleString('en-US')} />
      </div>}
      {nothing && api.loading && !api.data && <p role="status" className="calm-none">Reading what was {word}…</p>}
      {nothing && api.data && !(view === 'there' && api.data.older_demos?.length) && <p className="calm-none">Nothing {word} in Bloxsmith {view === 'gone' || runs.length === 0 ? 'yet' : 'is still there'}.</p>}
      {view === 'there' && <UndoAll runs={runs} tenant={tenant} ro={ro} refetch={reload} />}
      {view === 'there' && <OlderDemos api={{ ...api, data: last.current && { ...last.current, tenant } }} ro={ro} />}
      {restore && (here(restore.run) || pageHeld()) && <RestoreFile onClose={closeRestore}><Suspense fallback={<p role="status" className="text-copy text-muted py-2">Getting the restore check…</p>}><RestoreCheck key={restore.key} item={restore} ro={ro} switched={!here(restore.run)} onClose={closeRestore} onShow={showRestored} /></Suspense></RestoreFile>}
      <FetchError error={api.error} stale={runs.length > 0} what={`what was ${word} here`} />
    </>
  )
}
