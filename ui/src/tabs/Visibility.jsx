import AboutPage from '../components/AboutPage.jsx'
// Visibility: the Glean "Visibility Assessment Tech Debt" findings, read live
// from this tenant, with no dollar values (owner's pick A1 + B2 in
// mockups/visibility.html). Four category tiles, then one panel per finding
// group under its category; each row has its count and the outcome the fix
// brings. Read-only: GET /api/visibility-counts and two downloads.
//
// The assessment takes up to 25 seconds (visBudget in
// go/internal/dashboard/visibility_counts.go), longer than useApi's 12-second
// guard for a read that has answered before, so lib/reportRun.js reads it: one
// run at a time, which goes on when somebody leaves the page.
// A refresh keeps the last result on screen; a failed one keeps it and says it
// was not updated. A tenant change clears it, so one customer's numbers never
// sit under another's name.
import { useEffect, useState } from 'react'
import { useApi, serverReason, failureText, isNoPermission, noPermissionText } from '../lib/api.js'
import ViaLine from '../components/ViaLine.jsx'
import Tip from '../components/Tip.jsx'
import { PageTitle } from '../components/kit.jsx'
import UpdatedPill from './UpdatedPill.jsx'
import { CATS, SECS, buildModel, countKind, findings, findingsLine } from './visibility/visModel.js'
import EvidenceList, { StatusTag } from '../components/EvidenceList.jsx'
import { ReportFacts, ReportSection } from '../components/Report.jsx'
import { useReportAccount, useReportRun } from '../lib/reportRun.js'
import { setView, useView } from '../lib/view.js'
import { formatTime, formatWhen } from '../lib/dates.js'
import './Overview.css'
import './visibility/Visibility.css'

const PAGE_URL = '/api/visibility-counts?view=page'
const JSON_URL = '/api/visibility-counts'
const CSV_URL = '/api/visibility-counts?format=csv'
// The server stops at 25 seconds; this leaves room for the answer to arrive.
const WAIT_MS = 45000

async function readAssessment(signal) {
  const res = await fetch(PAGE_URL, { cache: 'no-store', signal })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw Object.assign(new Error(serverReason(body) || failureText(res.status, 'read the assessment')), { status: res.status })
  if (!body || !Array.isArray(body.counts)) throw new Error('Bloxsmith sent an answer this page could not read.')
  return body
}

const fmt = (n) => n.toLocaleString('en-US')

function reportDay(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '')
  if (!m) return ''
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

const Icon = {
  dl: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5v8" /><path d="M4.8 7.5 8 10.7l3.2-3.2" /><path d="M3 13.5h10" /></svg>,
  warn: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2 14.5 13.5h-13z" /><path d="M8 6.5v3.2M8 11.6v.2" /></svg>,
}

// The count: a number, a real 0 (grey, with a tip to confirm), approximate
// when the file rounded it, or "Not read", never 0.
function Count({ r }) {
  const kind = countKind(r)
  if (kind === 'unread') return <span className="vis-unread" data-unread="">{Icon.warn}Not read</span>
  if (kind === 'approx') {
    return (
      <Tip className="vis-ti vis-approx" tip={`The file shows ${r.raw}, so this figure is approximate. Read the exact count in the Portal: ${r.ref}.`}>
        <span className="sr-only">About </span>≈{fmt(r.count)}
      </Tip>
    )
  }
  if (kind === 'zero') return <Tip className="vis-ti vis-zero-n" tip={`Confirm in the Portal (${r.ref}) that none exist.`}>0</Tip>
  return <span>{fmt(r.count)}</span>
}

function Row({ r, sec, portal }) {
  const kind = countKind(r)
  const note = (r.note || '').trim()
  const where = note.includes(r.ref) || !r.ref ? note : `${note} Look in the Portal: ${r.ref}.`.trim()
  return (
    <div className={`vis-fr ${kind === 'unread' ? 'unk' : kind === 'zero' ? 'zero' : ''}`} data-finding={r.n}>
      <div className="vis-nm">{r.name}</div>
      <div className="vis-ct">
        <Count r={r} />
      </div>
      {/* The outcome always shows, so a group with every count unread still says what fixing it brings. */}
      <div className="vis-ex">{sec.outcomes?.[r.n] ?? sec.out[0]}</div>
      {kind === 'unread' ? (
        <div className="vis-where">
          {where || 'Bloxsmith could not read this count.'}{' '}
          {portal ? <a href={portal} target="_blank" rel="noreferrer">Open the Portal</a> : null}
        </div>
      ) : null}
    </div>
  )
}

