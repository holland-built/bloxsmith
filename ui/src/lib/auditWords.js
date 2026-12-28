// Plain words for what the audit records say (GUI audit C8, 2026-11-25).
//
// The Infoblox Portal names its actions UPDATE/DELETE and its objects by API
// name (dnsrecord, auth_zone, addressservice). Bloxsmith's own log records a
// refused request as "POST /api/edit/dnsrecord" with a reason code. The owner
// reads none of those, so Audit and Changes both show these words instead and
// keep the record itself in the cell's title.

const ACTION = { create: 'Created', update: 'Changed', delete: 'Deleted', batch: 'Changed' }
// Portal verbs glued to their object ("UPDATEROAMINGDEVICE", "GETTAGSV2").
const LEAD = [[/^(get|read|list)/, 'Read'], [/^update/, 'Changed'], [/^create/, 'Created'], [/^delete/, 'Deleted']]

/** "UPDATE" -> "Changed". A verb not listed here is shown in sentence case. */
export function actionWord(action) {
  const s = String(action ?? '').trim()
  if (!s) return ''
  const low = s.toLowerCase()
  return ACTION[low] ?? LEAD.find(([re]) => re.test(low))?.[1] ?? low[0].toUpperCase() + low.slice(1)
}

/**
 * "success" -> "Worked", any failure -> "Failed" (GUI audit R2-C4). A refusal
 * ("failed: denied") is a failure too, and Changes says "Failed" on its tile,
 * chip and group line, so one word is used everywhere (R3-C5). The record's own
 * text, with its reason, stays in the cell's title.
 */
export function resultWord(result) {
  const low = String(result ?? '').trim().toLowerCase()
  if (!low) return ''
  if (low === 'success' || low === 'succeeded' || low === 'ok') return 'Worked'
  if (/fail|error|denied|refused|forbidden|unauthori[sz]ed/.test(low)) return 'Failed'
  return low[0].toUpperCase() + low.slice(1)
}

// The server's account classes (auditClass in go/internal/dashboard/norm.go).
// `user` is a signed-in person whose name has no @, and `other` means Infoblox
// recorded nothing to tell a person from a program.
const WHO_KIND = { service: 'automated account', user: 'person', other: 'not known' }

/** "service" -> "automated account"; person, device and the rest stay as they are. */
export function whoKindWord(kind) {
  const low = String(kind ?? '').trim().toLowerCase()
  return WHO_KIND[low] ?? low
}

// Portal API names and the app's own route names, one map for both.
const RESOURCE = {
  dnsrecord: 'DNS record',
  dns_record: 'DNS record',
  roamingdevice: 'Roaming device',
  roaming_device: 'Roaming device',
  auth_zone: 'DNS zone',
  dns_zone: 'DNS zone',
  addressservice: 'IP address',
  address: 'IP address',
  subnetservice: 'Network',
  subnet: 'Network',
  address_block: 'Address block',
  addressblockservice: 'Address block',
  block: 'Address block',
  fixedaddressservice: 'Fixed address',
  range: 'DHCP range',
  option_code: 'DHCP option',
  option_space: 'DHCP option space',
  dnsfirewallapi: 'DNS firewall',
  taggingservicev2: 'Tag',
  apiservice: 'API',
  host: 'Host',
  site: 'Site',
}

/** The plain word for a name the map knows ("dns_record" -> "DNS record"), else null. */
export function knownResource(name) {
  return RESOURCE[String(name ?? '').toLowerCase()] ?? null
}

/**
 * "dnsrecord" -> "DNS record". An unknown API name loses its underscores; any
 * other text (a path, a domain name) is shown as it came.
 */
export function resourceWord(resource) {
  const s = String(resource ?? '').trim()
  if (!s) return ''
  if (RESOURCE[s.toLowerCase()]) return RESOURCE[s.toLowerCase()]
  if (!/^[a-z_\d]+$/.test(s)) return s
  // "ipamhostservice" style names: the "service" or "api" ending says nothing.
  const words = (s.replace(/(service|api)(v\d+)?$/, '') || s).replace(/[_-]+/g, ' ').trim()
  return words[0].toUpperCase() + words.slice(1)
}

