// Undo all on Made with Bloxsmith (owner, 2026-12-09). Checks every item still
// listed for this account with the same server check each row's Delete uses,
// shows one summary, asks once, then deletes one item at a time, newest first,
// and says what happened to each. The logic is in lib/undoAll.js.
import { Fragment, useEffect, useRef, useState } from 'react'
import { COLORS } from './ui.jsx'
import Button from './ax/Button.jsx'
import { authFetch } from '../lib/authFetch.js'
import { checkDelete, confirmDelete } from '../lib/madeDelete.js'
import { checkAll, collectItems, needsRetry, recordGone, rowFor, runBatch, shownName, tally } from '../lib/undoAll.js'
import { useRefGate } from '../lib/refGate.js'
import { useHold } from '../lib/useHold.js'
import { InsideList } from './DeleteCheck.jsx'
import { Paged } from './ListParts.jsx'

const name = shownName
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`
const DEMO_LEFT = 'Use Remove on each demo server separately.'

async function writable() {
  const r = await authFetch('/api/vault/write-target', { cache: 'no-store' })
  const d = r.ok ? r.data : null
  // Unknown is not read-only: the server refuses a write it should not take.
  return !(d && d.known && d.writable === false)
}

const FATE = {
  will: ['Will be deleted', COLORS.ok],
  gone: ['Already gone', undefined],
}
const RESULT = {
  deleted: ['Deleted', COLORS.ok], gone: ['Already gone', undefined], working: ['Deleting…', undefined],
  failed: ['Failed', COLORS.crit], unknown: ['No answer', COLORS.warn], changed: ['Not deleted', COLORS.warn],
  skipped: ['Not deleted', COLORS.warn], interrupted: ['Stopped', COLORS.crit],
}

export default function UndoAll({ runs, tenant, ro, refetch, lead }) {
  const gate = useRefGate()
  const { items, demos } = collectItems(runs, tenant)
  const [phase, setPhase] = useState('idle') // idle, checking, summary, running, done
  useHold(phase === 'running')
  const [rows, setRows] = useState([])
  const [note, setNote] = useState('')
  // Whether the list has been reloaded since the run finished.
  const [refresh, setRefresh] = useState('no') // no, busy, yes, failed
  const tenantNow = useRef(tenant)
  const checkedTenant = useRef('')
  const going = useRef(false)
  const cancelRef = useRef(null)
  const openerRef = useRef(null)
  tenantNow.current = tenant

  // Keyboard: the summary opens with focus on Cancel, as Delete's step does.
  useEffect(() => { if (phase === 'summary') cancelRef.current?.focus() }, [phase])

  if (phase === 'idle' && items.length === 0) {
    if (!lead && demos === 0) return null
    return (
      <div className="flex flex-col gap-1 pb-3" data-undo-all="">
        {lead}
        {demos > 0 && <p className="text-note text-muted">{DEMO_LEFT}</p>}
      </div>
    )
  }

  async function start(e) {
    if (going.current) return
    openerRef.current = e.currentTarget
    going.current = true
    setPhase('checking')
    setNote('')
    setRefresh('no')
    checkedTenant.current = tenant
    try {
      const done = await checkAll(items, checkDelete)
      // What the check found gone is recorded now, so the list stops saying
      // "still there" even when there is nothing to delete.
      const rec = await recordGone(done, {
        del: confirmDelete, canWrite: writable,
        sameAccount: async () => tenantNow.current === checkedTenant.current,
      })
      setRows(rec.rows)
      setPhase('summary')
      if (rec.recorded > 0) refetch?.()
    } catch (err) {
      setNote(`The check stopped because of an error${err?.message ? ` (${err.message})` : ''}. Nothing was deleted. Try again.`)
      setPhase('idle')
    } finally {
      going.current = false
    }
  }

  function close() {
    setPhase('idle')
    setRows([])
    setNote('')
    refetch?.()
    setTimeout(() => openerRef.current?.focus?.(), 0)
  }

  // The batch is the rows on screen when the user confirmed: nothing added to
  // the list since, and no other account, can join it.
  async function run(batch) {
    if (going.current) return
    // Two tabs could otherwise run it at once. Without the lock there is no
    // way to tell, so it does not run.
    if (!globalThis.navigator?.locks) {
      setNote("This browser cannot stop two tabs running Undo all at once, so it will not run. Nothing was deleted. Use each item's own Delete.")
      return
    }
    going.current = true
    setPhase('running')
    setNote('')
    try {
      await navigator.locks.request('bloxsmith-undo-all', { ifAvailable: true }, async (lock) => {
        if (!lock) { setNote('Undo all is already running in another tab. Nothing was deleted here.'); setPhase('summary'); return }
        const out = await runBatch(batch, {
          check: checkDelete, del: confirmDelete, canWrite: writable,
          sameAccount: async () => tenantNow.current === checkedTenant.current,
          onRow: (i, row) => setRows((rs) => rs.map((x, j) => (j === i ? row : x))),
        })
        setRows(out)
        setPhase('done')
      })
    } catch (err) {
      // The lock request or a helper failed outside any one item: keep the
      // results so far and say so.
      setNote(`Undo all stopped because of an error${err?.message ? ` (${err.message})` : ''}. Check the list below before trying again.`)
      setPhase('done')
    } finally {
      // The list is not reloaded here: the result panel offers Refresh, and
      // Close reloads it too, so a deleted item shows as Deleted.
      going.current = false
    }
  }

  // Something inside a container that stayed was deleted from its own Delete:
  // check that container again, so it shows Delete-ready once it is empty, and
  // reload the list.
  async function insideDeleted(row) {
    const r = await checkDelete(row.kind, row.id)
    setRows((rs) => rs.map((x) => (x.kind === row.kind && x.id === row.id ? rowFor(x, r) : x)))
    refetch?.()
  }

  async function refreshList() {
    setRefresh('busy')
    let ok = false
    try { ok = await refetch?.() !== false } finally { setRefresh(ok ? 'yes' : 'failed') }
  }

  const t = tally(rows)
  const gridNames = rows.filter((r) => r.fate === 'will' && r.inGrid).map(name)
  const results = rows.filter((r) => r.result)
  const ok = results.filter((r) => r.result === 'deleted').length
  const bad = results.filter((r) => r.result !== 'deleted' && r.result !== 'gone').length
  const retryRows = rows.filter(needsRetry)
  const stoppedAt = rows.find((r) => r.result === 'interrupted')
  const notTried = rows.filter((r) => r.result === 'skipped').length
  const btn = 'text-note px-3 py-1 rounded-control border border-border text-txt hover:border-border-hover'
  const active = phase !== 'idle' && phase !== 'checking'

  // What one row says and in which colour: a result once there is one, else
  // what would happen. Stays is in the warning colour.
  const say = (r) => {
    if (!r.result && r.fate === 'gone') {
      if (r.recorded) return ['Already gone from Infoblox. The list is updated.', undefined]
      if (r.recordWhy) return [`Already gone from Infoblox, but the list was not updated: ${r.recordWhy}`, COLORS.warn]
    }
    const [text, color] = r.result ? RESULT[r.result] : (r.fate === 'stays' ? [`Stays: ${r.why}`, COLORS.warn] : FATE[r.fate] || ['', undefined])
    // A failure always says what went wrong; with no reason it says so.
    const why = r.result && (r.note || (['failed', 'unknown', 'interrupted', 'changed', 'skipped'].includes(r.result) ? 'no reason was given' : ''))
    return [`${text}${why ? `: ${why}` : ''}`, color]
  }
  const table = (list, label) => (
    <Paged rows={list} what="items" narrowed={label}>{(on) => <table className="w-full text-note border-collapse">
      <thead className="sr-only"><tr><th>Item</th><th>What happens</th></tr></thead>
      <tbody>
        {/* Every row stays, so a Delete open inside one is not lost by turning the page. */}
        {list.map((r) => {
          const off = !on.includes(r)
          const [text, color] = say(r)
          const listed = !r.result && r.fate === 'stays' && r.inside?.length > 0
          return (
            <Fragment key={r.kind + r.id}>
              <tr hidden={off} className="border-t border-border align-top" style={color ? { color } : undefined}>
                <td className="py-1.5 pr-3 break-words" style={{ color: r.fate === 'stays' && !r.result ? COLORS.warn : undefined }}>{name(r)}</td>
                <td className="py-1.5">{text}</td>
              </tr>
              {listed && (
                <tr hidden={off} className="max-md:block">
                  <td colSpan={2} className="pb-2">
                    <InsideList inside={r.inside} more={r.more} moreAtLeast={r.moreAtLeast} ro={ro} onDeleted={() => insideDeleted(r)} label={`What is inside ${name(r)}`} />
                    <p className="text-note text-muted pt-1">Delete what is inside, then run Undo all again.</p>
                  </td>
                </tr>
              )}
            </Fragment>
          )
        })}
      </tbody>
    </table>}</Paged>
  )
  // Rows that need no attention are folded into one line that opens.
  const fold = (list, label) => list.length > 0 && (
    <details className="text-note" data-undo-fold="">
      <summary className="cursor-pointer text-muted py-1">{label}</summary>
      {table(list, label)}
    </details>
  )
  const goneRows = rows.filter((r) => r.fate === 'gone' && !r.result)
  const recordedN = goneRows.filter((r) => r.recorded).length
  const notRecorded = goneRows.filter((r) => r.recordWhy)
  const doneRows = rows.filter((r) => r.result === 'deleted' || r.result === 'gone')
  const shownRows = phase === 'summary'
    ? rows.filter((r) => r.fate !== 'gone')
    : rows.filter((r) => !(r.fate === 'gone' && !r.result) && !(phase === 'done' && (r.result === 'deleted' || r.result === 'gone')))

  return (
    <div className="flex flex-col gap-2 pb-3" data-undo-all="">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {lead}
        {!active && (
          <div className="flex flex-wrap items-center justify-end gap-3 ml-auto">
            {note && <p role="alert" className="text-note" style={{ color: COLORS.warn }}>{note}</p>}
            {demos > 0 && <span className="text-note text-muted">{DEMO_LEFT}</span>}
            {gate.box}
            <Button onClick={start} disabled={phase === 'checking' || gate.blocked} label={phase === 'checking' ? 'Checking…' : `Undo all (${items.length})`} />
          </div>
        )}
      </div>
      {active && (
        <div role="group" aria-label="Undo all" className="rounded-control border px-3 py-2 flex flex-col gap-2"
          style={{ borderColor: COLORS.warn }}>
          <p className="text-copy font-medium text-txt">
            {phase === 'summary' ? `Undo all: checked ${plural(rows.length, 'item', 'items')}, newest first` : `Undo all: ${phase === 'running' ? 'deleting, newest first' : 'finished'}`}
          </p>
          {phase === 'summary' && (
            <p className="text-note text-txt">
              {t.will} will be deleted. {t.stays} stays. {t.gone} {t.gone === 1 ? 'is' : 'are'} already gone.{' '}
              {gridNames.length > 0 ? 'Deleting cannot be undone in the Grid.' : 'Deleting cannot be undone.'}
            </p>
          )}
          {phase === 'summary' && goneRows.length > 0 && (recordedN > 0 || notRecorded.length > 0) && (
            <p className="text-note" data-undo-record="" style={notRecorded.length > 0 ? { color: COLORS.warn } : undefined}>
              {recordedN > 0 && `${plural(recordedN, 'item was', 'items were')} already gone from Infoblox. The list is updated. `}
              {notRecorded.length > 0 && `${plural(notRecorded.length, 'item is', 'items are')} already gone from Infoblox, but the list could not be updated: ${[...new Set(notRecorded.map((r) => r.recordWhy))].join(' ')} The list is out of date.`}
            </p>
          )}
          {shownRows.length > 0 && table(shownRows)}
          {fold(goneRows, `${t.gone} already gone`)}
          {phase === 'done' && fold(doneRows, `${plural(doneRows.length, 'item', 'items')} deleted or already gone`)}
          {phase === 'summary' && (
            <>
              {gridNames.length > 0 && <p className="text-note text-muted">In the Grid: {gridNames.join('; ')}.</p>}
              {demos > 0 && <p className="text-note text-muted">{DEMO_LEFT}</p>}
              {ro && <p className="text-note" style={{ color: COLORS.warn }}>{ro}, so the final Delete is off.</p>}
              {note && <p role="alert" className="text-note" style={{ color: COLORS.warn }}>{note}</p>}
              {t.will > 0 && gate.box}
              <div className="flex gap-2">
                {t.will > 0 && (
                  <button type="button" disabled={ro || gate.blocked} onClick={() => run(rows)}
                    className="text-note font-medium px-3 py-1 rounded-control" style={{ background: COLORS.crit, color: COLORS.onCrit }}>
                    Delete {plural(t.will, 'item', 'items')}
                  </button>
                )}
                <button ref={cancelRef} type="button" onClick={close} className={btn}>{t.will > 0 ? 'Cancel' : 'Close'}</button>
              </div>
            </>
          )}
          {phase === 'running' && <p role="status" className="text-note text-muted">Deleting one at a time. Please keep this page open.</p>}
          {phase === 'done' && (
            <>
              <p role="status" className="text-copy font-medium text-txt">
                {`Done: ${ok} deleted${bad ? `, ${bad} ${results.some((r) => r.result === 'skipped' || r.result === 'changed') ? 'not deleted' : 'failed'}` : ''}`}
              </p>
              <p className="text-note text-muted" data-undo-refresh="">
                {refresh === 'yes' ? 'The list is refreshed.' : refresh === 'failed' ? 'The list could not be refreshed, so it is out of date.' : 'The list has not been refreshed yet, so it may still show the old state.'}
              </p>
              {note && <p role="alert" className="text-note" style={{ color: COLORS.warn }}>{note}</p>}
              {stoppedAt && <p className="text-note" style={{ color: COLORS.warn }}>
                Stopped at {name(stoppedAt)}. {plural(notTried, 'item was', 'items were')} not attempted.</p>}
              {retryRows.length > 0 && gate.box}
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" disabled={refresh === 'busy'} onClick={refreshList}
                  label={refresh === 'busy' ? 'Refreshing…' : 'Refresh the list'} />
                {retryRows.length > 0 && (
                  <Button disabled={ro || gate.blocked} title={ro || undefined} onClick={() => run(rows.map((r) => (needsRetry(r) ? r : { ...r, fate: 'done' })))}
                    label={retryRows.length === 1 ? 'Try the failed one again' : 'Try the failed ones again'} />
                )}
                <Button onClick={close} label="Close" />
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}
