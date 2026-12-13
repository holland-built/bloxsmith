import {
  failedLookups, findNetwork, freeAddresses, notFound, number, offlineServers, requestCount, usedPercent,
} from '../lib/samples.js'
import { rowAt } from './tour.js'
import { Capacity, Fact, Fold, Meter, Split, Tag } from './parts.jsx'

// What each stop shows. Every one gets the sample set as `data` and the picked row as `view`
// ({ pick, open, onPick, onClose }).

const checked = (data) => `${data.dateShort}, ${data.checkedAt}`
const pickOf = (rows, view) => rows[rowAt(rows, view.pick)]

/** One Overview problem, worked out from the rows it points at. */
function describe(data, p) {
  if (p.kind === 'network') {
    const n = findNetwork(data, p.networkId)
    return { title: `${n.address} is ${p.urgent ? 'nearly full' : 'filling up'}`, hint: `${n.site} · ${freeAddresses(n)} addresses left`, value: `${usedPercent(n)}%`, icon: 'network' }
  }
  if (p.kind === 'servers') {
    return { title: 'Servers are offline', hint: `${findNetwork(data, p.networkId).site} · Shared connection`, value: offlineServers(data, p.networkId).length, icon: 'servers' }
  }
  if (p.kind === 'security') {
    const [critical, high] = ['critical', 'high'].map((risk) => requestCount(data, 'risk', risk))
    return { title: 'Serious security events', hint: `${critical} critical · ${high} high`, value: critical + high, icon: 'security' }
  }
  if (p.kind === 'dns') {
    return { title: 'DNS lookups failed', hint: `${number(notFound(data))} replies said “Name not found”`, value: number(failedLookups(data)), icon: 'dns' }
  }
  return { title: 'One zone needs review', hint: `${p.zoneId} · Frequent checks`, value: 1, icon: 'dns' }
}

function ProblemDetail({ data, problem, row }) {
  if (problem.kind === 'network') return <Capacity network={findNetwork(data, problem.networkId)} space={data.space} checked={checked(data)} />
  if (problem.kind === 'dns') {
    const total = failedLookups(data)
    return (
      <>
        <Tag>{data.dateShort}</Tag>
        <h2>{number(total)} failed lookups</h2>
        <p>Reasons for all names</p>
        {data.dnsReasons.map((r) => (
          <div className="pv-reason" key={r.reason}><Fact label={r.reason}>{number(r.count)}</Fact><Meter value={(r.count * 100) / total} /></div>
        ))}
      </>
    )
  }
  return (
    <>
      <Tag tone={problem.urgent ? 'crit' : 'warn'}>{problem.urgent ? 'Urgent' : 'Review'}</Tag>
      <h2>{row.title}</h2>
      <p>{row.hint}</p>
      {problem.kind === 'servers' && (
        <>
          {offlineServers(data, problem.networkId).map((s) => <Fact key={s.id} label={s.id}>Offline · {data.outage.at}</Fact>)}
          <p>Three servers stopped responding together. Check the connection.</p>
        </>
      )}
      {problem.kind === 'security' && (
        <>
          <Fact label="Blocked">{requestCount(data, 'action', 'blocked')}</Fact>
          <Fact label="Logged">{requestCount(data, 'action', 'logged')}</Fact>
          <Fact label="Security service">Status unknown</Fact>
          <p>Events recorded {data.dateLong}. Service checks are separate.</p>
        </>
      )}
      {problem.kind === 'zone' && (
        <>
          <Fact label="Answers are kept for">{data.zones.find((z) => z.id === problem.zoneId).keepMinutes} minutes</Fact>
          <p>Frequent checks can slow down replies.</p>
        </>
      )}
    </>
  )
}

