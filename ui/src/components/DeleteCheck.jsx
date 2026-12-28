// Delete with one "are you sure" step. Pressing Delete asks the server what the
// item is now and whether Bloxsmith made it; the step says so in one sentence,
// and only its own Delete button deletes. On a read-only tenant the check still
// runs; only the final button is off.
import { useEffect, useId, useRef, useState } from 'react'
import { COLORS } from './ui.jsx'
import { insideRows } from '../lib/insideRows.js'
import { CONTAINERS, completeInside, whyNotComplete } from '../lib/deleteInside.js'
import { KIND_WORDS } from '../lib/kindWords.js'
import DeleteInside from './DeleteInside.jsx'
import { Facts } from './BeforeAfter.jsx'
import LinkedRecords from './LinkedRecords.jsx'
import { useOneCheck } from '../lib/oneCheck.js'
import { checkDelete, confirmDelete, whoMade } from '../lib/madeDelete.js'
import { checkedEntry, checkedName, checkedPlace, madeLine, returnMessage } from '../lib/deleteWords.js'
import { failureText } from '../lib/api.js'
import { isUnclear, writeFailureText } from '../lib/writeFailure.js'
import { useRefGate } from '../lib/refGate.js'
import './ax/Button.css'
import { useHold } from '../lib/useHold.js'
import { useOnPartOff } from '../lib/groups.js'

// The "are you sure" box: a separate red button, a Cancel, and no timer. With
// takeFocus, keyboard focus lands on Cancel, so a second Enter cannot delete,
// and Cancel hands focus back to the button that opened the box.
export function ConfirmStep({ warn, note, failure, unclear, yesLabel, showYes = true, cancelLabel = 'Cancel', yesDisabled, onYes, onCancel, takeFocus, extra, off, refVerb = 'delete', children }) {
  const gate = useRefGate()
  const needsRef = showYes && !!refVerb
  const sayId = useId()
  const cancelRef = useRef(null)
  const backRef = useRef(null)
  useEffect(() => {
    if (!takeFocus) return
    backRef.current = document.activeElement
    cancelRef.current?.focus()
  }, [takeFocus])
  return (
    <div role="group" aria-labelledby={sayId}
      className="rounded-control border border-border px-3 py-2 flex flex-col gap-2 self-stretch"
      style={warn ? { borderColor: COLORS.warn } : undefined}>
      <p id={sayId} className="text-note text-txt">{children}</p>
      {note && <p className="text-note" style={{ color: COLORS.warn }}>{note}</p>}
      {extra}
      {off && <p className="text-note" style={{ color: COLORS.warn }}>{off}</p>}
      {failure && <p role="alert" className="text-note" data-delete-failure="" style={{ color: unclear ? COLORS.warn : COLORS.crit }}>{failure}</p>}
      {needsRef && gate.box}
      {needsRef && gate.blocked && <p className="text-note text-muted">Add a change reference to {refVerb}.</p>}
      <div className="flex gap-2">
        {showYes && (
          <button type="button" disabled={yesDisabled || (needsRef && gate.blocked)} onClick={() => { if (!yesDisabled && !(needsRef && gate.blocked)) onYes() }}
            className="ax-button ax-button-plain" data-variant="destructive">
            {yesLabel}
          </button>
        )}
        <button ref={cancelRef} type="button" data-confirm-cancel="" onClick={() => { onCancel(); backRef.current?.focus?.() }}
          className="ax-button ax-button-plain">{cancelLabel}</button>
      </div>
    </div>
  )
}

// What a refused container still holds: one row each with who made it and its
// own Delete, which opens that item's own check (and can list its contents in
// turn). Nothing is deleted from here without that item's own confirmation.
export function InsideList({ inside, more, moreAtLeast, ro, onDeleted, label }) {
  const { items, more: extra, moreAtLeast: atLeast } = insideRows({ inside, more, more_at_least: moreAtLeast })
  const [turns, pick] = useOneCheck()
  if (items.length === 0) return null
  return (
    <div className="ml-4 border-l border-border pl-3 flex flex-col" data-inside="">
      <ul aria-label={label || 'What is inside'} className="flex flex-col">
        {items.map((it) => (
          <li key={it.key} onClickCapture={(e) => pick(e, it.key)} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 py-2 border-t border-border first:border-t-0 text-note">
            <div className="min-w-0 break-words text-txt">
              {it.name}{' '}
              <span style={{ color: it.made ? COLORS.ok : COLORS.warn }}>{it.tag}</span>
            </div>
            <DeleteCheck key={turns[it.key] ?? 0} kind={it.kind} id={it.id} what={it.name} title={it.name} warnUndo ro={ro} onDone={onDeleted} />
          </li>
        ))}
      </ul>
      {extra > 0 && <p className="text-note text-muted pb-1">And {atLeast ? 'at least ' : ''}{extra} more. Delete these, then check again to see the rest.</p>}
    </div>
  )
}

