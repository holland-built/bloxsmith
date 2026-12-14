// "Delete what is inside, then this IP space": the one confirmation and the
// result per item (lib/deleteInside.js has the plan and the run). It replaces
// the refused box while it is open. Nothing is deleted that the confirmation
// did not list, a failure stops the run and stays on screen, and each item is
// still checked and confirmed by the server on its own.
import { useEffect, useRef, useState } from 'react'
import { COLORS } from './ui.jsx'
import Button from './ax/Button.jsx'
import { checkDelete, confirmDelete } from '../lib/madeDelete.js'
import { planInside, replanInside, runInsidePlan, summarize, writeState } from '../lib/deleteInside.js'
import { holdPage } from '../lib/wizardState.js'
import { useRefGate } from '../lib/refGate.js'

const RESULT = {
  deleted: ['Deleted', COLORS.ok], gone: ['Already gone', COLORS.ok], working: ['Deleting…', undefined],
  failed: ['Not deleted', COLORS.crit], unknown: ['No answer', COLORS.warn], changed: ['Not deleted', COLORS.warn],
  skipped: ['Not attempted', COLORS.warn], interrupted: ['Stopped', COLORS.crit],
}
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`
const btn = 'text-note px-3 py-1 rounded-control border border-border text-txt hover:border-border-hover'

function Made({ row }) {
  const made = row.made && !row.changed
  return <span className="text-note" style={{ color: made ? COLORS.ok : COLORS.warn }}>{made ? 'Made by Bloxsmith' : row.changed ? 'Changed since Bloxsmith made it' : 'Not made by Bloxsmith'}</span>
}

export default function DeleteInside({ container, what, ro, onClose, onRefresh }) {
  const gate = useRefGate()
  const { kind, id } = container
  const [phase, setPhase] = useState('planning') // planning, confirm, running, done
  const [plan, setPlan] = useState(null)
  const [rows, setRows] = useState([])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [refreshed, setRefreshed] = useState('no') // no, yes, failed
  const tenant = useRef('')
  const going = useRef(false)
  const cancelRef = useRef(null)
  const headRef = useRef(null)

  useEffect(() => {
    let live = true
    ;(async () => {
      try {
        const [p, w] = await Promise.all([planInside({ kind, id }, checkDelete), writeState()])
        if (!live) return
        tenant.current = w.tenant
        if (p.error) { setError(p.error); setPhase('confirm'); return }
        setPlan(p)
        setRows(p.rows)
        setPhase('confirm')
      } catch (e) {
        if (live) { setError(`The check stopped because of an error${e?.message ? ` (${e.message})` : ''}. Nothing was deleted.`); setPhase('confirm') }
      }
    })()
    return () => { live = false }
  }, [kind, id])

  // The run and its result outlive an account switch, which stops the run.
  const keep = phase === 'running' || phase === 'done'
  useEffect(() => (keep ? holdPage() : undefined), [keep])

  // The confirmation opens with focus on Cancel, as Delete's step does, so a
  // second Enter cannot delete.
  useEffect(() => { if (phase === 'confirm') cancelRef.current?.focus() }, [phase])
  useEffect(() => { if (phase === 'done') headRef.current?.focus() }, [phase])

  async function run(list) {
    if (going.current || gate.blocked) return
    // A second tab could run it too; without the lock there is no way to tell.
    if (!globalThis.navigator?.locks) {
      setError("This browser cannot stop two tabs deleting at once, so it will not run. Nothing was deleted. Use each item's own Delete.")
      return
    }
    going.current = true
    setError('')
    setPhase('running')
    try {
      await navigator.locks.request('bloxsmith-undo-all', { ifAvailable: true }, async (lock) => {
        if (!lock) { setError('Undo all or another delete is already running in another tab. Nothing was deleted here.'); setPhase('confirm'); return }
        const out = await runInsidePlan(list, {
          check: checkDelete, del: confirmDelete,
          canWrite: async () => (await writeState()).writable,
          sameAccount: async () => (await writeState()).tenant === tenant.current,
          onRow: (i, row) => setRows((rs) => rs.map((x, j) => (j === i ? row : x))),
        })
        setRows(out)
        setPhase('done')
      })
    } catch (e) {
      setError(`Stopped because of an error${e?.message ? ` (${e.message})` : ''}. Check the list before trying again.`)
      setPhase('done')
    } finally {
      going.current = false
    }
  }

  // The rest: planned again from fresh checks, so every item has a current code
  // (old codes would fail the same way every time). Only items on the
  // confirmation the person gave are run; anything new inside, or anything that
  // now cannot be deleted, goes back to the confirmation first.
  async function retry() {
    if (going.current || ro || gate.blocked) return
    setError('')
    setNotice('')
    setPhase('planning')
    try {
      const p = await replanInside({ kind, id }, checkDelete, rows)
      if (p.error) { setError(p.error); setPhase('confirm'); return }
      // What the earlier run already deleted stays on screen above the rest.
      const kept = rows.filter((r) => r.result === 'deleted' || r.result === 'gone').map((r) => ({ ...r, fate: 'done' }))
      setPlan(p)
      setRows([...kept, ...p.rows])
      if (p.extra.length > 0 || p.stays.length > 0) {
        setNotice(p.extra.length > 0
          ? `${plural(p.extra.length, 'item was', 'items were')} new or changed since you confirmed. Check the list and confirm again. Nothing more was deleted.`
          : 'Something cannot be deleted now. Nothing more was deleted.')
        setPhase('confirm')
        return
      }
      await run([...kept, ...p.rows])
    } catch (e) {
      setError(`The check stopped because of an error${e?.message ? ` (${e.message})` : ''}. Nothing more was deleted.`)
      setPhase('confirm')
    }
  }
  async function refresh() { setRefreshed(await onRefresh?.() === false ? 'failed' : 'yes') }

  const willN = rows.filter((r) => r.fate === 'will').length
  const stays = rows.filter((r) => r.fate === 'stays')
  const shown = rows.filter((r) => r.fate !== 'gone' || phase === 'confirm')
  const heading = phase === 'planning' ? `Checking ${what}…`
    : phase === 'confirm' ? (error ? 'Nothing was deleted' : stays.length > 0 ? 'This cannot be deleted yet' : 'This will delete, in this order:')
    : phase === 'running' ? 'Deleting, one at a time…' : summarize(rows)
  const failed = rows.filter((r) => r.fate === 'will' && r.result && r.result !== 'deleted' && r.result !== 'gone')

  return (
    <div role={phase === 'running' || phase === 'done' ? 'status' : 'group'} aria-label={`Delete ${what} and what is inside`}
      className="rounded-control border px-3 py-2 flex flex-col gap-2 self-stretch w-full" style={{ borderColor: COLORS.warn }} data-delete-inside={phase}>
      <p ref={headRef} tabIndex={-1} className="text-note font-medium text-txt outline-none">{heading}</p>
      {notice && !error && <p role="alert" className="text-note" style={{ color: COLORS.warn }}>{notice}</p>}
      {error && <p role="alert" className="text-note" style={{ color: COLORS.warn }}>{error}</p>}
      {rows.length > 0 && (
        <ol className="ml-4 border-l border-border pl-3 flex flex-col" aria-label="Items in delete order">
          {shown.map((r, i) => {
            const [text, color] = r.result ? RESULT[r.result] : r.fate === 'stays' ? ['Cannot be deleted yet', COLORS.warn] : r.fate === 'gone' ? ['Already gone', undefined] : ['', undefined]
            return (
              <li key={r.key} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 py-1.5 border-t border-border first:border-t-0 text-note" data-inside-row={r.id}>
                <div className="min-w-0 break-words text-txt">
                  {phase === 'confirm' ? `${i + 1}. ` : ''}{r.name} <Made row={r} />
                </div>
                {(text || r.note || r.why) && (
                  <span className="min-w-0 break-words" style={color ? { color } : { color: COLORS.warn }}>
                    {[text && r.result ? `${text}${r.note ? `: ${r.note}` : ''}` : text, !r.result && r.why ? r.why : ''].filter(Boolean).join(': ')}
                  </span>
                )}
              </li>
            )
          })}
        </ol>
      )}
      {phase === 'confirm' && !error && stays.length === 0 && plan && (
        <p className="text-note" style={{ color: COLORS.warn }}>
          {plan.notMade > 0 ? `${plural(plan.notMade, 'of these was', 'of these were')} not made by Bloxsmith. ` : ''}Deleting cannot be undone in Infoblox.
        </p>
      )}
      {phase === 'confirm' && !error && stays.length > 0 && (
        <p className="text-note text-muted">Nothing was deleted. Sort these out first, then press the button again. An item that holds things has its own Delete what is inside.</p>
      )}
      {phase === 'confirm' && ro && !error && stays.length === 0 && (
        <p className="text-note" style={{ color: COLORS.warn }}>{ro}, so nothing can be deleted.</p>
      )}
      {phase === 'running' && <p className="text-note text-muted">Please keep this page open.</p>}
      {phase === 'done' && failed.length > 0 && (
        <p className="text-note text-muted">Nothing else was changed. Trying again checks each remaining item first.</p>
      )}
      {phase === 'done' && <p className="text-note text-muted" data-inside-refresh="">{refreshed === 'yes' ? 'The list is refreshed.' : refreshed === 'failed' ? 'The list could not be refreshed, so it is out of date.' : 'The list has not been refreshed yet, so it may still show the old state.'}</p>}
      {((phase === 'confirm' && !error && stays.length === 0 && plan) || (phase === 'done' && failed.length > 0)) && <>
        {gate.box}
        {gate.blocked && <p className="text-note text-muted">Add a change reference to delete.</p>}
      </>}
      <div className="flex flex-wrap gap-2">
        {phase === 'confirm' && !error && stays.length === 0 && plan && (
          <button type="button" disabled={ro || gate.blocked || willN === 0} onClick={() => run(rows)}
            className={`text-note font-medium px-3 py-1 rounded-control ${ro ? 'border border-border text-muted' : ''}`}
            style={ro ? undefined : { background: COLORS.crit, color: COLORS.onCrit }}>
            {`Delete ${plural(willN, 'item', 'items')}`}
          </button>
        )}
        {phase === 'confirm' && <button ref={cancelRef} type="button" onClick={() => onClose(false)} className={btn}>{stays.length > 0 || error ? 'Close' : 'Cancel'}</button>}
        {phase === 'done' && failed.length > 0 && <Button disabled={ro || gate.blocked} title={ro || undefined} onClick={retry} label="Try the rest again" />}
        {phase === 'done' && <Button onClick={refresh} label="Refresh the list" />}
        {phase === 'done' && <Button onClick={() => onClose(true)} label="Close" />}
      </div>
    </div>
  )
}
