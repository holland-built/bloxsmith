// What a preview's free check proved, and why it passed over any candidate, in
// plain words (lib/checkedWords.js): a green tick and one sentence, such as
// "Nothing in 10.250.1.0/24 uses 10.250.1.1: no DHCP range, reservation or
// host overlaps it." (owner's pick, mockup A 1, 2026-12-02). `about` names what
// is being made and where. Imported only by the tabs that preview a network or
// address, not from kit.jsx, so it stays out of the entry chunk.
// An offered network or address that another IP space also uses gets an amber
// warning first, under the suggestion, in every preview that shows one.
// A preview that asks for a reverse (PTR) record also gets the server's amber
// note when no reverse zone covers the address (edit/reverse.go).
import { checkedWords } from '../lib/checkedWords.js'
import { COLORS } from './ui.jsx'

export default function CheckedAgainst({ res, about }) {
  const w = checkedWords(res, about)
  const rn = res?.reverse_note && <p data-reverse-note="" role="status" className="mt-2 text-note text-warn">{res.reverse_note}</p>
  if (!w) return rn || null
  return (
    <>
      {rn}
      {w.shared.map((s, i) => (
        <p key={i} data-shared-warning="" role="status" className="mt-2 text-note text-warn">{s}</p>
      ))}
      <div data-checked-against="" className="mt-2 flex flex-col gap-0.5 text-copy text-txt">
        <p className="flex gap-2">
          <span aria-hidden="true" className="shrink-0" style={{ color: COLORS.ok }}>&#10003;</span>
          <span>{w.checked}{w.age ? ` ${w.age}` : ''}</span>
        </p>
        {w.skips.map((s, i) => <p key={i} className="pl-6 text-note text-muted">{s}</p>)}
        {w.more && <p className="pl-6 text-note text-muted">{w.more}</p>}
      </div>
    </>
  )
}
