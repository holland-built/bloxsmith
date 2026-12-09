// Undo all on Made with Bloxsmith (owner, 2026-12-09). Checks every item still
// listed for this account with the same server check each row's Delete uses,
// shows one summary, asks once, then deletes one item at a time, newest first,
// and says what happened to each. The logic is in lib/undoAll.js.
import { useEffect, useRef, useState } from 'react'
import { COLORS } from './ui.jsx'
import { authFetch } from '../lib/authFetch.js'
import { checkDelete, confirmDelete, KIND_WORDS } from '../lib/madeDelete.js'
import { checkAll, collectItems, needsRetry, runBatch, tally } from '../lib/undoAll.js'

const word = (k) => KIND_WORDS[k] || k
const cap = (s) => s[0].toUpperCase() + s.slice(1)
const name = (r) => `${cap(word(r.kind))} ${r.label}`
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`
const DEMO_LEFT = 'Demo servers are left: delete each from its own Delete.'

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

export default function UndoAll({ runs, tenant, ro, refetch }) {
  const { items, demos } = collectItems(runs, tenant)
  const [phase, setPhase] = useState('idle') // idle, checking, summary, running, done
  const [rows, setRows] = useState([])
  const [note, setNote] = useState('')
  const tenantNow = useRef(tenant)
  const checkedTenant = useRef('')
  const going = useRef(false)
  const cancelRef = useRef(null)
  const openerRef = useRef(null)
  tenantNow.current = tenant

  // Keyboard: the summary opens with focus on Cancel, as Delete's step does.
  useEffect(() => { if (phase === 'summary') cancelRef.current?.focus() }, [phase])

  if (phase === 'idle' && items.length === 0) {
    return demos > 0 ? <p className="text-note text-muted">{DEMO_LEFT}</p> : null
  }

  async function start(e) {
    if (going.current) return
    openerRef.current = e.currentTarget
    going.current = true
    setPhase('checking')
    setNote('')
    checkedTenant.current = tenant
    try {
      const done = await checkAll(items, checkDelete)
      setRows(done)
      setPhase('summary')
    } catch {
      setNote('The check stopped because of an error. Nothing was deleted. Try again.')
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
    } catch {
      // The lock request or a helper failed outside any one item: keep the
      // results so far and say so.
      setNote('Undo all stopped because of an error. Check the list below before trying again.')
      setPhase('done')
    } finally {
      going.current = false
      refetch?.()
    }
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

  return (
    <div className="flex flex-col gap-2 pb-3" data-undo-all="">
      {phase === 'idle' || phase === 'checking' ? (
        <div className="flex flex-wrap items-center justify-end gap-3">
          {note && <p role="alert" className="text-note" style={{ color: COLORS.warn }}>{note}</p>}
          {demos > 0 && <span className="text-note text-muted">{DEMO_LEFT}</span>}
          <button type="button" onClick={start} disabled={phase === 'checking'} className={btn}>
            {phase === 'checking' ? 'Checking…' : `Undo all (${items.length})`}
          </button>
        </div>
      ) : (
        <div role="group" aria-label="Undo all" className="rounded-control border px-3 py-2 flex flex-col gap-2"
          style={{ borderColor: COLORS.warn }}>
          <p className="text-copy font-medium text-txt">
            {phase === 'summary' ? `Undo all: checked ${plural(rows.length, 'item', 'items')}, newest first` : `Undo all: ${phase === 'running' ? 'deleting, newest first' : 'finished'}`}
          </p>
          <table className="w-full text-note border-collapse">
            <thead className="sr-only"><tr><th>Item</th><th>What happens</th></tr></thead>
            <tbody>
              {rows.map((r) => {
                const [text, color] = r.result ? RESULT[r.result] : (r.fate === 'stays' ? [`Stays: ${r.why}`, COLORS.warn] : FATE[r.fate] || ['', undefined])
                return (
                  <tr key={r.kind + r.id} className="border-t border-border align-top max-md:block">
                    <td className="py-1.5 pr-3 break-words max-md:block max-md:pb-0">{name(r)}</td>
                    <td className="py-1.5 max-md:block max-md:pt-0" style={{ color }}>
                      {text}{r.result && r.note ? `: ${r.note}` : ''}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {phase === 'summary' && (
            <>
              <p className="text-note text-txt">
                {t.will} will be deleted. {t.stays} stays. {t.gone} {t.gone === 1 ? 'is' : 'are'} already gone.{' '}
                {gridNames.length > 0 ? 'Deleting cannot be undone in the Grid.' : 'Deleting cannot be undone.'}
              </p>
              {gridNames.length > 0 && <p className="text-note text-muted">In the Grid: {gridNames.join('; ')}.</p>}
              {demos > 0 && <p className="text-note text-muted">{DEMO_LEFT}</p>}
              {ro && <p className="text-note" style={{ color: COLORS.warn }}>This account is read-only, so the final Delete is off.</p>}
              {note && <p role="alert" className="text-note" style={{ color: COLORS.warn }}>{note}</p>}
              <div className="flex gap-2">
                {t.will > 0 && (
                  <button type="button" disabled={ro} onClick={() => run(rows)}
                    className="text-note font-medium px-3 py-1 rounded-control" style={{ background: COLORS.crit, color: COLORS.onCrit }}>
                    Delete {plural(t.will, 'item', 'items')}
                  </button>
                )}
                <button ref={cancelRef} type="button" onClick={close} className={btn}>Cancel</button>
              </div>
            </>
          )}
          {phase === 'running' && <p role="status" className="text-note text-muted">Deleting one at a time. Please keep this page open.</p>}
          {phase === 'done' && (
            <>
              <p role="status" className="text-copy font-medium text-txt">
                {`Done: ${ok} of ${results.length} deleted${bad ? `, ${bad} ${results.some((r) => r.result === 'skipped' || r.result === 'changed') ? 'not deleted' : 'failed'}` : ''}`}
              </p>
              {note && <p role="alert" className="text-note" style={{ color: COLORS.warn }}>{note}</p>}
              {stoppedAt && <p className="text-note" style={{ color: COLORS.warn }}>
                Stopped at {name(stoppedAt)}. {plural(notTried, 'item was', 'items were')} not attempted.</p>}
              <div className="flex gap-2">
                {retryRows.length > 0 && (
                  <button type="button" onClick={() => run(rows.map((r) => (needsRetry(r) ? r : { ...r, fate: 'done' })))} className={btn}>
                    {retryRows.length === 1 ? 'Try the failed one again' : 'Try the failed ones again'}
                  </button>
                )}
                <button type="button" onClick={close} className={btn}>Close</button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}