export function Overview({ data, view }) {
  const rows = data.problems.map((p) => ({ id: p.id, ...describe(data, p), tone: p.urgent ? 'crit' : 'warn', phoneHint: p.urgent ? 'Urgent' : 'Review', problem: p }))
  const row = pickOf(rows, view)
  const { changes, changesByPeople, activeLeases, dnsPerSecond, dhcpServices, dhcpOnline } = data.activity
  const full = data.networks.filter((n) => usedPercent(n) >= 90).length
  return (
    <>
      <Split
        {...view} rows={rows.map((r) => ({ ...r, value: <strong>{r.value}</strong> }))}
        heading={<div className="pv-head"><h2>Needs action <Tag>{rows.length}</Tag></h2><small>Most urgent first</small></div>}
        foot={`Security service status unknown. Events read at ${data.checkedAt}.`}
      >
        <ProblemDetail data={data} problem={row.problem} row={row} />
      </Split>
      <section className="pv-below">
        <Fold title="Also today">
          <Fact label="Changes in the last 24 hours">{number(changes)} · {changesByPeople} by people</Fact>
          <Fact label="Security service">Status unknown</Fact>
          <Fact label="New issues">Needs 24 hours of history</Fact>
          <Fact label="Active DHCP leases">{activeLeases}</Fact>
          <Fact label="DNS requests">{dnsPerSecond} a second</Fact>
        </Fold>
        <Fold title="Service history">
          <Fact label="DNS"><Tag>Online</Tag></Fact>
          <Fact label="DHCP"><Tag tone="warn">{dhcpOnline} of {dhcpServices} online</Tag></Fact>
          <Fact label="IP addresses"><Tag tone="warn">{full} {full === 1 ? 'network' : 'networks'} nearly full</Tag></Fact>
          <Fact label="Servers"><Tag tone="crit">{offlineServers(data).length} offline</Tag></Fact>
          <Fact label="Security service"><Tag tone="warn">Status unknown</Tag></Fact>
        </Fold>
      </section>
    </>
  )
}

export function Networks({ data, view }) {
  const { networks } = data
  const status = (n) => (usedPercent(n) >= 90 ? 'Nearly full' : usedPercent(n) >= 70 ? 'Watch closely' : 'Room available')
  const rows = networks.map((n) => ({ id: n.id, title: n.address, hint: n.site, phoneHint: status(n), value: <strong>{freeAddresses(n)} free</strong> }))
  return (
    <Split
      {...view} rows={rows}
      heading={(
        <div className="pv-head">
          <h2>Fullest networks first</h2><small>{networks.length} of {networks.length}</small>
          <small className="pv-line">{networks.length} networks · {networks.filter((n) => usedPercent(n) >= 90).length} above 90% · {data.activity.activeLeases} active leases</small>
        </div>
      )}
    >
      <Capacity network={pickOf(networks, view)} space={data.space} checked={checked(data)} />
    </Split>
  )
}

const STATUS = { offline: ['Offline', 'crit'], review: ['Review', 'warn'], online: ['Online', 'ok'] }

export function Servers({ data, view }) {
  const { servers, outage } = data
  const site = (s) => findNetwork(data, s.networkId).site
  const badge = (s) => <Tag tone={STATUS[s.status][1]}>{STATUS[s.status][0]}</Tag>
  const s = pickOf(servers, view)
  const rows = servers.map((o) => ({ id: o.id, icon: 'servers', title: o.id, hint: `${site(o)} · ${o.ip}`, phoneHint: o.ip, value: badge(o) }))
  return (
    <Split
      {...view} rows={rows}
      heading={(
        <div className="pv-head">
          <h2>{findNetwork(data, outage.networkId).site} · {offlineServers(data, outage.networkId).length} offline</h2>
          <small>{servers.length} of {servers.length}</small>
        </div>
      )}
    >
      {badge(s)}
      <h2>{s.id}</h2>
      <p>{site(s)}</p>
      <Fact label="IP address">{s.ip}</Fact>
      <Fact label="Last response">{s.lastResponse}</Fact>
      {s.status === 'offline'
        ? <div className="pv-notice">Three servers stopped reporting at {outage.at}. Check the shared connection first.</div>
        : <p>All services are running.</p>}
      <Fact label="DNS">{s.dns}</Fact>
      <Fact label="DHCP">{s.dhcp}</Fact>
    </Split>
  )
}
