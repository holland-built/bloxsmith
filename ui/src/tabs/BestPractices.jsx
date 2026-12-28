import { Card, CardGrid, Empty, FetchError, Skeleton } from '../components/ui.jsx'
import { useApi } from '../lib/api.js'
import { order, SEVERITY, sevOf, splitCount, tally } from '../lib/bestPractices.js'
import Tip from '../components/Tip.jsx'
import './Overview.css'
import './BestPractices.css'
import { PageTitle } from '../components/kit.jsx'
import UpdatedPill from './UpdatedPill.jsx'
import ScrollBox from '../components/ScrollBox.jsx'
import EvidenceList, { StatusTag } from '../components/EvidenceList.jsx'
import { ReportFacts } from '../components/Report.jsx'
import { useReportAccount, useTook } from '../lib/reportRun.js'
import { formatWhen, problemTimeLine, pastSeconds } from '../lib/dates.js'
import { useTick } from './overview/useTick.js'
import { useHashParams } from '../lib/hash.js'
// How the shared list sits in a panel (.net-list), the same here as on Networks.
import './Network.css'

// Design rules checked against the tenant, worked out on the server
// (go/internal/dashboard/best_practices.go). Read-only. A check whose data
// can't prove the answer says so, and is never shown as passed.
//
// In the dashboard look the owner picked on 2026-11-09 (the dashboard-design
// skill, the same look as Overview): three numbers first (to fix, couldn't
// tell, passed), then the checks in the shared list beside what the picked one
// found. Problems come first and are the only bright marks; a check that
// couldn't tell is drawn hollow and dashed, never in the passed colour.

const SHOW = 50
const word = (c) => (c.status === 'problem' ? sevOf(c).label : c.status === 'passed' ? 'Passed' : "Couldn't tell")
const tone = (c) => (c.status === 'problem' ? sevOf(c).tone : c.status === 'passed' ? 'ok' : 'unknown')

// The mark in front of each row: "!" in a problem's severity colour, a hollow
// dashed "?" for couldn't tell, a pale tick for passed.
function Mark({ c }) {
  return <span className={`bp-ring ${tone(c)}`} aria-hidden="true">{c.status === 'problem' ? '!' : c.status === 'passed' ? '✓' : '?'}</span>
}

// Why a check couldn't tell, or what a passed one left out: on its row, and
// under its name beside the list.
const said = (c) => (c.status === 'problem' ? null : c.status === 'passed' ? c.note : c.reason) || null

// What one check is about, beside the list: why it matters and what it affects.
function CheckDetail({ c, seen }) {
  const shown = (c.items ?? []).slice(0, SHOW)
  const more = (c.items?.length ?? 0) - shown.length
  return (
    <div className="rp-detail" data-check={c.id}>
      {c.status === 'problem' ? (
        <>
          {c.items?.length ? <p className="rp-big">{c.items.length.toLocaleString('en-US')}<small>affected</small></p> : null}
          {seen ? <p className="text-muted">{problemTimeLine({ seen })}</p> : null}
          {c.link ? <p><a className="text-link" href={c.link}>View servers</a></p> : null}
        </>
      ) : said(c) ? null : <p>{c.status === 'passed' ? 'The whole list was read and nothing was wrong.' : 'The answer could not be proved either way.'}</p>}
      {c.why ? <><h4>Why it matters</h4><p>{c.why}</p></> : null}
      {c.status === 'problem' && c.note ? <p className="text-muted">{c.note}</p> : null}
      {shown.length ? (
        <>
          <h4>What it affects</h4>
          <ScrollBox label={`Scrollable list: ${c.title}`} className="max-h-[320px]">
            <ul aria-label={c.title} className="bp-items">
              {shown.map((it, i) => (
                <li key={i}>
                  <span className="bp-item-name">{it.name || '(no name)'}</span>
                  <span className="ov-muted">{[it.detail, problemTimeLine({ since: pastSeconds(it.offline_since) })].filter(Boolean).join(' · ')}</span>
                </li>
              ))}
            </ul>
          </ScrollBox>
          {more > 0 ? <p className="text-muted">And {more.toLocaleString('en-US')} more.</p> : null}
        </>
      ) : null}
    </div>
  )
}

// The list's rows. The count leads the sentence on the server; here it is the
// row's one number, said once.
const GROUP = { problem: 'To fix', passed: 'Passed' }
function checkRows(checks) {
  return checks.map((c, i) => {
    const { n, rest } = splitCount(c)
    const title = c.status === 'problem' && rest ? rest[0].toUpperCase() + rest.slice(1) : c.title
    const status = { word: word(c), tone: { none: 'neutral', unknown: 'neutral' }[tone(c)] ?? tone(c) }
    return {
      id: c.id ?? `check-${i}`, title, status, check: c, note: said(c), lead: <Mark c={c} />,
      number: c.status === 'problem' && n ? `${n.toLocaleString('en-US')} affected` : null,
      extra: <StatusTag status={status} />, group: GROUP[c.status] ?? "Couldn't tell",
      find: (c.items ?? []).map((it) => it.name), sort: {}, attrs: { 'data-check-row': c.status },
    }
  })
}

// One cell per check, in list order: bright only for a problem, a dashed
// outline for couldn't tell, pale for passed. Every problem takes the problem
// colour whatever its severity, so a low one never reads as neutral grey; the
// tile above says how many are high, medium and low.
function Strip({ checks }) {
  return (
    <div className="bp-strip">
      {checks.map((c) => (
        <Tip key={c.id} className={`bp-cell ${c.status === 'problem' ? 'crit' : tone(c)}`} tip={`${word(c)}: ${c.title}`}>
          <span className="sr-only">{`${word(c)}: ${c.title}`}</span>
        </Tip>
      ))}
    </div>
  )
}

