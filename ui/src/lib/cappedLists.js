// Words for a list the server cut at its row limit: DHCP leases, zone signing,
// blocklist zones and load-balanced names (go/internal/dashboard/csp.go,
// cutRowsResp). It sends `truncated` with the `limit` only when more rows
// exist, so every count over such a list is "at least this many".

/** How many rows were read when the list was cut short, else null. */
export function cutAt(data) {
  return data?.truncated === true && Number.isFinite(data.limit) ? data.limit : null
}

/** A count over the list: "5,000+" when it was cut. A 0 stays "0". */
export function plusIf(data, n) {
  return `${n.toLocaleString()}${cutAt(data) !== null && n > 0 ? '+' : ''}`
}

/** The same for countOf(): the number itself while the list is whole. */
export function countPlus(data, n) {
  return cutAt(data) === null ? n : plusIf(data, n)
}

/** "Only the first 5,000 leases were read, ..." or '' for a whole list. */
export function readNote(data, things) {
  const cut = cutAt(data)
  return cut === null ? '' : `Only the first ${cut.toLocaleString()} ${things} were read, which is the most the server reads at once.`
}

/** The Leases headline's figure and tip. `leases` is null when not known. */
export function leasesHeadline(data, leases) {
  const note = readNote(data, 'leases')
  return {
    value: leases == null ? null : plusIf(data, leases),
    tip: `Leases on record from DHCP, in every state.${note ? ` ${note}` : ''}`,
  }
}

/** The lease table's "N of M". */
export function leasesShown(data, matched, loaded) {
  const cut = cutAt(data)
  return `${matched.toLocaleString()} of ${cut === null ? loaded.toLocaleString() : `the first ${cut.toLocaleString()} read`}`
}

/** What the lease search says when nothing matched. */
export function leaseNoMatch(data) {
  const cut = cutAt(data)
  return cut === null ? 'no leases match' : `No match. Only the first ${cut.toLocaleString()} leases were searched, and there are more.`
}

/** The Zone signing headline: figure, "of N public", and the note for its tip. */
export function dnsSigningWords(data, { unsigned, publicCount }) {
  return { value: plusIf(data, unsigned), sub: `of ${plusIf(data, publicCount)} public`, note: readNote(data, 'zones') }
}
