import Button from '../components/ax/Button.jsx'
import '../components/ax/choices.css'
import TextInput from '../components/ax/TextInput.jsx'
import ItemLink from '../components/ItemLink.jsx'
import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useId, useMemo, useState, useSyncExternalStore } from 'react'
// FetchError is the same shared component SelfService.jsx uses. /api/ipam/spaces
// and /api/ipam/blocks answer 502 on an upstream failure and /api/templates
// answers 500 — and `data?.spaces ?? []` collapses every one of those into the
// empty array a tenant that genuinely owns nothing produces. Unread, the select
// falls back to its placeholder and Apply sits disabled with no reason given.
import { Card, CardGrid, COLORS, Empty, FetchError, FIELD_CLS, PreviewApply } from '../components/ui.jsx'
import { networkLines } from '../lib/writeLines.js'
import { SHARE_PICKER, useApi } from '../lib/api.js'
import { useSpaceOptions } from '../lib/spaceOptions.js'
import { withSize } from '../lib/sizes.js'
import { DevicesInput, PageRail } from '../components/kit.jsx'
import { dhcpSkips } from '../lib/dhcpSkips.js'
import { authFetch, withChangeRef, withToken } from '../lib/authFetch.js'
import { templateScanErrors } from '../lib/templateScanErrors.js'
import { MACHINE_TEXT } from '../lib/machineText.js'
import FilterSelect from '../components/FilterSelect.jsx'
import Select from '../components/ax/Select.jsx'
// Lazy: #provision has almost no room left under tests/bundle-budget.spec.ts,
// and this line is only needed once a preview has finished.
const LazyChecked = lazy(() => import('../components/CheckedAgainst.jsx'))
import { accountStop, accountWords, sure } from '../lib/realAccount.js'
import { DOUBT } from '../lib/sentMark.js'
import { runEnd, useRunMark } from '../lib/runMark.js'
import { useDraftAccount } from '../lib/draftAccount.js'
import JobStop from '../components/JobStop.jsx'
import { applyFrame, FRESH_RUN, holdStream, leaveStream, SEED_CLOUDS, SEED_REGIONS, streamStore } from '../lib/streamStore.js'
const RealAccount = lazy(() => import('../components/RealAccount.jsx'))
const TeardownItems = lazy(() => import('../components/TeardownItems.jsx'))
const RunOutcome = lazy(() => import('../components/RunOutcome.jsx'))
// Not lazy, and given to Runs and teardown from here (DemoViews.jsx): on its own
// it would split streamStore.js into one more file that the start page lists.
import RegionalJob from '../components/RegionalJob.jsx'
export { RegionalJob }
const LazyRollback = lazy(() => import('../components/RollbackReport.jsx'))
// Lazy for the same reason: only pressing Switch to read-write needs it.
const LazyReadOnly = lazy(() => import('../components/ReadOnlySwitch.jsx'))
// f is a stream flow; res is what to word, its done frame unless given.
const CheckedAgainst = ({ f, res = f.result }) => f.status === 'previewed' && <Suspense><LazyChecked res={res} /></Suspense>
// The one preview look (WritePreview.jsx, mockup A 1) for the network and site
// forms: one line per thing the run makes. Fetched only once shown.
const LazyWritePreview = lazy(() => import('../components/WritePreview.jsx'))
const LazyDeskPreview = lazy(() => import('../components/DeskPreview.jsx'))

// lib/writeFailure.js WRITE_UNKNOWN, written out because importing that file
// puts #provision over tests/bundle-budget.spec.ts. wording.test.js keeps them equal.
const WRITE_UNKNOWN = 'Bloxsmith did not get an answer, so this may or may not have happened. Refresh and check before trying again.'

const inputCls = `${FIELD_CLS} w-full`

// ---------- write permission ----------
//
// Apply changes the customer's tenant, and the server refuses it unless that
// tenant has been marked writable (go/internal/server/writelock.go). Preview is
// a dry run that changes nothing, so the lock lets it through on a read-only
// tenant. EventSource cannot read a refusal's body, so without this an Apply on
// a read-only tenant only ever said "Stream connection error". The page now
// reads the same /api/vault/write-target the Settings panel reads, says up
// front when the tenant is read-only, and offers the same switch.
//
// Three outcomes stay distinct, as in Settings: writable, read-only, and "could
// not tell where a write would land". The last is not read-only; it is unknown.
const WriteTarget = createContext(null)

function useWriteTarget() {
  const [state, setState] = useState({ loading: true, data: null, error: null })
  const load = useCallback(async () => {
    const r = await authFetch('/api/vault/write-target', { cache: 'no-store' })
    if (r.ok && r.data) setState({ loading: false, data: r.data, error: null })
    else setState((prev) => ({ loading: false, data: prev.data, error: 'Could not read whether this tenant allows changes.' }))
  }, [])
  useEffect(() => {
    // Read again when the permission or the account changes anywhere in the app.
    const moved = () => { setState({ loading: true, data: null, error: null }); load() }
    load()
    window.addEventListener('bx:write-target', load)
    window.addEventListener('bx:tenant-changed', moved)
    return () => { window.removeEventListener('bx:write-target', load); window.removeEventListener('bx:tenant-changed', moved) }
  }, [load])
  const d = state.data
  const readOnly = !!(d && d.known && d.writable === false)
  const name = d?.label || d?.tenant || 'This tenant'
  // The same shape useReadOnly gives, for the account line and its checks.
  const failed = !!state.error
  const tenant = useMemo(() => sure({ read: state.loading ? 'checking' : failed ? 'failed' : 'known', name, id: d?.tenant, readOnly, reload: load }),
    [state.loading, failed, name, d?.tenant, readOnly, load])
  return { ...state, readOnly, name, tenant, reload: load }
}

