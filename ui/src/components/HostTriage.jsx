import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Card, FOCUS_RING, Skeleton } from './ui.jsx'
import Tip from './Tip.jsx'
import HostConfigViewer from './HostConfigViewer.jsx'
import { dialogKeyDown } from '../lib/focusTrap.js'
import { mergeHostTriage, troubleshootHost } from '../lib/hostTriage.js'
import { mergeVia } from '../lib/via.js'
import { formatTime } from '../lib/dates.js'
import './HostTriage.css'

const FILTERS = [
  ['All', () => true],
  ['Not online', (h) => h.reasons.includes('Not online')],
  ['Service not running', (h) => h.reasons.some((r) => r.startsWith('A service on it is not running:'))],
  ['Degraded', (h) => h.reasons.includes('Degraded')],
  ['Busy', (h) => h.reasons.some((r) => /^(CPU|Memory) /.test(r))],
  ['Not reported', (h) => h.reasons.some((r) => r.includes('not reported'))],
]
const isLoading = (feed) => feed?.loading && !feed.data
const number = (n) => n.toLocaleString()
const buttonClass = `ht-button ${FOCUS_RING}`
const linkClass = `ht-link ${FOCUS_RING}`

function Mark({ kind = 'warn' }) {
  return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    {kind === 'down' ? <><circle cx="8" cy="8" r="6" /><path d="m5.5 5.5 5 5m0-5-5 5" /></>
      : kind === 'load' ? <path d="M2 12a6 6 0 1 1 12 0M8 12l3-4" />
        : kind === 'unknown' ? <><circle cx="8" cy="8" r="6" /><path d="M6 6.2A2 2 0 0 1 9.8 7c0 1.2-1.8 1.4-1.8 2.6M8 11.6v.1" /></>
          : kind === 'ok' ? <><circle cx="8" cy="8" r="6" /><path d="m5.3 8.3 2 2 3.5-4" /></>
            : <><path d="M8 2 14.5 13.5h-13Z" /><path d="M8 6.5V10M8 12v.1" /></>}
  </svg>
}

function Reason({ text }) {
  const down = text === 'Not online'
  const kind = down ? 'down' : /^(CPU|Memory) /.test(text) ? 'load' : text.includes('not reported') ? 'unknown' : 'warn'
  return <span className={`ht-reason ${down ? 'ht-down' : 'ht-warn'}`}><Mark kind={kind} /><span>{text}</span></span>
}

