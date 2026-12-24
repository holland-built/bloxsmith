import ItemLink from '../components/ItemLink.jsx'
import ScrollBox from '../components/ScrollBox.jsx'
import { useEffect, useRef, useState } from 'react'
import { PageTitle } from '../components/kit.jsx'
import { Card, CardGrid, COLORS, Empty, FeedUnavailable, FetchError } from '../components/ui.jsx'
import { useApi } from '../lib/api.js'
import { withChangeRef, withToken } from '../lib/authFetch.js'
import { useRefGate } from '../lib/refGate.js'
import { useReadOnly } from '../lib/writeTarget.js'
import { useHeld, useHold } from '../lib/useHold.js'
import { accountStop, changeStop, serverCost, sure } from '../lib/realAccount.js'
import RealAccount from '../components/RealAccount.jsx'
import DemoSettingsForm from '../components/DemoSettingsForm.jsx'
import Button from '../components/ax/Button.jsx'
import '../components/automation.css'

// The Demo server page: build a NIOS-X VM on Proxmox with the next free IP,
// give it DNS, prove it answers, then tear down exactly what the run made.
// The server does the work (go/internal/demo); this page fills the settings,
// shows the plan first, and streams each step as it happens.

const btnCls = 'px-3.5 py-1.5 rounded-control text-copy font-medium disabled:opacity-40 disabled:cursor-not-allowed'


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

// The account the preview named goes back with the change, so the server can
// refuse it on any other.
const sameAccount = (preview) => (preview?.account === undefined ? '' : `&account=${encodeURIComponent(preview.account)}`)

function Mark({ state }) {
  const map = { ok: ['Done', COLORS.ok], fail: ['Failed', COLORS.crit], start: ['Running', COLORS.link] }
  const [txt, col] = map[state] || ['Waiting', 'var(--color-muted)']
  return <span className="text-note font-medium" style={{ color: col }}>{txt}</span>
}

// What a removal did: gone, still there, and what it always keeps, apart. With
// no answer it says so, and never calls the rest removed.
function Removed({ did, left, unread, error, onClose }) {
  const list = (title, items, mark) => items?.length > 0 && <div data-removed={mark}><p className="font-semibold">{title}</p>
    <ul className="list-disc pl-5">{items.map((x, i) => <li key={i}>{x}</li>)}</ul></div>
  return <div className="text-note flex flex-col gap-2" role={error ? 'alert' : 'status'} data-removal-result="">
    {error && <p className="text-crit">{error}</p>}
    {list('Removed', did, 'gone')}
    {error && (unread ? <p>Bloxsmith could not read what is left. Press Tear down to check.</p> : list('Not confirmed as removed. Press Tear down to check these again', left, 'left'))}
    <p data-removed="kept">Kept: the shared demo network, for the next run.</p>
    <button type="button" className="underline self-start" onClick={onClose}>Close</button>
  </div>
}