function WriteAccessBanner({ isAdmin }) {
  const wt = useContext(WriteTarget)
  const [confirming, setConfirming] = useState(false)
  if (!wt || wt.loading) return null
  if (wt.error && !wt.data) return <div className="mb-4 text-note" style={{ color: COLORS.warn }}>{wt.error}</div>
  if (wt.data && !wt.data.known) {
    return (
      <div className="mb-4 text-note" style={{ color: COLORS.warn }}>
        Could not tell which tenant a change would land in, so Apply will be refused: {wt.data.reason}
      </div>
    )
  }
  if (!wt.readOnly) return null

  return (
    <div role="status" className="mb-4 rounded-surface border px-3 py-2.5 text-copy" style={{ borderColor: 'var(--color-warn)' }}>
      <p>
        <strong>{wt.name} is read-only.</strong> Preview works, because it changes nothing. Apply is off until the tenant is switched to read-write.
      </p>
      {!isAdmin ? (
        <p className="text-note text-muted mt-1">An admin can switch it to read-write in Settings.</p>
      ) : !confirming ? (
        <Button className="mt-2" onClick={() => setConfirming(true)} label="Switch to read-write" />
      ) : (
        <Suspense><LazyReadOnly wt={wt} onClose={() => setConfirming(false)} /></Suspense>
      )}
    </div>
  )
}

// useRole reads /api/whoami through authFetch, not useApi. The server answers
// "admin" only when X-Auth-Token matches DASHBOARD_TOKEN, and useApi sends no
// token, so on a token deployment an admin read as "viewer" and lost the admin
// controls. It reads again when the token changes in Settings (the sheet opens
// over this tab), and retries a failed read instead of staying "viewer".
// null until the server answers: an unknown role is shown as nothing, never
// as "viewer" beside a header that says changes are allowed.
function useRole() {
  const [role, setRole] = useState(null)
  useEffect(() => {
    let alive = true
    let seq = 0
    let timer
    const load = async () => {
      clearTimeout(timer)
      const mine = ++seq
      const r = await authFetch('/api/whoami', { cache: 'no-store' })
      // A token typed one key at a time fires one read per key; keep the newest.
      if (!alive || mine !== seq) return
      if (r.ok && r.data?.role) setRole(r.data.role)
      else timer = setTimeout(load, 5000)
    }
    load()
    window.addEventListener('bx:token-changed', load)
    return () => {
      alive = false
      clearTimeout(timer)
      window.removeEventListener('bx:token-changed', load)
    }
  }, [])
  return role
}

// The full form under More options on Automate: mode is 'subnet' (Make a new
// network), 'site' (Build a site) or 'seed' (Build a demo). seed
// is what was typed on the short form.
export default function Provision({ mode, seed }) {
  const role = useRole()
  const isAdmin = role === 'admin'
  const writeTarget = { ...useWriteTarget(), draftAccount: useDraftAccount() }

  return (
    <WriteTarget.Provider value={writeTarget}>
    <PageRail narrow>
    <div data-provision-page="" className="pt-3">
      <div className="flex justify-end mb-1">
        {role && (
          <span
            data-role-badge=""
            className="text-note font-medium px-2 py-0.5 rounded-mark"
            // A role is not a state. This was green for an admin, amber for an
            // operator and RED for a viewer, so somebody with read access was
            // shown the colour this app uses for a failure.
            style={{ background: 'var(--pill-neutral-bg)', color: 'var(--pill-neutral-fg)' }}
          >
            {role.charAt(0).toUpperCase() + role.slice(1)}
          </span>
        )}
      </div>

      <WriteAccessBanner isAdmin={isAdmin} />

      {mode === 'subnet' ? <SubnetMode seed={seed} /> : mode === 'site' ? <SiteMode isAdmin={isAdmin} seed={seed} /> : <SeedMode isAdmin={isAdmin} />}
    </div>
    </PageRail>
    </WriteTarget.Provider>
  )
}

// ---------- shared stream flow ----------
//
// Every provision and teardown path is the same server-sent-event stream with a
// dry flag, so they share one driver instead of five near-identical copies of
// the EventSource wiring. Preview runs with dry=1 and lands in 'previewed';
// Apply re-runs the identical query with dry=0.
//
// Note the honest limit: the server re-plans on apply, so unlike the
// request/response surfaces this cannot submit the exact bytes you previewed.
// What it does guarantee is that the inputs are unchanged — markStale hides
// Apply the moment any field moves — so the plan is regenerated from the same
// request, not a silently different one.

// kept: a run that changes things stays in streamStore.js while this page is
// closed, so coming back shows it and it cannot be started a second time.
// job: whose sent mark a build sets (runMark.js). A teardown makes nothing
// twice, so it has none, and it stays open to clear up after a build in doubt.
function useStreamFlow(path, kept = false, job = '') {
  const sent = useRunMark(job, useContext(WriteTarget).draftAccount)
  const key = kept ? path : ''
  const [store] = useState(() => streamStore(key))
  const state = useSyncExternalStore(store.subscribe, store.get)
  const writeTarget = useContext(WriteTarget)
  const { status, stale, log, rows, result, error, live } = state
  // The failure frame carries a rollback report alongside the error string.
  // Keeping only the string threw away the one fact the operator needs most —
  // what cleanup could NOT delete, i.e. what is still live on their network —
  // and sent them to the audit log to find it.
  const { rollback } = state

  useEffect(() => { holdStream(key, store); return () => leaveStream(key, store) }, [key, store])

  // A build in doubt, from here or any other form or tab, takes the preview with it.
  const stuck = sent.stuck && status !== 'busy'
  useEffect(() => { if (stuck && status === 'previewed') store.set({ status: 'idle' }) }, [stuck, status, store])

  // Inputs changed while a preview is running: its plan is for the old inputs.
  function markStale() {
    if (store.es) store.changed = true
    else if (status === 'previewed') store.set({ stale: true })
  }

  // The account the preview named goes back with the change, and the server
  // refuses it on any other (desk.go refuseStream).
  const previewed = status === 'previewed' ? result?.account : undefined
  const stop = status === 'previewed' ? accountStop(writeTarget?.tenant, previewed) : ''

  // what: the site or the regions of a build, for its mark.
  function run(qs, dry, about = null, what = '') {
    if (store.get().status === 'busy' || store.es) return
    if (job && sent.check()) return
    // A read-only tenant refuses an Apply before it starts, and the browser
    // hides the reason. Say it instead of opening a stream. A Preview (dry run)
    // is let through by the server, so it is not stopped here.
    if (!dry && writeTarget?.readOnly) {
      store.set({ error: `${writeTarget.name} is read-only, so nothing was sent. Switch it to read-write at the top of this page.` })
      return
    }
    if (!dry && stop) { store.set({ error: stop }); return }
    const account = !dry && previewed !== undefined ? `&account=${encodeURIComponent(previewed)}` : ''
    store.set({ ...FRESH_RUN, status: 'busy', live: !dry, about })
    store.changed = false
    // withToken: EventSource can't send X-Auth-Token, so a token deployment
    // needs the ?token= query fallback or the stream 403s.
    if (job && !dry) sent.begin(what)
    const es = new EventSource(withToken(withChangeRef(`${path}?${qs}${account}`)))
    store.es = es
    // Closed at once, also when it broke off: the browser would otherwise open
    // the same address again by itself, and that address is the build.
    const end = (next) => {
      store.es?.close(); store.es = null; store.set({ status: next })
      if (!job || dry) return
      const how = runEnd(store.get())
      if (how) sent.end(how === 'made')
      else sent.keep()
    }
    es.onmessage = (e) => {
      let j = null
      try { j = JSON.parse(e.data) } catch { return }
      store.set((s) => applyFrame(s, j))
      if (j?.incomplete || (j?.template && !j.done)) return
      if (j?.error || j?.check_failed) end('idle')
      else if (j?.done) {
        store.set({ stale: dry && store.changed })
        end(dry ? 'previewed' : 'applied')
      }
    }
    es.onerror = () => {
      if (!store.es) return
      store.set((s) => ({ cut: true, error: s.error || `${dry ? 'The server closed the connection before sending anything.' : WRITE_UNKNOWN} If this tenant was just made read-only, the notice at the top of this page says so.` }))
      end('idle')
      // The permission may have changed since the page loaded; re-read it so
      // the notice at the top reflects what the server just enforced.
      writeTarget?.reload()
    }
  }

  return { status, stale, log, rows, result, error, rollback, live, about: state.about, cut: !!state.cut, refused: !!state.refused, partials: state.partials, stop, running: live && status === 'busy', markStale, run, stuck, forget: sent.forget }
}

