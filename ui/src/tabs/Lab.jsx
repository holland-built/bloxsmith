import Button from '../components/ax/Button.jsx'
import '../components/ax/choices.css'
import TextInput from '../components/ax/TextInput.jsx'
import AboutPage from '../components/AboutPage.jsx'
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { PageTitle } from '../components/kit.jsx'
import { COLORS, FIELD_CLS, FOCUS_RING } from '../components/ui.jsx'
import { authFetch, vpost } from '../lib/authFetch.js'
import { useRefGate } from '../lib/refGate.js'
import { MACHINE_TEXT } from '../lib/machineText.js'
import Select from '../components/ax/Select.jsx'
import { useReadOnly } from '../lib/writeTarget.js'
import { changeStop } from '../lib/realAccount.js'
import { labDoing, labGoing, labRemoval } from '../lib/labResult.js'

const RealAccount = lazy(() => import('../components/RealAccount.jsx'))

// Build a lab: one customer's network, reservations and DNS names in a NIOS
// Grid and one cloud, one step at a time (go/internal/lab does the work). Nothing
// is created until Build, and Tear down lists its items before it deletes.

const STEPS = ['1 Who and where', '2 What', '3 Preview', '4 Built']
const OFFERED = [[1, '.1 router'], [2, '.2 DNS'], [3, '.3 future use'], [50, '.50 db01']]
const CLOUDS = {
  aws: { label: 'AWS', scope: 'profile', account: 'AWS account', dns: 'Route 53', usable: [251, 123, 59], reserved: 'AWS uses .1 to .3, so keep them reserved.' },
  azure: { label: 'Azure', scope: 'subscription', account: 'Azure subscription', dns: 'Azure Private DNS', usable: [251, 123, 59], reserved: 'Azure reserves .1 to .3 plus the network and broadcast addresses.' },
  gcp: { label: 'Google Cloud', scope: 'project', account: 'Google Cloud project', dns: 'Cloud DNS', usable: [252, 124, 60], reserved: 'Google Cloud reserves .1 and the last two addresses, plus the network address.' },
}
const BTN = `px-4 py-2 rounded-control text-copy font-semibold disabled:cursor-not-allowed ${FOCUS_RING}`

// The same label the server makes (lab.Slug).
const labName = (c) => `${(c.toLowerCase().replace(/&/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30).replace(/-+$/, '') || 'customer')}-lab`

function cloudScope(form) {
  const cloud = form.cloud || 'aws'
  return { cloud, profile: cloud === 'aws' ? form.profile : '', subscription: cloud === 'azure' ? form.subscription : '', project: cloud === 'gcp' ? form.project : '' }
}

// authFetch and vpost never throw; both give the reply as data.
async function call(url, body) {
  const res = await (body ? vpost(url, body) : authFetch(url))
  const j = { ...(res.data || {}) }
  if (j.error === 'network error') {
    j.error = body ? 'Bloxsmith did not get an answer. Reload this page to see how far it got before trying again.' : 'Bloxsmith could not reach its server.'
  } else if (!res.ok && !j.error) j.error = 'The server refused that.'
  return j
}

function Field({ label, hint, children }) {
  return (
    <label className="flex flex-col gap-1 text-copy mb-3 min-w-0">
      <span>{label}{hint && <span className="text-muted"> {hint}</span>}</span>
      {children}
    </label>
  )
}

function Out({ href, children }) {
  if (!href) return <span className="text-muted">{children}</span>
  return <a className={`underline underline-offset-2 ${FOCUS_RING}`} style={{ color: COLORS.link }} href={href} target="_blank" rel="noopener noreferrer">{children}</a>
}

function Back({ onClick }) {
  return <button type="button" className={`${BTN} !px-0 underline`} style={{ color: COLORS.link }} onClick={onClick}>Back</button>
}

function Problem({ text }) {
  return text ? <p role="alert" className="text-copy my-3 break-words" style={{ color: COLORS.crit }}>{text}</p> : null
}

function List({ mark, title, items }) {
  return items.length > 0 && (
    <div data-lab-result={mark} className="mb-3">
      <p className="font-semibold mb-1">{title}: {items.length}</p>
      <ul className="list-disc pl-5 break-words">{items.map((x) => <li key={x}>{x}</li>)}</ul>
    </div>
  )
}

