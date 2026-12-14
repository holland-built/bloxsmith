import AboutPage from '../components/AboutPage.jsx'
// Value: what Infoblox and Bloxsmith gave this customer in the last 30 days,
// on one screen for a manager, with a one-page report to print. It only reads.
import { useEffect, useMemo, useState } from 'react'
import { useApi } from '../lib/api.js'
import { mergeVia } from '../lib/via.js'
import { CardGrid } from '../components/ui.jsx'
import ValueSecurity from './value/ValueSecurity.jsx'
import ValuePlatform from './value/ValuePlatform.jsx'
import ValueWork from './value/ValueWork.jsx'
import ValueReport from './value/ValueReport.jsx'
import { buildModel, notRead, nothingToPrint, readingsFrom, figureFeeds } from './value/valueModel.js'
import './Overview.css'
import './value/Value.css'
import { PageTitle } from '../components/kit.jsx'
import { ReportFacts } from '../components/Report.jsx'
import { useReportAccount, useTook } from '../lib/reportRun.js'
import { formatWhen } from '../lib/dates.js'
import UpdatedPill from './UpdatedPill.jsx'
import { readAssetHistory } from '../lib/valueWork.js'

function useAssetHistory() {
  const audit = useApi('/api/audit/log')
  const [read, setRead] = useState(null)
  useEffect(() => {
    if (!audit.data) return
    const ctrl = new AbortController()
    readAssetHistory(audit.data, async (before) => {
      const res = await fetch(`/api/audit/log?before=${before}`, { cache: 'no-store', signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(12000)]) })
      if (!res.ok) throw new Error('Device change history could not be read.')
      return res.json()
    }).then((data) => { if (!ctrl.signal.aborted) setRead({ source: audit.data, data }) })
    return () => ctrl.abort()
  }, [audit.data])
  const ready = !!read && read.source === audit.data
  return { ...audit, data: ready ? read.data : audit.data, loading: audit.loading || (!!audit.data?.truncated && !ready) }
}

export default function Value({ healthReport }) {
  const account = useReportAccount(healthReport)
  return <MonthlyResults key={account.number} account={account} />
}

function MonthlyResults({ account }) {
  // Thirty-day totals move slowly; once every five minutes is plenty.
  const security = useApi('/api/csp/value-security', { poll: 300000 })
  const platform = useApi('/api/csp/value-platform', { poll: 300000 })
  const daily = useApi('/api/csp/value-daily', { poll: 300000 })
  const runs = useApi('/api/desk/runs')
  const audit = useAssetHistory()
  const vault = useApi('/api/vault/status')
  const m = useMemo(() => buildModel({ security, platform, runs, daily, vault, audit }), [security, platform, runs, daily, vault, audit])
  const securityLoading = security.loading && !security.data
  const platformLoading = platform.loading && !platform.data
  const stillLoading = [security, platform, daily, runs, vault].some((f) => f.loading && !f.data) || audit.loading
  const { since, took } = useTook(stillLoading)
  const feeds = [security, platform, daily, runs, audit, vault]
  const at = readingsFrom(figureFeeds({ security, platform, daily, runs, audit }, m))
  const missing = stillLoading ? [] : notRead(m)
  const stale = feeds.some((f) => f.error && f.data)
  // Every figure failed: the report would be all "Not checked", so there is
  // nothing to print (screen audit A9).
  const empty = nothingToPrint(m)
  const notes = [
    ...(missing.length ? [`Could not read: ${missing.join(', ')}. These are left out, not counted as zero.`] : []),
    ...(stale ? ['The last check failed for some data, so some readings are from before.'] : []),
  ]
  return (
    <div className="vl-page">
      <header className="vl-head">
        <PageTitle>Monthly results</PageTitle>
        {/* display: contents keeps the pill in this row while .ov-look
            lends it Overview's pill colours. */}
        <span className="ov-look" style={{ display: 'contents' }}>
          <UpdatedPill api={security} tip="When the 30-day security totals last arrived. They refresh every five minutes." />
        </span>
      </header>
      <AboutPage page="Monthly results" />
      <ReportFacts reads="30 days of security, DNS and DHCP totals from Infoblox, and the jobs Bloxsmith recorded" account={account}
        at={at ? formatWhen(at) : null} took={took} since={stillLoading ? since : null} limit="Each try stops after 12 seconds." />
      <div className="rp-bar">
        {!stillLoading || m.range ? <p className="rp-chip vl-range">{m.range ?? 'Period not known'}</p> : null}
        <div className="rp-actions">
          <button type="button" className="vl-print" disabled={stillLoading || empty} onClick={() => window.print()}>Print report</button>
        </div>
      </div>
      {notes.length > 0 && <div role="status" className="vl-missed" data-report-missing="">{notes.map((n) => <p key={n}>{n}</p>)}</div>}
      <CardGrid layoutKey="value">
        {/* refetch, not the page-wide retry: a 200 reply with an error inside
            is not a failed fetch, so the page-wide retry would skip it. */}
        <ValueSecurity key="value-security" panelId="value-security" via={mergeVia([security.via, daily.via])} m={m} loading={securityLoading} onRetry={() => { security.refetch(); daily.refetch() }} />
        <ValuePlatform key="value-platform" panelId="value-platform" via={platform.via} m={m} loading={platformLoading} onRetry={platform.refetch} />
        <ValueWork key="value-work" panelId="value-work" runs={runs} w={m.workCount} loading={securityLoading || (runs.loading && !runs.data) || audit.loading} />
      </CardGrid>
      <ValueReport m={m} notes={notes} readAt={at ? formatWhen(at) : null} />
    </div>
  )
}