// `title` asks for the kind word before the name in the confirmation. The name
// itself is the check's, never the caller's; a nested item says Deleting cannot be undone, as the
// mockup shows, since it is deleted on its own.
// `word` names the button (Undo, on Made in Bloxsmith); `onShown` says when the
// box opens and closes, so a table can give it the room.
//
// `auto`: opened from a ••• menu entry (DeleteMenu.jsx), so it has no button of
// its own. The check starts at once, the step takes focus on Cancel, and
// Cancel or Escape calls onCancel. `entry` (lib/deleteWords.js) is what was
// picked. The question and the red button name the item and its IP space or DNS
// view from the check, and when that differs from `entry` there is no Delete.
export default function DeleteCheck({ kind, id, what, ro, onDone, asLink, title, warnUndo, onActive, onShown, word = 'Delete', auto = false, entry, onCancel }) {
  const returning = entry?.kind === 'address'
  const action = returning ? 'Return' : 'Delete'
  const message = text => returning ? returnMessage(text) : text
  const [check, setCheck] = useState(null)
  const [busy, setBusy] = useState(false)
  const [sending, setSending] = useState(false)
  useHold(sending)
  const [error, setError] = useState(null)
  const [fail, setFail] = useState(null) // why the confirmed delete did not happen
  const [all, setAll] = useState(false) // the delete-what-is-inside box is open
  const wrapRef = useRef(null)
  const asked = useRef(0) // a check's late answer is dropped once Automation is switched off
  useOnPartOff('automation', () => { if (!sending && !fail && !all) { asked.current++; setBusy(false); setCheck(null) } })

  async function ask() {
    const mine = ++asked.current
    setBusy(true)
    setError(null)
    setFail(null)
    const r = await checkDelete(kind, id)
    if (mine !== asked.current) return
    setBusy(false)
    if (!r.ok) setError(message(r.data?.error) || failureText(r.status, returning ? 'check this return' : 'check this delete'))
    else setCheck(r.data)
  }

  // Only a delete the server confirmed closes the box and lets the page reload.
  // Any failure keeps the box open with the reason, until Cancel is pressed or
  // it is tried again, and tells nobody else to reload: a parent that checks
  // again after a failure would put the person back on the same screen with
  // the reason gone.
  async function del() {
    setBusy(true)
    setError(null)
    setFail(null)
    setSending(true)
    const r = await confirmDelete(kind, id, check)
    setSending(false)
    setBusy(false)
    if (!r.ok || !r.data || r.data.ok === false) {
      const text = writeFailureText(r.status, r.data, returning ? 'return the address' : 'delete this item')
      const unclear = isUnclear(r.data, text)
      // It changed, or it may be gone: look again before it is sent again.
      setFail({ text: message(text), unclear, again: unclear || r.status === 409 })
      return
    }
    setCheck(null)
    onDone?.(r)
  }

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (auto) ask() }, [])
  const cancel = () => { asked.current++; setBusy(false); setCheck(null); setFail(null); setError(null); if (auto) onCancel?.() }

  // Something inside was deleted: ask again what this one holds, so it offers
  // its own Delete once it is empty, and let the page reload its list.
  async function insideDeleted(r) {
    await ask()
    onDone?.(r)
    wrapRef.current?.focus()
  }

  // The one button: only for a container whose contents the check names in full.
  const oneGo = CONTAINERS.has(kind) && completeInside(check)
  const noGo = CONTAINERS.has(kind) ? whyNotComplete(check) : ''
  // The list keeps this row while it is being checked or its box is open.
  const open = busy || !!check
  const told = useRef(false)
  useEffect(() => {
    if (told.current === open) return
    told.current = open
    onActive?.(open)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (told.current) { told.current = false; onActive?.(false) } }, [])
  async function closeAll(changed) {
    setAll(false)
    if (changed) { await ask(); onDone?.() }
    wrapRef.current?.focus()
  }

  const boxed = !!check
  const wasBoxed = useRef(false)
  useEffect(() => {
    onShown?.(boxed)
    // The button pressed is gone by now, so the keyboard would start at the top of the page.
    if (wasBoxed.current !== boxed && document.activeElement === document.body) wrapRef.current?.focus()
    wasBoxed.current = boxed
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boxed])

  // Named by the check that gave the code. One already gone has no name but the caller's.
  const called = (title && checkedName(kind, id, check).replace(/^./, (c) => c.toUpperCase())) || (check?.gone && title) || check?.label
  const said = called && called + checkedPlace(kind, check)
  const safe = check?.made && !check?.blocked
  const { stop = '', entry: named } = entry && check && !check.gone ? checkedEntry(entry, check) : { entry }
  const blocked = message(check?.blocked)
  const pending = sending ? (returning ? 'Returning…' : 'Deleting…') : 'Checking…'
  const listed = !stop && !!check?.blocked && Array.isArray(check?.inside) && check.inside.length > 0
  return (
    <div ref={wrapRef} tabIndex={-1} className={`flex flex-col ${auto ? 'items-start' : 'items-end'} gap-1 outline-none ${check || auto ? 'w-full' : ''}`}
      onKeyDown={auto ? (e) => { if (e.key === 'Escape' && !sending) { e.preventDefault(); wrapRef.current?.querySelector('[data-confirm-cancel]')?.click() } } : undefined} data-delete-check={id} data-delete-open={check ? '' : undefined} data-delete-keep={check && (busy || fail || all) ? '' : undefined}>
      {/* Always here, so a screen reader hears why this cannot be deleted. */}
      <span aria-live="polite" className="sr-only">{stop || blocked || ''}</span>
      {auto && !check && busy && <p role="status" className="text-note text-muted">{entry?.checking || `Checking ${what}…`}</p>}
      {!check && !auto && (
        <button type="button" disabled={busy} onClick={ask} aria-label={what ? `${word} ${what}` : undefined}
          className={asLink ? 'text-copy underline underline-offset-2' : 'text-note px-2 py-1 rounded-control border border-border text-txt hover:border-border-hover'}
          style={asLink ? { color: COLORS.link } : undefined}>
          {busy ? 'Checking…' : word}
        </button>
      )}
      {stop && <ConfirmStep warn showYes={false} cancelLabel="Close" onCancel={cancel} takeFocus={auto}><span data-delete-stopped="">{stop}</span></ConfirmStep>}
      {check && !stop && all && (
        <DeleteInside container={{ kind, id }} what={said} ro={ro} onClose={closeAll} onRefresh={() => onDone?.()} />
      )}
      {check && !stop && !all && (
        <ConfirmStep warn={!safe} note={blocked} showYes={!check.gone && (!check.blocked || oneGo)} off={!check.gone && !check.blocked && ro ? `${ro}, so the final ${action} is off.` : ''} cancelLabel={listed ? 'Close' : 'Cancel'}
          refVerb={(oneGo && check.blocked) || fail?.again ? null : action.toLowerCase()}
          extra={returning && !check.gone && !check.blocked ? <>
            <Facts two items={[['Held by', named.from.name || 'No name recorded'], ['What is removed', 'Only this address']]} />
            <LinkedRecords key={named.from.value} address={named.from.value} />
          </> : listed && (
            <>
              <InsideList inside={check.inside} more={check.more} moreAtLeast={check.more_at_least} ro={ro} onDeleted={insideDeleted} label={`What is inside ${what || check.label}`} />
              {noGo && <p className="text-note text-muted" data-inside-why="">{noGo}</p>}
            </>
          )}
          failure={fail?.text} unclear={fail?.unclear}
          yesLabel={oneGo && check.blocked ? `Delete what is inside, then this ${KIND_WORDS[kind] || 'item'}` : busy ? pending : fail ? (fail.again ? 'Check again' : 'Try again') : named?.yes || 'Delete it'}
          yesDisabled={oneGo && check.blocked ? busy : busy || ro} onYes={oneGo && check.blocked ? () => setAll(true) : fail?.again ? ask : del} onCancel={cancel} takeFocus={auto}>
          {named ? <>
            {named.ask.lead}{named.ask.where ? <> in {named.ask.where} <b>{named.ask.scope}</b></> : null}? {madeLine(check, kind)}
          </> : <>
            <span className="font-medium">{said}</span>
            <span className="block" style={{ color: safe || check.gone ? undefined : COLORS.warn }}>{whoMade(check)}{warnUndo && !check.gone && !check.blocked ? ' Deleting cannot be undone in Infoblox.' : ''}</span>
          </>}
        </ConfirmStep>
      )}
      {error && <p role="alert" className="text-note" style={{ color: COLORS.crit }}>{error}</p>}
      {auto && error && !check && (
        <div className="flex gap-2">
          <button type="button" className="ax-button ax-button-plain" onClick={ask}>Try again</button>
          <button type="button" className="ax-button ax-button-plain" data-confirm-cancel="" onClick={cancel}>Cancel</button>
        </div>
      )}
    </div>
  )
}
