// The Visibility page's words and sums (owner's pick A1 + B2 in
// mockups/visibility.html). The groups, categories, outcomes, "Why it matters"
// and "How to fix it" are the Glean "Visibility Assessment Tech Debt" report's
// (build-report/content.py), with every dollar figure taken out: this page
// shows counts only. Finding names follow go/internal/dashboard
// visibility_counts.go (visFindings); the group keys match its visGroups, so
// each panel can say which way its own reads went.

export const NAMES = [
  'Detached storage volumes', 'Orphan public IPs', 'Underutilized virtual machines', 'Orphan load balancers',
  'Public access assets', 'Unencrypted assets', 'Assets missing from CMDB', 'Assets orphaned in CMDB',
  'Missing DNS forward records', 'Missing DNS pointer records', 'Underutilized subnets', 'Overutilized subnets',
  'Overlapping subnets', 'Dangling DNS records', 'Abandoned DNS records', 'Untrusted DNS records',
  'Other high-risk DNS records', 'Stale DNS records', 'Overlapping cloud DNS zones',
]

// The report's order. `key` is the server's group (visibility_counts.go).
export const SECS = [
  {
    key: 'zombie', name: 'Zombie cloud assets', cat: 'Cost', rows: [1, 2, 3, 4],
    portal: 'Zombie › Orphan', out: ['Spend back', 'Idle cloud assets removed.'],
    why: 'When a VM is terminated, its volume can stay behind, still billing and holding the old data. Check each asset\'s last-attached date to confirm.',
    fix: ['Open each finding\'s link and press Apply.', 'Confirm each asset\'s owner from its tags.', 'Snapshot anything worth keeping.', 'Rightsize underutilized VMs and delete the rest, after the owner signs off.'],
  },
  {
    key: 'cmdb', name: 'CMDB gaps', cat: 'Effort', rows: [7, 8],
    portal: 'Assets › Asset Reconciliation', out: ['Records match the network', 'Every asset has a record, and every record has an asset.'],
    why: 'Assets missing from the CMDB may be unknown to your security tools too, and records nobody trusts slow ownership, audit and change work. Check the list against your security tools to confirm.',
    fix: ['Open the link for assets missing from CMDB and press Apply.', 'Open the Universal Asset Insights Reconciliation Monitor in the Portal. It compares the CMDB with the network and changes nothing.', 'Add the assets missing from the CMDB, and review the records the network no longer sees.'],
  },
  {
    key: 'dnsRisk', name: 'High-risk DNS records', cat: 'Security risk', rows: [14, 15, 16, 17, 18, 19],
    outcomes: { 19: 'One answer for each name' },
    portal: 'Ghost › Dangling; UDDI DDI › DNS Zones', out: ['Takeover path closed', 'No route to phishing or malware on your domain.'],
    why: 'When a resource is deleted but a DNS record still points at it, someone else may be able to claim it and serve content on your domain. Check where each record points to confirm. The same zone name in different clouds can give different answers.',
    fix: ['Open the Ghost assets link and press Apply. It lists deleted assets that leave dangling and untrusted records.', 'For each dangling record, remove the CNAME or point it at a live resource.', 'In UDDI DDI DNS Zones, compare cloud providers for each zone name. Check which cloud should host it before removing a duplicate.'],
  },
  {
    key: 'noncompliant', name: 'Non-compliant assets', cat: 'Exposure', rows: [5, 6],
    portal: 'Noncompliant', out: ['Exposure closed', 'Data private, audit finding closed.'],
    why: 'A bucket open to the internet and not encrypted can be read by anyone with its URL. Check each asset\'s access settings to confirm.',
    fix: ['Open each finding\'s link and press Apply.', 'Block public access on each asset in the public-access list, unless it is public by design.', 'Turn on encryption for each asset in the unencrypted list.'],
  },
  {
    key: 'subnets', name: 'Subnet use', cat: 'Effort', rows: [11, 12, 13],
    portal: 'DDI dashboard › Subnet Utilization', out: ['Address space back', 'Idle subnets reclaimed and ready to reuse.'],
    why: 'Idle subnets can point to overprovisioned or abandoned space you can reallocate. Check each subnet\'s owner before reclaiming it.',
    fix: ['Open Subnet Utilization in the DDI dashboard. The list is sorted fullest first, so underutilized subnets are at the end.', 'Check each subnet\'s owner before reclaiming it.'],
  },
  {
    key: 'dnsMissing', name: 'Missing DNS records', cat: 'Effort', rows: [9, 10],
    portal: 'Missing Records', out: ['Every IP has a name', 'Alerts name the device, not just its address.'],
    why: 'Alerts and tickets for these assets can show only an IP address, so nobody knows what the device is. Open an asset to see which record is missing.',
    fix: ['Open each finding\'s link and press Apply.', 'Open an asset to see which record is missing.', 'Add the forward and pointer records in Universal DDI DNS and IPAM.'],
  },
]

