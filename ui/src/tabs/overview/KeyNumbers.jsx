import Chart from '../../components/Chart.jsx'
import { Card } from '../../components/ui.jsx'
import Tip from '../../components/Tip.jsx'
import { mergeVia } from '../../lib/via.js'
import { keyNumbers } from './model.js'

const SEV_WORD = { crit: 'Critical', warn: 'Warning', note: 'Note', ok: 'Healthy', none: 'Not checked' }

// A shape as well as a colour, so a state still reads without colour vision.
export function Mark({ sev }) {
  const shape = {
    crit: <path d="M8 1.5 15 14H1z" fill="currentColor" />,
    warn: <path d="M8 2.5 14 13.5H2z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />,
    ok: <path d="m3 8.5 3.2 3.2L13 4.8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />,
    note: <circle cx="8" cy="8" r="3" fill="currentColor" />,
    none: <path d="M3.5 8h9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />,
  }
  return <svg className={`br-mark ${sev}`} viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">{shape[sev] ?? shape.none}</svg>
}

// Five readings the briefing already has, as a panel that moves, resizes and
// hides like the others. Each number opens its page.
export default function KeyNumbers({ panelId, board, services, dns, threats }) {
  return (
    <Card panelId={panelId} via={mergeVia([board.via, dns.via, threats.via])} span={6} title="Five key numbers">
      <div className="ov-look ov-keys-box" data-tip-align="start" data-tip-narrow="">
        <section aria-label="Key numbers" className="ov-keys">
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
      </div>
    </Card>
  )
}
