// Whether a name lives inside the network rather than on the internet: a name
// under a suffix that is never public (acme.corp, nas.lan), or one whose own DNS
// record points at a private address. Search leads such a name with its DNS
// answer, and blocking it as a website is not the main offer.

const PRIVATE_SUFFIX = ['corp', 'local', 'lan', 'internal', 'intranet', 'private', 'home', 'localdomain', 'test', 'invalid', 'localhost', 'home.arpa']

const bare = (s) => String(s ?? '').trim().toLowerCase().replace(/\.$/, '')

/** A private, loopback, link-local or shared address (IPv4 or IPv6). */
export function isPrivateAddress(ip) {
  const s = String(ip ?? '').trim().toLowerCase()
  const v4 = s.match(/^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/)
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])]
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127)
  }
  if (!s.includes(':')) return false
  return s === '::1' || /^f[cd][0-9a-f]{0,2}:/.test(s) || /^fe[89ab][0-9a-f]?:/.test(s)
}

/** True for a name inside the network; `rows` are the DNS records search found. */
export function internalName(q, rows = []) {
  const name = bare(q)
  if (!name) return false
  if (PRIVATE_SUFFIX.some((s) => name === s || name.endsWith(`.${s}`))) return true
  return (Array.isArray(rows) ? rows : []).some((r) => bare(r?.absolute_name_spec) === name && isPrivateAddress(answerAddress(r?.dns_rdata)))
}

// A record's answer comes as { address } from the API, or as the plain
// address text once a list has shaped it.
function answerAddress(rdata) {
  return typeof rdata === 'string' ? rdata : rdata?.address
}
