import { Card, Skeleton } from '../../components/ui.jsx'
import DayChart from './DayChart.jsx'
import ValueStat from './ValueStat.jsx'
import { BLOCKED_COUNTS, figureMissed } from './valueModel.js'
import PanelMissed from './PanelMissed.jsx'
import FigureMissed from './FigureMissed.jsx'

const CHART_MISSING = {
  loading: 'Loading daily data…',
  // Why, and Try again, are said in the panel's own note above when every
  // figure failed, or beside the chart when only it did.
  error: 'Daily figures: Not checked',
  empty: 'Infoblox has no daily figures for this period.',
}

// The page's headline: lookups blocked, the 30 days behind it, and the two
// security numbers that go with it. Each stands on its own if another fails.
export default function ValueSecurity({ panelId, m, loading, onRetry }) {
  const stats = [m.blocked, m.zero_day, m.sus_to_mal, m.daily]
  // A figure that failed among ones that were read says so beside itself.
  const retry = (s) => (figureMissed(stats, s) ? onRetry : null)
  return (
    <Card panelId={panelId} span={6} title="Security results, last 30 days">
      {loading ? <Skeleton h={220} /> : (
        <div className="vl-panel">
          <PanelMissed stats={stats} what="security results" onRetry={onRetry} />
          <section className="vl-hero">
            <div data-stat="blocked" data-state={m.blocked.state}>
              <p className={m.blocked.state === 'ok' ? 'vl-huge' : 'vl-huge vl-word'}>{m.blocked.text}</p>
              <p className="vl-hero-label">{m.blocked.label}</p>
              <p className="vl-note">{BLOCKED_COUNTS}</p>
              {m.blocked.note && <p className="vl-note">{m.blocked.note}</p>}
              {retry(m.blocked) && <FigureMissed as="div" onRetry={onRetry} />}
            </div>
            <div>
              {m.daily.state === 'ok'
                ? <DayChart daily={m.daily} />
                : <><p className="vl-chart-note" data-state={m.daily.state}>{CHART_MISSING[m.daily.state]}</p>
                  {retry(m.daily) && <FigureMissed as="div" onRetry={onRetry} />}</>}
            </div>
          </section>
          <dl className="vl-strip">
            <ValueStat s={m.zero_day} onRetry={retry(m.zero_day)} />
            <ValueStat s={m.sus_to_mal} onRetry={retry(m.sus_to_mal)} />
          </dl>
        </div>
      )}
    </Card>
  )
}
