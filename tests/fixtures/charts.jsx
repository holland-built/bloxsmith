// Every approved chart (ui/src/charts/chartList.js) with the same sample data
// as the owner's picked mockup, and the hard cases: loading, no data, one
// item, long names and many items. tests/chart-list.spec.ts opens it.
import React from 'react'
import { createRoot } from 'react-dom/client'
import { Theme } from '@astryxdesign/core/theme'
import { bloxsmithHouseTheme } from '../../ui/generated/theme/bloxsmith-house.js'
import { ThemeProvider, useTheme } from '../../ui/src/lib/theme.jsx'
import Chart, { ChartLoading } from '../../ui/src/components/Chart.jsx'
import '../../ui/src/index.css'

const rows = (...list) => list.map(([name, value, state]) => ({ name, value, ...(state && { state }) }))
const days = ['Dec 5', 'Dec 6', 'Dec 7', 'Dec 8', 'Dec 9', 'Dec 10', 'Dec 11']
const week = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const clock = (i) => `${i % 12 || 12} ${i < 12 ? 'AM' : 'PM'}`
const hours = [12, 9, 7, 4, 6, 11, 28, 64, 121, 148, 162, 139, 118, 133, 171, 158, 122, 86, 54, 41, 33, 27, 19, 14].map((value, i) => ({ name: clock(i), value }))
const rate = [12.3, 12.4, 12.5, 12.7, 12.1, 12.9, 12.7, 12.9, 12.7, 11, 10.7, 10.7, 10.9, 10.7, 10.6, 11.2, 10.7, 10.5, 11.1, 10.9, 10.5, 10.5, 10.5, 10.6].map((value, i) => ({ name: clock((9 + i) % 24), value }))
const today = (list) => list.map((row, i) => (i === list.length - 1 ? { ...row, unfinished: true } : row))
const longNames = rows(['telemetry-ingest.us-east-1.prod.example.com', 48211], ['login.microsoftonline.example.net', 31904], ['updates.windows.example.com', 12877], ['a-very-long-policy-name-for-the-branch-offices-in-ohio', 904], ['ntp.example.org', 211])
const sites = Array.from({ length: 20 }, (_, i) => ({ name: `Site ${i + 1}`, value: Math.round(2400 / (i + 1)) }))
const month = Array.from({ length: 30 }, (_, i) => ({ name: `Nov ${i + 1}`, value: 900 + ((i * 397) % 700) }))
const parts = [{ key: 'blocked', name: 'Blocked' }, { key: 'allowed', name: 'Allowed' }]
const split = (names, pairs) => names.map((name, i) => ({ name, blocked: pairs[i][0], allowed: pairs[i][1] }))
const longWeek = days.map((d, i) => `${week[i]} ${d}`)
const threats = split(days, [[8097, 2553], [7379, 2308], [7152, 2957], [28032, 2803], [27960, 2348], [33981, 2663], [10121, 2530]])
const hosts = rows(['Not online', 337, 'crit'], ['Review', 19, 'warn'], ['Active', 141, 'ok'], ['Unknown', 12, 'unknown'], ['Other', 42, 'other'])
const quiet = hours.map((row, i) => ({ ...row, value: i === 8 ? 50 : i === 9 ? 4 : 0, ...(i === 9 && { latest: true }) }))