// What a tear down did, from the saved record, so a reload shows the same.
function Removed({ build, label }) {
  const r = labRemoval(build, label)
  return (
    <div className="text-copy" aria-live="polite">
      <List mark="deleted" title="Deleted, or already gone" items={r.deleted} />
      <List mark="kept" title="Kept on purpose" items={r.kept} />
      <List mark="left" title="Left in place" items={r.left} />
      <List mark="untouched" title="Not deleted yet" items={r.untouched} />
      {build.status === 'remove-failed' && <p className="mb-3">Press Tear down again to delete only what is still there.</p>}
    </div>
  )
}

function Step({ title, help, children }) {
  return (
    <section className="grid md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] bg-card border border-card-border rounded-surface overflow-hidden">
      <div className="p-5 min-w-0">
        <h2 className="text-figure font-semibold mb-3">{title}</h2>
        {children}
      </div>
      <div className="p-5 min-w-0 bg-fill-quiet">
        <ul className="list-disc pl-5 flex flex-col gap-2 text-copy">{help}</ul>
      </div>
    </section>
  )
}

export default function Lab() {
  const refGate = useRefGate()
  const [state, setState] = useState(null)
  const [form, setForm] = useState({ customer: '', space: '', networkView: '', dnsView: '', parent: '', nios: '', cloud: 'aws', profile: '', subscription: '', project: '', region: '', size: 24, reserve: [1, 2, 3, 50] })
  const [step, setStep] = useState(0)
  const [grid, setGrid] = useState(null)
  const [gridError, setGridError] = useState('')
  const [checks, setChecks] = useState([])
  const [plan, setPlan] = useState(null) // {preview, plan}
  const [build, setBuild] = useState(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [seen, setSeen] = useState(null)
  const [removal, setRemoval] = useState(null)
  const filled = useRef(false)
  const tenant = useReadOnly('demos')
  const turn = useRef(0) // only the newest read of the list counts
  const opened = useRef('') // the lab on screen, for an answer that comes late

  const load = useCallback(async () => {
    const mine = ++turn.current
    const j = await call('/api/lab/state')
    if (mine !== turn.current) return
    // A failed refresh keeps the last list and says so.
    setState((old) => (old && !j.builds ? { ...old, error: j.error || 'The list of labs could not be read again.' } : j))
    setBuild((b) => (b && (j.builds || []).find((x) => x.id === b.id)) || b)
    if (!filled.current && j.settings) {
      filled.current = true
      setForm((f) => ({ ...f, ...j.settings }))
    }
  }, [])
  useEffect(() => { load() }, [load])

  // A lab job runs on the server whether or not this page is open, so it is
  // followed until it ends.
  const going = labGoing(state?.builds)
  const goingId = going?.id
  useEffect(() => {
    if (!goingId || busy) return undefined
    const t = setInterval(load, 20000)
    return () => clearInterval(t)
  }, [goingId, busy, load])

  // Any change to the form makes the preview out of date.
  const set = (patch) => { setForm((f) => ({ ...f, ...patch })); setPlan(null); setError('') }

  useEffect(() => {
    if (!form.space) { setGrid(null); return undefined }
    let live = true
    setGrid(null); setGridError('')
    call(`/api/lab/grid?space=${encodeURIComponent(form.space)}`).then((j) => {
      if (!live) return
      if (!j.grid) { setGridError(j.error || 'The Grid could not be read.'); return }
      const g = j.grid
      setGrid(g)
      setForm((f) => {
        const networkView = g.networkViews.includes(f.networkView) ? f.networkView : g.networkView
        const views = g.dnsViews.filter((v) => v.networkView === networkView).map((v) => v.name)
        return {
          ...f, networkView,
          dnsView: views.includes(f.dnsView) ? f.dnsView : views.length === 1 ? views[0] : '',
          nios: f.nios || g.nios || '',
        }
      })
    })
    return () => { live = false }
  }, [form.space])

  useEffect(() => {
    if (step !== 0 || !state || state.why) return undefined
    let live = true
    setChecks([])
    const t = setTimeout(() => {
      const scope = cloudScope({ cloud: form.cloud, profile: form.profile, subscription: form.subscription, project: form.project })
      const q = new URLSearchParams({ space: form.space, ...scope, region: form.region })
      call(`/api/lab/preflight?${q}`).then((j) => { if (live) setChecks(j.checks || []) })
    }, 600)
    return () => { live = false; clearTimeout(t) }
  }, [step, state, form.space, form.cloud, form.profile, form.subscription, form.project, form.region])

  const readBack = useCallback(async (id) => {
    const j = await call(`/api/lab/check?id=${encodeURIComponent(id)}`)
    if (opened.current === id) setSeen(j.seen ? j : { error: j.error })
  }, [])

  // The Portal is minutes behind, so the ticks are read again until it has it.
  useEffect(() => {
    if (step !== 3 || build?.status !== 'built' || !seen?.seen || seen.seen.portal.ok) return undefined
    const t = setTimeout(() => readBack(build.id), 60000)
    return () => clearTimeout(t)
  }, [step, build, seen, readBack])

  const open = (b) => {
    opened.current = b.id
    setBuild(b); setSeen(null); setRemoval(null); setError(''); setStep(3)
    if (b.status === 'built') readBack(b.id)
  }

  async function preview() {
    setBusy('preview'); setError('')
    const j = await call('/api/lab/preview', { ...form, ...cloudScope(form), size: Number(form.size) })
    setBusy('')
    if (!j.plan) { setError(j.error || 'The preview did not finish.'); return }
    setPlan(j); setStep(2)
  }

  async function write(kind, url, body) {
    turn.current++
    setBusy(kind); setError(''); setRemoval(null)
    const j = await call(url, body)
    setBusy('')
    setError(j.error || '')
    if (j.build) { open(j.build); setError(j.error || '') }
    load()
    return j
  }

  async function startBuild() {
    const id = plan.preview
    setPlan(null)
    const j = await write('build', '/api/lab/build', { preview: id })
    if (!j.build) setStep(1)
  }

  async function listRemoval() {
    setBusy('list'); setError('')
    const j = await call('/api/lab/teardown', { id: build.id, dry: true })
    setBusy('')
    if (j.plan) setRemoval({ ...j.plan, account: j.account })
    else setError(j.error || 'The list could not be made.')
  }

  // Why nothing can be built or deleted right now, or ''.
  const wait = going ? `${labDoing(going)}. Wait until it ends.` : changeStop(tenant)
  const buildStop = wait || (plan ? changeStop(tenant, plan.account) : '')
  const removeStop = wait || (removal ? changeStop(tenant, removal.account) : '')
  const name = labName(form.customer)
  const zone = `${name}.test`
  const standing = (state?.builds || []).filter((b) => b.status !== 'removed')
  const views = (grid?.dnsViews || []).filter((v) => v.networkView === form.networkView)
  const blocks = (grid?.blocks || []).filter((v) => v.networkView === form.networkView)
  const cloud = form.cloud || 'aws'
  const chosen = CLOUDS[cloud]
  const ready1 = form.customer.trim() && form.space && form.networkView && form.dnsView && form.parent && form[chosen.scope]?.trim() && form.region.trim()
  const L = (step === 3 ? seen?.links : plan?.plan.links) || {}
  const reachable = [true, !!ready1, !!plan, !!build]
  const p = plan?.plan
  const shownCloud = step === 3 ? build?.cloud || build?.input.cloud || 'aws' : p?.cloud || p?.input.cloud || cloud
  const shown = CLOUDS[shownCloud]
  const tick = (key, waiting) => {
    const s = seen?.seen?.[key] || (key === 'cloud' && shownCloud === 'aws' ? seen?.seen?.aws : null)
    if (!s) return <span className="text-muted">{seen?.error ? 'Not read' : waiting}</span>
    return <span className="font-semibold" style={{ color: s.ok ? COLORS.ok : COLORS.warn }}>{s.says}</span>
  }

  return (
      <div className="w-full px-6 py-5">
        <PageTitle className="mb-3">Build a lab</PageTitle>
        <AboutPage page="Build a lab" />
        {state?.why && <Problem text={state.why} />}
        <Problem text={state?.error || state?.spacesError} />
        <Suspense><RealAccount tenant={tenant} note="This page creates and deletes real items in Infoblox and in your cloud account." /></Suspense>
        {going && busy === '' && <p role="status" data-lab-going className="text-copy mb-3"><span className="font-semibold">{labDoing(going)}.</span> It goes on if you leave this page.{' '}
          {(step !== 3 || build?.id !== going.id) && <button type="button" className={`underline underline-offset-2 ${FOCUS_RING}`} style={{ color: COLORS.link }} onClick={() => open(going)}>Open it</button>}</p>}

        <nav aria-label="Wizard steps" className="flex flex-wrap gap-2 mb-3">
          {STEPS.map((label, i) => (
            <button key={label} type="button" aria-current={step === i ? 'step' : undefined} disabled={!reachable[i] || !!busy}
              onClick={() => setStep(i)}
              className={`px-4 py-2 text-copy border rounded-control ${step === i ? 'border-accent font-bold bg-pick-bg' : 'border-card-border bg-card'} ${FOCUS_RING} disabled:text-dim`}>{label}</button>
          ))}
        </nav>

        {step === 0 && (
          <Step title="Who is it for, and where does it go?" help={<>
            <li>The customer name labels everything: <code className="font-mono">{name}</code>.</li>
            <li>What you make in this space also appears in NIOS.</li>
            <li>The parent block stays after tear down.</li>
            {checks.filter((c) => c.ok && c.says.startsWith(`${chosen.label} `)).map((c) => (
              <li key={c.says}>{c.says}</li>
            ))}
            <li>{chosen.label} uses the sign-in on this computer. Bloxsmith never stores cloud keys.</li>
          </>}>
            <Field label="Customer name">
              <TextInput id="lab-customer" className={FIELD_CLS} value={form.customer} maxLength={80} autoComplete="off" onChange={(e) => set({ customer: e.target.value })} />
            </Field>
            <Field label="Grid space">
              <Select className={FIELD_CLS} value={form.space} onChange={(e) => set({ space: e.target.value, networkView: '', dnsView: '', parent: '', nios: '' })}>
                <option value="">{!state ? 'Loading…' : 'Choose a Grid space'}</option>
                {(state?.spaces || []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </Field>
            {form.space && !grid && !gridError && <p className="text-note text-muted mb-3">Reading the Grid…</p>}
            <Problem text={gridError} />
            {grid && grid.networkViews.length > 1 && (
              <Field label="Network view">
                <Select className={FIELD_CLS} value={form.networkView} onChange={(e) => set({ networkView: e.target.value, dnsView: '', parent: '' })}>
                  <option value="">Choose a network view</option>
                  {grid.networkViews.map((v) => <option key={v}>{v}</option>)}
                </Select>
              </Field>
            )}
            {views.length > 1 && (
              <Field label="DNS view">
                <Select className={FIELD_CLS} value={form.dnsView} onChange={(e) => set({ dnsView: e.target.value })}>
                  <option value="">Choose a DNS view</option>
                  {views.map((v) => <option key={v.name}>{v.name}</option>)}
                </Select>
              </Field>
            )}
            <Field label="Parent block">
              <TextInput className={FIELD_CLS} list="lab-blocks" value={form.parent} {...MACHINE_TEXT} onChange={(e) => set({ parent: e.target.value })} />
              <datalist id="lab-blocks">{blocks.map((b) => <option key={b.name} value={b.name} />)}</datalist>
            </Field>
            <fieldset className="mb-3 text-copy">
              <legend className="mb-1">Cloud</legend>
              <div className="flex flex-wrap gap-2">
                {Object.entries(CLOUDS).map(([id, option]) => (
                  <label key={id} className={`flex items-center gap-1.5 px-2.5 py-1.5 border rounded-control ${cloud === id ? 'border-accent bg-pick-bg' : 'border-card-border bg-field'}`}>
                    <input type="radio" name="lab-cloud" value={id} checked={cloud === id} className="ax-choice" onChange={() => set({ cloud: id, region: '' })} />
                    {option.label}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="grid sm:grid-cols-2 gap-x-3">
              <Field label={`${chosen.label} ${chosen.scope}`}><TextInput className={FIELD_CLS} value={form[chosen.scope]} {...MACHINE_TEXT} onChange={(e) => set({ [chosen.scope]: e.target.value })} /></Field>
              <Field label={`${chosen.label} region`}><TextInput className={FIELD_CLS} value={form.region} {...MACHINE_TEXT} onChange={(e) => set({ region: e.target.value })} /></Field>
            </div>
            <Field label="NIOS address" hint="(for the links)"><TextInput className={FIELD_CLS} value={form.nios} {...MACHINE_TEXT} onChange={(e) => set({ nios: e.target.value })} /></Field>
            {checks.some((c) => !c.ok) && (
              <ul className="flex flex-col gap-1 text-copy mb-3" aria-label="What is missing">
                {checks.filter((c) => !c.ok).map((c) => (
                  <li key={c.says} className="break-words"><span style={{ color: COLORS.crit }}>Missing:</span> {c.says}. <span className="text-muted">{c.fix}</span></li>
                ))}
              </ul>
            )}
            <Button variant="primary" disabled={!ready1} onClick={() => setStep(1)} label="Next" />
            {standing.length > 0 && (
              <div className="mt-5 border-t border-card-border pt-3">
                <h3 className="text-copy font-semibold mb-1">Labs you have built</h3>
                <ul className="flex flex-col gap-1 text-copy">
                  {standing.map((b) => (
                    <li key={b.id} className="flex flex-wrap gap-2">
                      <button type="button" className={`underline underline-offset-2 ${FOCUS_RING}`} style={{ color: COLORS.link }} onClick={() => open(b)}>{b.input.customer}</button>
                      <span className="text-muted">{b.cidr}, {b.status}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Step>
        )}

        {step === 1 && (
          <Step title="What should it make?" help={<>
            <li>/24 suits most demos.</li>
            <li>{chosen.reserved}</li>
            <li>The customer name is in every DNS name. <code className="font-mono">.test</code> never clashes with a real domain.</li>
          </>}>
            <Field label="Size">
              <Select className={FIELD_CLS} value={form.size} onChange={(e) => set({ size: Number(e.target.value) })}>
                {chosen.usable.map((count, i) => <option key={i} value={24 + i}>/{24 + i} ({count} usable in {chosen.label})</option>)}
              </Select>
            </Field>
            <fieldset className="mb-3 text-copy">
              <legend className="mb-1">Reservations</legend>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {OFFERED.map(([n, label]) => (
                  <label key={n} className="flex items-center gap-1.5">
                    <input type="checkbox" className="ax-choice" checked={form.reserve.includes(n)}
                      onChange={(e) => set({ reserve: e.target.checked ? [...form.reserve, n] : form.reserve.filter((x) => x !== n) })} />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="text-copy mb-4">
              <div className="mb-1">DNS names</div>
              <div className="font-mono break-all">app01.{zone}<br />db01.{zone}<br />app.{zone}</div>
            </div>
            <Problem text={error} />
            <div className="flex gap-3 items-center">
              <Back onClick={() => setStep(0)} />
              <Button variant="primary" disabled={!!busy} onClick={preview} label={busy === 'preview' ? 'Checking…' : 'Preview'} />
            </div>
          </Step>
        )}

        {step === 2 && p && (
          <Step title="What will be made" help={<>
            <li>Nothing exists yet.</li>
            <li>Open your tabs now; refresh after the build.</li>
            <li>If there is an overlap, go back and change the parent block.</li>
            <li>Portal links open in whichever account you are in: use the one you are building from.</li>
            <li>{shown.account}: <code className="font-mono">{p.cloudAccount || (shownCloud === 'aws' ? p.awsAccount : '')}</code>.</li>
            <li>DNS names answering queries is not checked in this version.</li>
          </>}>
            <table className="w-full text-copy mb-3 text-left">
              <thead className="max-md:hidden"><tr className="border-b border-card-border"><th className="py-2 pr-3">#</th><th className="py-2 pr-3">Item</th><th className="py-2">See it here</th></tr></thead>
              <tbody>
                {[
                  ...(p.newParent ? [[<>Parent block <code className="font-mono">{p.parent}</code> (new, stays after tear down)</>, <Out key="p" href={L.networks}>Portal: {p.spaceName} networks</Out>]] : []),
                  [<>Network <code className="font-mono">{p.cidr}</code>, named <code className="font-mono">{p.name}</code></>, <><Out href={L.networks}>Portal: {p.spaceName} networks</Out><br /><Out href={L.nios}>NIOS</Out>: IPAM</>],
                  [`${p.input.reserve?.length || 0} reservations`, <><Out href={L.networks}>Portal: networks</Out>, then open the /{p.input.size}</>],
                  [<>Zone <span className="font-mono break-all">{p.zone}<br />app01.{p.zone}<br />db01.{p.zone}<br />app.{p.zone}</span></>, <><Out href={L.zones}>Portal: {p.input.dnsView} zones</Out><br /><Out href={L.nios}>NIOS</Out>: DNS</>],
                  [`${shown.label} network and subnet`, <Out key="s" href={L.subnets}>{shown.label} subnets</Out>],
                  [`${shown.label} DNS zone and records`, <Out key="r" href={L.route53}>{shown.dns}</Out>],
                ].map(([item, where], i) => (
                  <tr key={i} className="border-b border-card-border align-top max-md:block max-md:py-2">
                    <td className="py-2 pr-3 max-md:hidden">{i + 1}</td>
                    <td className="py-2 pr-3 max-md:block max-md:py-0.5">{item}</td>
                    <td className="py-2 max-md:block max-md:py-0.5">{where}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-copy font-semibold mb-3" style={{ color: COLORS.ok }}>No overlap in the Grid or {shown.label}</p>
            <Suspense><RealAccount tenant={tenant} /></Suspense>
            {refGate.box}
            {buildStop && <p role="status" data-lab-wait className="text-copy text-warn mb-3">{buildStop}</p>}
            <div className="flex gap-3 items-center">
              <Back onClick={() => setStep(1)} />
              <Button variant="primary" disabled={!!busy || !!buildStop || refGate.blocked} onClick={startBuild} label="Build" />
              {refGate.blocked && <span className="text-note text-muted">Add a change reference to build.</span>}
            </div>
          </Step>
        )}

        {step === 2 && !p && busy === 'build' && <p role="status" className="text-copy">Building. This takes a few minutes; leaving the page does not stop it.</p>}

        {step === 3 && build && (
          <Step title={`${build.status === 'built' ? 'Built' : build.status === 'removed' ? 'Removed' : build.running ? (build.status === 'removing' ? 'Being torn down' : 'Being built') : 'Not finished'} for ${build.input.customer}`} help={<>
            <li>A tick means Bloxsmith read the item back.</li>
            <li>The Portal takes about 12 minutes to show it, and 10 to clear after tear down.</li>
            <li>Tear down lists the items first and removes only these.</li>
            <li>Assume a Grid delete can&apos;t be undone.</li>
            <li>DNS names answering queries is not checked in this version.</li>
          </>}>
            {build.status === 'built' && (
              <ul className="flex flex-col text-copy mb-4" aria-live="polite">
                <li className="flex flex-wrap justify-between gap-2 py-2 border-b border-card-border">{tick('nios', 'Reading NIOS…')}<Out href={L.nios}>Open NIOS</Out></li>
                <li className="flex flex-wrap justify-between gap-2 py-2 border-b border-card-border">{tick('portal', 'Portal: waiting (about 12 minutes)')}<span><Out href={L.networks}>Portal networks</Out> · <Out href={L.zones}>Portal DNS zones</Out></span></li>
                <li className="flex flex-wrap justify-between gap-2 py-2 border-b border-card-border">{tick('cloud', `Reading ${shown.label}…`)}<Out href={L.subnets}>Open {shown.label}</Out></li>
              </ul>
            )}
            <Problem text={error || seen?.error || build.error} />
            {['removed', 'remove-failed'].includes(build.status) && <Removed build={build} label={shown.label} />}
            {removal && (
              <div className="border border-card-border rounded-surface p-3 mb-3 text-copy">
                <p className="font-semibold mb-1">Tear down removes these:</p>
                <ul className="list-disc pl-5 mb-2 break-words">{removal.removes.map((x) => <li key={x}>{x}</li>)}</ul>
                {removal.left.length > 0 && (<>
                  <p className="font-semibold mb-1" style={{ color: COLORS.warn }}>Not removed, because the build did not make everything there:</p>
                  <ul className="list-disc pl-5 mb-2 break-words">{removal.left.map((x) => <li key={x}>{x}</li>)}</ul>
                </>)}
                <p className="text-muted mb-3">{removal.keeps}</p>
                <Suspense><RealAccount tenant={tenant} /></Suspense>
                {refGate.box}
                {removeStop && <p role="status" data-lab-wait className="text-warn mb-3">{removeStop}</p>}
                <div className="flex items-center gap-3">
                  <Button variant="destructive" disabled={!!busy || !!removeStop || refGate.blocked} onClick={() => write('remove', '/api/lab/teardown', { id: build.id })} label="Delete these" />
                  <Back onClick={() => setRemoval(null)} />
                </div>
              </div>
            )}
            {busy === 'build' || busy === 'resume' ? <p role="status" className="text-copy mb-3">Building…</p> : null}
            {busy === 'remove' && <p role="status" className="text-copy mb-3">Removing…</p>}
            {build.status !== 'removed' && !removal && (
              <div className="flex gap-3 flex-wrap">
                {(build.status === 'failed' || build.status === 'building') && !build.running && refGate.box}
                {(build.status === 'failed' || build.status === 'building') && !build.running && (
                  <Button variant="primary" disabled={!!busy || !!wait || refGate.blocked} onClick={() => write('resume', '/api/lab/resume', { id: build.id })} label="Try again" />
                )}
                <Button variant="destructive" disabled={!!busy || !!going} onClick={listRemoval} label={busy === 'list' ? 'Listing…' : 'Tear down'} />
              </div>
            )}
          </Step>
        )}
      </div>
  )
}
