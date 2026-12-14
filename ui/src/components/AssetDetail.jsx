import { useState } from 'react'
import { useApi } from '../lib/api.js'
import { historyAddress } from '../lib/historyAddress.js'
import { Empty, FeedUnavailable, Skeleton } from './ui.jsx'
import ItemLink from './ItemLink.jsx'
import IPHistory from './IPHistory.jsx'

// One device: what Infoblox has on it, and the addresses it has had. Shared by
// Devices and IP history and by the search result for an address. The caller
// draws the name and gives this a `key` of the device's id.
//
// The fields are the second budget of six cube dimensions (the cube blocks a
// seventh outright), fetched per device rather than per page. os is the reason
// this exists at all: it is blank on 72% of assets, so it costs a table column
// almost nothing is in, but on the one asset someone clicked, it is often the
// first thing they wanted.
//
// `folded` is for the Devices page: past addresses wait behind their name, and
// so does who else had each of the device's addresses, which is read only when
// it is opened. `searchedIP` is the address whose holders are on the page already.
export default function AssetDetail({ cqid, folded, searchedIP, onHolder }) {
  const detail = useApi(`/api/csp/asset-detail?cqid=${encodeURIComponent(cqid)}`)
  const d = detail.data
  const unavailable = !!detail.error || d?.availability === 'error'

  // Each address opens its own page.
  const ips = String(d?.detail?.ip_addresses ?? '').split(/[,\s]+/).filter(Boolean)
  const ipLinks = ips.length
    ? ips.map((ip, i) => (
      <span key={ip}>{i > 0 && ', '}<ItemLink kind="address" value={ip} /></span>
    ))
    : null
  const holders = ips.filter((ip) => historyAddress(ip) && historyAddress(ip) !== searchedIP)
  const fields = [
    ['OS', d?.detail?.os],
    ['IP addresses', ipLinks],
    ['MAC addresses', d?.detail?.mac_addresses],
    ['Model', d?.detail?.model],
    ['Location', d?.detail?.location],
  ]

  return (
    <>
      {detail.loading && !d ? (
        <Skeleton h={110} />
      ) : unavailable ? (
        <FeedUnavailable reason={d?.reason || detail.error?.message} label="Couldn't load device details" onRetry={() => detail.refetch()} />
      ) : d?.availability === 'empty' ? (
        // Distinct from the failure above on purpose: the lookup ran and the
        // asset was not there. An asset can be decommissioned between the page
        // load and the click, and telling someone the feed broke when the
        // machine was simply deleted sends them debugging the wrong thing.
        <Empty>This device no longer exists. It was removed since the list loaded.</Empty>
      ) : (
        <dl className="asset-facts grid grid-cols-2 md:grid-cols-3 gap-x-6 gap-y-2">
          {fields.map(([label, value]) => (
            <div key={label}>
              <dt className="text-note text-muted">{label}</dt>
              {/* "not recorded", not a blank: these fields are sparse upstream
                  and the difference between "we know it has none" and "nobody
                  wrote one down" is worth the four extra words. */}
              <dd className="text-copy break-words">{value || <span className="text-dim">not recorded</span>}</dd>
            </div>
          ))}
        </dl>
      )}
      {folded ? <>
        {holders.slice(0, MOST_HOLDERS).map((ip) => (
          <DetailFold key={ip} name={ips.length > 1 ? `Who had ${ip}?` : 'Who had this address?'}>
            <IPHistory ip={ip} picked={cqid} onSelect={(device) => onHolder({ ...device, ip })} />
          </DetailFold>
        ))}
        {holders.length > MOST_HOLDERS && <p className="as-note">To see who had another of its addresses, search for that address.</p>}
        <PastAddresses cqid={cqid} />
      </> : <IPHistory key={cqid} cqid={cqid} />}
    </>
  )
}

const MOST_HOLDERS = 4

// One part of the details behind its name. `now` draws it before it is opened.
function DetailFold({ name, note, now, children }) {
  const [drawn, setDrawn] = useState(!!now)
  return (
    <details className="net-fold as-fold" onToggle={(e) => { if (e.currentTarget.open) setDrawn(true) }}>
      <summary>{name}{note && <>{' '}<span className="net-fold-failed">{note}</span></>}</summary>
      {drawn && children}
    </details>
  )
}

// Read with the device, as before, so a failed or cut-short read shows on the
// closed name.
function PastAddresses({ cqid }) {
  const [read, setRead] = useState(null)
  const note = !read ? null : !read.rows ? "Couldn't read it" : read.truncated ? 'Some may be missing' : null
  return <DetailFold name="Past addresses" note={note} now><IPHistory cqid={cqid} onRead={setRead} /></DetailFold>
}
