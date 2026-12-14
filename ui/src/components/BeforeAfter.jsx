// The exact item a change is about, and each value now and after it.
// facts: [label, value]; rows: { label, now, after }.
export function Facts({ items, two = false }) {
  return (
    <dl className={`text-copy text-txt ${two ? 'grid sm:grid-cols-2 gap-x-8' : ''}`} data-review-facts="">
      {items.filter(Boolean).map(([label, value]) => (
        <div key={label} className="flex flex-wrap justify-between gap-x-4 py-1.5 border-b border-card-border last:border-b-0">
          <dt className="text-muted">{label}</dt>
          <dd className="min-w-0 font-medium [overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

const Side = ({ label, value, after }) => (
  <div className={`min-w-0 p-3 ${after ? 'bg-field' : ''}`}>
    <dt className="text-note text-muted">{label}</dt>
    <dd className={`mt-1 font-medium [overflow-wrap:anywhere] ${after ? 'text-ok' : 'text-txt'}`}>{value}</dd>
  </div>
)

export default function BeforeAfter({ facts, rows, same }) {
  return (
    <div className="mb-3 flex flex-col gap-3 text-copy" data-before-after="">
      {rows.map(({ label, now, after }) => (
        <dl key={label} className="grid grid-cols-2 rounded-control border border-card-border overflow-hidden" data-change-of={label}>
          <Side label={`Current ${label}`} value={now} />
          <Side label={`New ${label}`} value={after} after />
        </dl>
      ))}
      {facts && <Facts items={facts} two={facts.length > 1} />}
      {same && <p className="text-note text-muted">{same}</p>}
    </div>
  )
}
