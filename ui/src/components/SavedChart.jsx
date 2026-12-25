import { useState } from 'react'
import { SHARE_PICKER, useApi } from '../lib/api.js'
import { Card, Empty, FeedUnavailable } from './ui.jsx'
import { ChartLoading } from './Chart.jsx'
import ChartView from './ChartView.jsx'
import { chartLink, chartTypeFor, chartUrl } from '../lib/chartBuilder.js'
import { useGroups } from '../lib/groups.js'
import { removeChart } from '../lib/savedCharts.js'

function AboutControls({ chart, onRemoved }) {
  const [state, setState] = useState({ busy: false, error: null })
  const remove = async () => {
    setState({ busy: true, error: null })
    try {
      await removeChart(chart.id)
      onRemoved(chart.id)
    } catch (e) {
      setState({ busy: false, error: e.message })
    }
  }
  const { reports } = useGroups()
  const label = chart.replaces ? 'Restore original' : 'Remove from this page'
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {reports && <a href={chartLink({ ...chart.picks, show: chart.show, colour: chart.colour }, { saved: chart.id })} className="text-note text-link underline">Open in Build a chart</a>}
      <button
        type="button"
        onClick={remove}
        disabled={state.busy}
        className="rounded-control text-note text-crit underline underline-offset-2 hover:no-underline disabled:opacity-60"
      >
        {state.busy ? 'Working…' : label}
      </button>
      {state.error && <span role="alert" className="text-note text-crit">{state.error}</span>}
    </div>
  )
}

export default function SavedChart({ panelId, chart, onRemoved }) {
  const options = useApi('/api/chart/options', SHARE_PICKER)
  const result = useApi(chartUrl(chart.picks))
  const status = result.data?.status
  // The title is a template literal so panelNames.test.js can see it is
  // always text; the server refuses a saved chart with no title.
  return (
    <Card
      panelId={panelId}
      helpKey="saved-chart"
      title={`${chart.title}`}
      span={3}
      aboutExtra={<AboutControls chart={chart} onRemoved={onRemoved} />}
    >
      {options.loading || result.loading ? (
        <ChartLoading type={chartTypeFor({ ...chart.picks, show: chart.show })} />
      ) : status === 'invalid' ? (
        // The catalog changed under it: these picks are no longer offered.
        <FeedUnavailable label="Build a chart no longer offers these choices" reason={result.data?.reason} />
      ) : (options.error && !options.data) || !options.data?.combos || (result.error && !result.data) || status === 'error' ? (
        <FeedUnavailable label="This chart could not be drawn" reason={result.data?.reason} />
      ) : status === 'empty' ? (
        <Empty>Infoblox has no activity to count for this chart.</Empty>
      ) : (
        <ChartView label={chart.title} opts={options.data} picks={{ ...chart.picks, show: chart.show, colour: chart.colour }} rows={result.data?.rows ?? []} />
      )}
    </Card>
  )
}
