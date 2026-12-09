// Undo all on Made with Bloxsmith (owner, 2026-12-09: "offer undo all").
// One summary from the same server check each row's Delete uses, one
// confirmation, then each item deleted with its own confirm code, one at a
// time, newest first. Every function here takes its network calls as
// arguments, so ui/src/lib/undoAll.test.js runs it with fakes.
import { canDelete, KIND_WORDS } from './kindWords.js'
import { writeFailureText, WRITE_UNKNOWN } from './writeFailure.js'

// The items Undo all covers: object items still there, made on this account,
// each once, newest first. Demo servers keep their own Delete and are counted
// apart, so the page can say they are left. A job's whole Remove is not touched.
export function collectItems(runs, tenant) {
  const seen = new Set()
  const items = []
  let demos = 0
  // What a delete record says is already deleted is not "still there", even
  // when the job it was made in still lists it as made.
  const deleted = new Set()
  for (const r of runs || []) {
    if (r.source !== 'delete') continue
    for (const o of r.objects || []) if (o.state === 'removed' || o.state === 'gone') deleted.add(`${r.tenant || ""}\u0000${o.kind}\u0000${o.id}`)
  }
  const ordered = [...(runs || [])].sort((a, b) => Date.parse(b.created || 0) - Date.parse(a.created || 0))
  for (const r of ordered) {
    if (!tenant || r.tenant !== tenant || r.source === 'delete') continue
    // Later-made objects first within a job, so a rule goes before its list.
    for (const o of [...(r.objects || [])].reverse()) {
      if (o.state !== 'created') continue
      if (o.kind === 'demo_server') { demos++; continue }
      if (!canDelete(o.kind)) continue
      const key = `${o.kind}\u0000${o.id}`
      if (seen.has(key) || deleted.has(`${tenant}\u0000${key}`)) continue
      seen.add(key)
      items.push({ kind: o.kind, id: o.id, label: o.label || o.id })
    }
  }
  return { items, demos }
}

// Kinds that live in the Grid (DNS and IP records), where a delete cannot be
// restored. Lists, rules and sites live in the security service instead.
export const GRID_KINDS = new Set(['dns_record', 'address', 'fixed_address', 'subnet', 'dns_zone', 'host', 'dhcp_range'])

// What one check answer means for Undo all: will, stays (with why) or gone.
export function classify(c) {
  if (c.gone) return { fate: 'gone', why: '' }
  if (c.blocked) return { fate: 'stays', why: c.blocked }
  if (c.changed) return { fate: 'stays', why: 'It has changed since Bloxsmith made it.' }
  if (!c.made) return { fate: 'stays', why: 'Bloxsmith did not make it.' }
  return { fate: 'will', why: '' }
}

// Check every item, newest first. A check that fails leaves the item staying,
// with the reason, and never in "will be deleted".
export async function checkAll(items, check) {
  const rows = []
  for (const it of items) {
    const r = await check(it.kind, it.id)
    if (!r.ok || !r.data || r.data.ok === false) {
      rows.push({ ...it, fate: 'stays', why: 'Could not check it, so it stays.', code: '' })
      continue
    }
    const { fate, why } = classify(r.data)
    // The check names what it can read. When it has no name, or can only give
    // the id (an item already gone), the name saved on the run is shown.
    const given = r.data.label && r.data.label !== it.id ? r.data.label : ''
    const label = fate === 'gone' ? it.label || given : given || it.label
    rows.push({ ...it, label, fate, why, code: r.data.confirm || '', inGrid: GRID_KINDS.has(it.kind) })
  }
  return rows
}

// The words a row shows: the kind and the name, never the id. An item whose run
// saved no name says so instead.
export function shownName(r) {
  const word = KIND_WORDS[r.kind] || r.kind
  const kind = word[0].toUpperCase() + word.slice(1)
  return !r.label || r.label === r.id ? `${kind} (no name saved)` : `${kind} ${r.label}`
}

export const tally =(rows) => ({
  will: rows.filter((r) => r.fate === 'will').length,
  stays: rows.filter((r) => r.fate === 'stays').length,
  gone: rows.filter((r) => r.fate === 'gone').length,
})

// Delete the rows marked "will", in order, one at a time. Before each one:
// write access is read again, the account must still be the one checked, and
// the item is checked again, because a code can go stale during a long run.
// If the code the new check gives is not the one the user confirmed, that item
// is NOT deleted and says so; the user must confirm again.
// Resolves the finished rows; calls onRow(index, row) after each step.
export async function runBatch(rows, { check, del, canWrite, sameAccount, onRow }) {
  const out = rows.map((r) => ({ ...r }))
  const set = (i, patch) => { out[i] = { ...out[i], ...patch }; onRow?.(i, out[i]) }
  let stop = ''
  // Access and account are read again right before each delete as well as
  // before each check, because either can change while a check is in flight.
  const guard = async () => {
    if (!stop) {
      if (!(await canWrite())) stop = 'Stopped: this account no longer takes changes.'
      else if (!(await sameAccount())) stop = 'Stopped: the account changed.'
    }
    return stop
  }
  for (let i = 0; i < out.length; i++) {
    if (out[i].fate !== 'will') continue
    if (await guard()) { set(i, { result: 'skipped', note: stop }); continue }
    set(i, { result: 'working', note: '' })
    try {
      const c = await check(out[i].kind, out[i].id)
      if (!c.ok || !c.data || c.data.ok === false) {
        set(i, { result: 'failed', note: 'Could not check it again. Nothing changed.' })
        continue
      }
      const { fate } = classify(c.data)
      if (fate === 'gone') { set(i, { result: 'gone', note: 'Already gone.' }); continue }
      if (fate !== 'will' || c.data.confirm !== out[i].code) {
        set(i, { result: 'changed', note: 'It changed since the check. Not deleted. Press Undo all to check again.' })
        continue
      }
      if (await guard()) { set(i, { result: 'skipped', note: stop }); continue }
      const r = await del(out[i].kind, out[i].id, out[i].code)
      if (r.ok && r.data && r.data.ok !== false) {
        set(i, r.data.already_gone ? { result: 'gone', note: 'Already gone.' } : { result: 'deleted', note: '' })
      } else {
        const text = writeFailureText(r.status, r.data, 'delete this item')
        // No clear answer: it may have gone. A retry checks first, so it can
        // only find it gone or changed, never delete a replacement.
        set(i, text === WRITE_UNKNOWN
          ? { result: 'unknown', note: 'No answer from Infoblox, so it may or may not be deleted. Trying again checks first.' }
          : { result: 'failed', note: text })
      }
    } catch {
      // Something broke mid-step: keep what is done, name this item, and leave
      // the rest unattempted. Trying again checks first, so it is safe.
      set(i, { result: 'interrupted', note: 'Stopped here by an error. It may or may not be deleted. Trying again checks first.' })
      stop = 'Not attempted: an earlier item stopped the run.'
    }
  }
  return out
}

export const needsRetry = (r) => r.result === 'failed' || r.result === 'unknown' || r.result === 'interrupted'
