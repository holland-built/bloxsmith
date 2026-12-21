// "Bloxsmith activity, last 30 days": jobs Bloxsmith finished on this tenant,
// the objects they made, and a time-saved estimate. The count comes from the
// page's model, so it is the same one the printed report shows.
import { Card, FetchError, Skeleton } from '../../components/ui.jsx'
import { assetLine, savedSum, workLine } from '../../lib/valueWork.js'
import { countOf } from '../../lib/plainWords.js'
import ValueStat from './ValueStat.jsx'


export default function ValueWork({ panelId, runs: api, w: counted, loading }) {
  const noPeriod = !!counted?.noPeriod
  const w = noPeriod ? null : counted
  const most = w && Math.max(w.jobs, w.objects, w.assets, 1)
  const stats = w && [
    { key: 'jobs', label: 'Jobs completed', state: 'ok', text: w.jobs.toLocaleString(), share: w.jobs / most },
    { key: 'objects', label: 'Objects created in Infoblox', state: 'ok', text: w.objects.toLocaleString(), share: w.objects / most },
    ...(w.assets > 0 ? [{ key: 'assets', label: 'Device updates confirmed', state: 'ok', text: w.assets.toLocaleString(), share: w.assets / most }] : []),
    { key: 'hours', label: 'Estimated time saved', state: 'ok', text: countOf(w.hours, 'hour', 'hours'), note: `${savedSum(w.jobs)}, if done by hand in the Infoblox Portal.` },
  ]
  return (
    <Card panelId={panelId} title="Bloxsmith activity, last 30 days" span={3}>
      <div className="vl-panel" data-value-work="">
        <FetchError error={api.error} what="Bloxsmith jobs" />
        {loading && !api.error ? <Skeleton h={100} /> : null}
        {!loading && noPeriod ? (
          <dl className="vl-strip"><ValueStat s={{ key: 'jobs', label: 'Jobs completed', state: 'unavailable', text: 'Not available' }} /></dl>
        ) : null}
        {/* The same "Not checked" figure as every other Value number; the
            error line above already says why (GUI audit R3-A3, R2-A12). */}
        {!loading && !counted ? (
          <dl className="vl-strip" data-value-work-state="not-checked"><ValueStat s={{ key: 'jobs', label: 'Jobs completed', state: 'error', text: 'Not checked' }} /></dl>
        ) : null}
        {!loading && w ? (
          <>
            {w.jobs > 0 ? <dl className="vl-strip">{stats.map((s) => <ValueStat key={s.key} s={s} />)}</dl> : null}
            {w.bySource.length > 0 || w.byAssetAction.length > 0 ? (
              <ul aria-label="Jobs by page" className="vl-list">
                {w.bySource.map((row, i) => <li key={i}>{workLine(row)}</li>)}
                {w.byAssetAction.map((row) => <li key={row[0]}>{assetLine(row)}</li>)}
              </ul>
            ) : <p className="vl-note">No Bloxsmith jobs are recorded for this account in this period.</p>}
            {w.assetNote ? <p className="vl-note">{w.assetNote}</p> : null}
            {w.older > 0 ? (
              <p className="vl-note">Excludes {countOf(w.older, 'older job', 'older jobs')} with no account on record.</p>
            ) : null}
            {w.other > 0 ? (
              <p className="vl-note">Excludes {countOf(w.other, 'job', 'jobs')} completed on another account.</p>
            ) : null}
          </>
        ) : null}
      </div>
    </Card>
  )
}
