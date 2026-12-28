import HistoryItem from '../../components/HistoryItem.jsx'
import { useApi } from '../../lib/api.js'
import { changeWords, isAutomatic, resultWord, whoName } from '../../lib/auditWords.js'
import { isFailure, recentLines, ROW_CAP, shortActor } from '../../lib/changes.js'
import { formatTime, formatDay } from '../../lib/dates.js'

export default function Recent() {
  const audit = useApi('/api/csp-audit', { firstRows: true, poll: 60000 })
  const lines = recentLines(audit.data?.rows)
  return <section className="ov-recent">
    <h2>Latest changes <a href="#history">All history</a></h2>
    {audit.error || audit.data?.status === 'error' || audit.data?.permission_denied ? <p>Couldn’t read changes</p> :
      !lines.length ? <p>{audit.loading ? 'Checking…' : audit.data?.truncated ? `No changes in the latest ${ROW_CAP.toLocaleString()} events` : 'No recent changes'}</p> :
        <div className="ov-lines">{lines.map(({ row: r, auto }, i) => auto ?
          <div className="ov-change" data-automatic="" key="auto">
            <small title={formatDay(auto.newestTs)}>{formatTime(auto.newestTs)}</small>
            <span>{auto.who} changed {auto.what}{' '}<small>{auto.count.toLocaleString()} {auto.count === 1 ? 'change' : 'changes'} since {formatTime(auto.sinceTs)}</small></span>
            <span>Automatic</span>
            <span className={auto.failed ? 'text-crit' : 'text-muted'}>{auto.failed ? auto.failed.toLocaleString() + ' failed' : auto.unknown ? 'Unknown' : 'Worked'}</span>
          </div> :
          <div className="ov-change" key={r.id || i}>
            <small title={formatDay(r.ts)}>{formatTime(r.ts)}</small>
            <span>{changeWords(r)}<HistoryItem row={r} /></span>
            {r.user && !isAutomatic(r) ? <a href={'#history?who=' + encodeURIComponent(r.user)} title={r.user}>{shortActor(whoName(r))}</a> : <span>{whoName(r) || '—'}</span>}
            <span className={isFailure(r) ? 'text-crit' : 'text-muted'}>{resultWord(r.result) || 'Unknown'}</span>
          </div>)}</div>}
  </section>
}

