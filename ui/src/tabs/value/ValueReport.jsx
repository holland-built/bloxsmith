// The Monthly report. It stays hidden on screen and is what the browser prints
// from the Value page (Value.css), so it needs no window or route of its own.
import DayChart from './DayChart.jsx'
import { assetLine, workLine } from '../../lib/valueWork.js'
import { answerSentence, BLOCKED_COUNTS, isShown } from './valueModel.js'

const fmt = (n) => Math.round(n).toLocaleString('en-US')

function Row({ s }) {
  return (
    <tr data-stat={s.key} data-state={s.state}>
      <th scope="row">{s.label}{s.note && s.state !== 'unavailable' && <small>{s.note}</small>}
        {s.hosts?.length > 0 && <small data-report-servers="">{s.hosts.map((h) => `${h.name} ${h.text}`).join(' · ')}</small>}
        {s.lines?.map((l) => <small key={l}>{l}</small>)}</th>
      <td className={s.state === 'ok' ? '' : 'vl-word'}>{s.text}</td>
    </tr>
  )
}

export default function ValueReport({ m, notes = [], readAt = null }) {
  const platform = [m.queries, m.cache_hit, m.uptime, m.dhcp_assigned].filter(isShown)
  const today = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
  return (
    <article className="vl-report" data-value-report="">
      <header>
        <div>
          <h2>Monthly value report</h2>
          {m.account && <p className="vl-account" data-report-account="">{m.account}</p>}
          <p>{m.range ?? 'Last 30 days'}</p>
        </div>
        <p>Prepared {today}{readAt && <span data-report-read=""> · Read {readAt}</span>}</p>
      </header>
      {notes.map((n) => <p key={n} className="vl-note" data-report-missing="">{n}</p>)}
      <p className="vl-answer">{answerSentence(m)}</p>
      <div className="vl-report-top">
        <div>
          <p className={m.blocked.state === 'ok' ? 'vl-big' : 'vl-big vl-word'}>{m.blocked.text}</p>
          <p className="vl-hero-label">{m.blocked.label}</p>
          <p className="vl-note">{BLOCKED_COUNTS}</p>
          {m.blocked.note && <p className="vl-note">{m.blocked.note}</p>}
        </div>
        {m.daily.state === 'ok' ? (
          <div>
            <DayChart daily={m.daily} still />
            <p className="vl-note">Blocked per day. Peak: {m.daily.peak.label}, {fmt(m.daily.peak.value)}. The latest day may be incomplete.</p>
            {m.daily.gapNote && <p className="vl-note" data-report-gaps="">{m.daily.gapNote}</p>}
          </div>
        ) : <p className="vl-note">Daily figures are not available.</p>}
      </div>
      <div className="vl-report-cols">
        <section>
          <h3>Security</h3>
          <table><tbody><Row s={m.zero_day} /><Row s={m.sus_to_mal} /><Row s={m.roaming} /></tbody></table>
        </section>
        <section>
          <h3>DNS and DHCP</h3>
          <table><tbody>{platform.map((s) => <Row key={s.key} s={s} />)}</tbody></table>
        </section>
      </div>
      <section>
        <h3>Bloxsmith activity</h3>
        <table><tbody><Row s={{ ...m.work, lines: [...(m.workCount?.bySource ?? []).map(workLine), ...(m.workCount?.byAssetAction ?? []).map(assetLine)] }} /></tbody></table>
      </section>
      <footer>Source: Infoblox and Bloxsmith records. Figures that could not be read are marked and are not counted as zero.</footer>
    </article>
  )
}