function Troubleshoot({ host, feeds, onClose }) {
  const id = useId()
  const panel = useRef(null)
  const settingsButton = useRef(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const model = troubleshootHost(host, feeds)
  useEffect(() => {
    const opener = document.activeElement
    panel.current?.focus()
    return () => { if (opener instanceof HTMLElement && opener.isConnected) opener.focus() }
  }, [])
  return createPortal(<>
    <div className="ht-scrim" hidden={settingsOpen} onClick={onClose} onKeyDown={(e) => dialogKeyDown(e, panel.current, onClose)}>
      <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={id} className="ht-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="ht-dialog-head">
          <div><h2 id={id}>Troubleshoot {host.name}</h2><div className="ht-host-state">{host.reasons.map((r) => <Reason key={r} text={r} />)}<span className="text-muted">{host.ip || 'IP not reported'}</span></div></div>
          <button type="button" className={buttonClass} onClick={onClose}>Close</button>
        </div>
        <section aria-label="About"><h3>About</h3>
          {isLoading(feeds.triage) ? <p>Checking host...</p> : model.about.state === 'error' ? <p className="text-muted">Not checked. Could not read this host's details.</p> :
            <dl className="ht-kv"><dt>Location</dt><dd>{model.about.location}</dd><dt>Version</dt><dd>{model.about.version}</dd><dt>NAT IP</dt><dd>{model.about.nat_ip}</dd></dl>}
        </section>
        <section aria-label="Services on this host"><h3>Services on this host</h3>
          {isLoading(feeds.services) ? <p>Checking services...</p> : <>
            <ul>{model.services.rows.map((s, i) => <li key={`${s.name}-${i}`}><Reason text={`${s.name}: ${s.state === 'unknown' ? 'status not reported' : 'not running'}`} /></li>)}</ul>
            <p className="text-muted">{model.services.state === 'error' ? 'Not checked. Could not read services for this host.' : model.services.text}</p>
          </>}
        </section>
        <section aria-label="Load"><h3>Load</h3>
          {isLoading(feeds.metrics) ? <p>Checking load...</p> : model.load.state === 'error' && !isLoading(feeds.dns) ? <p className="text-muted">Not checked. Could not read load for this host: no recent report.</p> :
            <dl className="ht-kv"><dt>CPU</dt><dd>{model.load.cpu.text}</dd><dt>Memory</dt><dd>{model.load.memory.text}</dd><dt>DNS answer time</dt><dd>{isLoading(feeds.dns) ? 'Checking...' : model.load.answer_time.text}</dd><dt>DNS timeouts</dt><dd>{isLoading(feeds.dns) ? 'Checking...' : model.load.timeouts.text}</dd></dl>}
        </section>
        <section aria-label="Settings"><h3>Settings</h3><p className="text-muted">DNS and DHCP settings, passwords hidden.</p>
          {model.settings ? <button ref={settingsButton} type="button" className={linkClass} onClick={() => setSettingsOpen(true)}>View settings for this host</button> : <p className="text-muted">Not checked. This host has no settings ID.</p>}
        </section>
        <p className="ht-footer text-muted">This panel only reads. Nothing here changes the host.</p>
      </div>
    </div>
    {settingsOpen && <HostConfigViewer host={model.settings.host} onClose={() => { setSettingsOpen(false); requestAnimationFrame(() => settingsButton.current?.focus()) }} />}
  </>, document.body)
}

export default function HostTriage({ panelId, triage, services, metrics, dns }) {
  const [filter, setFilter] = useState('All')
  const [selected, setSelected] = useState(null)
  const feeds = { triage, services, metrics, dns }
  const model = mergeHostTriage(feeds)
  const updated = useMemo(() => triage.data ? formatTime(new Date()) : null, [triage.data])
  const waiting = [triage, services, metrics].some(isLoading)
  const attention = model.rows.filter((h) => h.reasons.length)
  const filters = attention.some((h) => h.reasons.includes('Waiting to be set up'))
    ? [...FILTERS, ['Waiting to be set up', (h) => h.reasons.includes('Waiting to be set up')]] : FILTERS
  const match = filters.find(([label]) => label === filter)?.[1] ?? FILTERS[0][1]
  const rows = attention.filter(match)
  const total = model.total ?? model.rows.length
  const partial = model.truncated || model.total == null
  const notices = model.notices
  const currentHost = model.rows.find((h) => h.id === selected?.id) ?? selected
  return <Card panelId={panelId} span={4} title="Hosts to look at first" className="host-triage" via={mergeVia([triage.via, services.via, metrics.via])}>
    <div className="ht-body" data-host-triage="">
      {waiting ? <div role="status"><p className="font-semibold">Checking hosts...</p>{[1, 2, 3, 4, 5].map((n) => <div className="ht-skeleton" key={n}><Skeleton h={36} /></div>)}</div>
        : model.status === 'error' ? <div role="alert" className="ht-error"><span className="ht-down"><Mark kind="down" /></span><div><strong>Hosts feed unavailable</strong><p className="text-muted">{triage.error || model.reason} This is not the same as no problems. Try again in a minute.</p></div></div>
          : <>
            <div className="ht-summary"><span className="font-semibold">{number(attention.length)} of {number(partial ? model.rows.length : total)} {partial ? 'checked ' : ''}hosts need a look{' '}
              <Tip as="button" type="button" aria-label="How hosts are ranked" className={`ht-tip-button ${FOCUS_RING}`} tip={<><b>How the list is ordered</b><br />Not online or waiting to be set up first, then a service not running, then degraded, then busy, then not reported. Ties go by host name.<br /><br /><b>Busy</b> means CPU at or above {model.thresholds.cpu}% or memory at or above {model.thresholds.memory}%.</>}>i</Tip>
            </span><span className="text-muted">Updated {updated}</span></div>
            {model.truncated && <p className="ht-truncated"><Mark kind="unknown" /><span>Showing the first {number(model.rows.length)} of {model.total == null ? 'an unknown number of' : number(model.total)} hosts; others not checked.</span></p>}
            {notices.map((notice) => <p key={notice} className="ht-truncated"><Mark kind="unknown" /><span>{notice}</span></p>)}
            {attention.length === 0 ? <div className="ht-empty"><span className={partial || notices.length ? 'ht-warn' : 'text-ok'}><Mark kind={partial || notices.length ? 'unknown' : 'ok'} /></span><div><strong>{partial || notices.length ? 'None found in the readings checked.' : 'No hosts need attention.'}</strong><p className="text-muted">{partial || notices.length ? 'Some readings were not checked, so this is not a clean bill of health.' : 'No problems found in the readings available.'}</p></div></div> : <>
              <div className="ht-filters" role="group" aria-label="Filter hosts by reason">{filters.map(([label, matches]) => <button key={label} type="button" className={buttonClass} aria-pressed={filter === label} onClick={() => setFilter(label)}>{label}<span className="text-muted"> {number(attention.filter(matches).length)}</span></button>)}</div>
              {model.location_notes.map((note) => { const split = note.indexOf('. Check'); return <div className="ht-note" role="note" key={note}><span className="ht-warn"><Mark /></span><span><strong>{note.slice(0, split + 1)}</strong>{note.slice(split + 1)}</span></div> })}
              {rows.length ? <table className="ht-table"><thead><tr><th scope="col">#</th><th scope="col">Host</th><th scope="col">Why</th><th scope="col">Location</th><th scope="col">Version</th><th scope="col"><span className="sr-only">Action</span></th></tr></thead><tbody>{rows.map((h) => <tr key={h.id || h.name}>
                <td className="ht-rank">{attention.indexOf(h) + 1}</td><td className="ht-name">{h.name}</td><td className="ht-reasons">{h.reasons.map((r) => <Reason key={r} text={r} />)}</td><td className="ht-location text-muted">{h.location}</td><td className="ht-version text-muted">{h.version}</td><td className="ht-action"><button type="button" className={linkClass} aria-label={`Troubleshoot ${h.name}`} onClick={() => setSelected(h)}>Troubleshoot</button></td>
              </tr>)}</tbody></table> : <p className="ht-empty">No hosts match this filter.</p>}
            </>}
          </>}
    </div>
    {selected && <Troubleshoot host={currentHost} feeds={feeds} onClose={() => setSelected(null)} />}
  </Card>
}
