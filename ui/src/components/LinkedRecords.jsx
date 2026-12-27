import { useState } from 'react'
import Button from './ax/Button.jsx'

const bare = (n) => String(n || '').replace(/\.$/, '')

// Which DNS records point at an address. Read only when asked for, because it
// is one more question to Infoblox. They are never removed with the address.
export default function LinkedRecords({ address }) {
  const [found, setFound] = useState(null) // null, 'busy', 'failed' or { rows, truncated }
  async function look() {
    setFound('busy')
    const j = await fetch(`/api/search/dns?q=${encodeURIComponent(address)}`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
    setFound(j?.availability === 'ok' && Array.isArray(j.rows) ? j : 'failed')
  }
  const rows = found?.rows
  return (
    <div className="flex flex-col items-start gap-1 text-note text-txt" data-linked-records="">
      <div role="status">
        {!found && <p>DNS records that point at {address} were not checked. They stay when it is returned.</p>}
        {found === 'busy' && <p>Checking DNS records…</p>}
        {found === 'failed' && <p className="text-warn">Could not check which DNS records point at {address}. They stay when it is returned.</p>}
        {rows?.length === 0 && <p>No DNS record points at {address}.</p>}
        {rows?.length > 0 && <>
          <p>{found.truncated ? 'At least these' : 'These'} DNS records point at {address}. They stay when it is returned.</p>
          <ul className="list-disc pl-5">{rows.map((x) => <li key={x.id} className="[overflow-wrap:anywhere]">{bare(x.absolute_name_spec) || x.name_in_zone || '@'} {x.type}</li>)}</ul>
        </>}
      </div>
      {(!found || found === 'failed') && <Button onClick={look} label="Check DNS records" />}
    </div>
  )
}
