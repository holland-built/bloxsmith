import { useEffect, useState } from 'react'
import { retryFailedFeeds, useFeedRecovery } from '../../lib/api.js'
import Tip from '../../components/Tip.jsx'
import Chart from '../../components/Chart.jsx'
import { changeSummary, changeWords, emptyListWords, keyNumbers, licenseSummary, listHeading, newIssuesWords, pageVerdict, rankProblems, securityWords } from './model.js'
import './Briefing.css'
import { PageTitle } from '../../components/kit.jsx'
import OverviewActions from '../../components/OverviewActions.jsx'

// The headline readings and briefing share the board's service verdicts.

const SEV_WORD = { crit: 'Critical', warn: 'Warning', note: 'Note', ok: 'Healthy', none: 'Not checked' }

// A shape as well as a colour, so a state still reads without colour vision.
function Mark({ sev }) {
  const shape = {
    crit: <path d="M8 1.5 15 14H1z" fill="currentColor" />,
    warn: <path d="M8 2.5 14 13.5H2z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />,
    ok: <path d="m3 8.5 3.2 3.2L13 4.8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />,
    note: <circle cx="8" cy="8" r="3" fill="currentColor" />,
    none: <path d="M3.5 8h9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />,
  }
  return <svg className={`br-mark ${sev}`} viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">{shape[sev] ?? shape.none}</svg>
}

function useClock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 15000)
    return () => clearInterval(id)
  }, [])
  return now
}

const tipFor = (r) => [SEV_WORD[r.sev], r.sub, r.partial ? 'The service list is limited to 500 rows, so additional services may exist' : null].filter(Boolean).join(' · ')

function Fact({ label, children, tip }) {
  return <li className="br-fact"><Tip tip={tip || null} className="br-label">{label}</Tip><span>{children}</span></li>
}

function KeyNumbers({ board, services, dns, threats }) {
  return <section aria-label="Key numbers" className="ov-card ov-keys">
    {keyNumbers({ board, services, dns, threats }).map(item => <Tip as="a" key={item.key} data-key={item.key} href={item.href}
      className="ov-key" tip={item.tip} aria-labelledby={`ov-key-${item.key}-label ov-key-${item.key}-number`}>
      <span className="ov-key-label" id={`ov-key-${item.key}-label`}>
        {item.sev !== 'none' && <><Mark sev={item.sev} /><span className="sr-only">{SEV_WORD[item.sev]}: </span></>}{item.label}
      </span>
      <span className={`ov-key-number${item.value === null ? ' ov-key-unread' : ''}`} id={`ov-key-${item.key}-number`}>{item.display}{item.unit && <> <small>{item.unit}</small></>}</span>
      {item.line && <span className={`ov-key-line${item.warning ? ' ov-key-warning' : ''}`}>{item.line}</span>}
      {item.data.length > 0 && <div className="ov-key-drawing" aria-hidden="true"><Chart type={item.type} label={item.label} data={item.data} /></div>}
    </Tip>)}
  </section>
}

// Under the list, not in it: neither line is a problem found, only what could
// not be read and when the threat events were.
function SecurityReading({ services, security }) {
  const words = securityWords({ services, security: { readAt: security?.readAtRef?.current, stale: security?.stale } })
  const retry = <button type="button" className="br-down-retry" onClick={security?.retry}>Try again</button>
  return <>
    {security?.failed && <div className="br-unread" role="status">
      <Mark sev="none" /><span>Security could not be read</span>
      {retry}
    </div>}
    {words && <div className="br-reading"><p data-security-reading="">{words}</p>{security?.stale && retry}</div>}
  </>
}

function licenseWords(l) {
  if (l.state === 'loading') return 'Loading…'
  if (l.state === 'error') return 'License information is unavailable'
  if (l.state === 'empty') return l.stale ? 'No licenses reported. The last check failed, so this is the list from before.' : 'No licenses reported'
  const bits = []
  if (l.expired) bits.push(`${l.expired} expired`)
  if (l.soon) bits.push(`${l.soon} expiring within 90 days`)
  if (l.undated) bits.push(`${l.undated} without a valid expiration date`)
  const words = bits.length ? bits.join(', ') : `No licenses expiring within 90 days (${l.total} total)`
  return l.stale ? `${words}. The last check failed, so this is the list from before.` : words
}