const REASON = {
  'tenant-read-only': 'changes are turned off',
  'tenant-unknown': "couldn't tell which account it would change",
}

// What each write route does, from its registration in go/internal/server
// (edit.go, writelock.go). `verb` is the verb, or a function of the method
// when one path serves several (the editor: POST creates, PATCH changes,
// DELETE deletes). `what` names the object when the path itself does not.
// A route not listed here is shown as it was sent, never guessed at.
const EDIT_VERB = { POST: 'create', PATCH: 'change', DELETE: 'delete' }
const ROUTES = [
  // No method is recorded on a role refusal, so "edit" is all that is known.
  { prefix: '/api/edit/', verb: (m) => EDIT_VERB[m] ?? 'edit', named: true, reads: true },
  // The subnet job's stream names no object in its path (provisionSubnetStream).
  { prefix: '/api/provision/stream', verb: () => 'create', what: 'subnet' },
  { prefix: '/api/provision/', verb: () => 'create', named: true },
  { prefix: '/api/teardown/', verb: () => 'remove', named: true },
  { prefix: '/api/selfservice/allocate', verb: () => 'reserve', what: 'address' },
  { prefix: '/api/ipam/addresses/', verb: () => 'give back', what: 'address' },
  { prefix: '/api/dns/records', verb: (m) => EDIT_VERB[m] ?? 'edit', what: 'dnsrecord', reads: true },
  { prefix: '/api/block-domain', verb: () => 'block', what: 'domain' },
  { prefix: '/api/unblock-domain', verb: () => 'unblock', what: 'domain' },
  { prefix: '/api/lists/apply', verb: () => 'change', what: 'site list' },
  { prefix: '/api/lists/proposal/apply', verb: () => 'change', what: 'site list' },
  { prefix: '/api/update/apply', sentence: 'update the app' },
  { prefix: '/api/alerts/snooze', sentence: 'snooze an alert' },
]
const MORE = { domain: 'Domain', 'site list': 'Site list', demo: 'DNS server', 'seed-demo': 'Demo network', dhcp_range: 'DHCP range' }

const AN = /^[aeiou]/i
const cap = (s) => s[0].toUpperCase() + s.slice(1)

// "Subnet" -> "a subnet", but "DNS record" keeps its capitals.
export function withArticle(word) {
  const name = /^.[a-z]/.test(word) ? word[0].toLowerCase() + word.slice(1) : word
  return `${AN.test(name) ? 'an' : 'a'} ${name}`
}

/**
 * A logged request as a sentence: "Tried to change a DNS record; changes are
 * turned off". Facts the sentence cannot say follow it: the real name of an
 * object the word map does not know, and the role a refusal needed. Null when
 * the detail holds no request, so the caller keeps its own text.
 */
const routeOf = (path) => ROUTES.find((r) => path.startsWith(r.prefix))
const READ_VERB = new Set(['GET', 'HEAD'])

/**
 * An audit row that logged a read as an allowed change. Listing a zone's
 * records (GET /api/dns/records) and the editor's find were logged as
 * "write-authorized" before v3.262; the server logs only changes now, and these
 * older rows are named for what they were. The old network job ran on GET and
 * did change things, so only routes whose GET is a read count.
 */
export function isLoggedRead(entry) {
  const d = entry?.detail
  if (entry?.event !== 'write-authorized' || !d?.path) return false
  return READ_VERB.has(String(d.method ?? '').toUpperCase()) && routeOf(String(d.path))?.reads === true
}

/** The kind an old logged read is shown as (isLoggedRead), in place of write-authorized. */
export const LOGGED_READ = 'write-authorized-read'

/**
 * The log's entries with each old logged read given its own kind, so the
 * table, the summary, the latest entry and the event filter all call it a read.
 * Other entries are passed through untouched.
 */
export function asLoggedReads(entries) {
  if (!Array.isArray(entries)) return entries
  return entries.map((e) => (isLoggedRead(e) ? { ...e, event: LOGGED_READ } : e))
}

