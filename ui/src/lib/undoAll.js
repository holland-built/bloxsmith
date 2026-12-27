// Undo all on Made with Bloxsmith (owner, 2026-12-09: "offer undo all").
// One summary from the same server check each row's Delete uses, one
// confirmation, then each item deleted with its own confirm code, one at a
// time, newest first. Every function here takes its network calls as
// arguments, so ui/src/lib/undoAll.test.js runs it with fakes.
import { running } from './latestJob.js'
import { canDelete, KIND_WORDS } from './kindWords.js'
import { checkedPlace, noNameText } from './deleteWords.js'
import { holdsText, insideRows } from './insideRows.js'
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
    // What a job still running makes is not all recorded yet, so it waits.
    if (running(r)) continue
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
export const GRID_KINDS = new Set(['dns_record', 'address', 'fixed_address', 'subnet', 'address_block', 'ip_space', 'dns_view', 'dns_zone', 'host', 'dhcp_range'])

const HOLDERS = new Set(['address_block', 'ip_space', 'dns_view'])

// What one check answer means for Undo all: will, stays (with why) or gone.
// allowNotMade is for the person deleting an item themselves, having been told
// it was not made by Bloxsmith or has changed: it is then deletable. Undo all
// never sets it.
export function classify(c, allowNotMade = false) {
  if (c.gone) return { fate: 'gone', why: '' }
  if (c.blocked) return { fate: 'stays', why: c.blocked }
  if (allowNotMade) return { fate: 'will', why: '' }
  if (c.changed) return { fate: 'stays', why: 'It has changed since Bloxsmith made it.' }
  if (!c.made) return { fate: 'stays', why: 'Bloxsmith did not make it.' }
  return { fate: 'will', why: '' }
}

// Why a check could not be read, in words, with the server's own text when it
// gave one. Used for the first check and for the check just before a delete.
export function checkFailText(r) {
  const said = typeof r?.data?.error === 'string' ? r.data.error : ''
  if (said) return `Could not check it: ${said}`
  if (!r || r.status === 0) return 'Could not check it: Bloxsmith got no answer from the server.'
  return `Could not check it: the server answered ${r.status} and gave no reason.`
}

// Check every item, newest first. A check that fails leaves the item staying,
// with the reason, and never in "will be deleted".
export async function checkAll(items, check) {
  const rows = []
  for (const it of items) rows.push(rowFor(it, await check(it.kind, it.id)))
  return rows
}

// One row from one check answer. Also used to check a container again after
// something inside it was deleted.
export function rowFor(it, r) {
  if (!r.ok || !r.data || r.data.ok === false) {
    return { ...it, fate: 'stays', why: `${checkFailText(r)}. It stays.`, code: '' }
  }
  let { fate, why } = classify(r.data)
  // An address block, IP space or DNS view that still holds things stays.
  // Undo all does not delete what is inside: it lists it, each with its own
  // Delete, and says to run Undo all again after.
  let inside = []
  let more = 0
  let moreAtLeast = false
  if (HOLDERS.has(it.kind) && fate === 'stays' && r.data.blocked) {
    const held = holdsText(r.data.blocked)
    const shown = insideRows(r.data)
    // The check's own list is kept: the screen builds each row's name from it.
    if (shown.items.length > 0) inside = r.data.inside
    more = shown.more
    moreAtLeast = shown.moreAtLeast
    why = held && inside.length > 0 ? `it still holds ${held}.` : `${r.data.blocked} Then run Undo all again.`
  }
  // The check names what it can read. When it can only give the id (an item
  // already gone), or no name, the name saved on the run is shown.
  const given = r.data.label && r.data.label !== it.id ? r.data.label : ''
  const label = fate === 'gone' ? it.label || given : given || it.label
  // The saved name is not the one the code covers, so nothing is deleted under it.
  if (fate === 'will' && !given) return { ...it, fate: 'stays', why: noNameText(it.kind), code: '' }
  return { ...it, label, place: checkedPlace(it.kind, r.data), fate, why, code: r.data.confirm || '', account: r.data.account, inGrid: GRID_KINDS.has(it.kind), inside, more, moreAtLeast }
}

// The words a row shows: the kind and the name, never the id. An item whose run
// saved no name says so instead.
export function shownName(r) {
  const word = KIND_WORDS[r.kind] || r.kind
  const kind = word[0].toUpperCase() + word.slice(1)
  return !r.label || r.label === r.id ? `${kind} (no name saved)` : `${kind} ${r.label}${r.place || ''}`
}

