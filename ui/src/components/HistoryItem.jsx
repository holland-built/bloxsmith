import { useState } from 'react'
import { itemHref } from '../lib/itemHref.js'
import { copyText } from '../lib/itemActions.js'
import { copyId, itemName } from '../lib/auditWords.js'

const kinds = {
  dnsrecord: 'record', dns_record: 'record', dns_zone: 'zone', addressservice: 'address', subnetservice: 'network', addressblockservice: 'block',
  subnet: 'network', network: 'network', ip_space: 'space', address: 'address',
  auth_zone: 'zone', zone: 'zone', record: 'record', host: 'server', server: 'server', site: 'site',
}

// An unnamed item's ID, one press from the clipboard to search for in the
// Portal (UX round 3). A bare id means nothing to read, so it is not printed.
// With no ID for the item at all, the audit entry's own ID is offered, so the
// change can still be found in the Portal's audit log (UX round 4).
export function CopyId({ id, audit = false }) {
  const [said, setSaid] = useState('')
  const copy = async () => setSaid((await copyText(id)) ? 'Copied' : "Couldn't copy")
  return (
    <button type="button" className="text-link" data-item-id={audit ? undefined : id} data-audit-id={audit ? id : undefined} title={id}
      aria-label={audit ? `Copy the audit entry's ID, ${id}` : `Copy the item's ID, ${id}`} onClick={copy}>
      {said || (audit ? 'Copy audit ID' : 'Copy ID')}
    </button>
  )
}

function Unnamed({ row }) {
  const id = copyId(row)
  const entry = String(row.id ?? '').trim()
  // With no ID either, Infoblox did not say which item it was (UX round 5).
  return <span className="ov-muted">{id ? <>Name not recorded · <CopyId id={id} /></> : <>Identity not recorded{entry && <> · <CopyId id={entry} audit /></>}</>}</span>
}

// The changed item, linked when it can be opened. `alone` shows it on its own,
// in its own column, and says so when Infoblox recorded no name; otherwise it
// trails the text before it (" · name") and is left out when there is none.
export default function HistoryItem({ row, alone = false }) {
  const type = String(row.resource_id || row.resource || '').toLowerCase().split(/[/.]/)
  const kind = kinds[type.at(-2)] || kinds[type.at(-1)] || kinds[String(row.resource).toLowerCase()]
  // A bare id ("2f34e1ed-…") is no name, wherever Infoblox put it, so nothing
  // is shown in its place; in its own column it can still be copied.
  const value = itemName(row)
  if (!value) return alone ? <Unnamed row={row} /> : null
  const href = kind === 'server' && row.resource_id && !row.resource_id.startsWith('infra/host/') ? null : itemHref({ kind, value, id: row.resource_id, space: row.space, view: row.view })
  const shown = href ? <a className="text-link underline" href={href}>{value}</a> : value
  return alone ? shown : <> · {shown}</>
}