// Preview and the button of a build. While an earlier one is in doubt there is
// the warning and Start another instead, above what this run said. going is the
// server saying that one is still running, which says it better.
function BuildButtons({ f, going = '', children, ...props }) {
  if (!f.stuck || going) return <PreviewApply {...props}>{children}</PreviewApply>
  return <><JobStop flow={{ doubt: DOUBT, forget: f.forget }} /><PreviewApply {...props} status="idle" part="outcome">{children}</PreviewApply></>
}

// What cleanup could not undo (RollbackReport.jsx), fetched only for a run that failed.
const Rollback = ({ report }) => report && <Suspense><LazyRollback report={report} /></Suspense>
const Warn = (p) => <div {...p} className="text-copy font-semibold" style={{ color: COLORS.warn }} />

// ---------- log rendering ----------

// blockedBy names the list that failed to load, so the log does not invite a
// run that cannot start.
function LogView({ log, doneLabel, blockedBy = '' }) {
  if (log.length === 0) return <Empty>{blockedBy ? `Nothing can run until the ${blockedBy} load.` : 'Output appears here when you preview or apply.'}</Empty>
  return (
    <div role="log" aria-live="polite" tabIndex={0} aria-label="Run output" className="font-mono text-note flex flex-col gap-0.5 max-h-[280px] overflow-auto">
      {log.map((l, i) => (
        <div key={i} style={{ color: l.error ? 'var(--color-crit)' : l.done ? 'var(--color-ok)' : 'var(--color-muted)' }}>
          {l.error ? `✕ ${l.error}` : l.done ? `✓ ${doneLabel || 'done'}` : l.step || JSON.stringify(l)}
        </div>
      ))}
    </div>
  )
}

function RowsRollup({ rows, failedLabel }) {
  const rs = Object.values(rows)
  const total = Object.keys(rows).length
  const failed = rs.filter((r) => r?.error).length
  const unknown = rs.filter((r) => r?.phase === 'unconfirmed').length
  const done = rs.filter((r) => r && !r.error).length - unknown
  if (total === 0) return <Empty>Per-template status appears here once the run starts.</Empty>
  return (
    <div className="flex flex-col gap-0.5">
      <div className="font-mono text-note" style={{ color: failed ? 'var(--color-crit)' : 'var(--color-muted)' }}>
        {done}/{total} done{unknown ? ` · ${unknown} result unknown` : ''}{failed ? ` · ${failed} ${failedLabel || 'failed'}` : ''}
      </div>
      {Object.entries(rows).filter(([, r]) => r?.error).map(([tpl, r]) => (
        <div key={tpl} className="font-mono text-note" style={{ color: COLORS.crit }}>
          ✕ {tpl}: {r.error}
        </div>
      ))}
    </div>
  )
}

const previewMsg = (verb) => `Preview only — nothing has been written. Review the plan, then ${verb}.`

// runOutcome classifies a finished seed/teardown-seed run from the terminal
// stream frame's explicit counts (backend now ships succeeded/failed/skipped/
// total ints alongside the raw summary arrays — see terminalFrame in
// provision.go). Before this, the UI had only `done`, so a run where every
// template failed rendered the exact same success banner as one where every
// template succeeded. total === 0 (nothing selected) is legitimate, not a
// failure — it reads as 'success' below.
function runOutcome(result) {
  if (!result) return null
  const succeeded = result.succeeded ?? 0
  const failed = result.failed ?? 0
  const skipped = result.skipped ?? 0
  const total = result.total ?? (succeeded + failed + skipped)
  if (total > 0 && failed === total) return { kind: 'failed', succeeded, failed, skipped, total }
  if (failed > 0) return { kind: 'partial', succeeded, failed, skipped, total }
  return { kind: 'success', succeeded, failed, skipped, total }
}

// What a run that changes things is for, kept with it while its page is closed.
const aboutRun = (what, space, tenant) => `${what}, in ${space || "the template's own IP space"}, on ${accountWords(tenant).connection}`
const RunLine = ({ f, says }) => f.about && (f.running || f.status === 'applied' || f.error) && <p role="status" data-run-about="" className="text-copy">{f.running ? `${says} ${f.about}. You can leave this page; it keeps going.` : `Last run: ${f.about}.`}</p>

