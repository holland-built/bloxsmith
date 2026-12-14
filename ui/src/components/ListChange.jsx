import { COLORS } from './ui.jsx'
import Button from './ax/Button.jsx'

const TONE = { ok: COLORS.ok, warn: COLORS.warn, crit: COLORS.crit }

// In place of the list once the account was switched (lib/listChange.js): how
// the change ended in the account it was made in, and nothing more to press.
export function ChangeLeft({ change, onClose }) {
  const { sending, result } = change
  return (
    <section data-change-left="" className="flex flex-col items-start gap-3 text-copy text-txt">
      <p>The Infoblox account was switched. {sending ? 'The change in the account before is still on its way.' : 'This is how the change ended in the account it was made in.'}</p>
      {sending ? <p role="status">Waiting for an answer…</p> : result && <>
        <p className="font-medium [overflow-wrap:anywhere]">{result.what}</p>
        <p role={result.tone === 'ok' ? 'status' : 'alert'} style={{ color: TONE[result.tone] }}>{result.text}</p>
        <Button variant="primary" onClick={onClose} label="Close" />
      </>}
    </section>
  )
}

// A change with no clear answer, also one from before a reload or from another
// tab. No other change can be sent until the list has been read again.
// `doubt` is useListChange's; `list` is the one on screen, and `where` the word
// for a list. Only the list the change was made in can end it.
export function ChangeInDoubt({ what, where, doubt, list, onRead }) {
  const here = list && (!doubt.list || doubt.list === list)
  return (
    <div role="alert" data-change-doubt="" className="mb-3 flex flex-col items-start gap-2 p-3 border border-warn rounded-control text-copy text-txt">
      <p className="text-warn">The last change here may have worked.</p>
      {doubt.what && <p className="font-medium [overflow-wrap:anywhere]" data-doubt-what="">{doubt.what}</p>}
      <p>{here ? `Read the list again and check the ${what} before you change anything else.` : `Pick its ${where} and check the ${what} before you change anything else.`}</p>
      {doubt.note && <p role="status">{doubt.note}</p>}
      {here && <Button onClick={onRead} label="Read the list again" />}
    </div>
  )
}