const CHARTS = [
  { type: 'bars', unit: 'queries', typical: rows(['Laptop', 4210], ['Router', 3120], ['Printer', 1980], ['Camera', 760], ['Phone', 212]), one: rows(['Laptop', 4210]), long: longNames, many: sites },
  { type: 'stateBars', unit: 'networks', typical: rows(['<70%', 486, 'ok'], ['70–89%', 37, 'warn'], ['≥90%', 9, 'crit']), one: rows(['≥90%', 9, 'crit']), long: rows(['Less than 70% of addresses used', 486, 'ok'], ['70% to 89% of addresses used', 37, 'warn'], ['90% or more of addresses used', 9, 'crit']), many: rows(['<10%', 88, 'ok'], ['10–19%', 74, 'ok'], ['20–29%', 61, 'ok'], ['30–39%', 70, 'ok'], ['40–49%', 66, 'ok'], ['50–59%', 71, 'ok'], ['60–69%', 56, 'ok'], ['70–79%', 24, 'warn'], ['80–89%', 13, 'warn'], ['≥90%', 9, 'crit']) },
  { type: 'timeBars', unit: 'queries a second', typical: rate, one: today(rows(['Dec 12', 14])), long: today(longWeek.map((name, i) => ({ name, value: [41, 38, 52, 60, 47, 55, 14][i] }))), many: month },
  { type: 'area', unit: 'queries a second', typical: rate, one: rows(['3 PM', 274.7]), long: longWeek.map((name, i) => ({ name, value: [31204411, 29877120, 40112894, 42909771, 41200345, 39988712, 38120034][i] })), many: month },
  { type: 'stackedBars', unit: 'lookups', series: parts, typical: today(threats), one: split(['Dec 12'], [[12, 4]]), longSeries: [{ key: 'blocked', name: 'Blocked by the branch office policy' }, { key: 'allowed', name: 'Allowed by the branch office policy' }], long: split(days, days.map((_, i) => [30 + i * 4, 12 + i])), many: split(month.map((m) => m.name), month.map((m) => [m.value, Math.round(m.value / 5)])) },
  { type: 'upDownBars', unit: 'lookups', series: parts, typical: threats, one: split(['Dec 11'], [[100, 10]]), long: split(longWeek, days.map((_, i) => [30 + i * 4, 12 + i])), many: split(month.map(m => m.name), month.map(m => [m.value, m.value / 5])) },
  { type: 'splitBar', unit: 'hosts', typical: hosts, one: rows(['Active', 462, 'ok']), long: hosts.map(row => ({ ...row, name: `${row.name} across the branch offices in Ohio` })), many: hosts },
  { type: 'stateRows', unit: 'hosts', typical: hosts, one: rows(['Active', 462, 'ok']), long: hosts.map(row => ({ ...row, name: `${row.name} across the branch offices in Ohio` })), many: hosts },
  { type: 'shareBar', unit: 'services', typical: [{ name: 'Services down', value: 14, total: 79, state: 'crit' }], one: [{ name: 'Services down', value: 1, total: 79, state: 'warn' }], long: [{ name: 'Services down across the branch offices in Ohio', value: 14, total: 79, state: 'crit' }], many: [{ name: 'Subnets 90% full', value: 947, total: 72414, state: 'crit' }] },
  { type: 'addressUse', unit: 'addresses', typical: [{ name: '10.30.0.0/24', value: 249, total: 254, state: 'crit' }], one: [{ name: '10.30.0.0/29', value: 1, total: 6, state: 'ok' }], long: [{ name: '10.30.0.0/23', value: 300, total: 510, state: 'ok' }], many: [{ name: '10.30.0.0/24', value: 25, total: 254, state: 'ok' }] },
  { type: 'trendLine', unit: 'queries a second', typical: rate, one: rows(['3 PM', 10.7]), long: rate.map((row, i) => ({ ...row, value: i === 12 ? null : row.value })), many: month },
  { type: 'ring', unit: 'queries', typical: rows(['A', 61200], ['AAAA', 24100], ['HTTPS', 9800], ['PTR', 4100]), one: rows(['A', 61200]), long: rows(['Address lookups for IPv4 devices', 61200], ['Address lookups for IPv6 devices', 24100], ['Reverse lookups from an address', 4100]), many: sites.map((s, i) => ({ ...s, name: `Type ${i + 1}` })) },
  { type: 'stateRing', unit: 'hosts', typical: hosts, one: rows(['Active', 462, 'ok']), long: rows(['Active and answering DNS lookups', 462, 'ok'], ['Waiting for someone to review it', 11, 'warn'], ['Offline for more than an hour', 7, 'crit']), many: rows(['Active', 462, 'ok'], ['Review', 11, 'warn'], ['Offline', 7, 'crit'], ['Unknown', 52, 'unknown'], ['Not set up', 3, 'unknown']) },
  { type: 'number', unit: 'DNS queries, last 7 days', typical: rows(['DNS queries', 312011]), one: rows(['DNS queries', 1]), long: rows(['DNS queries', 312011]), many: rows(['DNS queries', 48211904311]) },
  { type: 'table', unit: 'Queries', typical: rows(['Laptop', 4210], ['Router', 3120], ['Printer', 1980]), one: rows(['Laptop', 4210]), long: longNames, many: sites.slice(0, 10) },
  { type: 'line', unit: 'queries a second', typical: rate, one: rows(['3 PM', 274.7]), long: rate, many: month },
  // Numbers the pages cannot be made to show on demand.
  { type: 'bars', id: 'odd', unit: 'changes', typical: rows(['Added', 40], ['Removed', -25], ['Same', 0], ['Tiny', 0.04]), one: rows(['Removed', -25]), long: rows(['Added across every branch office', 40], ['Removed across every branch office', -25], ['Nothing changed in these offices', 0]), many: rows(['Tie one', 9000000], ['Tie two', 9000000], ['Zero', 0]) },
]