export function plainRequest(detail) {
  if (!detail || typeof detail !== 'object' || !detail.path) return null
  const path = String(detail.path)
  const method = String(detail.method ?? '').toUpperCase()
  const route = routeOf(path)
  const facts = []
  let action = null
  if (route?.reads && READ_VERB.has(method)) {
    const raw = route.named ? path.slice(route.prefix.length).split('/')[0] : route.what
    const known = raw && (RESOURCE[raw.toLowerCase()] || MORE[raw])
    const many = known ? pluralWord(known) : 'records'
    return `Looked at ${many} (nothing changed)`
  }
  if (route?.sentence) action = route.sentence
  else if (route) {
    // The editor, provision and teardown name the object in the path.
    const raw = route.named ? path.slice(route.prefix.length).split('/')[0] : route.what
    const known = raw && (RESOURCE[raw.toLowerCase()] || MORE[raw])
    if (raw && !known) facts.push(`Object: ${raw}`)
    action = `${route.verb(method)} ${known ? withArticle(known) : 'something'}`
  }
  if (detail.required) facts.push(`Needs the ${cap(String(detail.required))} role`)
  const why = detail.reason ? REASON[detail.reason] ?? String(detail.reason).replace(/-/g, ' ') : null
  const asSent = [method, path].filter(Boolean).join(' ')
  const head = action
    ? why ? `Tried to ${action}; ${why}` : cap(action)
    : why ? `Tried ${asSent}; ${why}` : `Request: ${asSent}`
  return [head, ...facts].join(' · ')
}

// ---------- who made a change, and short lines for Overview ----------

// The user names the server leaves out of its people read (cspAuditMachine in
// go/internal/dashboard/csp.go; yesterday.test.js holds the two lists together).
export const PROGRAM_NAMES = ['provider_id', 'ngp.device', 'service.', 'federation', 'test.']

/**
 * A change made by Infoblox's own automatic jobs: an automated account, or a
 * provider account ("provider_id.…"). Only those two: a person whose sign-in
 * starts with "test." or "service." is still a person, and is shown by name.
 */
export function isAutomatic(row) {
  const kind = String(row?.who_kind ?? '').trim().toLowerCase()
  const user = String(row?.user ?? '').trim().toLowerCase()
  return kind === 'service' || user.startsWith('provider_id.') || isPortalJob(row)
}

// The Portal's own clean-up of old roaming devices. It is logged as a delete by
// the user "Auto deleted" with a person's subject type (UX round 3), so it
// looked like someone deleted them. Only that exact name (case and spacing
// aside) on a delete counts: "auto-deleted2" is somebody's name (review round).
// Kept in step with portalJob in go/internal/dashboard/norm.go.
const isPortalJob = (row) => String(row?.user ?? '').trim().split(/\s+/).join(' ').toLowerCase() === 'auto deleted'
  && String(row?.action ?? '').toLowerCase().replace(/[^a-z]/g, '').startsWith('delete')

/**
 * A Portal account check ("Validateaccount API"). The Portal logs one under the
 * signed-in person each time the account is checked, so it read as that
 * person's change. It changes nothing: change lists leave it out (the server's
 * counts and people read do too, isAccountCheck in dashboard/csp.go), and the
 * raw Portal audit keeps it.
 */
const letters = (v) => String(v ?? '').toLowerCase().replace(/[^a-z]/g, '')
// A real row names the check in its action (VALIDATEACCOUNT on resource apiservice).
// Two more change nothing: somebody switching into the account (IMPERSONATE on
// resource sessions, 274 of one account's 275 rows by people) and the
// Portal reading its appliance list.
export const isAccountCheck = (row) => ['validateaccount', 'readapplianceinventory'].includes(letters(row?.action))
  || (letters(row?.action) === 'impersonate' && letters(row?.resource) === 'sessions') || ['validateaccount', 'validateaccountapi'].includes(letters(row?.resource))

/** A read ("GET", "list…"), which changes nothing. */
export const isRead = (row) => /^(get|read|list)/i.test(String(row?.action ?? '').trim())

