// What a Build really did, read from its own record (run.objects) and
// Infoblox's answer, never from what was asked for.

const rows = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : [])
const up = (v) => v.charAt(0).toUpperCase() + v.slice(1)

// What a Build made, from Infoblox's answer, for one whose record was not saved.
const madeBy = (v) => [
  ...(v.subnet ? [`Network ${[cidrOf(v.subnet), v.subnet.name].filter(Boolean).join(', ')}`] : []),
  ...rows(v.held).map((h) => [h.address, h.label].filter(Boolean).join(', ')),
]
const cidrOf = (n) => (n.cidr ? `${n.address}/${n.cidr}` : n.address)

// A preview that could not ask Infoblox holds words where the address goes.
const isAddress = (v) => /^[\da-f]*[.:][\da-f.:]+(?:\/\d+)?$/i.test(v || '')
// Report a different allocation only when both addresses are known.
function movedNetwork(was, result) {
  const would = was?.would_create
  return isAddress(would?.address) && !would.address_preview && isAddress(result?.subnet?.address) && result.subnet.address !== would.address ? `The preview offered ${cidrOf(would)}. Infoblox gave ${cidrOf(result.subnet)} instead.` : ''
}

/**
 * A finished Build: { made, left, notes, check, unsaved }. check: it
 * needs a look. unsaved: it was made but Bloxsmith has no record of it, so
 * History cannot undo it. reply.previewed is what the preview had promised.
 */
export function builtParts(reply) {
  const run = reply?.run, result = reply?.result, was = reply?.previewed
  const unsaved = reply?.ok === false
  const objects = rows(run?.objects)
  const made = unsaved && result ? madeBy(result) : objects.filter((o) => !o.state || o.state === 'created').map((o) => up(o.label || 'An item'))
  const left = objects.filter((o) => o.state && o.state !== 'created').map((o) => up(o.label || 'An item'))
  const notes = [movedNetwork(was, result),
    run?.note, !unsaved && !made.length && !run?.note && 'Infoblox said yes, but Bloxsmith has no list of what was made.'].filter(Boolean)
  return { made, left, notes, unsaved, check: unsaved || [notes, left].some((v) => v.length > 0) }
}

/**
 * A Build that failed: what may still be there, and what is known about the rest.
 * inUndo: Made in Bloxsmith lists it. byHand: some of it only Create or edit an item can find.
 */
export function leftParts(left) {
  if (!left) return null
  const rollback = left.result?.rollback
  const objects = rows(left.run?.objects).map((o) => up(o.label || 'An item'))
  // Something its own clean-up could not remove and could not record by ID.
  const unnamed = rows(rollback?.residual).filter((x) => !rows(left.run?.objects).some((o) => o.id === x.id)).map((x) => up(x.label || 'An item'))
  const still = [...objects, ...unnamed]
  const note = left.run?.note, unclear = !!left.unclear
  const recorded = !!left.run || !left.result
  return { still, unclear, notes: [note, rollback?.note].filter(Boolean),
    inUndo: objects.length > 0 || !!note || (unclear && recorded && !rollback),
    byHand: unnamed.length > 0 || !!rollback?.note || (unclear && (!recorded || !!rollback)),
    // Only its own report says that everything was taken out again.
    cleaned: !still.length && !note && !rollback?.note && !unclear && rollback?.outcome === 'complete' }
}
