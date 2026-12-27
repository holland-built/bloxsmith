// "Delete what is inside, then this IP space / DNS view / address block": the
// plan and the run behind that one button. It is client orchestration, like
// Undo all (lib/undoAll.js): there is no server cascade, so every item keeps its
// own server check, its own confirm code and its own blocker. The person sees
// one confirmation listing every item in delete order, and nothing is deleted
// that the confirmation did not list. Plain data in, data out where it can be,
// so deleteInside.test.js runs it without a browser.
import { insideRows } from './insideRows.js'
import { KIND_WORDS } from './kindWords.js'
import { authFetch } from './authFetch.js'
import { checkedName, checkedPlace, noNameText } from './deleteWords.js'
import { checkFailText, runBatch } from './undoAll.js'

// The kinds that can hold things, and so get the button.
export const CONTAINERS = new Set(['ip_space', 'dns_view', 'address_block'])

// Delete order: what sits deepest goes first. Within a kind, a longer prefix
// (a smaller network) goes before a shorter one, so a block's networks go
// before the block. A block's reverse zones hold it too, so zones go before
// address blocks.
const RANK = { address: 0, dhcp_range: 1, subnet: 2, dns_zone: 3, address_block: 4 }
const prefix = (label) => {
  const m = /\/(\d+)$/.exec(String(label || ''))
  return m ? Number(m[1]) : -1
}

/** The listed items in delete order (the container is not in it; it goes last). */
export function deleteOrder(items) {
  return items
    .map((it, i) => ({ it, i }))
    .sort((a, b) => (RANK[a.it.kind] ?? 9) - (RANK[b.it.kind] ?? 9) || prefix(b.it.label ?? b.it.name) - prefix(a.it.label ?? a.it.name) || a.i - b.i)
    .map((x) => x.it)
}

/** Whether a refused check names everything that is inside: nothing past the list, nothing it cannot list. */
export function completeInside(check) {
  const { items, more } = insideRows(check)
  return !!check?.blocked && items.length > 0 && more === 0 && check?.more_at_least !== true && !(check?.unlisted > 0)
}

/** One line saying why the one button is not offered, or ''. */
export function whyNotComplete(check) {
  if (!check?.blocked) return ''
  const { items, more } = insideRows(check)
  if (items.length === 0) return ''
  if (more > 0 || check.more_at_least === true) return 'It holds more than this list shows. Delete some of what is inside, then check again.'
  if (check.unlisted > 0) return 'It also holds things this page cannot delete, such as forward zones. Remove those in Infoblox first.'
  return ''
}

const cap = (s) => s[0].toUpperCase() + s.slice(1)

// What the check called an item and where it is, as one string: a later check
// of the same item must say the same, or the person confirmed something else.
const calledIn = (d) => JSON.stringify([d.label, d.item?.value, d.item?.name, d.item?.scope, d.item?.scope_id].map((v) => v || ''))

/** The account and whether it takes changes, read again before each step. */
export async function writeState() {
  const r = await authFetch('/api/vault/write-target', { cache: 'no-store' })
  const d = r.ok ? r.data : null
  // Unknown is not read-only: the server refuses a write it should not take.
  return { writable: !(d && d.known && d.writable === false), tenant: d?.tenant || '' }
}

/**
 * Check the container and everything inside it afresh and build the plan.
 * Resolves { error } when it cannot be planned, else
 * { rows, stays, notMade }: rows in delete order with the container last, each
 * { key, kind, id, name, made, fate: 'will' | 'stays' | 'gone', why, code, account }.
 * `stays` is the rows that cannot be deleted yet; the run is offered only when
 * there are none.
 */
export async function planInside(container, check) {
  const c = await check(container.kind, container.id)
  if (!c.ok || !c.data || c.data.ok === false) return { error: `${checkFailText(c)}. Nothing was deleted.` }
  if (c.data.gone) return { error: 'It is already gone. Refresh the list.' }
  const list = c.data.blocked ? insideRows(c.data).items : []
  if (c.data.blocked && !completeInside(c.data)) {
    return { error: whyNotComplete(c.data) || 'What is inside changed, so the list is not complete. Close this, then open it again to check it afresh.' }
  }
  const rows = []
  for (const it of deleteOrder(list)) {
    const r = await check(it.kind, it.id)
    const base = { key: it.key, kind: it.kind, id: it.id, name: it.name, made: it.made, account: r.data?.account, called: r.data ? calledIn(r.data) : '' }
    // The name comes from the check that gave the code: the list may be older.
    const said = checkedName(it.kind, it.id, r.data)
    if (!r.ok || !r.data || r.data.ok === false) {
      rows.push({ ...base, fate: 'stays', why: `${checkFailText(r)}.`, code: '' })
    } else if (r.data.gone) {
      rows.push({ ...base, fate: 'gone', why: 'Already gone.', code: '' })
    } else if (r.data.blocked) {
      // Kept for the check below: it may hold only things this plan deletes first.
      const held = completeInside(r.data) ? insideRows(r.data).items.map((x) => x.id) : null
      rows.push({ ...base, name: said ? cap(said + checkedPlace(it.kind, r.data)) : it.name, made: r.data.made === true, fate: 'stays', why: r.data.blocked, code: (said && r.data.confirm) || '', holds: held })
    } else if (!said) {
      rows.push({ ...base, fate: 'stays', why: noNameText(it.kind), code: '' })
    } else {
      rows.push({ ...base, name: cap(said + checkedPlace(it.kind, r.data)), made: r.data.made === true, changed: r.data.changed === true, fate: 'will', why: '', code: r.data.confirm || '' })
    }
  }
  // The container goes last. Its own check still refuses while things are in
  // it; its code does not depend on that, and it is checked again at its turn.
  const cname = checkedName(container.kind, container.id, c.data)
  rows.push({ key: `${container.kind}\u0000${container.id}`, kind: container.kind, id: container.id, name: cap((cname || KIND_WORDS[container.kind]) + checkedPlace(container.kind, c.data)),
    made: c.data.made === true, changed: c.data.changed === true, ...(cname ? { fate: 'will', why: '', code: c.data.confirm || '' } : { fate: 'stays', why: noNameText(container.kind), code: '' }), account: c.data.account, called: calledIn(c.data), container: true,
    holds: list.map((x) => x.id) })
  // A listed container whose contents are all in the plan (they go first) stays
  // in it; the server checks it again at its turn and decides. Repeated until
  // nothing more is let in, because one such container can hold another.
  for (let more = true; more;) {
    more = false
    const planned = new Set(rows.filter((r) => r.fate === 'will').map((r) => r.id))
    for (const r of rows) {
      if (r.fate === 'stays' && r.holds && r.code && r.holds.every((id) => planned.has(id))) {
        r.fate = 'will'; r.why = ''; more = true
      }
    }
  }
  const stays = rows.filter((r) => r.fate === 'stays')
  const notMade = rows.filter((r) => r.fate === 'will' && (!r.made || r.changed)).length
  return { rows, stays, notMade }
}