// The inventory failed: say what that means, that Bloxsmith keeps trying, and
// offer the same Try again every unavailable panel has (screen audit A3).
function InventoryDown() {
  const { retrying } = useFeedRecovery()
  return (
    <div className="br-down" role="alert">
      <Mark sev="crit" />
      <span>Inventory data is unavailable. Hosts, subnets, and leases cannot be checked. Bloxsmith tries again every 30 seconds.</span>
      {retrying
        ? <span className="br-down-wait">Trying again…</span>
        : <button type="button" className="br-down-retry" onClick={retryFailedFeeds}>Try again</button>}
    </div>
  )
}

export default function Briefing({ board, services, dns, threats, licenses, audit, updated }) {
  const clock = useClock()
  const nowMs = Date.now()
  const verdict = pageVerdict(services, board.board.find((b) => b.name === 'Other')?.issues)
  const problems = rankProblems(board, nowMs / 1000)
  const changes = changeSummary(audit)
  const heading = listHeading(verdict, problems, services)
  const license = licenseSummary(licenses, nowMs)
  const fine = services.filter((s) => s.v.sev === 'ok')
  const unchecked = services.filter((s) => s.v.sev === 'none' && s.v.word !== 'Checking')
  const licenseFine = license.state === 'ok' && !license.stale && !license.expired && !license.soon && !license.undated
  const leases = board.board.find(row => row.name === 'DHCP')
  const leaseWords = Number.isFinite(leases?.n) ? `${leases.n.toLocaleString('en-US')} active` : leases?.measure === 'Loading…' ? 'Loading…' : 'Not checked'
  return (
    <>
      {board.feedDown && <InventoryDown />}
      <div className="ov-look br" data-tip-align="start" data-tip-narrow="">
        <header className="br-rail">
          <PageTitle>Overview</PageTitle>
          <p className="br-date">{clock.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}</p>
          <div className="br-updated" data-tip-align="end">{updated}</div>
        </header>
        <OverviewActions />
        <KeyNumbers board={board} services={services} dns={dns} threats={threats} />
        <div className="br-read">
          <section aria-labelledby="br-look">
            <h2 id="br-look" className={`br-verdict ${heading.tone}`}>
              <Mark sev={heading.tone} /><span data-verdict="">{heading.word}</span> <span className="br-line">{heading.detail}</span>
            </h2>
            {problems.length ? (
              <ol className="br-list">
                {problems.map((r, i) => (
                  <li key={r.key} className={r.sev} data-problem={r.key}>
                    <Mark sev={r.sev} />
                    <Tip tip={tipFor(r)} className="br-title">{r.title}{r.isNew && <em className="br-new">New</em>}</Tip>
                    <a className={i === 0 ? 'br-btn' : 'br-secondary'} href={r.href} aria-label={`${r.action}: ${r.title}`}>{r.action}</a>
                  </li>
                ))}
              </ol>
            ) : <p className="br-empty" data-empty-list="">{emptyListWords(services, verdict)}</p>}
            <SecurityReading services={services} security={board.security} />
          </section>
          <section aria-labelledby="br-also">
            <h2 id="br-also">Also today</h2>
            <ul className="br-facts">
              <Fact label="Changes" tip={changes.tip}>{changeWords(changes)}{audit.error && audit.data && !audit.loading && changes.state !== 'unavailable' ? ' · last check failed, showing data from before' : ''}</Fact>
              <Fact label="New issues" tip="Issues are dated from when this system first detected them, so 24 hours of history are required to identify new issues.">
                {newIssuesWords({ problems, allRead: board.allRead, reading: board.reading, nowS: nowMs / 1000 })}
              </Fact>
              <Fact label="DHCP leases" tip={leases?.scope}>{leaseWords}{board.inventory?.stale && Number.isFinite(leases?.n) ? ' · last check failed, showing data from before' : ''}</Fact>
              <Fact label="Licenses">{licenseFine ? <><Mark sev="ok" /> {licenseWords(license)}</> : licenseWords(license)}</Fact>
              {fine.length > 0 && <Fact label="Healthy services">{fine.map((s) => s.name).join(', ')}</Fact>}
              {unchecked.length > 0 && <Fact label="Not fully checked">{unchecked.map((s) => s.name).join(', ')}</Fact>}
            </ul>
          </section>
        </div>
      </div>
    </>
  )
}