// Infoblox's own automatic jobs, by the role their account holds.
const JOB = { 'ib-x-cloud-discovery-admin': 'Cloud discovery', 'ib-x-dns-admin': 'DNS automation' }

/** The automatic job's plain name ("Cloud discovery"), or null for one this map does not know. */
export const jobName = (row) => JOB[String(row?.who_role ?? '').trim().toLowerCase()] ?? (isPortalJob(row) ? 'Auto delete' : null)

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** True for a bare id ("2f34e1ed-e8cb-…"), which means nothing to a reader. */
export const isBareId = (s) => UUID.test(String(s ?? '').trim())

/**
 * The changed item's name: the Portal's name for it, its description, or its
 * path when that is not a bare id. '' when none of them names it.
 */
export function itemName(row) {
  return [row?.resource_name, row?.resource_desc, row?.resource_id].map((v) => String(v ?? '').trim())
    .find((v) => v && !isBareId(v.split('/').at(-1))) || ''
}

/**
 * The changed item's ID, for a change Infoblox recorded no name for: the last
 * part of its path ("ipam/fixed_address/2f34…" -> "2f34…"). '' when none.
 */
export function itemId(row) {
  return copyId(row).split('/').filter(Boolean).at(-1) ?? ''
}

/**
 * The ID to copy for an unnamed item: its resource ID, or, when Infoblox
 * recorded none (roaming devices, UX round 4), the bare ID at the end of the
 * address the change was sent to. '' when neither has one.
 */
export function copyId(row) {
  const own = String(row?.resource_id ?? '').trim()
  if (own) return own
  const last = String(row?.resource_path ?? '').trim().split('/').filter(Boolean).at(-1) ?? ''
  return isBareId(last) ? last : ''
}

const auditCollections = new Map([
  ['auth_zone', 'dns/auth_zone'], ['subnetservice', 'ipam/subnet'], ['addressblockservice', 'ipam/address_block'],
  ['addressservice', 'ipam/address'], ['fixedaddressservice', 'dhcp/fixed_address'], ['range', 'ipam/range'],
  ['option_code', 'dhcp/option_code'], ['option_space', 'dhcp/option_space'],
])

// The same UUID can name different types. Only ask for the kind recorded
// in the audit log, and never substitute an audit entry's own ID.
export function auditObjectId(row) {
  const path = auditCollections.get(row.resource)
  const id = copyId(row).toLowerCase()
  return path && isBareId(id) ? `${path}/${id}` : ''
}

export function nameBatches(keys) {
  const byType = new Map()
  for (const key of new Set(keys)) {
    const [type, id] = key.split(':')
    if (!byType.has(type)) byType.set(type, [])
    byType.get(type).push(id)
  }
  const batches = []
  for (const [type, ids] of byType) {
    for (let i = 0; i < ids.length; i += 50) batches.push({ type, ids: ids.slice(i, i + 50) })
  }
  return batches
}

/**
 * Who made a change, in words: a person's sign-in name, or for a program
 * "Cloud discovery (automatic)", or "Automatic job". A program's account id
 * ("provider_id.7z23…") is never shown.
 */
export function whoName(row) {
  if (isAutomatic(row)) return jobName(row) ? `${jobName(row)} (automatic)` : 'Automatic job'
  const user = String(row?.user ?? '').trim()
  return isBareId(user) ? 'Name not recorded' : user
}

/** "IP address" -> "IP addresses", "DNS zone" -> "DNS zones"; capitals such as DNS kept. */
export function pluralWord(word) {
  const w = /^.[a-z]/.test(word) ? word[0].toLowerCase() + word.slice(1) : word
  return /(s|x|ch|sh)$/.test(w) ? w + 'es' : w + 's'
}

/** What a change did: "Changed DNS zone", and a batch "Changed networks (batch)". */
export function changeWords(row) {
  const what = resourceWord(row?.resource)
  if (String(row?.action ?? '').trim().toLowerCase() === 'batch') return what ? `Changed ${pluralWord(what)} (batch)` : 'Changed several items (batch)'
  return [actionWord(row?.action), what].filter(Boolean).join(' ')
}
