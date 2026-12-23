import { itemHref } from '../lib/itemHref.js'

const kinds = {
  dnsrecord: 'record', dns_record: 'record', dns_zone: 'zone', addressservice: 'address', subnetservice: 'network',
  subnet: 'network', network: 'network', ip_space: 'space', address: 'address',
  auth_zone: 'zone', zone: 'zone', record: 'record', host: 'server', server: 'server', site: 'site',
}

export default function HistoryItem({ row }) {
  const type = String(row.resource_id || row.resource || '').toLowerCase().split(/[/.]/)
  const kind = kinds[type.at(-2)] || kinds[type.at(-1)] || kinds[String(row.resource).toLowerCase()]
  const value = row.resource_name || row.resource_id
  const href = kind === 'server' && row.resource_id && !row.resource_id.startsWith('infra/host/') ? null : itemHref({ kind, value, id: row.resource_id, space: row.space, view: row.view })
  return value ? <> · {href ? <a className="text-link underline" href={href}>{value}</a> : value}</> : null
}