// ---------- subnet mode ----------

function SubnetMode({ seed }) {
  const spaceOpts = useSpaceOptions()
  const spaces = spaceOpts.options
  const [space, setSpace] = useState(seed.space || '')
  // Start on your space when the ranked list names one, never over a choice.
  useEffect(() => { if (!space && spaceOpts.top) setSpace(spaceOpts.top) }, [space, spaceOpts.top])
  const blocksApi = useApi(space ? `/api/ipam/blocks?space=${encodeURIComponent(space)}` : null)
  const blocks = blocksApi.data?.blocks ?? []
  const [block, setBlock] = useState(seed.block || '')
  const [cidr, setCidr] = useState(seed.cidr || 24)
  const [name, setName] = useState(seed.name || '')
  const [comment, setComment] = useState('')
  const [makeZone, setMakeZone] = useState(false)

  const flow = useStreamFlow('/api/provision/stream', false, 'network')

  function qs(dry) {
    return new URLSearchParams({
      space, block, cidr: String(cidr || 24), name, comment,
      make_zone: makeZone ? '1' : '0', dry: dry ? '1' : '0',
    }).toString()
  }

  const subnet = flow.result?.subnet

  return (
    // One saved arrangement PER MODE, not per tab. Provision renders a
    // different grid for each mode and only one is ever mounted, so a single
    // shared key would make each mode's save overwrite the others' order with
    // a list naming only its own panels.
    <CardGrid layoutKey="provision-subnet">
      <Card key="provision-subnet-request" title="Request" panelId="provision-subnet-request" span={6}>
        <div data-form-cols="" className="flex flex-col gap-3">
          <Field group label="IP space">
            <FilterSelect
              label="IP space"
              value={space}
              onChange={(v) => { setSpace(v); setBlock(''); flow.markStale() }}
              placeholder={spaceOpts.loading ? 'Loading IP spaces…' : 'Pick an IP space'}
              options={spaces}
            />
            <FetchError error={spaceOpts.error} stale={spaces.length > 0} what="IP spaces" />
          </Field>
          <Field group label="Address block">
            {/* Keyed on the space, so a search typed for one space's blocks is
                cleared when the space changes. Disabled while the new space's
                blocks load, and after that load fails: useApi keeps the last
                list it had, which can be the previous space's, so it stays on
                screen under the "may be out of date" warning but cannot be
                picked from. */}
            <FilterSelect
              key={space}
              label="Address block"
              value={block}
              onChange={(v) => { setBlock(v); flow.markStale() }}
              disabled={!space || blocksApi.loading || !!blocksApi.error}
              placeholder={!space ? 'Pick an IP space first' : blocksApi.loading ? 'Loading address blocks…' : 'Pick an address block'}
              options={blocks.map((b) => ({ value: b.id, label: b.name || (b.address ? withSize(b.address + (b.cidr ? `/${b.cidr}` : '')) : String(b.cidr ?? '')) }))}
            />
            <FetchError error={blocksApi.error} stale={blocks.length > 0} what="address blocks" />
          </Field>
          <DevicesInput prefix={cidr} onPrefix={(p) => { setCidr(p); flow.markStale() }} />
          <Field label="Name">
            <TextInput {...MACHINE_TEXT} className={inputCls} value={name} onChange={(e) => { setName(e.target.value); flow.markStale() }} placeholder="e.g. branch-office" />
          </Field>
          <Field label="Comment (optional)">
            <TextInput className={inputCls} value={comment} onChange={(e) => { setComment(e.target.value); flow.markStale() }} />
          </Field>
          <CheckRow checked={makeZone} onChange={(v) => { setMakeZone(v); flow.markStale() }} label="Create matching DNS zone" />

          <div>
            {!spaceOpts.loading && !spaceOpts.error && spaces.length === 0 && <Empty>No IP spaces yet.</Empty>}
            {space && !blocksApi.loading && !blocksApi.error && blocks.length === 0 && <Empty>No address blocks yet.</Empty>}
          </div>

          <BuildButtons f={flow}
            status={flow.status}
            stale={flow.stale}
            disabled={!space || !cidr}
            needs={[!space && 'pick an IP space', !cidr && 'enter how many devices need an address']}
            applyDisabled={!!flow.stop}
            applyNote={flow.stop}
            onPreview={() => flow.run(qs(true), true)}
            onApply={() => flow.run(qs(false), false)}
            applyLabel="Provision"
            busyLabel="Running…"
            error={flow.error}
            message={
              flow.status === 'previewed' ? (subnet ? null : previewMsg('Provision'))
                : flow.status === 'applied' ? `Provisioned — subnet ${subnet?.address || subnet?.id || ''}`
                : null
            }
          >
            {(apply) => (
              <>
                {flow.status === 'previewed' && (subnet?.address
                  ? <Suspense><SubnetPreview res={flow.result} cidr={cidr} name={name.trim()} makeZone={makeZone} apply={apply} /></Suspense>
                  : <CheckedAgainst f={flow} />)}
                <Rollback report={flow.rollback} />
              </>
            )}
          </BuildButtons>
        </div>
      </Card>

      <Card key="provision-subnet-log" title="Live log" panelId="provision-subnet-log" span={6}>
        <LogView log={flow.log} doneLabel={flow.status === 'previewed' ? 'plan complete — nothing written' : 'done'}
          blockedBy={spaceOpts.error && spaces.length === 0 ? 'IP spaces' : ''} />
      </Card>

      {flow.status === 'applied' && subnet && (
        <Card key="provision-subnet-result" title="Result" panelId="provision-subnet-result" span={6}>
          <div className="font-mono text-note">
            Subnet id: {subnet.id ?? '—'} · {withSize((subnet.address || '') + (subnet.cidr ? `/${subnet.cidr}` : ''))}
          </div>
        </Card>
      )}
    </CardGrid>
  )
}

