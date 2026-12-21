// The Made with Bloxsmith list as one line per thing, from the runs record
// (/api/desk/runs). A delete record is folded into the item it deleted (same
// kind and id), so each thing appears once, with its status. A delete record
// that matches no listed item stays as a Deleted line of its own. Every
// function is plain data in, data out, so madeItems.test.js runs it without a
// browser.
import { KIND_WORDS } from './kindWords.js'
import { formatDay } from './dates.js'
import { WRITE_UNKNOWN } from './writeFailure.js'

export const SORTS = [
  ['new', 'Newest first'],
  ['old', 'Oldest first'],
  ['name', 'Name'],
  ['kind', 'Kind'],
]

const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s)
// A kind with no plain word of its own (address_block) is its name with the
// underscores taken out, never the raw name.
export const kindWord = (k) => cap(k === 'demo_server' ? 'demo server' : KIND_WORDS[k] || String(k).replace(/_/g, ' '))
const GONE = new Set(['removed', 'gone', 'restored'])
const keyOf = (o, run) => `${run.tenant || ""}\u0000${o.kind}\u0000${o.id}`
const stamp = (iso) => Date.parse(iso) || 0

// What a state that is not plainly "there" or "deleted" says beside the name.
// A delete with no clear answer may have worked, so it is not called a failure.
function stateNote(o) {
  if (o.state === 'failed' && o.outcome === 'not-sent') return 'not deleted, the delete was never sent'
  if (o.error === WRITE_UNKNOWN || o.outcome === 'unknown') return 'result unknown'
  const word = o.state === 'failed' ? 'could not be deleted' : ''
  return o.error && o.error !== WRITE_UNKNOWN ? [word, `(${o.error})`].filter(Boolean).join(' ') : word
}

// Whether an Automate job has anything to say or do on Made with Bloxsmith:
// something left to remove, an error or note, or a state other than done.
export function jobHasLine(run) {
  const left = run.objects.some((o) => o.state === 'created' || o.state === 'failed')
  return left || !!run.error || !!run.note || !['built', 'removed'].includes(run.status)
}

/**
 * Every thing in the runs record, newest first as the server sends them.
 * demo is the runs answer's demo-server table, by id, so a demo server that
 * has since been removed counts as deleted.
 */
export function buildItems(runs, demo = {}) {
  const listed = []
  const deletes = []
  let idx = 0
  for (const run of runs || []) {
    if (run.source === 'delete') { deletes.push(run); continue }
    const objects = run.objects || []
    if (objects.length === 0) {
      listed.push({ key: `job:${run.id}`, run, o: null, jobOnly: true, name: run.title || 'Change', kind: 'job', kindWord: 'Change',
        status: 'gone', statusWord: 'Nothing left', created: run.created, t: stamp(run.created), source: run.source || '', idx: idx++ })
      continue
    }
    objects.forEach((o, i) => {
      const info = o.kind === 'demo_server' ? demo[o.id] : null
      const gone = GONE.has(o.state) || (o.kind === 'demo_server' && info?.status === 'removed')
      listed.push({
        key: `${run.id}:${keyOf(o, run)}`, match: keyOf(o, run), run, o, first: i === 0,
        name: o.kind === 'demo_server' && info?.ip ? `Demo server ${info.ip}` : (o.label || o.id),
        kind: o.kind, kindWord: kindWord(o.kind),
        status: gone ? 'gone' : 'there', note: stateNote(o),
        created: run.created, t: stamp(run.created), source: run.source || '', idx: idx++,
      })
    })
  }
  const byMatch = new Map()
  for (const it of listed) if (it.match && !byMatch.has(it.match)) byMatch.set(it.match, [])
  for (const it of listed) if (it.match) byMatch.get(it.match).push(it)
  const extra = []
  for (const run of deletes) {
    // Desk Remove reuses its build run; it does not record the removal time.
    const deletedOn = run.status === 'removed' ? undefined : run.created
    for (const o of run.objects || []) {
      const hits = GONE.has(o.state) ? byMatch.get(keyOf(o, run)) : null
      if (hits) {
        for (const it of hits) {
          it.status = 'gone'
          it.deletedOn ??= deletedOn
          it.deletion ??= { run: run.id, object: o }
        }
        continue
      }
      extra.push({
        key: `${run.id}:${keyOf(o, run)}`, run, o, deleteRecord: true,
        deletion: { run: run.id, object: o }, deletedOn,
        name: o.label || o.id, kind: o.kind, kindWord: kindWord(o.kind),
        status: GONE.has(o.state) ? 'gone' : 'there', note: stateNote(o),
        created: run.created, t: stamp(run.created), source: 'delete', idx: idx++,
      })
    }
  }
  return [...listed, ...extra].sort((a, b) => b.t - a.t || a.idx - b.idx)
}

