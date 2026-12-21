import { Fragment } from 'react'
import {
  averageUptime, blockedInMonth, capital, failedLookups, findNetwork, freeAddresses, hoursSaved, monthDays, monthLabel, notFound, number,
  offlineServers, requestCount, usedPercent,
} from '../lib/samples.js'
import { rowAt } from './tour.js'
import { Addresses, Capacity, DayChart, DetailHead, Fact, Fold, ListHead, Mark, Meter, Split, Tag } from './parts.jsx'

// What each stop shows. Every one gets the sample set as `data` and the picked row as `view`
// ({ pick, open, onPick, onClose }).

const checked = (data) => `${data.dateShort}, ${data.checkedAt}`
const pickOf = (rows, view) => rows[rowAt(rows, view.pick)]

/** One Overview problem as its row in the table, worked out from the rows it points at. */
function describe(data, p) {
  if (p.kind === 'network') {
    const n = findNetwork(data, p.networkId)
    return { what: `Network ${usedPercent(n)}% full`, where: `${n.site} · ${n.address}`, count: 1, since: p.since }
  }
  if (p.kind === 'servers') {
    return { what: 'Servers are offline', where: findNetwork(data, p.networkId).site, count: offlineServers(data, p.networkId).length, since: `Today, ${data.outage.at}` }
  }
  if (p.kind === 'security') return { what: 'Serious security events', where: 'DNS security', count: serious(data).length, since: p.since }
  if (p.kind === 'dns') return { what: 'DNS lookups failed', where: 'DNS', count: number(failedLookups(data)), since: p.since }
  return { what: 'One zone needs review', where: p.zoneId, count: 1, since: p.since }
}
const serious = (data) => data.requests.filter((r) => r.risk === 'critical' || r.risk === 'high')

/** Why lookups failed, for every name together. Overview and DNS both show it. */
const Reasons = ({ data }) => data.dnsReasons.map((r) => <Bar key={r.reason} label={r.reason} value={r.count} of={failedLookups(data)} />)

const Bar = ({ label, value, of }) => (
  <div className="pv-reason"><Fact label={label}>{number(value)}</Fact><Meter value={(value * 100) / of} /></div>
)