// The network form's preview: the network, and the reverse zone when
// "Create matching DNS zone" is ticked (provision.go makes it after the
// network), each a line the run always makes.
function SubnetPreview({ res, cidr, name, makeZone, apply }) {
  const net = networkLines({ res: { would_create: { address: res.subnet.address } }, cidr: res.subnet.cidr || cidr, name })
  const lines = [...net.lines]
  const tech = [...net.tech]
  if (makeZone) {
    lines.push({ key: 'zone', fixed: true, title: `Make the reverse DNS zone for ${net.about.what}`,
      sub: 'So looking up an address in it finds its name.' })
    tech.push(`Create the reverse DNS zone for ${net.about.what}`)
  }
  return <LazyWritePreview lines={lines} tech={tech} checkedRes={res} about={{ what: net.about.what }} apply={apply} />
}

// ---------- site mode ----------

// A template is a site template unless the server says otherwise. Older
// servers sent no type, and every file they listed was a site.
const isSiteTemplate = (t) => !t.type || t.type === 'site'
const REGION_WORDS = { Americas: 'Americas', EMEA: 'Europe', APAC: 'Asia Pacific' }
// "Americas lab (amer-lab)": region and kind first, the site name after.
function templateTitle(t) {
  const where = REGION_WORDS[t.region] || t.region || ''
  const what = [where, t.environment].filter(Boolean).join(' ')
  return what ? `${what} (${t.site || t.name})` : (t.site || t.name)
}