export default function DemoServer() {
  const feed = useApi('/api/demo/status')
  const status = useHeld(feed)
  const refGate = useRefGate()
  const tenant = sure(useReadOnly('demos'))
  const st = status.data
  // A run that is still going, started here, in another tab or before this page
  // was opened. It is read again until it ends, and nothing starts beside it.
  const going = (st?.runs || []).find((r) => r.status === 'building' || r.status === 'removing')
  const goingSays = going && `Demo server ${going.ip || going.change} is still being ${going.status === 'building' ? 'built' : 'removed'}.`
  const { refetch } = status
  useEffect(() => {
    if (!going) return undefined
    const t = setInterval(refetch, 20000)
    return () => clearInterval(t)
  }, [going, refetch])
  const [built, setBuilt] = useState(false)
  const [buildStarted, setBuildStarted] = useState(false)

  const [busy, setBusy] = useState(false)
  const [plan, setPlan] = useState(null) // dry-run frame: checks, ready, code
  const [steps, setSteps] = useState({}) // step id -> state
  const [notes, setNotes] = useState([]) // {step, text, line}
  const [buildErr, setBuildErr] = useState(null)
  const [codeTab, setCodeTab] = useState('ip')

  const [removing, setRemoving] = useState(null) // {change, removes, phase, account}
  const [removed, setRemoved] = useState(null) // the last removal: {change, gone, left, error}
  useHold((busy && !!plan?.ready) || removing?.phase === 'removing')
  const logRef = useRef(null)
  const checking = useRef(false)

  useEffect(() => { logRef.current?.scrollTo?.(0, logRef.current.scrollHeight) }, [notes])

  function onEvent(ev) {
    if (!ev) return
    if (ev.state) setSteps((s) => ({ ...s, [ev.step]: ev.state }))
    if (ev.note || ev.line) setNotes((n) => [...n.slice(-400), { step: ev.step, text: ev.note, line: ev.line }])
    if (ev.code && ev.step) setCodeTab(ev.step === 'network' ? 'net' : ev.step)
  }

  async function preview() {
    if (checking.current) return
    checking.current = true
    setBusy(true); setPlan(null); setBuildErr(null); setBuilt(false)
    const end = await stream('/api/provision/demo/stream?dry=1', () => {})
    checking.current = false
    if (end.error) setBuildErr(end.error)
    else setPlan(end)
    setBusy(false)
  }

  async function build() {
    if (!plan?.ready || busy || going || stop) return
    setBuildStarted(true)
    setBusy(true); setSteps({}); setNotes([]); setBuildErr(null)
    const end = await stream(`/api/provision/demo/stream?dry=0${sameAccount(plan)}`, (j) => onEvent(j.event))
    if (end.error) setBuildErr(end.error)
    else setBuilt(true)
    setPlan(null)
    status.refetch()
    setBusy(false)
  }

  async function removePreview(change) {
    setRemoving({ change, phase: 'checking' })
    const end = await stream(`/api/teardown/demo/stream?dry=1&change=${encodeURIComponent(change)}`, () => {})
    setRemoving(end.error ? { change, phase: 'error', error: end.error } : { change, phase: 'confirm', removes: end.removes || [], account: end.account })
  }

  async function removeRun(change) {
    const { account } = removing || {}
    if (removing?.phase !== 'confirm') return
    setRemoving({ change, phase: 'removing' })
    setRemoved(null)
    const did = [] // one note for each item; a note with a state is about the whole run
    const end = await stream(`/api/teardown/demo/stream?dry=0&change=${encodeURIComponent(change)}${sameAccount({ account })}`, (j) => { if (j.event?.note && !j.event.state) did.push(j.event.note) })
    // A refusal sent nothing, so there is nothing to list.
    if (end.outcome === 'not-sent') { setRemoving({ change, phase: 'error', error: end.error }); return }
    // After a stop part way, ask the run's own record what it still holds.
    const after = end.error ? await stream(`/api/teardown/demo/stream?dry=1&change=${encodeURIComponent(change)}`, () => {}) : null
    setRemoved({ change, error: end.error, did, left: after?.removes, unread: !!after?.error })
    setRemoving(null)
    status.refetch()
  }

  const code = plan?.code || {}
  const stepList = st?.steps || []
  const runs = st?.runs || []
  const reset = () => { setPlan(null); setBuildErr(null); setBuilt(false); setBuildStarted(false) }
  const progress = <>
    <ol className="flex flex-col gap-2 list-decimal pl-5">{stepList.map((s) => <li key={s.ID} className="text-copy">
      <div className="flex items-baseline gap-2 flex-wrap"><span>{s.Says}</span><Mark state={steps[s.ID]} /></div>
    </li>)}</ol>
    {notes.length > 0 && <div ref={logRef} className="text-note max-h-64 overflow-auto rounded-control p-2 bg-field" aria-live="polite">
      {notes.map((n, i) => <div key={i} className={n.text ? '' : 'text-muted'}>{n.text ? `${n.step}: ${n.text}` : n.line}</div>)}
    </div>}
  </>
  const buildProgress = <div className="flex flex-col gap-3">
    {built && <p role="status">The demo server is built. See Runs below for its address.</p>}
    {progress}
  </div>
  const checks = (list) => <ul className="flex flex-col gap-1.5">{list?.map((c) => <li key={c.says} className="text-copy">
    <span style={{ color: c.ok ? COLORS.ok : COLORS.crit }}>{c.ok ? 'Ready' : 'Not ready'}</span>{' '}{c.says}
    {!c.ok && c.fix && <div className="text-note text-muted pl-4">{c.fix}</div>}
  </li>)}</ul>
  const check = <div className="flex flex-col gap-3">
    <p>Preview checks the connection, image and demo network. It builds nothing.</p>
    {going && <p role="status" data-demo-going="" className="text-copy text-warn">{goingSays} You cannot start another until it finishes. This page checks every 20 seconds.</p>}
    {buildStarted && progress}
    {plan && !plan.ready && <><p>Fix what is marked Not ready, then press Preview again.</p>{checks(plan.checks)}</>}
  </div>
  // What Build it would make, for which account. No Build it while another run
  // is going, or when the account is unknown or no longer the previewed one.
  const stop = accountStop(tenant, plan?.account)
  const review = (apply) => plan?.ready && <div className="flex flex-col gap-3">
    <RealAccount tenant={tenant} />
    {stop && <p role="status" className="text-copy text-warn">{stop}</p>}
    <p className="text-copy font-semibold">Build it makes one demo server and what it needs:</p>
    {stepList.length > 0 && <ol className="flex flex-col gap-1 list-decimal pl-5 text-copy">{stepList.map((s) => <li key={s.ID}>{s.Says}</li>)}</ol>}
    <p className="text-copy">{serverCost(plan.size)}</p>
    {checks(plan.checks)}
    {!going && !stop && apply('Build it')}
  </div>

  return (
      <div className="w-full px-6 py-5">
        <PageTitle className="mb-4">DNS server</PageTitle>
        <div className="job-page">

        <div className="mb-6">
          {status.loading && !st ? <Empty>Loading…</Empty> : !st ? (
            <FeedUnavailable label="Couldn't load Settings" reason={status.error?.message} />
          ) : <>
            <FetchError error={status.error} stale={!!st} what="the demo server status" />
            <RealAccount tenant={tenant} note="Building a demo server creates real items in Infoblox and a server on your Proxmox computer." />
            <DemoSettingsForm st={st} wizard onSaved={status.refetch} onChange={reset} tenant={tenant}
              checkBody={check} buildBody={buildProgress} flow={{
                // Checks that did not pass leave nothing to build, so Preview is offered again.
                status: busy ? 'busy' : built ? 'applied' : plan?.ready ? 'previewed' : 'idle',
                applying: busy && !!plan?.ready, account: plan?.account, readOnly: tenant.off,
                busyLabel: plan?.ready ? 'Building the demo server…' : 'Checking what will be made…',
                error: buildErr, reset, onPreview: () => { if (!plan?.ready) preview() }, onApply: build,
                previewGate: refGate, applyDisabled: !plan?.ready,
                renderPreview: review,
              }} />
          </>}
        </div>
        <CardGrid layoutKey="demo">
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
                    <pre className="font-mono text-note overflow-x-auto p-3 rounded-surface" style={{ background: 'var(--color-field)' }}>{src}</pre>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card panelId="demo-runs" span={6} title="Runs" note="each run is marked with its ID in Infoblox and on the server it built">
            {!removing && runs.some(r => r.status !== 'removed') && refGate.box}
            {runs.length === 0 ? (status.error
              ? <FeedUnavailable label="Couldn't load Runs" reason={status.error.message || undefined} />
              : <Empty>No demo runs yet.</Empty>) : (
              /* `relative` keeps the table's screen-reader-only "Actions" label
                 inside this scroll box. Without it that label is placed
                 against the panel and pushed a 320px page 69px sideways.
                 The box stops at a set height and scrolls inside, with the
                 header row kept in view. */
              <ScrollBox label="Scrollable runs" className="relative max-h-[420px]">
                <table className="w-full text-copy">
                  <thead className="sticky top-0 z-10 bg-card">
                    <tr className="text-left text-note text-muted">
                      <th className="py-1 pr-3 font-medium">Run</th><th className="py-1 pr-3 font-medium">State</th>
                      <th className="py-1 pr-3 font-medium">Address</th><th className="py-1 pr-3 font-medium">Zone</th>
                      <th className="py-1 pr-3 font-medium">Server</th><th className="py-1 font-medium"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {runs.map((r) => (
                      <tr key={r.change} className="align-top border-t" style={{ borderColor: 'var(--color-border)' }}>
                        <td className="py-2 pr-3 font-mono text-note">{r.change}</td>
                        <td className="py-2 pr-3">{r.status}{r.error && <div className="text-note" style={{ color: COLORS.crit }}>{r.error}</div>}
                          {r.proof?.length > 0 && <div className="text-note text-muted">{r.proof.join(' · ')}</div>}</td>
                        <td className="py-2 pr-3 font-mono text-note"><ItemLink kind="address" value={r.ip} /></td>
                        <td className="py-2 pr-3 font-mono text-note"><ItemLink kind="zone" value={r.zone} /></td>
                        <td className="py-2 pr-3 text-note">{r.vmid ? `${r.vmid} ${r.vmName || ''}` : '—'}</td>
                        <td className="py-2">
                          {r.status !== 'removed' && removing?.change !== r.change && (
                            <>
                              <button className={btnCls} style={{ color: COLORS.crit }} disabled={busy || !!going || !!removing || refGate.blocked || !!tearDownOff(r, feed.data?.tenant)}
                                aria-describedby={tearDownOff(r, feed.data?.tenant) ? `off-${r.change}` : undefined} onClick={() => removePreview(r.change)}>Tear down</button>
                              {tearDownOff(r, feed.data?.tenant) && <div id={`off-${r.change}`} className="text-note text-muted">{tearDownOff(r, feed.data?.tenant)}</div>}
                            </>
                          )}
                          {removing?.change === r.change && removing.phase === 'confirm' && (
                            <div className="flex flex-col gap-2">
                              <RealAccount tenant={tenant} />
                              <div className="text-note">This removes:</div>
                              <ul className="text-note list-disc pl-5">{removing.removes.map((x) => <li key={x}>{x}</li>)}</ul>
                              <div className="flex gap-2">
                                {refGate.box}
                                <Button variant="destructive" disabled={refGate.blocked || !!changeStop(tenant, removing.account)} onClick={() => removeRun(r.change)} label="Remove these" />
                                <Button onClick={() => setRemoving(null)} label="Keep these" />
                              </div>
                            </div>
                          )}
                          {removing?.change === r.change && (removing.phase === 'checking' || removing.phase === 'removing') && (
                            <span className="text-note text-muted">{removing.phase === 'checking' ? 'Checking…' : 'Removing…'}</span>
                          )}
                          {removed?.change === r.change && !removing && <Removed {...removed} onClose={() => setRemoved(null)} />}
                          {removing?.change === r.change && removing.phase === 'error' && (
                            <div className="text-note" role="alert" style={{ color: COLORS.crit }}>{removing.error}
                              <button className="underline ml-2" onClick={() => setRemoving(null)}>Close</button></div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ScrollBox>
            )}
          </Card>
        </CardGrid>
        </div>
      </div>
  )
}
