import { previewNote, teardownItems } from '../lib/teardownLog.js'

const List = ({ mark, title, items }) => items.length > 0 && (
  <div data-teardown-items={mark}>
    <p className="font-semibold">{title}: {items.length}</p>
    <ul className="list-disc pl-5 break-words">{items.map((x, i) => <li key={i}>{x}</li>)}</ul>
  </div>
)

// The review of a removal, from its preview: each item it would delete, and
// what it would keep, so the names are read before anything is confirmed.
export default function TeardownItems({ log }) {
  const all = teardownItems(log)
  // A regional preview cannot tell yet which shared zones the last site frees.
  const note = previewNote(log)
  const going = all.filter((x) => !x.kept).map((x) => x.says)
  return (
    <div className="flex flex-col gap-3 text-copy mb-3">
      {going.length ? <List mark="delete" title="Will be deleted" items={going} /> : <p>The preview found nothing to delete.</p>}
      <List mark="keep" title={note ? 'Kept, unless only these demo sites use it' : 'Will be kept'} items={all.filter((x) => x.kept).map((x) => x.says)} />
      {note && all.some((x) => x.kept) && <p data-teardown-note="" className="text-muted">{note}</p>}
    </div>
  )
}
export { List }