// One finding group. `group` is the server's key (visModel SECS); the panelId
// is written out at each call site, where the panel help and the via-line
// checks find it (go/internal/dashboard/panel_sources.go).
function Panel({ panelId, group, m, data, portal }) {
  const sec = SECS.find((s) => s.key === group)
  // Each group's own reads; a reply without the per-group record falls back to the whole reply's.
  const via = data.via ? data.via[group] ?? null : data._via ?? null
  return (
    <section className="vis-card" data-panel-id={panelId} aria-labelledby={`${panelId}-h`}>
      <div className="vis-phead">
        <h3 id={`${panelId}-h`}>{sec.name}</h3>
        <span className="vis-links">
          <Tip className="vis-ti" tip={sec.why}>Why it matters</Tip>
          <Tip
            className="vis-ti"
            tip={<>{sec.fix.map((f, i) => <span key={i} className="vis-step">{`${i + 1}. ${f}`}</span>)}<span className="vis-step vis-muted">Portal: {sec.portal}</span></>}
          >How to fix it</Tip>
        </span>
      </div>
      {sec.rows.map((n) => <Row key={n} r={m.row(n)} sec={sec} portal={portal} />)}
      <ViaLine via={via} className="vis-via" />
    </section>
  )
}

function Tiles({ m, on, onPick }) {
  return (
    <div className="vis-tiles">
      {m.tiles.map((t, i) => (
        <button type="button" key={t.cat} className={`vis-tile${on === i ? ' on' : ''}`} data-tile={t.cat} aria-pressed={on === i} onClick={() => onPick(i)}>
          <span className="vis-lb">{t.cat}</span>
          <span className={`vis-big${t.total == null ? ' none' : ''}`}>{t.total == null ? 'Not read' : fmt(t.total)}</span>
          <span className="vis-u">{`items found · ${t.checks} checks`}{t.unread ? ` · ${t.unread} not read` : ''}</span>
        </button>
      ))}
    </div>
  )
}

function Loading() {
  return (
    <div className="vis-wait" role="status">
      <p>Reading the assessment from Infoblox. This takes up to 25 seconds. You can leave this page. It keeps reading.</p>
      <div className="vis-tiles" aria-hidden="true">
        {CATS.map((c) => <div key={c} className="vis-tile vis-skel" />)}
      </div>
    </div>
  )
}

// One finding beside the list: its count, what fixing it brings, why and how.
function FindingDetail({ r, data, portal }) {
  const note = (r.note || '').trim()
  const via = data.via ? data.via[r.sec.key] ?? null : data._via ?? null
  return (
    <div className="rp-detail" data-finding-detail={r.n}>
      {r.kind === 'unread'
        ? <p className="rp-big rp-unread">Not read</p>
        : <p className="rp-big">{countKind(r) === 'approx' ? `≈${fmt(r.count)}` : fmt(r.count)}<small>{countKind(r) === 'approx' ? `about, the file shows ${r.raw}` : 'found'}</small></p>}
      {r.kind === 'unread' ? <p>{note || 'Bloxsmith could not read this count.'}</p> : null}
      {r.kind === 'zero' ? <p>Confirm in the Portal that none exist.</p> : null}
      <h4>What fixing it brings</h4>
      <p>{r.sec.outcomes?.[r.n] ?? r.sec.out.join('. ')}</p>
      <h4>Why it matters</h4>
      <p>{r.sec.why}</p>
      <h4>How to fix it</h4>
      <ol>{r.sec.fix.map((f) => <li key={f}>{f}</li>)}</ol>
      <p className="text-muted">{`Portal: ${r.ref || r.sec.portal}. `}{portal ? <a href={portal} target="_blank" rel="noreferrer">Open the Portal</a> : null}</p>
      <ViaLine via={via} className="vis-via" />
    </div>
  )
}

const findingRows = (list) => list.map((r) => ({
  id: String(r.n), title: r.name, note: r.sec.cat, status: r.status, extra: <StatusTag status={r.status} />,
  number: r.kind === 'unread' ? null : `${countKind(r) === 'approx' ? '≈' : ''}${fmt(r.count)}`,
  group: r.sec.cat, find: [r.sec.name, r.group], sort: {}, finding: r,
}))