function Case({ id, title, children }) {
  return <section data-case={id} className="rounded-surface border border-card-border bg-card" style={{ padding: '18px 20px', minWidth: 0 }}><h2 className="text-copy font-semibold" style={{ marginBottom: 10 }}>{title}</h2>{children}</section>
}

function Page() {
  const { effective } = useTheme()
  return <Theme theme={bloxsmithHouseTheme} mode={effective}><main className="bg-bg text-txt" style={{ padding: 12, display: 'grid', gap: 16 }}>
    {CHARTS.map((c) => {
      const id = c.id ?? c.type
      const draw = (data, label, series = c.series, extra = {}) => <Chart type={c.type} label={label} data={data} unit={c.unit} series={series} {...extra} />
      const change = value => c.one.map(row => ({ ...row, ...(c.series ? Object.fromEntries(c.series.map(part => [part.key, value])) : { value }) }))
      const sparse = c.series ? quiet.map(row => ({ ...row, ...Object.fromEntries(c.series.map(part => [part.key, row.value])) })) : quiet
      return <div key={id} data-chart={id} style={{ display: 'grid', gap: 14, minWidth: 0 }}>
        <Case id={`${id}-typical`} title={id}>{draw(c.typical, id)}</Case>
        <div style={{ display: 'grid', gap: 14, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))' }}>
          <Case id={`${id}-loading`} title="Loading"><ChartLoading type={c.type} /></Case>
          <Case id={`${id}-none`} title="No data">{draw([], `${id} none`)}</Case>
          <Case id={`${id}-one`} title="One item">{draw(c.one, `${id} one`)}</Case>
          <Case id={`${id}-long`} title="Long names">{draw(c.long, `${id} long`, c.longSeries ?? c.series, c.type === 'bars' ? { barHref: row => `https://example.invalid/?name=${encodeURIComponent(row.name)}` } : {})}</Case>
          <Case id={`${id}-zero`} title="All zero">{draw(change(0), `${id} zero`)}</Case>
          <Case id={`${id}-negative`} title="Negative values">{draw(change(-25), `${id} negative`)}</Case>
          <Case id={`${id}-unfinished`} title="Unfinished">{draw(today(c.typical), `${id} unfinished`)}</Case>
          <Case id={`${id}-quiet`} title="Mostly zero hours">{draw(sparse, `${id} quiet`)}</Case>
          <Case id={`${id}-missing`} title="Missing values">{draw([...change(0), { name: 'Not reported' }], `${id} missing`)}</Case>
          <Case id={`${id}-many`} title="Many items">{draw(c.many, `${id} many`, c.series, ['bars', 'stateBars'].includes(c.type) ? { orientation: 'sideways' } : {})}</Case>
        </div>
      </div>
    })}
    <Case id="timeBars-saved" title="Saved first colour"><Chart type="timeBars" label="Saved first colour" data={rate} firstColour={3} unit="queries a second" /></Case>
  </main></Theme>
}

document.documentElement.dataset.theme = localStorage.getItem('theme') ?? 'light'
createRoot(document.getElementById('root')).render(<ThemeProvider><Page /></ThemeProvider>)
