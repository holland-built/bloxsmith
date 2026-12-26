import ScrollBox from '../../components/ScrollBox.jsx'
import FigureMissed from './FigureMissed.jsx'

// One number on the Value page: the figure, what it is, and any note under it.
// A number that could not be read arrives here as a word. `onRetry` is given
// when this one failed among numbers that were read, so it says so itself.
export default function ValueStat({ s, onRetry }) {
  // "Not available" stands alone, as it does on the printed report.
  const alone = s.state === 'unavailable'
  return (
    <div className="vl-stat" data-stat={s.key} data-state={s.state}>
      <dt>{s.label}</dt>
      <dd className={s.state === 'ok' ? 'vl-num' : 'vl-num vl-word'}>{s.text}</dd>
      {s.share != null && <dd className="vl-meter" aria-hidden="true"><i style={{ width: `${s.share * 100}%` }} /></dd>}
      {!alone && s.line && <dd className="vl-note">{s.line}</dd>}
      {!alone && s.note && <dd className="vl-note">{s.note}</dd>}
      {onRetry && <FigureMissed onRetry={onRetry} />}
      {s.hosts?.length > 0 && (
        <dd>
          <details>
            <summary>Each server ({s.hosts.length})</summary>
            <ScrollBox label="Scrollable list of servers" className="max-h-[320px]"><ul>{s.hosts.map((h) => <li key={h.name}>{h.name}: {h.text}</li>)}</ul></ScrollBox>
          </details>
        </dd>
      )}
    </div>
  )
}
