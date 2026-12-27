// What the Add a DNS record form offers (components/AddRecord.jsx).

// Reverse zones hold PTR records, and can hold CNAME and NS; every other type
// lives in a forward zone.
export const RECORD_TYPES = ['A', 'AAAA', 'CNAME', 'TXT', 'MX', 'SRV', 'NS', 'CAA']
export const REVERSE_RECORD_TYPES = ['PTR', 'CNAME', 'NS']

// How each type's value is written, as the server reads it (edit.go Rdata).
export const VALUE_LIKE = {
  A: '192.0.2.10', AAAA: '2001:db8::10', CNAME: 'host.example.com', TXT: 'v=spf1 -all', MX: '10 mail.example.com',
  SRV: '10 0 443 host.example.com', NS: 'ns1.example.com', CAA: '0 issue ca.example.com', PTR: 'host.example.com',
}

/** Why this TTL cannot be sent, or ''. Blank is fine: the zone sets it. */
export function lifetimeProblem(ttl) {
  return /^\d*$/.test(String(ttl).trim()) ? '' : 'The TTL is a whole number of seconds, such as 300.'
}
