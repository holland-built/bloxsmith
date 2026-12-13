import {
  averageUptime, blockedInMonth, capital, failedLookups, findNetwork, freeAddresses, hoursSaved, monthDays, notFound, number,
  offlineServers, requestCount, usedPercent,
} from '../lib/samples.js'
import { rowAt } from './tour.js'
import { Capacity, DayChart, Fact, Fold, Meter, Split, Tag } from './parts.jsx'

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

/** Why lookups failed, for every name together. Overview and DNS both show it. */
function Reasons({ data }) {
  const total = failedLookups(data)
  return (
    <>
      <Tag>{data.dateShort}</Tag>
      <h2>{number(total)} failed lookups</h2>
      <p>Reasons for all names</p>
      {data.dnsReasons.map((r) => <Bar key={r.reason} label={r.reason} value={r.count} of={total} />)}
    </>
  )
}

const Bar = ({ label, value, of }) => (
  <div className="pv-reason"><Fact label={label}>{number(value)}</Fact><Meter value={(value * 100) / of} /></div>
)

function ProblemDetail({ data, problem, row }) {
  if (problem.kind === 'network') return <Capacity network={findNetwork(data, problem.networkId)} space={data.space} checked={checked(data)} />
  if (problem.kind === 'dns') return <Reasons data={data} />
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

export function FailedLookups({ data, view }) {
  const { dnsNames } = data
  const name = pickOf(dnsNames, view)
  const rows = dnsNames.map((n) => ({ id: n.id, title: n.id, hint: 'Failed lookups', phoneHint: 'Failed lookups', value: <strong>{number(n.count)}</strong> }))
  return (
    <Split
      {...view} rows={rows}
      heading={(
        <div className="pv-head">
          <h2>Failed lookups</h2><small>{rows.length} of {rows.length}</small>
          <span className="pv-line">{number(failedLookups(data))} failed · {number(notFound(data))} said “Name not found”</span>
          <small className="pv-line">Reasons cover all names. Each name has a count only.</small>
        </div>
      )}
    >
      <Reasons data={data} />
      <div className="pv-box"><b>{name.id}</b><p>{number(name.count)} failures. No reason reported for this name.</p></div>
    </Split>
  )
}

export function SecurityEvents({ data, view }) {
  const { requests } = data
  const [blocked, logged] = ['blocked', 'logged'].map((action) => requestCount(data, 'action', action))
  const serious = requestCount(data, 'risk', 'critical') + requestCount(data, 'risk', 'high')
  const badge = (r) => <Tag tone={r.action === 'blocked' ? 'ok' : 'warn'}>{capital(r.action)}</Tag>
  const r = pickOf(requests, view)
  const rows = requests.map((o) => ({ id: o.id, title: o.id, hint: `${o.at} · ${capital(o.risk)}`, phoneHint: `${capital(o.risk)} risk`, value: badge(o) }))
  return (
    <Split
      {...view} rows={rows}
      heading={(
        <div className="pv-head">
          <h2>Latest requests</h2><small>{rows.length} of {rows.length}</small>
          <span className="pv-line">{blocked} blocked · {logged} logged · {serious} critical or high</span>
          <small className="pv-line">Blocked requests were stopped. Logged requests went through.</small>
        </div>
      )}
    >
      {badge(r)}
      <h2>{r.id}</h2>
      <p>{r.action === 'blocked' ? 'The request was stopped before the website could open.' : 'The request was recorded and allowed through.'}</p>
      <Fact label="When">{data.dateShort} · {r.at}</Fact>
      <Fact label="Risk">{capital(r.risk)}</Fact>
      <Fact label="Policy">{data.policy}</Fact>
      <Fact label="Device">{r.serverId}</Fact>
    </Split>
  )
}

/** The four steps of the real job, in the real order. There is nothing to press,
 *  because this page can make nothing: the result is what a real run would say. */
export function SitePreview({ data }) {
  const { site, space } = data
  const count = site.networks.length
  return (
    <div className="pv-ready">
      <Tag>Sample preview only</Tag> Nothing is sent and nothing is made.
      <ol className="pv-steps">
        <li>
          <h2>Question</h2>
          <p>What should the new site be?</p>
          <Fact label="IP space">{space}</Fact>
          <Fact label="Site template">{site.template}</Fact>
          <Fact label="Site name">{site.name}</Fact>
        </li>
        <li>
          <h2>Preview</h2>
          <p className="pv-hint">{site.name} · {site.template} · {space}</p>
          {site.networks.map((n) => (
            <div key={n.id}>
              <Fact label={`${n.name} network`}>{n.address}</Fact>
              <Fact label="DHCP addresses">{n.first} – {n.last}</Fact>
            </div>
          ))}
          <Fact label="DNS name">{site.dnsName}</Fact>
          <p>No existing networks will change.</p>
        </li>
        <li>
          <h2>Result</h2>
          <p>Not run in this demo. On a real network, with changes allowed, the job would finish with:</p>
          <Fact label="Networks">{count}</Fact>
          <Fact label="DHCP ranges">{count}</Fact>
          <Fact label="DNS zones">1</Fact>
        </li>
        <li>
          <h2>How to undo</h2>
          <p>In the real app, open Undo and history, find {site.name} and choose Delete. It shows what will be removed, and removes nothing until you confirm.</p>
        </li>
      </ol>
    </div>
  )
}

const WORK = [['jobs', 'Jobs completed'], ['items', 'Items created'], ['devices', 'Devices updated']]
const millions = (n) => `${number(n / 1e6)} million`

export function Results({ data }) {
  const { month } = data
  const days = monthDays(data)
  const most = Math.max(...WORK.map(([key]) => month.work[key]))
  return (
    <>
      <div className="pv-title">
        <Tag>{month.label}</Tag>
        <button type="button" className="pv-outline" onClick={() => window.print()}>Print report</button>
      </div>
      <section className="pv-frame">
        <h2 className="pv-total">{number(blockedInMonth(data))}</h2>
        <p>Lookups blocked over {days.length} days</p>
        <DayChart label="Lookups blocked each day" days={days} values={month.blocked} />
        <Fold title="Each day">
          <div className="pv-days">{days.map((day, i) => <Fact key={day} label={day}>{number(month.blocked[i])}</Fact>)}</div>
        </Fold>
      </section>
      <div className="pv-pair">
        <section className="pv-frame">
          <h2>Platform performance</h2>
          <Fact label="DNS queries">{millions(month.queries)}</Fact>
          <Fact label="Answered from cache">{Math.round((month.fromCache * 100) / month.queries)}%</Fact>
          <Fact label="Average server uptime">{averageUptime(data).toFixed(1)}%</Fact>
          <Fact label="DHCP addresses assigned">{number(month.dhcpAssigned)}</Fact>
          <Fold title="Each server">
            {month.uptime.map((u) => <Fact key={u.serverId} label={u.serverId}>{u.percent}%</Fact>)}
          </Fold>
        </section>
        <section className="pv-frame">
          <h2>Bloxsmith activity</h2>
          {WORK.map(([key, label]) => <Bar key={key} label={label} value={month.work[key]} of={most} />)}
          <Fact label="Estimated time saved">{hoursSaved(data)} hours</Fact>
        </section>
      </div>
    </>
  )
}