/**
 * Delete the rows marked "will", one at a time, in order. Each goes through
 * runBatch for one row, so before every call write access and the account are
 * read again, the item is checked again, and a code that is not the one the
 * person confirmed deletes nothing. The first row that is not deleted stops the
 * run: the rest are not attempted and say so.
 */
export async function runInsidePlan(rows, { check, del, canWrite, sameAccount, onRow }) {
  const out = rows.map((r) => ({ ...r }))
  let stopped = false
  for (let i = 0; i < out.length; i++) {
    if (out[i].fate !== 'will') continue
    if (stopped) {
      out[i] = { ...out[i], result: 'skipped', note: 'an earlier item stopped the run.' }
      onRow?.(i, out[i])
      continue
    }
    // A container's code binds its version, which can move when its listed
    // contents are deleted earlier in this run. Then, and only then, the code
    // from its own turn is taken, provided it is still made the same way, called
    // the same, in the same IP space or DNS view, and not blocked or gone. Everything else must match the code the person confirmed.
    if (out[i].holds && out[i].holds.length > 0 && out[i].holds.every((id) => out.some((x) => x.id === id && (x.result === 'deleted' || x.result === 'gone')))) {
      try {
        const f = await check(out[i].kind, out[i].id)
        const d = f.ok ? f.data : null
        if (d && d.ok !== false && !d.gone && !d.blocked && d.confirm) {
          const why = calledIn(d) !== out[i].called ? 'its name, or the IP space or DNS view it is in, is not the one you confirmed'
            : (d.made === true) !== (out[i].made === true) || (d.changed === true) !== (out[i].changed === true) ? 'it is no longer shown as made the same way' : ''
          if (why) {
            out[i] = { ...out[i], result: 'changed', note: `It changed since the check: ${why}. Try the rest again re-checks it.` }
            onRow?.(i, out[i])
            stopped = true
            continue
          }
          out[i] = { ...out[i], code: d.confirm }
        }
      } catch {
        // Fall through: the strict path below reads it again and reports.
      }
    }
    const [done] = await runBatch([out[i]], { check, del, canWrite, sameAccount, allowNotMade: true, changedAdvice: 'Try the rest again re-checks it.', onRow: (_, row) => { out[i] = row; onRow?.(i, row) } })
    out[i] = done
    if (done.result !== 'deleted' && done.result !== 'gone') stopped = true
  }
  return out
}

/**
 * Plan again from fresh checks for "Try the rest again": new codes, but only
 * the items on the confirmation the person gave are run. Anything new inside is
 * returned as `extra`, to be shown and confirmed again, never run.
 */
export async function replanInside(container, check, original) {
  const p = await planInside(container, check)
  if (p.error) return p
  const was = new Map(original.map((r) => [r.key, r]))
  // Not on the confirmation, or shown differently from what the person was
  // told (its name, where it is, made by Bloxsmith or not, changed or not): both need confirming again.
  const differs = (r) => {
    const o = was.get(r.key)
    return !o || (r.fate === 'will' && o.called && r.called !== o.called) || (r.made === true) !== (o.made === true) || (r.changed === true) !== (o.changed === true)
  }
  return { ...p, extra: p.rows.filter(differs) }
}

/** "Done: 2 deleted" or "Stopped: 1 deleted, 1 not deleted". */
export function summarize(rows) {
  const res = rows.filter((r) => r.result)
  const deleted = res.filter((r) => r.result === 'deleted' || r.result === 'gone').length
  const bad = rows.filter((r) => r.fate === 'will' && r.result !== 'deleted' && r.result !== 'gone').length
  return bad === 0 ? `Done: ${deleted} deleted` : `Stopped: ${deleted} deleted, ${bad} not deleted`
}