// Things that count: a change with nothing in it is shown, not counted.
export function counts(items) {
  const real = items.filter((i) => !i.jobOnly)
  const there = real.filter((i) => i.status === 'there').length
  return { there, deleted: real.length - there, all: real.length }
}

export const kindsPresent = (items) => [...new Set(items.filter((i) => !i.jobOnly).map((i) => i.kindWord))].sort((a, b) => a.localeCompare(b))

// What the search looks in: the item, its kind, and the job it came from.
const wordsOf = (i) => [i.name, i.kindWord, jobOf(i)?.title].filter(Boolean).join('\n').toLowerCase()

/** The whole job an item belongs to, when it is undone as one; a single change has none. */
export const jobOf = (i) => (i.run && !i.run.source ? i.run : null)

// What a whole job makes, in the words of the New menu.
const JOB_WORDS = { ip: 'IP address', address: 'IP address', dns: 'DNS record', network: 'Network', branch: 'Site', demo: 'Demo network' }
export const jobWord = (run) => JOB_WORDS[run.job] ?? 'Job'

/** "Today", "Yesterday", or the day itself. */
export function dayWord(label, now = Date.now()) {
  if (label === formatDay(now)) return 'Today'
  const before = new Date(now)
  before.setDate(before.getDate() - 1)
  return label === formatDay(before) ? 'Yesterday' : label
}

/**
 * Items as the lines of the Made or the Deleted list. A change that made nothing
 * yet, or that ended unclear, stands with what is made, because it needs a look.
 * A deleted item is dated by its delete.
 */
export function listLines(items, view, unclear = []) {
  return items.map((i) => {
    if (i.jobOnly) {
      const open = ['building', 'removing'].includes(i.run.status) || unclear.includes(i.run)
      return { ...i, jobOnly: false, empty: true, kind: i.run.job, kindWord: jobWord(i.run), status: open ? 'there' : 'gone' }
    }
    if (view !== 'gone' || i.status !== 'gone') return i
    return { ...i, created: i.deletedOn, t: stamp(i.deletedOn) }
  })
}

const newest = (a, b) => b.t - a.t || a.idx - b.idx

/**
 * The shown list: filtered, sorted and cut into groups. By day when sorting by
 * date, by kind when sorting by kind, one group when sorting by name.
 * status is 'there', 'gone' or 'all'; kind is a kind word or ''.
 */
export function arrange(items, { q = '', status = 'there', kind = '', sort = 'new', keep: held = {} } = {}) {
  const needle = q.trim().toLowerCase()
  const keep = items.filter((i) => held[i.key] ||
    (status === 'all' || (!i.jobOnly && i.status === status)) &&
    (!kind || i.kindWord === kind) &&
    (!needle || wordsOf(i).includes(needle)))
  const cmp = {
    new: newest,
    old: (a, b) => a.t - b.t || b.idx - a.idx,
    name: (a, b) => a.name.localeCompare(b.name) || newest(a, b),
    kind: (a, b) => a.kindWord.localeCompare(b.kindWord) || newest(a, b),
  }[sort] || newest
  const sorted = [...keep].sort(cmp)
  const groups = []
  const at = new Map()
  for (const it of sorted) {
    const label = sort === 'kind' ? it.kindWord : sort === 'name' ? 'A to Z' : (it.t ? formatDay(it.created) : 'No date')
    if (!at.has(label)) { const g = { label, items: [] }; at.set(label, g); groups.push(g) }
    at.get(label).items.push(it)
  }
  for (const g of groups) g.there = g.items.filter((i) => !i.jobOnly && i.status === 'there').length
  return { groups, shown: sorted.filter((i) => !i.jobOnly).length }
}
