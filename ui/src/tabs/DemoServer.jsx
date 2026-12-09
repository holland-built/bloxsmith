import ItemLink from '../components/ItemLink.jsx'
import { useEffect, useRef, useState } from 'react'
import { PageRail, PageTitle } from '../components/kit.jsx'
import { Card, CardGrid, COLORS, Empty, FeedUnavailable, FetchError, TabIntro } from '../components/ui.jsx'
import { useApi } from '../lib/api.js'
import { withChangeRef, withToken } from '../lib/authFetch.js'
import { useRefGate } from '../components/ChangeRefField.jsx'
import DemoSettingsForm from '../components/DemoSettingsForm.jsx'

// The Demo server page: build a NIOS-X VM on Proxmox with the next free IP,
// give it DNS, prove it answers, then tear down exactly what the run made.
// The server does the work (go/internal/demo); this page fills the settings,
// shows the plan first, and streams each step as it happens.

const btnCls = 'px-3.5 py-1.5 rounded-control text-copy font-medium disabled:opacity-40 disabled:cursor-not-allowed'
const primary = { background: COLORS.accent, color: COLORS.onAccent }
const greyed = { background: 'var(--color-field)', color: 'var(--color-dim)', boxShadow: 'inset 0 0 0 1px var(--color-border)', opacity: 1 }
const danger = { background: COLORS.crit, color: COLORS.onCrit }


// Why Tear down is off, or ''. A run with no recorded account stays removable.
function tearDownOff(run, tenant) {
  if (!tenant) return 'Cannot tell which account this is.'
  return run.tenant && run.tenant !== tenant ? 'Made on another account' : ''
}

// stream opens one server-sent-event run and hands each frame to onFrame.
// It resolves with the last frame (done or error).
function stream(url, onFrame) {
  return new Promise((resolve) => {
    const es = new EventSource(withToken(withChangeRef(url)))
    let last = null
    es.onmessage = (e) => {
      let j = null
      try { j = JSON.parse(e.data) } catch { return }
      last = j
      onFrame(j)
      if (j.done || j.error) { es.close(); resolve(j) }
    }
    es.onerror = () => {
      es.close()
      resolve(last?.done || last?.error ? last : { error: 'The server closed the connection. The run record below shows how far it got.' })
    }
  })
}

function Mark({ state }) {
  const map = { ok: ['Done', COLORS.ok], fail: ['Failed', COLORS.crit], start: ['Running', COLORS.link] }
  const [txt, col] = map[state] || ['Waiting', 'var(--color-muted, gray)']
  return <span className="text-note font-medium" style={{ color: col }}>{txt}</span>
}

