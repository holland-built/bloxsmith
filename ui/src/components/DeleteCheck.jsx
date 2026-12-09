// Delete with one "are you sure" step. Pressing Delete asks the server what the
// item is now and whether Bloxsmith made it; the step says so in one sentence,
// and only its own Delete button deletes. On a read-only tenant the check still
// runs; only the final Delete is off.
import { useEffect, useId, useRef, useState } from 'react'
import { COLORS } from './ui.jsx'
import { insideRows } from '../lib/insideRows.js'
import { checkDelete, confirmDelete, whoMade } from '../lib/madeDelete.js'
import { failureText } from '../lib/api.js'
import { writeFailureText } from '../lib/writeFailure.js'

// The "are you sure" box: a separate red button, a Cancel, and no timer. With
// takeFocus, keyboard focus lands on Cancel, so a second Enter cannot delete,
// and Cancel hands focus back to the button that opened the box.
export function ConfirmStep({ warn, note, yesLabel, showYes = true, cancelLabel = 'Cancel', yesDisabled, onYes, onCancel, takeFocus, extra, children }) {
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
      <div className="flex gap-2">
        {showYes && (
          <button type="button" disabled={yesDisabled} onClick={onYes}
            className="text-note font-medium px-3 py-1 rounded-control"
            style={{ background: COLORS.crit, color: COLORS.onCrit }}>
            {yesLabel}
          </button>
        )}
        <button ref={cancelRef} type="button" onClick={() => { onCancel(); backRef.current?.focus?.() }}
          className="text-note px-3 py-1 rounded-control border border-border text-txt">{cancelLabel}</button>
      </div>
    </div>
  )
}

// What a refused container still holds: one row each with who made it and its
// own Delete, which opens that item's own check (and can list its contents in
// turn). Nothing is deleted from here without that item's own confirmation.
export function InsideList({ inside, more, moreAtLeast, ro, onDeleted, label }) {
  const { items, more: extra, moreAtLeast: atLeast } = insideRows({ inside, more, more_at_least: moreAtLeast })
  if (items.length === 0) return null
  return (
    <div className="ml-4 border-l border-border pl-3 flex flex-col" data-inside="">
      <ul aria-label={label || 'What is inside'} className="flex flex-col">
        {items.map((it) => (
          <li key={it.key} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 py-2 border-t border-border first:border-t-0 text-note">
            <div className="min-w-0 break-words text-txt">
              {it.name}{' '}
              <span style={{ color: it.made ? COLORS.ok : COLORS.warn }}>{it.tag}</span>
            </div>
            <DeleteCheck kind={it.kind} id={it.id} what={it.name} title={it.name} warnUndo ro={ro} onDone={onDeleted} />
          </li>
        ))}
      </ul>
      {extra > 0 && <p className="text-note text-muted pb-1">And {atLeast ? 'at least ' : ''}{extra} more. Delete these, then check again to see the rest.</p>}
    </div>
  )
}

// `title` names the item in its confirmation (with its kind word) when the
// caller knows it; a nested item says Deleting cannot be undone, as the
// mockup shows, since it is deleted on its own.
export default function DeleteCheck({ kind, id, what, ro, onDone, asLink, title, warnUndo }) {
  const [check, setCheck] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const wrapRef = useRef(null)

  async function ask() {
    setBusy(true)
    setError(null)
    const r = await checkDelete(kind, id)
    setBusy(false)
    if (!r.ok) setError(r.data?.error || failureText(r.status, 'check this delete'))
    else setCheck(r.data)
  }

  async function del() {
    setBusy(true)
    setError(null)
    const r = await confirmDelete(kind, id, check.confirm)
    setBusy(false)
    setCheck(null)
    if (!r.ok || !r.data || r.data.ok === false) setError(writeFailureText(r.status, r.data, 'delete this item'))
    onDone?.(r)
  }

  // Something inside was deleted: ask again what this one holds, so it offers
  // its own Delete once it is empty, and let the page reload its list.
  async function insideDeleted(r) {
    await ask()
    onDone?.(r)
    wrapRef.current?.focus()
  }

  const safe = check?.made && !check?.blocked
  const listed = !!check?.blocked && Array.isArray(check?.inside) && check.inside.length > 0
  return (
    <div ref={wrapRef} tabIndex={-1} className={`flex flex-col items-end gap-1 outline-none ${check ? 'w-full' : ''}`} data-delete-check={id} data-delete-open={check ? '' : undefined}>
      {!check && (
        <button type="button" disabled={busy} onClick={ask} aria-label={what ? `Delete ${what}` : undefined}
          className={asLink ? 'text-copy underline underline-offset-2' : 'text-note px-2 py-1 rounded-control border border-border text-txt hover:border-border-hover'}
          style={asLink ? { color: COLORS.link } : undefined}>
          {busy ? 'Checking…' : 'Delete'}
        </button>
      )}
      {check && (
        <ConfirmStep warn={!safe} note={check.blocked} showYes={!check.gone && !check.blocked} cancelLabel={listed ? 'Close' : 'Cancel'}
          extra={listed && <InsideList inside={check.inside} more={check.more} moreAtLeast={check.more_at_least} ro={ro} onDeleted={insideDeleted} label={`What is inside ${what || check.label}`} />}
          yesLabel={busy ? 'Deleting…' : 'Delete it'} yesDisabled={busy || ro} onYes={del} onCancel={() => setCheck(null)}>
          <span className="font-medium">{title || check.label}</span>
          <span className="block" style={{ color: safe || check.gone ? undefined : COLORS.warn }}>{whoMade(check)}{warnUndo && !check.gone && !check.blocked ? ' Deleting cannot be undone in Infoblox.' : ''}</span>
        </ConfirmStep>
      )}
      {error && <p role="alert" className="text-note" style={{ color: COLORS.crit }}>{error}</p>}
    </div>
  )
}