// The three headline numbers. With no answer from the server they say
// Checking… or Not checked, never 0. "Not checked" is the one phrase the
// Status pages use for a figure that did not load (GUI audit R3-A3).
function Tiles({ checks, loading }) {
  const t = checks ? tally(checks) : null
  const none = loading ? 'Checking…' : 'Not checked'
  const fixTone = t?.problems ? SEVERITY[t.bySev[0][0]].tone : ''
  const of = t ? <small>of {t.total}</small> : null
  return (
    <section className="ov-card bp-glance" aria-label="Checks at a glance">
      <ul className="bp-tiles">
        <li className="bp-tile" data-tile="fix">
          <span className="bp-tile-top"><span className={`bp-ring sm ${fixTone || 'none'}`} aria-hidden="true">!</span>To fix</span>
          <span className={`ov-num bp-num ${fixTone}`}>{t ? t.problems : '—'} {of}</span>
          <span className="ov-muted ov-small">{t ? t.bySev.map(([s, n]) => `${n} ${s}`).join(' · ') || 'none' : none}</span>
        </li>
        <li className="bp-tile" data-tile="unknown">
          <span className="bp-tile-top"><span className="bp-ring sm unknown" aria-hidden="true">?</span>
            <Tip tip="A list couldn't be read, came back cut short, or can't prove the answer either way. These are never counted as passed.">Couldn't tell</Tip>
          </span>
          <span className={`ov-num bp-num ${t?.unknown ? '' : 'calm'}`}>{t ? t.unknown : '—'} {of}</span>
          <span className="ov-muted ov-small">{t ? (t.unknown ? 'not enough information to check' : 'none') : none}</span>
        </li>
        <li className="bp-tile" data-tile="passed">
          {/* No tick until the checks have answered: a tick over "Not checked"
              read as a pass (step 12 of the screen audit). */}
          <span className="bp-tile-top"><span className={`bp-ring sm ${t ? 'ok' : 'none'}`} aria-hidden="true">{t ? '✓' : '–'}</span>
            <Tip tip="The whole list was read and nothing was wrong.">Passed</Tip>
          </span>
          <span className="ov-num bp-num calm">{t ? t.passed : '—'} {of}</span>
          <span className="ov-muted ov-small">{t ? (t.passed ? 'nothing to fix' : 'none') : none}</span>
        </li>
      </ul>
      {checks?.length ? <Strip checks={checks} /> : null}
    </section>
  )
}

export default function BestPractices({ healthReport }) {
  const account = useReportAccount(healthReport)
  return <CheckSetup key={account.number} account={account} />
}

function CheckSetup({ account }) {
  useTick()
  const api = useApi('/api/best-practices')
  const { since, took } = useTook(api.loading)
  // An answer with no checks in it proves nothing, so the tiles treat it like
  // no answer: unavailable, never "0 of 0".
  const checks = api.data?.checks?.length ? order(api.data.checks) : null
  const noneRan = !api.loading && !api.error && api.data != null && !checks
  // Overview's "high setup problems" line opens the high ones to fix.
  const params = useHashParams()
  const high = params.severity === 'high'
  // "Show every check" opens the whole list with no search left from before.
  const fresh = params.all === '1'
  return (
    <div className="w-full px-8 pb-5">
      <div className="ov-look">
        <PageTitle end={<UpdatedPill api={api} />}>Setup check</PageTitle>
        <ReportFacts reads="Servers, DHCP pairs, DNS settings and risky DNS records" account={account}
          at={api.data ? formatWhen(api.readAtRef.current) : null} took={api.data ? took : null}
          since={api.loading && !api.data ? since : null} limit="Each try stops after 12 seconds." />
        <Tiles checks={checks} loading={api.loading} />
      </div>
      <div className="mt-4">
        <CardGrid>
          <Card key="bp-checks" panelId="bp-checks" via={api.via} span={6} className="net-list bp-list" panelName="Checks">
            {checks ? (
              <EvidenceList
                key={high ? 'high' : 'all'}
                stateKey={high ? 'best-practices-high' : 'best-practices'}
                start={fresh ? { find: '', group: '' } : undefined}
                label="Checks"
                summary={high ? <>High problems to fix only. <a className="text-link underline" href="#best-practices?all=1">Show every check</a></> : "Problems first, then the checks that couldn't tell, then what passed."}
                rows={checkRows(high ? checks.filter((c) => c.status === 'problem' && c.severity === 'high') : checks)}
                alwaysFind
                findLabel="Find a check or an affected item"
                groupLabel="All results"
                stale={api.error ? `Couldn't refresh. These checks are from ${formatWhen(api.readAtRef.current)}.` : null}
                hold
                goneText="No longer in this list. Pick another check."
                renderDetail={(row) => <CheckDetail key={row.id} c={row.check} seen={api.data?.first_seen?.[row.id]} />}
              />
            ) : (
              <div className="ev" data-solo="">
                <div className="ev-head"><div className="ev-title"><h2>Checks</h2></div></div>
                <div className="ev-pad">
                  <FetchError error={api.error} what="best practice checks" />
                  {api.loading ? <Skeleton h={160} /> : null}
                  {noneRan ? <Empty>No checks ran, so nothing here is known to pass or fail.</Empty> : null}
                </div>
              </div>
            )}
          </Card>
        </CardGrid>
      </div>
    </div>
  )
}
