import Tip from '../../components/Tip.jsx'
import { useTick } from './useTick.js'
import { changeSummary, changeWords, dnsLineWords, fullestNetwork, licenseSummary, networkHref, cidrOf, newIssuesWords, rankProblems, securityWords, uncheckedServices, unsureHosts, usageOf } from './model.js'

function Fact({ label, children, tip }) {
  return <div className="ov-fact"><dt><Tip tip={tip || null}>{label}</Tip></dt><dd>{children}</dd></div>
}

function licenseWords(l) {
  if (l.state === 'loading') return 'Loading…'
  if (l.state === 'error') return 'License information is unavailable'
  if (l.state === 'empty') return l.stale ? 'No licenses reported. The last check failed, so this is the list from before.' : 'No licenses reported'
  const bits = []
  if (l.expired) bits.push(`${l.expired.toLocaleString()} expired`)
  if (l.soon) bits.push(`${l.soon.toLocaleString()} expiring within 90 days`)
  if (l.undated) bits.push(`${l.undated.toLocaleString()} without a valid expiration date`)
  const words = bits.length ? bits.join(', ') : `No licenses expiring within 90 days (${l.total.toLocaleString()} total)`
  return l.stale ? `${words}. The last check failed, so this is the list from before.` : words
}

function Fullest({ inventory = {} }) {
  const n = fullestNetwork(inventory.subnets ?? [])
  if (!n) return inventory.loading ? 'Loading…' : 'Not known'
  const use = usageOf(n)
  const loaded = inventory.subnets.length
  return <span><a data-inline-control="" href={networkHref(n)}>{cidrOf(n)}</a>, {use.pct}% full{inventory.totals?.subnets > loaded ? `, of the ${loaded.toLocaleString()} networks read` : ''}</span>
}

/** The day's facts that are not problems. */
export default function AlsoToday({ board, services, licenses, audit }) {
  useTick()
  const nowMs = Date.now()
  const changes = changeSummary(audit)
  const unsure = unsureHosts(board.inventory?.hosts).length > 0
  const fine = services.filter((s) => s.v.sev === 'ok' && !(s.name === 'Hosts' && unsure))
  const unchecked = uncheckedServices(services)
  const leases = board.board.find((row) => row.name === 'DHCP')
  const leaseWords = Number.isFinite(leases?.n) ? `${leases.n.toLocaleString('en-US')} active` : leases?.measure === 'Loading…' ? 'Loading…' : 'Not checked'
  const security = securityWords({ services, security: { readAt: board.security?.readAtRef?.current, stale: board.security?.stale } })
  return (
    <section aria-labelledby="ov-also">
      <h3 id="ov-also">Also today</h3>
      <dl className="ov-facts">
        <Fact label="Changes" tip={changes.tip}>{changeWords(changes)}{audit.error && audit.data && !audit.loading && changes.state !== 'unavailable' ? ' · last check failed, showing data from before' : ''}</Fact>
        <Fact label="New issues" tip="Issues are dated from when this system first detected them, so 24 hours of history are required to identify new issues.">
          {newIssuesWords({ problems: rankProblems(board, nowMs / 1000), allRead: board.allRead, reading: board.reading, nowS: nowMs / 1000 })}
        </Fact>
        <Fact label="DHCP leases" tip={leases?.scope}>{leaseWords}{board.inventory?.stale && Number.isFinite(leases?.n) ? ' · last check failed, showing data from before' : ''}</Fact>
        <Fact label="Fullest network"><Fullest inventory={board.inventory} /></Fact>
        {board.lookups && <Fact label="DNS lookups"><span data-dns-line="">{dnsLineWords(board.lookups)}</span></Fact>}
        <Fact label="Licenses">{licenseWords(licenseSummary(licenses, nowMs))}</Fact>
        {fine.length > 0 && <Fact label="Healthy services">{fine.map((s) => s.name).join(', ')}</Fact>}
        {unchecked.length > 0 && <Fact label="Not fully checked">{unchecked.join(', ')}</Fact>}
        {security && <Fact label="Security"><span data-security-reading="">{security}</span></Fact>}
        {board.coverage && <Fact label="What was read"><span data-coverage="">{board.coverage}</span></Fact>}
      </dl>
    </section>
  )
}