function SiteMode({ isAdmin, seed }) {
  const spacesApi = useApi('/api/ipam/spaces', SHARE_PICKER)
  const spaces = spacesApi.data?.spaces ?? []
  const templatesApi = useApi('/api/templates', SHARE_PICKER)
  const templates = Array.isArray(templatesApi.data) ? templatesApi.data : []

  const [siteSpace, setSiteSpace] = useState('')
  const [siteTemplate, setSiteTemplate] = useState(seed.template || '')
  const [tdConfirm, setTdConfirm] = useState('')

  const build = useStreamFlow('/api/provision/site/stream', false, 'branch')
  const teardown = useStreamFlow('/api/teardown/site/stream', true)
  const torn = teardown.result?.result
  // Set while the server says a run is still going after this page lost touch.
  const [elsewhere, setElsewhere] = useState('')
  const siteTenant = useContext(WriteTarget).tenant
  // A build in doubt: the server may know it is still running, or how it ended.
  const [asked, setAsked] = useState(false)
  if (build.stuck && !asked) setAsked(true)

  function baseQs(dry) {
    const q = new URLSearchParams({ template: siteTemplate, dry: dry ? '1' : '0' })
    if (siteSpace) q.set('ip_space', siteSpace)
    return q
  }
  function tdQs(dry) {
    const q = baseQs(dry)
    if (!dry) q.set('confirm', tdConfirm.trim())
    return q.toString()
  }

  function onInput(fn) {
    return (v) => { fn(v); build.markStale(); teardown.markStale() }
  }

  const built = build.result?.result
  // The server's confirm rule compares against the site name in this preview,
  // which can differ from the template's name.
  const tdSite = teardown.status === 'previewed' && !teardown.stale ? teardown.result?.result?.site || '' : ''

  return (
    // Its own key, for the reason spelled out on the subnet grid above.
    <CardGrid layoutKey="provision-site">
      <Card key="provision-site-request" title="Request" panelId="provision-site-request" span={6}>
        <div data-form-cols="" className="flex flex-col gap-3">
          <Field group label="IP space (optional)">
            <FilterSelect
              label="IP space (optional)"
              value={siteSpace}
              onChange={(v) => onInput(setSiteSpace)(v)}
              placeholder="The template's own IP space"
              options={spaces.map((sp) => ({ value: sp.name, label: sp.name }))}
            />
            <FetchError error={spacesApi.error} stale={spaces.length > 0} what="IP spaces" />
          </Field>
          <Field label="Template">
            <Select className={inputCls} value={siteTemplate} onChange={(e) => onInput(setSiteTemplate)(e.target.value)}>
              <option value="">{templatesApi.loading ? 'Loading templates…' : 'Pick a template'}</option>
              {templates.filter(isSiteTemplate).map((t) => (
                <option key={t.name} value={t.name} disabled={t.valid === false}>
                  {templateTitle(t)}{t.valid === false ? ' (invalid)' : ''}
                </option>
              ))}
            </Select>
            {siteTemplate && <span data-template-file="" className="text-note text-muted">File: {siteTemplate}</span>}
          </Field>
          {templates.some((t) => !isSiteTemplate(t)) && (
            <div data-other-templates="" className="text-note text-muted">
              Other template files, not sites, so not offered here:{' '}
              {templates.filter((t) => !isSiteTemplate(t)).map((t) => t.name).join(', ')}
            </div>
          )}

          {/* "(invalid)" in the dropdown cannot tell a typo in the YAML from a
              permission bit, and those need completely different fixes. These
              entries used to be dropped by the server entirely, so the list was
              just shorter than the directory and there was nothing to act on. */}
          {templateScanErrors(templates).length > 0 && (
            <div className="flex flex-col gap-0.5">
              <div className="text-note text-muted">Could not be read:</div>
              {templateScanErrors(templates).map((s) => (
                <div key={s.key} className="font-mono text-note" style={{ color: COLORS.crit }}>
                  ✕ {s.name} — {s.reason}
                </div>
              ))}
            </div>
          )}

          <div>
            <FetchError error={templatesApi.error} stale={templates.length > 0} what="site templates" />
            {!spacesApi.loading && !spacesApi.error && spaces.length === 0 && <Empty>No IP spaces yet.</Empty>}
            {!templatesApi.loading && !templatesApi.error && templates.length === 0 && <Empty>No site templates are installed. They come with the app's full release download.</Empty>}
          </div>

          {asked && <RegionalJob at="site" here={build.running || teardown.running} mine={build.live && !build.cut && !build.refused} onGoing={setElsewhere} />}
          <BuildButtons f={build} going={elsewhere}
            status={build.status}
            stale={build.stale}
            disabled={!siteTemplate || !!elsewhere}
            needs={[!siteTemplate && 'pick a site template', elsewhere]}
            applyDisabled={!!build.stop}
            applyNote={build.stop}
            onPreview={() => build.run(baseQs(true).toString(), true)}
            onApply={() => build.run(baseQs(false).toString(), false, null, built?.site)}
            applyLabel="Provision site"
            busyLabel="Running…"
            error={build.error}
            message={
              build.status === 'previewed' ? (built ? null : previewMsg('Provision site'))
                : build.status === 'applied' ? 'Site provisioned.'
                : null
            }
          >
            {(apply) => (
              <>
                {build.status === 'previewed' && (built
                  ? <Suspense><LazyDeskPreview kind="site" res={built} apply={apply} /></Suspense>
                  : <CheckedAgainst f={build} res={built} />)}
                <Rollback report={build.rollback} />
              </>
            )}
          </BuildButtons>
        </div>
      </Card>

      <Card key="provision-site-log" title="Live log" panelId="provision-site-log" span={6}>
        <LogView log={build.log} doneLabel={build.status === 'previewed' ? 'plan complete — nothing written' : 'done'}
          blockedBy={templatesApi.error && templates.length === 0 ? 'site templates' : ''} />
      </Card>

      {/* Its own card, and NOT gated on 'applied': the Result card below only
          renders once the site has been written, and a preview is the run where
          learning a DHCP range cannot be placed still costs nothing. */}
      {dhcpSkips(built).length > 0 && (
        <Card key="provision-site-dhcp-skips" title="DHCP ranges not created" panelId="provision-site-dhcp-skips" span={6}>
          <div className="flex flex-col gap-0.5">
            {dhcpSkips(built).map((s) => (
              <div key={s.key} className="font-mono text-note" style={{ color: COLORS.crit }}>
                ✕ {s.name}{s.subnet ? <> on <ItemLink kind="network" value={s.subnet} /></> : ''}{s.range ? ` (${s.range})` : ''} — {s.reason}
              </div>
            ))}
          </div>
        </Card>
      )}

      {build.status === 'applied' && built && (
        <Card key="provision-site-result" title="Result" panelId="provision-site-result" span={6}>
          {built.skipped ? (
            <div className="font-mono text-note text-muted">Skipped — {built.skip_reason || 'already provisioned'}.</div>
          ) : (
            <div className="font-mono text-note flex flex-col gap-0.5">
              <div><span className="text-muted">Block: </span>{built.block_address || '—'}</div>
              <div><span className="text-muted">DNS zone: </span>{built.dns_zone_fqdn || '—'}</div>
              <div>
                <span className="text-muted">Subnets: </span>{(built.subnets || []).length} ·{' '}
                <span className="text-muted">DHCP ranges: </span>{(built.dhcp_ranges || []).length} ·{' '}
                <span className="text-muted">Hosts: </span>{(built.hosts || []).length}
              </div>
            </div>
          )}
        </Card>
      )}

      <Card key="provision-site-teardown" title="Tear down this site" note="permanently deletes its provisioned objects" panelId="provision-site-teardown" span={6}>
        <div data-form-cols="" className="flex flex-col gap-3">
          {isAdmin ? (
            <>
              <Field label="Type the site name to confirm">
                <TextInput {...MACHINE_TEXT} className={inputCls} value={tdConfirm} onChange={(e) => setTdConfirm(e.target.value)} placeholder={tdSite || 'site name'} />
              </Field>
              <p className="text-note text-muted">
                {tdSite ? <>Site name: <span className="font-mono text-txt">{tdSite}</span></> : 'Press Preview to see the site name.'}
              </p>
            </>
          ) : (
            <div className="text-note" style={{ color: COLORS.warn }}>Admin (dashboard token) required for live teardown</div>
          )}

          <PreviewApply
            status={teardown.status}
            stale={teardown.stale}
            disabled={!siteTemplate}
            needs={[!siteTemplate && 'pick a site template']}
            applyDisabled={!isAdmin || !tdSite || tdConfirm.trim() !== tdSite || !!teardown.stop}
            applyNote={teardown.stop ? teardown.stop : !isAdmin ? 'admin required' : tdSite ? `type ${tdSite} to confirm` : 'the preview did not name the site'}
            onPreview={() => teardown.run(tdQs(true), true)}
            onApply={() => teardown.run(tdQs(false), false, aboutRun(tdSite, siteSpace, siteTenant))}
            applyLabel="Tear down this site"
            busyLabel="Running…"
            destructive
            error={teardown.error}
            message={
              teardown.status === 'previewed' ? previewMsg('Tear down this site')
                : teardown.status === 'applied' ? 'Teardown complete.'
                : null
            }
          >
            {teardown.status === 'previewed' && <Suspense><RealAccount tenant={siteTenant} /><TeardownItems log={teardown.log} /></Suspense>}
            <RunLine f={teardown} says="Deleting" />
            {!asked && teardown.cut && teardown.live && <RegionalJob at="site" onGoing={setElsewhere} />}
            {teardown.live && !teardown.running && !teardown.refused && teardown.error && <Suspense>
              <RunOutcome kind="remove" rows={{}} cut={teardown.cut} failed log={teardown.log} partials={teardown.partials} going={!!elsewhere} press="Tear down this site" /></Suspense>}
          </PreviewApply>
        </div>
      </Card>

      {teardown.log.length > 0 && (
        <Card key="provision-site-teardown-log" title="Teardown log" panelId="provision-site-teardown-log" span={6}>
          <LogView log={teardown.log} doneLabel={teardown.status === 'previewed' ? 'plan complete — nothing deleted' : 'done'} />
        </Card>
      )}
      {torn && (
        <Card key="provision-site-teardown-result" title={teardown.status === 'previewed' ? 'Teardown plan' : 'Teardown result'} panelId="provision-site-teardown-result" span={6}>
          <div className="font-mono text-note flex flex-col gap-0.5">
            <div><span className="text-muted">Site: </span><ItemLink kind="site" value={torn.site || siteTemplate} /></div>
            <div>
              <span className="text-muted">DNS zone: </span>{torn.dns_zone_deleted ? torn.dns_zone_fqdn || '—' : <ItemLink kind="zone" value={torn.dns_zone_fqdn} />}{' '}
              {torn.dns_zone_deleted ? '(deleted)' : torn.dns_zone_unknown ? '(result unknown)' : '(kept)'}
            </div>
            <div>
              <span className="text-muted">Subnets: </span>{(torn.subnets_deleted || []).length} ·{' '}
              <span className="text-muted">DHCP ranges: </span>{(torn.dhcp_ranges_deleted || []).length} ·{' '}
              <span className="text-muted">Hosts: </span>{(torn.hosts_deleted || []).length} deleted
            </div>
            {(torn.reverse_zones_deleted || []).map((z) => (
              <div key={z.id}><span className="text-muted">Reverse zone: </span>{z.fqdn} (deleted)</div>
            ))}
            {(torn.reverse_zones_kept || []).map((z) => (
              <div key={z.id}><span className="text-muted">Reverse zone: </span><ItemLink kind="zone" value={z.fqdn} /> (kept: {z.reason})</div>
            ))}
            {torn.unconfirmed_note && <div style={{ color: COLORS.warn }}>{torn.unconfirmed_note}</div>}
            {teardown.status === 'previewed' && <div style={{ color: COLORS.warn }}>Preview — nothing was deleted.</div>}
          </div>
        </Card>
      )}
    </CardGrid>
  )
}

// ---------- seed demo mode ----------

// "Americas (AMER): sites amer-hq, amer-lab", from the templates the seed runs.
// A cloud is named by its own word only: "AWS: sites aws-us-east".
function seedRegionLabel(r, templates) {
  const sites = (Array.isArray(templates) ? templates : [])
    .filter((t) => t.name.startsWith(`${r}/`) && isSiteTemplate(t)).map((t) => t.site).filter(Boolean)
  const name = SEED_CLOUDS[r] || `${SEED_REGIONS[r]} (${r.toUpperCase()})`
  return sites.length ? `${name}: sites ${sites.join(', ')}` : name
}

function SeedMode({ isAdmin }) {
  const seedTemplates = useApi('/api/templates', SHARE_PICKER)
  const spacesApi = useApi('/api/ipam/spaces', SHARE_PICKER)
  const spaces = spacesApi.data?.spaces ?? []

  const [regions, setRegions] = useState({ amer: true, emea: true, apac: true, aws: false, azure: false, gcp: false })
  const [seedSpace, setSeedSpace] = useState('')
  const [tdConfirm, setTdConfirm] = useState('')

  const seed = useStreamFlow('/api/provision/seed-demo/stream', true, 'demo')
  const teardown = useStreamFlow('/api/teardown/seed-demo/stream', true)

  // A job this page did not start itself: after a reload, or in another tab.
  const [elsewhere, setElsewhere] = useState('')
  const here = seed.running || teardown.running
  const shown = (f) => f.live && !f.cut && !f.refused

  const regionList = Object.keys(regions).filter((r) => regions[r])

  function baseQs(dry) {
    const q = new URLSearchParams({ dry: dry ? '1' : '0', regions: regionList.join(',') })
    if (seedSpace) q.set('ip_space', seedSpace)
    return q
  }
  function tdQs(dry) {
    const q = baseQs(dry)
    q.set('confirm', dry ? '' : 'DELETE')
    return q.toString()
  }
  function touch() { seed.markStale(); teardown.markStale() }

  const seedOutcome = runOutcome(seed.result)
  const teardownOutcome = runOutcome(teardown.result)
  const tdNote = teardown.result?.unconfirmed_note
  const seedEnd = seed.status === 'applied' && seedOutcome?.kind
  const tdEnd = teardown.status === 'applied' && teardownOutcome?.kind

  const tenant = useContext(WriteTarget).tenant
  const picked = regionList.map((r) => SEED_CLOUDS[r] || SEED_REGIONS[r]).join(', ')
  const about = () => aboutRun(picked, seedSpace, tenant)
  // One at a time: a run still going is never started again or torn down.
  const wait = (f) => f.running && `wait until the demo data for ${f.about} is ${f === seed ? 'made' : 'deleted'}`
  const outcome = (f, kind) => f.live && !f.running && !f.refused && (f.status === 'applied' || f.cut) && <Suspense><RunOutcome kind={kind} rows={f.rows} cut={f.cut} log={f.log} partials={f.partials} going={!!elsewhere} press={kind === 'make' ? 'Make demo data' : 'Tear down demo'} /></Suspense>

  return (
    // Its own key, for the reason spelled out on the subnet grid above.
    <CardGrid layoutKey="provision-seed">
      <Card key="provision-seed-request" title="Multi-region demo data" panelId="provision-seed-request" span={6}>
        <div className="text-note text-dim mb-3">
          Provisions a full set of demo sites, subnets, and zones across the selected regions from the template
          library. Preview the plan before writing real objects — this creates a lot of them.
        </div>
        <Suspense><RealAccount tenant={tenant} note="Regional sites creates and deletes real items in Infoblox." />
          <RegionalJob at="regional" here={here} mine={shown(seed) || shown(teardown)} onGoing={setElsewhere} /></Suspense>
        <div data-form-cols="" className="flex flex-col gap-3">
          {['amer', 'emea', 'apac', 'aws', 'azure', 'gcp'].map((r) => (
            <CheckRow
              key={r}
              checked={!!regions[r]}
              onChange={(v) => { setRegions((prev) => ({ ...prev, [r]: v })); touch() }}
              label={seedRegionLabel(r, seedTemplates.data)}
            />
          ))}
          <Field group label="IP space (optional)">
            <FilterSelect
              label="IP space (optional)"
              value={seedSpace}
              onChange={(v) => { setSeedSpace(v); touch() }}
              placeholder="The template's own IP space"
              options={spaces.map((sp) => ({ value: sp.name, label: sp.name }))}
            />
            <FetchError error={spacesApi.error} stale={spaces.length > 0} what="IP spaces" />
          </Field>

          <div>
            {!spacesApi.loading && !spacesApi.error && spaces.length === 0 && <Empty>No IP spaces yet.</Empty>}
          </div>

          <BuildButtons f={seed} going={elsewhere}
            status={seed.status}
            stale={seed.stale}
            disabled={!regionList.length || teardown.running || !!elsewhere}
            needs={[!regionList.length && 'pick at least one region', wait(teardown), elsewhere]}
            applyDisabled={!!seed.stop}
            applyNote={seed.stop}
            onPreview={() => seed.run(baseQs(true).toString(), true)}
            onApply={() => seed.run(baseQs(false).toString(), false, about(), regionList.join())}
            applyLabel="Make demo data"
            busyLabel="Running…"
            error={
              seed.error ||
              (seedEnd === 'failed'
                ? `Demo data failed — 0 of ${seedOutcome.total} template(s) succeeded.`
                : null)
            }
            message={
              seed.status === 'previewed' ? previewMsg('Make demo data')
                : seedEnd === 'partial'
                  ? `Demo data partly made — ${seedOutcome.succeeded} of ${seedOutcome.total} succeeded, ${seedOutcome.failed} failed.`
                : seedEnd === 'success' ? 'Demo data made.'
                : null
            }
          >
            {seed.status === 'previewed' && <Suspense><RealAccount tenant={tenant} /></Suspense>}
            <CheckedAgainst f={seed} />
            <Rollback report={seed.rollback} />
            <RunLine f={seed} says="Making demo data for" />
            {outcome(seed, 'make')}
          </BuildButtons>
        </div>
      </Card>

      <Card key="provision-seed-progress" title="Progress" panelId="provision-seed-progress" span={6}>
        <RowsRollup rows={seed.rows} />
      </Card>

      <Card key="provision-seed-log" title="Live log" panelId="provision-seed-log" span={6}>
        <LogView log={seed.log} doneLabel={seed.status === 'previewed' ? 'plan complete — nothing written' : 'done'} />
      </Card>

      {seedOutcome && (
        <Card key="provision-seed-summary" title={seed.status === 'previewed' ? 'Planned' : 'Summary'} panelId="provision-seed-summary" span={6}>
          <div className="font-mono text-note">
            Succeeded: {seedOutcome.succeeded} · Failed: {seedOutcome.failed} · Skipped: {seedOutcome.skipped}
          </div>
        </Card>
      )}

      <Card key="provision-seed-teardown" title="Tear down demo" note={`permanently deletes every seed-created object in ${seedSpace || 'the default space'}`} panelId="provision-seed-teardown" span={6}>
        <div data-form-cols="" className="flex flex-col gap-3">
          <p data-teardown-says="" className="text-note text-txt">
            Deletes the demo sites for the regions ticked above, found by site name in {seedSpace || 'the default space'}:
            each site's DNS zone, DHCP ranges, reverse zones, networks and hosts. Nothing else is touched.
          </p>
          {isAdmin ? (
            <Field label="Type DELETE to remove those sites">
              <TextInput {...MACHINE_TEXT} className={inputCls} value={tdConfirm} onChange={(e) => setTdConfirm(e.target.value)} placeholder="DELETE" />
            </Field>
          ) : (
            <div className="text-note" style={{ color: COLORS.warn }}>Admin (dashboard token) required for live teardown</div>
          )}

          <PreviewApply
            status={teardown.status}
            stale={teardown.stale}
            disabled={!regionList.length || seed.running || !!elsewhere}
            needs={[!regionList.length && 'pick at least one region', wait(seed), elsewhere]}
            applyDisabled={!isAdmin || tdConfirm.trim() !== 'DELETE' || !!teardown.stop}
            applyNote={teardown.stop || (isAdmin ? 'type DELETE to confirm' : 'admin required')}
            onPreview={() => teardown.run(tdQs(true), true)}
            onApply={() => teardown.run(tdQs(false), false, about())}
            applyLabel="Tear down demo"
            busyLabel="Running…"
            destructive
            error={
              teardown.error ||
              (tdEnd === 'failed'
                ? `Teardown failed — 0 of ${teardownOutcome.total} template(s) succeeded.`
                : null)
            }
            message={
              tdNote ? null
                : teardown.status === 'previewed' ? previewMsg('Tear down demo')
                : tdEnd === 'partial'
                  ? `Teardown partial — ${teardownOutcome.succeeded} of ${teardownOutcome.total} succeeded, ${teardownOutcome.failed} failed.`
                : tdEnd === 'success' ? 'Teardown complete.'
                : null
            }
          >
            {teardown.status === 'previewed' && <Suspense><RealAccount tenant={tenant} /><TeardownItems log={teardown.log} /></Suspense>}
            <RunLine f={teardown} says="Deleting the demo sites for" />
            {outcome(teardown, 'remove')}
          </PreviewApply>
          {tdNote && <Warn role="status">{tdNote}</Warn>}
        </div>
      </Card>

      {Object.keys(teardown.rows).length > 0 && (
        <Card key="provision-seed-teardown-progress" title="Teardown progress" panelId="provision-seed-teardown-progress" span={6}>
          <RowsRollup rows={teardown.rows} />
        </Card>
      )}
      {teardown.log.length > 0 && (
        <Card key="provision-seed-teardown-log" title="Teardown log" panelId="provision-seed-teardown-log" span={6}>
          <LogView log={teardown.log} doneLabel={teardown.status === 'previewed' ? 'plan complete — nothing deleted' : 'done'} />
        </Card>
      )}
      {teardownOutcome && (
        <Card key="provision-seed-teardown-summary" title={teardown.status === 'previewed' ? 'Teardown plan' : 'Teardown summary'} panelId="provision-seed-teardown-summary" span={6}>
          <div className="font-mono text-note">
            Succeeded: {teardownOutcome.succeeded} · Failed: {teardownOutcome.failed} · Skipped: {teardownOutcome.skipped}
          </div>
        </Card>
      )}
    </CardGrid>
  )
}

// ---------- shared form bits ----------

// A form row. On a screen md and wider, [data-form-cols] in index.css puts the
// caption in a left column and the control beside it. A search box plus its
// dropdown is two controls, so that row is a named group rather than one
// <label> wrapped around both.
function Field({ label, group = false, children }) {
  const id = useId()
  const cls = 'flex flex-col gap-1 text-note text-muted'
  return group ? (
    <div role="group" aria-labelledby={id} data-field="" className={cls}>
      <span id={id}>{label}</span>
      {children}
    </div>
  ) : (
    <label data-field="" className={cls}>
      <span>{label}</span>
      {children}
    </label>
  )
}

function CheckRow({ checked, onChange, label }) {
  return (
    <label className="flex items-center gap-2 text-copy">
      <input type="checkbox" className="ax-choice" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  )
}
