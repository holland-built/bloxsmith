import { useOnPartOff } from '../lib/groups.js'
import Button from '../components/ax/Button.jsx'
import '../components/ax/choices.css'
import '../components/automation.css'
import TextInput from '../components/ax/TextInput.jsx'
import { createContext, lazy, Suspense, useContext, useEffect, useId, useMemo, useState, useSyncExternalStore } from 'react'
import { Card, CardGrid, COLORS, Empty, FetchError, FIELD_CLS, PreviewApply } from '../components/ui.jsx'
import { networkLines } from '../lib/writeLines.js'
import { useApi } from '../lib/api.js'
import { useSpaceOptions } from '../lib/spaceOptions.js'
import { withSize } from '../lib/sizes.js'
import { useHold } from '../lib/useHold.js'
import { DevicesInput } from '../components/kit.jsx'
import { authFetch, withChangeRef, withToken } from '../lib/authFetch.js'
import { MACHINE_TEXT } from '../lib/machineText.js'
import FilterSelect from '../components/FilterSelect.jsx'
// Lazy: #provision has almost no room left under tests/bundle-budget.spec.ts,
// and this line is only needed once a preview has finished.
const LazyChecked = lazy(() => import('../components/CheckedAgainst.jsx'))
import { useReadOnly } from '../lib/writeTarget.js'
import { changeStop, sure } from '../lib/realAccount.js'
import { DOUBT, useSentMark } from '../lib/sentMark.js'
import { runEnd } from '../lib/runMark.js'
import { useDraftAccount } from '../lib/draftAccount.js'
import JobStop from '../components/JobStop.jsx'
import { applyFrame, FRESH_RUN, streamStore } from '../lib/streamStore.js'
const LazyRollback = lazy(() => import('../components/RollbackReport.jsx'))
// Lazy for the same reason: only pressing Switch to read-write needs it.
const LazyReadOnly = lazy(() => import('../components/ReadOnlySwitch.jsx'))
// f is a stream flow; res is what to word, its done frame unless given.
const CheckedAgainst = ({ f, res = f.result }) => f.status === 'previewed' && <Suspense><LazyChecked res={res} /></Suspense>
const LazyWritePreview = lazy(() => import('../components/WritePreview.jsx'))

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

function useWriteAccess() {
  const ro = useReadOnly('automation')
  const tenant = useMemo(() => sure(ro), [ro])
  return { ...ro, loading: ro.read === 'checking', error: ro.read === 'failed' && !ro.data && 'Could not read whether this account allows changes.', tenant }
}

