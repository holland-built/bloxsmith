import { useAccountApi } from '../lib/accountApi.js'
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
export default function AssetDetail({ cqid }) {
  const detail = useAccountApi(`/api/csp/asset-detail?cqid=${encodeURIComponent(cqid)}`)
  const d = detail.data
  const unavailable = !!detail.error || d?.availability === 'error'

  // Each address opens its own page.
  const ipLinks = d?.detail?.ip_addresses
    ? String(d.detail.ip_addresses).split(/[,\s]+/).filter(Boolean).map((ip, i) => (
      <span key={ip}>{i > 0 && ', '}<ItemLink kind="address" value={ip} /></span>
    ))
    : null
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
        <FeedUnavailable reason={d?.reason || detail.error?.message} label="Couldn't load Asset detail" onRetry={() => detail.refetch()} />
      ) : d?.availability === 'empty' ? (
        // Distinct from the failure above on purpose: the lookup ran and the
        // asset was not there. An asset can be decommissioned between the page
        // load and the click, and telling someone the feed broke when the
        // machine was simply deleted sends them debugging the wrong thing.
        <Empty>this asset no longer exists — it was removed since the list loaded</Empty>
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
      <IPHistory key={cqid} cqid={cqid} />
    </>
  )
}