/** What is under an open row of the table: the facts, and what was found beside them. */
function Evidence({ data, problem }) {
  const [said, facts, beside] = {
    network: () => {
      const n = findNetwork(data, problem.networkId)
      return [`${n.address} is ${problem.urgent ? 'nearly full' : 'filling up'}.`,
        [['Addresses left', freeAddresses(n)], ['Network use', `${usedPercent(n)}% full`], ['IP space', data.space], ['Last checked', checked(data)]],
        <Addresses key="n" network={n} />]
    },
    servers: () => ['Three servers stopped responding together. Check the shared connection first.',
      [['Office', findNetwork(data, problem.networkId).site], ['Last checked', checked(data)]],
      <ul key="s">{offlineServers(data, problem.networkId).map((s) => <li key={s.id}><span>{s.id}</span><span>Offline · {data.outage.at}</span></li>)}</ul>],
    security: () => [`${requestCount(data, 'risk', 'critical')} critical · ${requestCount(data, 'risk', 'high')} high`,
      [['Blocked', requestCount(data, 'action', 'blocked')], ['Logged', requestCount(data, 'action', 'logged')], ['Security service', 'Status unknown'], ['Events read', checked(data)]],
      <ul key="r">{serious(data).map((r) => <li key={r.id}><span>{r.id}</span><span>{capital(r.risk)} · {capital(r.action)} · {r.at}</span></li>)}</ul>],
    dns: () => [`${number(failedLookups(data))} failed lookups. ${number(notFound(data))} replies said “Name not found”.`,
      [['Reasons cover', 'All names'], ['Last checked', checked(data)]], <Reasons key="d" data={data} />],
    zone: () => ['Frequent checks can slow down replies.',
      [['Zone', problem.zoneId], ['Answers are kept for', `${data.zones.find((z) => z.id === problem.zoneId).keepMinutes} minutes`]], null],
  }[problem.kind]()
  return (
    <div className="ov-more">
      <div>
        <p className="ov-more-said">{said}</p>
        <dl>{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      </div>
      {beside && <div>{beside}</div>}
    </div>
  )
}

/** The page's answer, at the end of its title line. */
export const OverviewAnswer = ({ data }) => (
  <><span className="ov-beside">Security not fully checked</span><span className="ov-need"><Mark />{data.problems.length} need a look</span></>
)

export function Overview({ data, view }) {
  const { changes, changesByPeople, activeLeases, dnsPerSecond, dhcpServices, dhcpOnline } = data.activity
  const full = data.networks.filter((n) => usedPercent(n) >= 90).length
  const offline = offlineServers(data).length
  const keys = [
    ['DHCP services down', `${dhcpServices - dhcpOnline} of ${dhcpServices}`, true], ['Hosts offline', `${offline} of ${data.servers.length}`, true],
    ['Networks over 90% full', `${full} of ${data.networks.length}`, true], ['DNS queries', `${dnsPerSecond}/s`], ['Threats blocked today', number(requestCount(data, 'action', 'blocked'))],
  ]
  return (
    <>
      <section aria-label="Key numbers" className="ov-keys">
        {keys.map(([label, value, look]) => (
          <div key={label} className="ov-key" data-state={look ? 'warn' : undefined}>
            <span className="ov-key-number">{value}</span><span className="ov-key-label">{look && <Mark />}{label}</span>
          </div>
        ))}
      </section>
      <table className="calm ov-table" aria-label="What was found">
        <colgroup><col /><col /><col /><col /><col /></colgroup>
        <thead><tr><th scope="col">What</th><th scope="col">Where</th><th scope="col" className="calm-num">Count</th><th scope="col">Since</th><th><span className="pv-said">Open</span></th></tr></thead>
        <tbody>
          <tr className="calm-group"><th colSpan="5" scope="colgroup">Needs a look<span>{data.problems.length}</span></th></tr>
          {data.problems.map((p, i) => {
            const row = describe(data, p)
            const on = view.open && rowAt(data.problems, view.pick) === i
            return (
              <Fragment key={p.id}>
                <tr data-problem={p.id} data-open={on || undefined}>
                  <th scope="row"><span className="ov-sign"><Mark /></span>{row.what}</th>
                  <td>{row.where}</td><td className="calm-num">{row.count}</td><td>{row.since}</td>
                  <td className="calm-act"><button type="button" aria-expanded={on} onClick={() => (on ? view.onClose() : view.onPick(i))}>{on ? 'Close' : 'Open'}<span className="pv-said">: {row.what}, {row.where}</span></button></td>
                </tr>
                {on && <tr className="ov-more-row"><td colSpan="5"><Evidence data={data} problem={p} /></td></tr>}
              </Fragment>
            )
          })}
        </tbody>
      </table>
      <div className="pv-folds">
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
          <Fact label="Servers"><Tag tone="crit">{offline} offline</Tag></Fact>
          <Fact label="Security service"><Tag tone="warn">Status unknown</Tag></Fact>
        </Fold>
      </div>
    </>
  )
}

export function Networks({ data, view }) {
  const { networks } = data
  const status = (n) => (usedPercent(n) >= 90 ? 'Nearly full' : usedPercent(n) >= 70 ? 'Watch closely' : 'Room available')
  const rows = networks.map((n) => ({ id: n.id, title: n.address, hint: n.site, state: status(n), number: `${freeAddresses(n)} free` }))
  return (
    <Split
      {...view} rows={rows}
      heading={(
        <ListHead title="Fullest networks first" count={`${networks.length} of ${networks.length}`}>
          <p className="ev-summary">{networks.length} networks · {networks.filter((n) => usedPercent(n) >= 90).length} above 90% · {data.activity.activeLeases} active leases</p>
        </ListHead>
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
  const rows = servers.map((o) => ({ id: o.id, icon: 'servers', title: o.id, hint: `${site(o)} · ${o.ip}`, state: `${STATUS[o.status][0]} · ${o.ip}`, tag: badge(o) }))
  return (
    <Split
      {...view} rows={rows}
      heading={<ListHead title={`${findNetwork(data, outage.networkId).site} · ${offlineServers(data, outage.networkId).length} offline`} count={`${servers.length} of ${servers.length}`} />}
    >
      <DetailHead title={s.id} note={site(s)}>{badge(s)}</DetailHead>
      <Fact label="IP address">{s.ip}</Fact>
      <Fact label="Last response">{s.lastResponse}</Fact>
      <Fact label="DNS">{s.dns}</Fact>
      <Fact label="DHCP">{s.dhcp}</Fact>
      <p className="pv-note">{s.status === 'offline'
        ? `Three servers stopped reporting at ${outage.at}. Check the shared connection first.`
        : 'All services are running.'}</p>
    </Split>
  )
}

export function FailedLookups({ data, view }) {
  const { dnsNames } = data
  const name = pickOf(dnsNames, view)
  const rows = dnsNames.map((n) => ({ id: n.id, title: n.id, hint: 'Failed lookups', state: 'Failed lookups', number: number(n.count) }))
  return (
    <Split
      {...view} rows={rows}
      heading={(
        <ListHead title="Failed lookups" count={`${rows.length} of ${rows.length}`}>
          <p className="pv-line">{number(failedLookups(data))} failed · {number(notFound(data))} said “Name not found”</p>
          <p className="ev-summary">Reasons cover all names. Each name has a count only.</p>
        </ListHead>
      )}
    >
      <DetailHead title={name.id} note="Failed lookups" />
      <p className="pv-box"><b>{number(name.count)} failures.</b> No reason reported for this name.</p>
      <h3>{number(failedLookups(data))} failed lookups, all names</h3>
      <Reasons data={data} />
      <p className="ev-summary">Last checked: {checked(data)}</p>
    </Split>
  )
}

export function SecurityEvents({ data, view }) {
  const { requests } = data
  const [blocked, logged] = ['blocked', 'logged'].map((action) => requestCount(data, 'action', action))
  const badge = (r) => <Tag tone={r.action === 'blocked' ? 'ok' : 'warn'}>{capital(r.action)}</Tag>
  const r = pickOf(requests, view)
  const rows = requests.map((o) => ({ id: o.id, title: o.id, hint: `${o.at} · ${capital(o.risk)}`, state: `${capital(o.action)} · ${capital(o.risk)} risk`, tag: badge(o) }))
  return (
    <Split
      {...view} rows={rows}
      heading={(
        <ListHead title="Latest requests" count={`${rows.length} of ${rows.length}`}>
          <p className="pv-line">{blocked} blocked · {logged} logged · {serious(data).length} critical or high</p>
          <p className="ev-summary">Blocked requests were stopped. Logged requests went through.</p>
        </ListHead>
      )}
    >
      <DetailHead title={r.id} note={`${r.at} · ${capital(r.risk)}`}>{badge(r)}</DetailHead>
      <p className="pv-note">{r.action === 'blocked' ? 'The request was stopped before the website could open.' : 'The request was recorded and allowed through.'}</p>
      <Fact label="When">{data.dateShort} · {r.at}</Fact>
      <Fact label="Risk">{capital(r.risk)}</Fact>
      <Fact label="Policy">{data.policy}</Fact>
      <Fact label="Device">{r.serverId}</Fact>
    </Split>
  )
}

/** What the real job shows before it makes anything. Short enough to fit one
 *  screen, and nothing to press, because this page can make nothing. */
export function SitePreview({ data }) {
  const { site, space } = data
  const count = site.networks.length
  return (
    <div className="pv-ready">
      <Tag>Sample preview only</Tag>
      <h2>{site.name}</h2>
      <p className="pv-hint">{site.template} · {space}</p>
      {site.networks.map((n) => (
        <div key={n.id}>
          <Fact label={`${n.name} network`}>{n.address}</Fact>
          <Fact label="DHCP addresses">{n.first} – {n.last}</Fact>
        </div>
      ))}
      <Fact label="DNS name">{site.dnsName}</Fact>
      <p>No existing networks will change.</p>
      <p>Nothing is sent from this demo. On a real network, the job would finish with {count} networks, {count} DHCP ranges and 1 DNS zone.</p>
      <p>To undo it there, open Automation, then Made in Bloxsmith, and choose Remove on the whole job.</p>
    </div>
  )
}

const WORK = [['jobs', 'Jobs completed'], ['items', 'Items created'], ['devices', 'Devices updated']]
const millions = (n) => `${number(n / 1e6)} million`

export const PrintReport = () => <button type="button" className="pv-btn pv-outline" onClick={() => window.print()}>Print report</button>

export function Results({ data }) {
  const { month } = data
  const days = monthDays(data)
  const most = Math.max(...WORK.map(([key]) => month.work[key]))
  return (
    <>
      <p className="pv-hint">{monthLabel(data)}</p>
      <section className="pv-frame">
        <h2 className="pv-total">{number(blockedInMonth(data))}</h2>
        <p>Lookups blocked over {days.length} days</p>
        <DayChart label="Lookups blocked each day" days={days} values={month.days.map((d) => d.blocked)} />
        <Fold title="Each day">
          <div className="pv-days">{days.map((day, i) => <Fact key={day} label={day}>{number(month.days[i].blocked)}</Fact>)}</div>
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