export const CATS = ['Security risk', 'Exposure', 'Cost', 'Effort']

/**
 * What a count is: a number, a real 0, not read (null, missing or not a whole
 * number, never shown as 0), or approximate when the file carries a rounded
 * figure such as "6.8K" beside it.
 */
export function countKind(row) {
  const c = row?.count
  if (typeof c !== 'number' || !Number.isInteger(c) || c < 0) return 'unread'
  const raw = typeof row.raw === 'string' ? row.raw.trim() : ''
  if (raw && raw !== String(c)) return 'approx'
  return c === 0 ? 'zero' : 'number'
}

const read = (row) => countKind(row) !== 'unread'

/** The page's sums from the server's reply: tiles, and one row per finding. */
export function buildModel(data) {
  const byN = new Map()
  for (const c of Array.isArray(data?.counts) ? data.counts : []) {
    if (c && Number.isInteger(c.n)) byN.set(c.n, c)
  }
  const row = (n) => ({ n, name: NAMES[n - 1], ...(byN.get(n) ?? { count: null, raw: '', ref: '', note: '' }) })
  const sum = (rows) => {
    const got = rows.map(row).filter(read)
    return { total: got.length ? got.reduce((a, r) => a + r.count, 0) : null, unread: rows.length - got.length }
  }
  const tiles = CATS.map((cat) => {
    const rows = SECS.filter((s) => s.cat === cat).flatMap((s) => s.rows)
    return { cat, checks: rows.length, ...sum(rows) }
  })
  const assets = [['total', 'All assets'], ['managed', 'Managed'], ['unmanaged', 'Unmanaged']].map(([key, label]) => {
    const metric = data?.asset_counts?.[key]
    return { key, label, count: metric?.status === 'ok' && countKind(metric) !== 'unread' ? metric.count : null }
  })
  return { tiles, row, sum, assets }
}

// What each kind of count says in the list, most urgent first: something found,
// then what nobody could read, then a count of 0.
const KIND = {
  found: { group: 'Found', status: { word: 'Found', tone: 'warn' } },
  unread: { group: 'Not read', status: { word: 'Not read', tone: 'neutral' } },
  zero: { group: 'None found', status: { word: 'None found', tone: 'ok' } },
}
const kindOf = (row) => ({ unread: 'unread', zero: 'zero' })[countKind(row)] ?? 'found'

/** Every finding as one list, in the report's category order inside each kind. */
export function findings(m) {
  const all = CATS.flatMap((cat) => SECS.filter((s) => s.cat === cat).flatMap((sec) => sec.rows.map((n) => ({ ...m.row(n), sec }))))
  return Object.keys(KIND).flatMap((kind) => all.filter((r) => kindOf(r) === kind).map((r) => ({ ...r, kind, ...KIND[kind] })))
}

/** The list in one sentence. Counts that were not read are said, never taken as clear. */
export function findingsLine(list) {
  const n = (kind) => list.filter((r) => r.kind === kind).length
  if (n('unread') === list.length) return `None of the ${list.length} counts could be read.`
  return [`${n('found')} of ${list.length} checks found something`, ...(n('unread') ? [`${n('unread')} not read`] : []), `${n('zero')} found none`].join(' · ')
}