export default function Visibility({ healthReport, onOpenSettings }) {
  const account = useReportAccount(healthReport)
  const advanced = useView() === 'advanced'
  const api = useReportRun('visibility', readAssessment, { account: account.id, waitMs: WAIT_MS })
  // The top bar's Refresh now: the server's cache is already cleared.
  const { refetch } = api
  useEffect(() => {
    window.addEventListener('bx:refreshed', refetch)
    return () => window.removeEventListener('bx:refreshed', refetch)
  }, [refetch])
  const vault = useApi('/api/vault/status')
  const [on, setOn] = useState(0)
  // Novice: the groups opened from their name or their tile.
  const [opened, setOpened] = useState({})
  const { data, error, loading } = api
  const tenant = vault.data?.tenants?.find((t) => t.id === vault.data?.active)?.label || vault.data?.active || ''
  const customer = data?.customer || tenant
  const refused = isNoPermission(error)
  const m = data ? buildModel(data) : null
  const list = m ? findings(m) : []
  // Only an https address with nothing after the host, as Network's Portal links.
  const portal = /^https:\/\/[^/?#]+$/.test(data?.portal || '') ? data.portal : null
  const pick = (i) => {
    setOn(i)
    setOpened((was) => ({ ...was, [i]: true }))
    // After the group has opened, so the page is long enough to bring it to the top.
    requestAnimationFrame(() => document.getElementById(`vis-cat-${i}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }
  return (
    <div className="ov-look vis-page">
      <div className="vis-bar">
        <PageTitle>Coverage gaps</PageTitle>
        <span className="vis-who">
          {customer ? <strong>{customer}</strong> : null}
          {customer && data?.reportDate ? ' · ' : ''}
          {data?.reportDate ? `Report ${reportDay(data.reportDate)}` : ''}
        </span>
        <span className="vis-sp" />
        <UpdatedPill api={api} tip="When this assessment was last read from Infoblox. Refresh now, in the top bar, reads it again." />
        <a className="vis-btn" href={JSON_URL} download title="The file the Glean Visibility Assessment agent builds its report from, charts included">{Icon.dl}<span>Glean report file</span></a>
        <a className="vis-btn" href={CSV_URL} download title="The same counts as a spreadsheet; the Glean agent reads this too">{Icon.dl}<span>Counts (CSV)</span></a>
      </div>

      <AboutPage page="Coverage gaps" />
      <ReportFacts reads="19 counts of assets, subnets and DNS records" account={account} at={api.at ? formatWhen(api.at) : null}
        took={data ? api.took : null} since={loading ? api.started : null} limit="It can take up to 25 seconds." />
      {error ? (
        <div role="alert" className="vis-err">
          {data
            ? <><strong>Couldn't refresh.</strong> {`The numbers below are from ${api.at ? formatTime(api.at) : 'the last read'} and were not updated. ${error.message}`}</>
            : <><strong>Could not read the assessment.</strong> {refused ? noPermissionText(error) : error.message}</>}
          {refused
            ? <button type="button" className="vis-btn" onClick={() => onOpenSettings('connections')}>Open Settings</button>
            : !data ? <button type="button" className="vis-btn" onClick={() => api.refetch()} disabled={loading}>Try again</button> : null}
        </div>
      ) : null}

      {!data && loading ? <Loading /> : null}

      {m ? (
        <div className={loading ? 'vis-stale' : ''} aria-busy={loading || undefined}>
          <p className="text-muted [&_strong]:text-txt [&_strong]:font-medium" data-visibility-assets="">
            {m.assets.map((asset, i) => <span key={asset.key}>{i ? ' · ' : ''}{asset.label}: <strong>{asset.count == null ? 'Not read' : fmt(asset.count)}</strong></span>)}
          </p>
          <div className="vis-list">
            <EvidenceList
              stateKey="visibility"
              label="Findings"
              summary={findingsLine(list)}
              rows={findingRows(list)}
              alwaysFind={advanced}
              findLabel="Find a check"
              groupLabel="All groups"
              hold
              goneText="No longer in this list. Pick another check."
              renderDetail={(row) => <FindingDetail key={row.id} r={row.finding} data={data} portal={portal} />}
            />
          </div>
          <Tiles m={m} on={on} onPick={pick} />
          <div className={advanced ? '' : 'rp-folds'}>
          {CATS.map((cat, i) => {
            const at = { m, data, portal }
            const panels = {
              dnsRisk: <Panel key="dnsRisk" panelId="vis-dns-risk" group="dnsRisk" {...at} />,
              noncompliant: <Panel key="noncompliant" panelId="vis-noncompliant" group="noncompliant" {...at} />,
              zombie: <Panel key="zombie" panelId="vis-zombie" group="zombie" {...at} />,
              cmdb: <Panel key="cmdb" panelId="vis-cmdb" group="cmdb" {...at} />,
              subnets: <Panel key="subnets" panelId="vis-subnets" group="subnets" {...at} />,
              dnsMissing: <Panel key="dnsMissing" panelId="vis-dns-missing" group="dnsMissing" {...at} />,
            }
            const secs = SECS.filter((s) => s.cat === cat)
            const s = m.sum(secs.flatMap((x) => x.rows))
            if (!advanced) return (
              <div key={cat} className="vis-cat">
                <ReportSection name={cat} fold note={s.unread ? `${s.unread} not read` : null} headId={`vis-cat-${i}`}
                  opened={!!opened[i]} onOpen={(open) => setOpened((was) => ({ ...was, [i]: open }))}>
                  <div className="vis-grid2">{secs.map((sec) => panels[sec.key])}</div>
                </ReportSection>
              </div>
            )
            return (
              <div key={cat} className="vis-cat">
                <div className="vis-catrow" id={`vis-cat-${i}`}>
                  <h2>{cat}</h2>
                  <span>{s.total == null ? 'Not read' : `${fmt(s.total)} items found`}{s.unread && s.total != null ? `, ${s.unread} not read` : ''}</span>
                </div>
                <div className="vis-grid2">
                  {secs.map((sec) => panels[sec.key])}
                </div>
              </div>
            )
          })}
          {!advanced && <p className="rp-more">To see every group at once, <button type="button" className="rp-link" onClick={() => setView('advanced')}>switch to Advanced</button>.</p>}
          </div>
        </div>
      ) : null}
    </div>
  )
}
