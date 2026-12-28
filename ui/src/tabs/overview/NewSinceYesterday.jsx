import { formatDay, formatTime, formatWhen } from '../../lib/dates.js'
import { activityWords, newProblems } from './newSinceYesterday.js'
import { useTick } from './useTick.js'

function Subject({ row }) {
  const name = row.network ? row.network.addr + '/' + row.network.cidr : row.title
  const detail = row.network ? row.title.slice(name.length) : row.zone || row.key.startsWith('zones:') ? ' · ' + row.sub : ''
  return <>{row.href ? <a className="text-link font-semibold hover:underline" href={row.href}>{name}</a> : name}{detail}</>
}

function Activity({ audit }) {
  const count = activityWords(audit)
  if (count.note) return <td className="px-3.5 py-2" colSpan={3}>
    Changes · {count.note} · <a className="text-link hover:underline" href="#history">History</a>
  </td>
  return <>
    <td colSpan={2} className="px-3.5 py-2">People made <a href="#history" className="text-link font-semibold hover:underline">{count.people}</a>{count.results && ' · ' + count.results}</td>
    <td className="px-3.5 py-2 text-muted">{count.services}</td>
  </>
}

function sighting(ms, now) {
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  const date = formatDay(ms)
  const day = date === formatDay(now) ? 'Today' : date === formatDay(yesterday) ? 'Yesterday' : date
  return day + ', ' + formatTime(ms)
}

export default function NewSinceYesterday({ board, list, audit }) {
  useTick()
  const now = Date.now()
  const { rows, total, note } = newProblems(board, list, now / 1000)
  return <section aria-labelledby="ov-yesterday" className="mb-6">
    <h2 id="ov-yesterday" className="mb-2 text-body font-semibold">New since yesterday</h2>
    <div className="overflow-hidden rounded-surface border border-border bg-card">
      <table aria-labelledby="ov-yesterday" className="w-full table-fixed text-left">
        <colgroup><col className="w-1/2" /><col className="w-[16%]" /><col /></colgroup>
        <tbody>
          {rows.map(row => <tr key={row.key} className="h-10 border-b border-border">
            <th scope="row" className="px-3.5 py-2 font-normal wrap-anywhere"><Subject row={row} /></th>
            <td className="px-3.5 py-2 text-warn font-semibold">New</td>
            <td className="px-3.5 py-2 text-muted tabular-nums">
              <time dateTime={new Date(row.seen * 1000).toISOString()} title={formatWhen(row.seen * 1000)}>{sighting(row.seen * 1000, now)}</time>
            </td>
          </tr>)}
          {(note || total > rows.length) && <tr className="h-10 border-b border-border">
            <td className="px-3.5 py-2 text-muted" colSpan={3}>{[total > rows.length && 'Showing the latest ' + rows.length + ' of ' + total.toLocaleString(), note].filter(Boolean).join(' · ')}</td>
          </tr>}
          <tr className="h-10"><Activity audit={audit} /></tr>
        </tbody>
      </table>
    </div>
  </section>
}
