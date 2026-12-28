import { formatDay, formatTime } from '../../lib/dates.js'
import { canTellNew, changeSummary, changeWords } from './model.js'
import { statusBucket } from '../../lib/statusBucket.js'

const day = 86400
const dated = (seen, now) => Number.isFinite(seen) && seen > 0 && seen <= now

// A server that just went down must not disappear behind the oldest
// outage in the grouped row. Only the stored first sighting counts here.
function individualRows(board, rows) {
  return rows.flatMap(row => {
    if (row.offline) {
      return board.inventory.hosts.filter(h => statusBucket(h.status) === 'offline').map(h => ({
        key: h.id || h.name, title: (h.name || h.ip || 'Server') + ' is offline',
        href: row.href, seen: board.firstSeen[h.id],
      }))
    }
    if (row.health && row.affected?.length) {
      return row.affected.map((s, i) => ({ key: row.key + i, title: s.name + ' · ' + row.title, href: s.href || row.href, seen: s.seen }))
    }
    if (row.key === 'device-syncs' || row.key === 'setup-high') {
      return row.affected.map((item, i) => ({
        key: row.key + ':' + (item.id ?? i), href: row.href, seen: item.seen,
        title: item.name + (item.status ? (item.status === 'partial' ? ' sync is partly working' : ' sync is failing') : ''),
      }))
    }
    if (row.zones) {
      return row.zones.map(z => ({
        key: row.key + z.id, title: z.name, sub: row.sub.replace(/ on each zone$/, ''), href: z.href, seen: board.firstSeen[z.id],
      }))
    }
    return [row]
  })
}

export function newProblems(board, list, now) {
  const problems = individualRows(board, list.rows)
  const known = problems.filter(row => dated(row.seen, now))
  const history = Object.values(board.firstSeen).filter(t => dated(t, now)).map(seen => ({ seen }))
  const enough = canTellNew([...known, ...history], now)
  const recent = enough ? known.filter(row => now - row.seen < day).sort((a, b) => b.seen - a.seen) : []
  const old = board.inventoryStale || board.sources.some(s => s.state === 'stale')
  const missing = list.head.missing || 'Service health was not fully read'
  const note = old ? ['Earlier readings. Some checks failed.', list.head.beside].filter(Boolean).join(' ')
    : board.reading || list.head.state === 'checking' ? 'Checking…'
    : !board.allRead || list.head.beside ? missing + ', so something new may be missing.'
    : !enough ? 'Need 24 hours of history to identify new problems.'
    : known.length !== problems.length ? 'Some problems have no first-seen time.'
    : !recent.length ? 'Nothing new' : ''
  return { rows: recent.slice(0, note || recent.length > 4 ? 3 : 4), total: recent.length, note }
}

// The two counts have independent time limits. Subtraction is only
// meaningful when both scans finished and covered the same window.
export function activityWords(audit) {
  const count = changeSummary(audit)
  if (audit.error && audit.data) return { note: 'Previous count, refresh failed · ' + changeWords(count) }
  if (count.state !== 'ok') return { note: changeWords(count) }
  if (!Number.isInteger(audit.data.people) || count.people < 0 || count.people > count.total || !count.peopleComplete) {
    return { note: (count.complete ? '' : 'At least ') + count.total.toLocaleString() + ' changes · Breakdown unavailable' }
  }
  if (!count.complete) return { note: changeWords(count) }
  const people = count.people.toLocaleString()
  const services = (count.total - count.people).toLocaleString()
  const results = [count.failed && count.failed.toLocaleString() + ' failed', count.noResult && count.noResult.toLocaleString() + ' without a result'].filter(Boolean)
  return {
    people: people + (count.people === 1 ? ' change' : ' changes'),
    services: 'Services made ' + services,
    results: results.join(' · '),
  }
}

export function sighting(ms, now) {
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  const date = formatDay(ms)
  const day = date === formatDay(now) ? 'Today' : date === formatDay(yesterday) ? 'Yesterday' : date
  return day + ', ' + formatTime(ms)
}

export function subjectParts(row) {
  const name = row.network ? row.network.addr + '/' + row.network.cidr : row.title
  const detail = row.network ? row.title.slice(name.length) : row.zone || row.key.startsWith('zones:') ? ' · ' + row.sub : ''
  return [name, detail]
}

export function recentNote(rows, total, note) {
  return [total > rows.length && 'Showing the latest ' + rows.length + ' of ' + total.toLocaleString(), note].filter(Boolean).join(' · ')
}