// Tell the server an item is gone, so its record says so and the list stops
// showing it as still there. The server answers a delete for an item it cannot
// find with "already gone" before it deletes anything, so nothing is deleted in
// Infoblox. Only an answer of already_gone counts as recorded. Resolves
// { ok: true } or { ok: false, why }.
async function recordOne(row, code, del) {
  try {
    const r = await del(row.kind, row.id, { confirm: code, account: row.account })
    if (r.ok && r.data && r.data.ok !== false) {
      return r.data.already_gone ? { ok: true } : { ok: false, why: 'The server deleted it instead of finding it gone. Refresh the list and check.' }
    }
    return { ok: false, why: writeFailureText(r.status, r.data, 'update the list') }
  } catch (e) {
    return { ok: false, why: `Stopped by an error${e?.message ? `: ${e.message}` : ''}.` }
  }
}

// Record every item the check found gone. Never an item the server did not
// report gone. Resolves the rows with recorded: true, or recordWhy saying why
// not, and how many of each.
export async function recordGone(rows, { del, canWrite, sameAccount }) {
  const out = rows.map((r) => ({ ...r }))
  const idx = out.map((r, i) => (r.fate === 'gone' && r.code ? i : -1)).filter((i) => i >= 0)
  let recorded = 0
  let failed = 0
  let stop = ''
  for (const i of idx) {
    // Write access and the account are read again right before each write, as
    // in runBatch, because either can change while an earlier call is pending.
    if (!stop && !(await canWrite())) stop = 'This account is look only, so the list cannot be updated.'
    if (!stop && !(await sameAccount())) stop = 'The account changed, so the list was not updated.'
    if (stop) { out[i].recordWhy = stop; failed++; continue }
    const r = await recordOne(out[i], out[i].code, del)
    if (r.ok) { out[i].recorded = true; recorded++ } else { out[i].recordWhy = r.why; failed++ }
  }
  return { rows: out, recorded, failed }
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
export async function runBatch(rows, { check, del, canWrite, sameAccount, onRow, allowNotMade = false, changedAdvice = 'Press Undo all to check again.' }) {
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
        set(i, { result: 'failed', note: `${checkFailText(c)}. Nothing changed.` })
        continue
      }
      const { fate, why } = classify(c.data, allowNotMade)
      if (fate === 'gone') {
        // Gone before its turn: say so on the record too, so the list matches.
        const held = await guard()
        const rec = held ? { ok: false, why: held }
          : c.data.confirm ? await recordOne(out[i], c.data.confirm, del) : { ok: false, why: 'The check gave no code to record it with.' }
        set(i, { result: 'gone', note: rec.ok ? 'Already gone from Infoblox. The list is updated.' : `Already gone from Infoblox, but the list was not updated: ${rec.why}` })
        continue
      }
      if (fate !== 'will' || c.data.confirm !== out[i].code) {
        const reason = fate === 'stays' && why ? ` (${why})` : ''
        set(i, { result: 'changed', note: `It changed since the check${reason}. Not deleted. ${changedAdvice}` })
        continue
      }
      if (await guard()) { set(i, { result: 'skipped', note: stop }); continue }
      const r = await del(out[i].kind, out[i].id, { confirm: out[i].code, account: out[i].account })
      if (r.ok && r.data && r.data.ok !== false) {
        set(i, r.data.already_gone ? { result: 'gone', note: 'Already gone from Infoblox. The list is updated.' } : { result: 'deleted', note: '' })
      } else {
        const text = writeFailureText(r.status, r.data, 'delete this item')
        // No clear answer: it may have gone. A retry checks first, so it can
        // only find it gone or changed, never delete a replacement.
        set(i, text === WRITE_UNKNOWN
          ? { result: 'unknown', note: 'No answer from Infoblox, so it may or may not be deleted. Trying again checks first.' }
          : { result: 'failed', note: text })
      }
    } catch (e) {
      // Something broke mid-step: keep what is done, name this item, and leave
      // the rest unattempted. Trying again checks first, so it is safe.
      set(i, { result: 'interrupted', note: `Stopped here by an error${e?.message ? ` (${e.message})` : ''}. It may or may not be deleted. Trying again checks first.` })
      stop = 'Not attempted: an earlier item stopped the run.'
    }
  }
  return out
}

export const needsRetry = (r) => r.result === 'failed' || r.result === 'unknown' || r.result === 'interrupted'
