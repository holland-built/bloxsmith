import { itemHref } from '../lib/itemHref.js'
import { isBareId } from '../lib/auditWords.js'

const kinds = {
  dnsrecord: 'record', dns_record: 'record', dns_zone: 'zone', addressservice: 'address', subnetservice: 'network', addressblockservice: 'block',
  subnet: 'network', network: 'network', ip_space: 'space', address: 'address',
  auth_zone: 'zone', zone: 'zone', record: 'record', host: 'server', server: 'server', site: 'site',
}

export default function HistoryItem({ row }) {
  const type = String(row.resource_id || row.resource || '').toLowerCase().split(/[/.]/)
  const kind = kinds[type.at(-2)] || kinds[type.at(-1)] || kinds[String(row.resource).toLowerCase()]
  // A bare id ("2f34e1ed-…") is no name, wherever Infoblox put it, so nothing
  // is shown in its place.
  const value = [row.resource_name, row.resource_id].find((v) => v && !isBareId(String(v).split('/').at(-1))) || ''
  const href = kind === 'server' && row.resource_id && !row.resource_id.startsWith('infra/host/') ? null : itemHref({ kind, value, id: row.resource_id, space: row.space, view: row.view })
  return value ? <> · {href ? <a className="text-link underline" href={href}>{value}</a> : value}</> : null
}
