import { authFetch } from './authFetch.js'
import { kindWord } from './madeItems.js'

export const RESTORE_KINDS = new Set(['dns_record', 'dns_zone', 'subnet', 'address_block', 'dhcp_range', 'host'])

// Only the saved record's identity travels back. The server owns all values.
export function restoreItem({ run, kind, id }, dry, confirm) {
  const body = { run, kind, id, dry }
  if (!dry) body.confirm = confirm
  return authFetch('/api/made/restore', { method: 'POST', body: JSON.stringify(body) })
}

export function deletedWhen(iso) {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? 'Date not recorded' : date.toLocaleString('en-GB', {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
  })
}

const valueText = (v) => typeof v === 'object' && v !== null ? Object.values(v).map(valueText).join(', ') : String(v ?? '')

export function restoreOmissions(values) {
  return Array.isArray(values) ? values.filter((v) => typeof v === 'string').map((v) => v.trim()).filter(Boolean) : []
}

export function restoreSummary(kind, body = {}) {
  const p = body || {}
  let what = kindWord(kind)
  let where = ''
  if (kind === 'dns_record') {
    what = [p.type && `${p.type} record`, valueText(p.rdata), p.ttl != null && `TTL ${p.ttl}`].filter(Boolean).join(', ')
    where = p.zone && `DNS zone ${p.zone}`
  } else if (kind === 'dns_zone') {
    what = `DNS zone ${p.fqdn || ''}`.trim()
    where = p.view && `DNS view ${p.view}`
  } else if (kind === 'dhcp_range') {
    what = `DHCP range ${p.start || ''} to ${p.end || ''}`
    where = p.space && `IP space ${p.space}`
  } else if (kind === 'host') {
    what = [p.name, ...(p.addresses || []).map((a) => a.address)].filter(Boolean).join(', ')
    where = [...new Set((p.addresses || []).map((a) => a.space).filter(Boolean))].map((s) => `IP space ${s}`).join(', ')
  } else {
    what = [kindWord(kind), p.name, p.address && `${p.address}${p.cidr != null ? `/${p.cidr}` : ''}`].filter(Boolean).join(', ')
    where = p.space && `IP space ${p.space}`
  }
  if (p.disabled) what += ' (disabled)'
  return { what: what || kindWord(kind), where: where ? `${where} (still there)` : 'The saved location checked by Infoblox' }
}

// A dropped response or a journal failure cannot prove that nothing happened.
export function restoreFailureHeading(status, reason = '') {
  return !status || status < 300 || status >= 500 || /may have happened|check infoblox|was restored|restore.*started|did not return.*id/i.test(reason)
    ? 'The restore result needs checking.' : 'Nothing was restored.'
}