export default function DemoServer() {
  const status = useApi('/api/demo/status')
  const refGate = useRefGate()
  const st = status.data
  // Settings fold away once they are saved and complete; "Change settings"
  // opens them again.
  const [editing, setEditing] = useState(false)

  const [busy, setBusy] = useState(false)
  const [plan, setPlan] = useState(null) // dry-run frame: checks, ready, code
  const [steps, setSteps] = useState({}) // step id -> state
  const [notes, setNotes] = useState([]) // {step, text, line}
  const [buildErr, setBuildErr] = useState(null)
  const [codeTab, setCodeTab] = useState('ip')

  const [removing, setRemoving] = useState(null) // {change, removes, phase}
  const logRef = useRef(null)

  useEffect(() => { logRef.current?.scrollTo?.(0, logRef.current.scrollHeight) }, [notes])

  function onEvent(ev) {
    if (!ev) return
    if (ev.state) setSteps((s) => ({ ...s, [ev.step]: ev.state }))
    if (ev.note || ev.line) setNotes((n) => [...n.slice(-400), { step: ev.step, text: ev.note, line: ev.line }])
    if (ev.code && ev.step) setCodeTab(ev.step === 'network' ? 'net' : ev.step)
  }

  async function preview() {
    setBusy(true); setPlan(null); setBuildErr(null)
    const end = await stream('/api/provision/demo/stream?dry=1', () => {})
    if (end.error) setBuildErr(end.error)
    else setPlan(end)
    setBusy(false)
  }

  async function build() {
    setBusy(true); setSteps({}); setNotes([]); setBuildErr(null)
    const end = await stream('/api/provision/demo/stream?dry=0', (j) => onEvent(j.event))
    if (end.error) setBuildErr(end.error)
    setPlan(null)
    status.refetch()
    setBusy(false)
  }

  async function removePreview(change) {
    setRemoving({ change, phase: 'checking' })
    const end = await stream(`/api/teardown/demo/stream?dry=1&change=${encodeURIComponent(change)}`, () => {})
    setRemoving(end.error ? { change, phase: 'error', error: end.error } : { change, phase: 'confirm', removes: end.removes || [] })
  }

  async function removeRun(change) {
    setRemoving({ change, phase: 'removing' })
    setNotes([]); setSteps({})
    const end = await stream(`/api/teardown/demo/stream?dry=0&change=${encodeURIComponent(change)}`, (j) => onEvent(j.event))
    setRemoving(end.error ? { change, phase: 'error', error: end.error } : null)
    status.refetch()
  }

  const code = plan?.code || {}
  const stepList = st?.steps || []
  const runs = st?.runs || []
  const problems = st?.problems || []

  return (
    <PageRail>
      <div className="w-full px-6 py-5">
        <PageTitle className="mb-1">Demo server</PageTitle>
        <TabIntro>Builds a NIOS-X server on Proxmox, gives it DNS, and proves it answers.</TabIntro>

        <CardGrid layoutKey="demo">
          <Card panelId="demo-settings" span={3} title="Settings" note="saved securely on this computer; the sign-up code is never shown again">
            {status.loading && !st ? <Empty>Loading…</Empty> : (status.error && !st) ? (
              // The saved settings could not be read. A blank form here would
              // look like nothing was saved, and saving it would overwrite them.
              <FeedUnavailable label="Settings unavailable" reason={status.error.message || undefined} />
            ) : (!editing && st?.settings?.hasJoinToken && problems.length === 0) ? (
              <div data-settings-folded="" className="flex flex-col gap-2 text-note">
                <FetchError error={status.error} stale={!!st} what="the demo server status" />
                <p className="text-txt">Saved and ready. Builds go to {st.settings.pveName || st.settings.pve || 'the Proxmox host'} on {st.settings.subnet || 'the demo network'}, with the saved sign-up code.</p>
                <button type="button" className="self-start text-note font-medium underline underline-offset-2" style={{ color: COLORS.link }}
                  onClick={() => setEditing(true)}>Change settings</button>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                <FetchError error={status.error} stale={!!st} what="the demo server status" />
                <DemoSettingsForm st={st} onSaved={status.refetch} onChange={() => setPlan(null)} />
              </div>
            )}
          </Card>

          <Card panelId="demo-build" via={status.via} span={3} title="Build" note="preview first; nothing is created until you press Build">
            <div className="flex flex-col gap-3">
              <div className="flex gap-2 flex-wrap">
                <button className={btnCls} disabled={busy || !st || problems.length > 0} onClick={preview}
                  // Greyed, not faded, like Preview on the other forms.
                  style={busy || !st || problems.length > 0 ? greyed : primary}>
                  {busy && !plan ? 'Checking…' : 'Preview'}
                </button>
                {plan?.ready && (
                  <button className={btnCls} style={primary} disabled={busy || refGate.blocked} onClick={build}>{busy ? 'Building…' : 'Build it'}</button>
                )}
              </div>
              {plan?.ready && refGate.box}
              {plan?.ready && refGate.blocked && <div className="text-note text-muted">Add a change reference to build.</div>}
              {!st && !status.loading && <div className="text-note text-muted">Preview waits until the settings load.</div>}
              {problems.length > 0 && <div className="text-note text-muted">Fill in the settings first.</div>}
              {plan && (
                <ul className="flex flex-col gap-1.5">
                  {plan.checks.map((c) => (
                    <li key={c.says} className="text-copy">
                      <span style={{ color: c.ok ? COLORS.ok : COLORS.crit }}>{c.ok ? 'Ready' : 'Not ready'}</span>
                      {' '}{c.says}
                      {!c.ok && c.fix && <div className="text-note text-muted pl-4">{c.fix}</div>}
                    </li>
                  ))}
                </ul>
              )}
              <ol className="flex flex-col gap-2 list-decimal pl-5">
                {stepList.map((s) => (
                  <li key={s.ID} className="text-copy">
                    <div className="flex items-baseline gap-2 flex-wrap"><span>{s.Says}</span><Mark state={steps[s.ID]} /></div>
                  </li>
                ))}
              </ol>
              {buildErr && <div className="text-copy" role="alert" style={{ color: COLORS.crit }}>{buildErr}</div>}
              {notes.length > 0 && (
                <div ref={logRef} className="font-mono text-note max-h-64 overflow-auto rounded-control p-2" style={{ background: 'var(--color-surface-2, rgba(127,127,127,.08))' }} aria-live="polite">
                  {notes.map((n, i) => (
                    <div key={i} className={n.text ? '' : 'text-muted'}>{n.text ? `${n.step}: ${n.text}` : n.line}</div>
                  ))}
                </div>
              )}
            </div>
          </Card>

          <Card panelId="demo-code" span={6} title="The Infoblox code" note="the steps it runs">
            {!plan ? <Empty>Press Preview to see the code each step runs.</Empty> : (
              <div className="flex flex-col gap-2">
                <div className="flex gap-1 flex-wrap" role="tablist">
                  {[['net', 'Network'], ['ip', 'Next free IP'], ['dns', 'DNS']].map(([k, label]) => (
                    <button key={k} role="tab" aria-selected={codeTab === k} onClick={() => setCodeTab(k)}
                      className="px-3 py-1.5 text-note font-medium border-b-2"
                      style={{ borderColor: codeTab === k ? COLORS.accent : 'transparent' }}>{label}</button>
                  ))}
                </div>
                {Object.entries(code[codeTab] || {}).map(([name, src]) => (
                  <div key={name}>
                    <div className="text-note text-muted mb-1">{name}</div>
                    <pre className="font-mono text-note overflow-x-auto p-3 rounded-control" style={{ background: 'var(--color-surface-2, rgba(127,127,127,.08))' }}>{src}</pre>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card panelId="demo-runs" span={6} title="Runs" note="each run is marked with its ID in Infoblox and on the server it built">
            {runs.length === 0 ? (status.error
              ? <FeedUnavailable label="Runs unavailable" reason={status.error.message || undefined} />
              : <Empty>No demo runs yet.</Empty>) : (
              /* `relative` keeps the table's screen-reader-only "Actions" label
                 inside this scroll box. Without it that label is placed
                 against the panel and pushed a 320px page 69px sideways. */
              <div className="relative overflow-x-auto">
                <table className="w-full text-copy">
                  <thead>
                    <tr className="text-left text-note text-muted">
                      <th className="py-1 pr-3 font-medium">Run</th><th className="py-1 pr-3 font-medium">State</th>
                      <th className="py-1 pr-3 font-medium">Address</th><th className="py-1 pr-3 font-medium">Zone</th>
                      <th className="py-1 pr-3 font-medium">Server</th><th className="py-1 font-medium"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {runs.map((r) => (
                      <tr key={r.change} className="align-top border-t" style={{ borderColor: 'var(--color-border, rgba(127,127,127,.2))' }}>
                        <td className="py-2 pr-3 font-mono text-note">{r.change}</td>
                        <td className="py-2 pr-3">{r.status}{r.error && <div className="text-note" style={{ color: COLORS.crit }}>{r.error}</div>}
                          {r.proof?.length > 0 && <div className="text-note text-muted">{r.proof.join(' · ')}</div>}</td>
                        <td className="py-2 pr-3 font-mono text-note"><ItemLink kind="address" value={r.ip} /></td>
                        <td className="py-2 pr-3 font-mono text-note"><ItemLink kind="zone" value={r.zone} /></td>
                        <td className="py-2 pr-3 text-note">{r.vmid ? `${r.vmid} ${r.vmName || ''}` : '—'}</td>
                        <td className="py-2">
                          {r.status !== 'removed' && removing?.change !== r.change && (
                            <>
                              <button className={btnCls} style={{ color: COLORS.crit }} disabled={busy || !!removing || !!tearDownOff(r, st.tenant)}
                                aria-describedby={tearDownOff(r, st.tenant) ? `off-${r.change}` : undefined} onClick={() => removePreview(r.change)}>Tear down</button>
                              {tearDownOff(r, st.tenant) && <div id={`off-${r.change}`} className="text-note text-muted">{tearDownOff(r, st.tenant)}</div>}
                            </>
                          )}
                          {removing?.change === r.change && removing.phase === 'confirm' && (
                            <div className="flex flex-col gap-2">
                              <div className="text-note">This removes:</div>
                              <ul className="text-note list-disc pl-5">{removing.removes.map((x) => <li key={x}>{x}</li>)}</ul>
                              <div className="flex gap-2">
                                {refGate.box}
                                <button className={btnCls} style={danger} disabled={refGate.blocked} onClick={() => removeRun(r.change)}>Remove these</button>
                                <button className={btnCls} onClick={() => setRemoving(null)}>Keep these</button>
                              </div>
                            </div>
                          )}
                          {removing?.change === r.change && (removing.phase === 'checking' || removing.phase === 'removing') && (
                            <span className="text-note text-muted">{removing.phase === 'checking' ? 'Checking…' : 'Removing…'}</span>
                          )}
                          {removing?.change === r.change && removing.phase === 'error' && (
                            <div className="text-note" role="alert" style={{ color: COLORS.crit }}>{removing.error}
                              <button className="underline ml-2" onClick={() => setRemoving(null)}>Close</button></div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </CardGrid>
      </div>
    </PageRail>
  )
}