function WriteAccessBanner({ isAdmin }) {
  const wt = useContext(WriteTarget)
  const [confirming, setConfirming] = useState(false)
  if (!wt || wt.loading) return null
  if (wt.error) return <div className="mb-4 text-note" style={{ color: COLORS.warn }}>{wt.error}</div>
  if (wt.data && !wt.data.known) {
    return (
      <div className="mb-4 text-note" style={{ color: COLORS.warn }}>
        Could not tell which account a change would land in, so Apply will be refused: {wt.data.reason}
      </div>
    )
  }
  if (!wt.readOnly) return null

  return (
    <div role="status" className="mb-4 rounded-surface border px-3 py-2.5 text-copy" style={{ borderColor: 'var(--color-warn)' }}>
      <p>
        <strong>{wt.name} is look only.</strong> Preview works, because it changes nothing. Apply is off until changes are allowed.
      </p>
      {!isAdmin ? (
        <p className="text-note text-muted mt-1">An admin can allow changes in Settings.</p>
      ) : !confirming ? (
        <Button className="mt-2" onClick={() => setConfirming(true)} label="Allow changes" />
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

export default function Provision({ seed }) {
  const role = useRole()
  const isAdmin = role === 'admin'
  const writeTarget = { ...useWriteAccess(), draftAccount: useDraftAccount() }

  return (
    <WriteTarget.Provider value={writeTarget}>
    <div data-provision-page="" className="pt-3">
      <div className="flex justify-end mb-1">
        {role && (
          <span
            data-role-badge=""
            className="text-copy text-muted"
          >
            {role.charAt(0).toUpperCase() + role.slice(1)}
          </span>
        )}
      </div>

      <WriteAccessBanner isAdmin={isAdmin} />

      <SubnetMode seed={seed} />
    </div>
    </WriteTarget.Provider>
  )
}

// Preview runs with dry=1. Apply re-runs the same query with dry=0.
//
// Note the honest limit: the server re-plans on apply, so unlike the
// request/response surfaces this cannot submit the exact bytes you previewed.
// What it does guarantee is that the inputs are unchanged — markStale hides
// Apply the moment any field moves — so the plan is regenerated from the same
// request, not a silently different one.

function useStreamFlow(path) {
  const sent = useSentMark('network', useContext(WriteTarget).draftAccount, true)
  const [store] = useState(streamStore)
  const state = useSyncExternalStore(store.subscribe, store.get)
  const writeTarget = useContext(WriteTarget)
  const { status, stale, log, result, error, live } = state
  // The failure frame carries a rollback report alongside the error string.
  // Keeping only the string threw away the one fact the operator needs most —
  // what cleanup could NOT delete, i.e. what is still live on their network —
  // and sent them to the audit log to find it.
  const { rollback } = state

  useHold(live && status === 'busy')
  useEffect(() => () => { store.es?.close(); store.es = null }, [store])

  // A build in doubt, from here or any other form or tab, takes the preview with it.
  const stuck = sent.stuck && status !== 'busy'
  useEffect(() => { if (stuck && status === 'previewed') store.set({ status: 'idle' }) }, [stuck, status, store])

  // Inputs changed while a preview is running: its plan is for the old inputs.
  function markStale() {
    if (store.es) store.changed = true
    else if (status === 'previewed') store.set({ stale: true })
  }

  useOnPartOff('automation', () => {
    if (live) return
    if (store.es) { store.es.close(); store.es = null }
    if (status === 'previewed' || status === 'busy') store.set({ status: 'idle' })
  })

  // The account the preview named goes back with the change, and the server
  // refuses it on any other (desk.go refuseStream).
  const previewed = status === 'previewed' ? result?.account : undefined
  const stop = status === 'previewed' ? changeStop(writeTarget?.tenant, previewed) : ''

  function run(qs, dry) {
    if (store.get().status === 'busy' || store.es) return
    if (sent.check()) return
    // A read-only tenant refuses an Apply before it starts, and the browser
    // hides the reason. Say it instead of opening a stream. A Preview (dry run)
    // is let through by the server, so it is not stopped here.
    if (!dry && writeTarget?.blocked) {
      store.set({ error: `${writeTarget.off}, so nothing was sent.` })
      return
    }
    if (!dry && stop) { store.set({ error: stop }); return }
    const account = !dry && previewed !== undefined ? `&account=${encodeURIComponent(previewed)}` : ''
    store.set({ ...FRESH_RUN, status: 'busy', live: !dry })
    store.changed = false
    // withToken: EventSource can't send X-Auth-Token, so a token deployment
    // needs the ?token= query fallback or the stream 403s.
    if (!dry) sent.begin()
    const es = new EventSource(withToken(withChangeRef(`${path}?${qs}${account}`)))
    store.es = es
    // Closed at once, also when it broke off: the browser would otherwise open
    // the same address again by itself, and that address is the build.
    const end = (next) => {
      store.es?.close(); store.es = null; store.set({ status: next })
      if (dry) return
      const how = runEnd(store.get())
      if (how) sent.end(how === 'made')
      else sent.keep()
    }
    es.onmessage = (e) => {
      let j = null
      try { j = JSON.parse(e.data) } catch { return }
      store.set((s) => applyFrame(s, j))
      if (j?.error || j?.check_failed) end('idle')
      else if (j?.done) {
        store.set({ stale: dry && store.changed })
        end(dry ? 'previewed' : 'applied')
      }
    }
    es.onerror = () => {
      if (!store.es) return
      store.set((s) => ({ cut: true, error: s.error || `${dry ? 'The server closed the connection before sending anything.' : WRITE_UNKNOWN} If this account was just made look only, the notice at the top of this page says so.` }))
      end('idle')
      // The permission may have changed since the page loaded; re-read it so
      // the notice at the top reflects what the server just enforced.
      writeTarget?.reload()
    }
  }

  return { status, stale, log, result, error, rollback, stop, markStale, run, stuck, forget: sent.forget }
}

// Preview and the button of a build. While an earlier one is in doubt there is
// the warning and Start another instead, above what this run said.
function BuildButtons({ f, children, ...props }) {
  if (!f.stuck) return <PreviewApply {...props}>{children}</PreviewApply>
  return <><JobStop flow={{ doubt: DOUBT, forget: f.forget }} /><PreviewApply {...props} status="idle" part="outcome">{children}</PreviewApply></>
}

// What cleanup could not undo (RollbackReport.jsx), fetched only for a run that failed.
const Rollback = ({ report }) => report && <Suspense><LazyRollback report={report} /></Suspense>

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

const previewMsg = (verb) => `Preview only. Nothing has been written. Review the plan, then ${verb}.`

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

  const flow = useStreamFlow('/api/provision/stream')

  function qs(dry) {
    return new URLSearchParams({
      space, block, cidr: String(cidr || 24), name, comment,
      make_zone: makeZone ? '1' : '0', dry: dry ? '1' : '0',
    }).toString()
  }

  const subnet = flow.result?.subnet

  return (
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
            applyLabel="Create network"
            busyLabel="Running…"
            error={flow.error}
            message={
              flow.status === 'previewed' ? (subnet ? null : previewMsg('Create network'))
                : flow.status === 'applied' ? `Created network ${subnet?.address || subnet?.id || ''}`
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
        <LogView log={flow.log} doneLabel={flow.status === 'previewed' ? 'plan complete, nothing written' : 'done'}
          blockedBy={spaceOpts.error && spaces.length === 0 ? 'IP spaces' : ''} />
      </Card>

      {flow.status === 'applied' && subnet && (
        <Card key="provision-subnet-result" title="Result" panelId="provision-subnet-result" span={6}>
          <div className="font-mono text-note">
            Network id: {subnet.id ?? '—'} · {withSize((subnet.address || '') + (subnet.cidr ? `/${subnet.cidr}` : ''))}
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
