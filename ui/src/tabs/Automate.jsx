// The jobs that Build a thing and record it (go/internal/runs): Make a new
// network, Set up a branch office and Get a demo ready. The page that lists
// them is AutomatePage.jsx. Every Build is recorded with the exact Infoblox IDs
// it made, so Made with Bloxsmith can remove exactly that.
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { failureText, useApi } from '../lib/api.js'
import { authFetch } from '../lib/authFetch.js'
import { DevicesInput } from '../components/kit.jsx'
import { COLORS, FetchError, FIELD_CLS, PreviewApply } from '../components/ui.jsx'
import { MACHINE_TEXT } from '../lib/machineText.js'
import FilterSelect from '../components/FilterSelect.jsx'
// Shown only under a preview.
const CheckedAgainst = lazy(() => import('../components/CheckedAgainst.jsx'))
// Fetched once a preview is shown.
const CopyRecipe = lazy(() => import('../components/CopyRecipe.jsx'))
import { sizeWords, usableCount, withSize } from '../lib/sizes.js'
import { findRange, findSpace } from '../lib/prefill.js'

const REGIONS = [
  { value: 'amer', label: 'Americas' },
  { value: 'emea', label: 'Europe' },
  { value: 'apac', label: 'Asia Pacific' },
]

// Site and customer names become a DNS label, so the box lowercases as you type.
const siteText = (v) => v.toLowerCase().replace(/[^a-z0-9-]/g, '-')

// The Make a new network job offers /24 (254 devices) down to /29 (6 devices).
const SIZE_MIN = 24
const SIZE_MAX = 29

// Preview and Build for one job. Preview posts dry:true and records nothing;
// Build posts the same input with dry:false. Changing any answer clears the
// preview, so a Build always matches what was last shown.
function useDeskFlow(job, onBuilt) {
  const [status, setStatus] = useState('idle')
  const [preview, setPreview] = useState(null)
  const [message, setMessage] = useState(null)
  const [error, setError] = useState(null)
  // Bumped whenever an answer changes. A reply to an older request is dropped,
  // so a slow Preview cannot show results for answers that are no longer there.
  const gen = useRef(0)

  const reset = useCallback(() => {
    gen.current++
    setStatus('idle')
    setPreview(null)
    setMessage(null)
  }, [])

  async function post(input, dry) {
    const mine = ++gen.current
    setStatus('busy')
    setError(null)
    setMessage(null)
    const r = await authFetch('/api/desk/run', { method: 'POST', body: JSON.stringify({ job, input, dry }) })
    const j = r.data || {}
    if (mine !== gen.current && dry) return null
    if (!r.ok || j.ok === false || (j.error && !j.run) || (!dry && r.data == null)) {
      const notAllowed = !j.error && r.tokenRequired ? 'Not allowed: set the dashboard token in Settings.' : null
      // Only a failed Build needs the write-failure wording, so it is fetched then.
      const failed = dry ? null : (await import('../lib/writeFailure.js')).writeFailureText(r.status, r.data, 'run this job')
      setError(notAllowed || (dry ? j.error || failureText(r.status, 'run this job') : failed))
      setStatus('idle')
      setPreview(null)
      if (j.run) onBuilt?.()
      return null
    }
    return j
  }

  return {
    status, preview, message, error, reset,
    async runPreview(input) {
      const j = await post(input, true)
      if (!j) return
      setPreview(j)
      setStatus('previewed')
    },
    async runBuild(input, doneMsg) {
      const j = await post(input, false)
      if (!j) return
      setPreview(null)
      setStatus('applied')
      setMessage(doneMsg(j))
      onBuilt?.()
    },
  }
}

function Field({ label, children }) {
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-1 text-note text-muted">
      <span>{label}</span>
      {children}
    </div>
  )
}

// The IP space question, shared by the jobs that need one. The server orders
// the spaces (yours first, then the most room) and gives each a reason; the
// top three are offered as one-click suggestions above the full list.
// What a name's menu filled in, kept so a later plain #automate can take it
// back out (start.clear counts those visits). A field is cleared only while it
// still holds the value that was filled in: anything picked since stays.
function useUnfill(clear, undo) {
  const filled = useRef({})
  const undoRef = useRef(undo)
  useEffect(() => { undoRef.current = undo })
  useEffect(() => {
    if (!clear) return
    undoRef.current(filled.current)
    filled.current = {}
  }, [clear])
  return filled
}

function SpacePicker({ value, onChange, want }) {
  const api = useApi('/api/desk/spaces')
  const spaces = useMemo(() => api.data?.spaces ?? [], [api.data])
  const picked = useRef(false)
  // A job opened from a name's menu starts on that name's space (by id or
  // name). `want` is '' while that space is still being looked up, and then
  // nothing is picked for the person.
  useEffect(() => {
    if (picked.current || want === undefined || !want) return
    const s = findSpace(spaces, want)
    if (s) {
      picked.current = true
      onChange(s.id, s.name, true)
    }
  }, [spaces, want, onChange])
  // Start on the first of your spaces, once, so the common case is one click
  // fewer. Never overrides a choice already made.
  useEffect(() => {
    if (want === undefined && !picked.current && !value && spaces[0]?.yours) {
      picked.current = true
      onChange(spaces[0].id, spaces[0].name)
    }
  }, [spaces, value, onChange, want])
  const suggested = spaces.slice(0, 3)
  return (
    <Field label="IP space">
      {suggested.length > 0 && (
        // A suggestion, not a choice already made: it says so, and pressing
        // one picks it in the list below (owner's reviewer, 2026-11-25).
        <div className="flex flex-col gap-1">
          <span id="space-suggested">Suggested:</span>
          <div data-space-suggestions="" role="group" aria-labelledby="space-suggested" className="flex flex-wrap gap-2">
            {suggested.map((s) => (
              <button key={s.id} type="button" onClick={() => { picked.current = true; onChange(s.id, s.name) }}
                aria-pressed={s.id === value}
                aria-describedby="space-suggest-does"
                className="text-left px-3 py-1.5 rounded-control border"
                style={s.id === value ? { borderColor: COLORS.accent, background: 'var(--color-line-2)' } : undefined}>
                <span className="block text-copy text-txt">{s.name || s.id}</span>
                <span className="block text-note text-muted">{s.reason || 'IP space'}</span>
              </button>
            ))}
          </div>
          <span id="space-suggest-does" className="text-note text-dim">Press to use this IP space. It is picked in the list below.</span>
        </div>
      )}
      <FilterSelect
        label="IP space"
        value={value}
        onChange={(v) => { picked.current = true; onChange(v, spaces.find((s) => s.id === v)?.name) }}
        options={spaces.map((s) => ({ value: s.id, label: s.reason ? `${s.name || s.id} (${s.reason})` : (s.name || s.id) }))}
        placeholder={api.loading ? 'Loading IP spaces…' : 'Or pick any IP space'}
      />
      <FetchError error={api.error} stale={spaces.length > 0} what="IP spaces" />
    </Field>
  )
}

const showPlaybook = (status) => status === 'previewed' || status === 'applied'

// The box a preview sits in, the same for every job.
function PreviewBox({ children }) {
  return (
    <div data-desk-preview="" className="rounded-control border border-border bg-field px-3 py-2 text-copy">
      <p className="font-medium" style={{ color: COLORS.ok }}>Ready to build. Nothing has been made yet.</p>
      {children}
    </div>
  )
}

// What a site preview will make, in one short list.
function SitePlan({ res }) {
  const subnets = res?.subnets ?? []
  const ranges = res?.dhcp_ranges ?? []
  const hosts = res?.hosts ?? []
  const zone = (res?.dns_zone_fqdn || '').replace(/\.$/, '')
  return (
    <ul className="list-disc pl-5">
      {subnets.map((n, i) => <li key={`s${i}`}>Network <strong>{n.address}</strong>{n.name ? `, ${n.name}` : ''}</li>)}
      {ranges.length > 0 && <li>{ranges.length} DHCP range{ranges.length === 1 ? '' : 's'}</li>}
      {zone && <li>DNS zone <strong>{zone}</strong>{res?.dns_zone_created === false ? ' (already there, kept as it is)' : ''}</li>}
      {hosts.length > 0 && <li>{hosts.length} host{hosts.length === 1 ? '' : 's'}: {hosts.map((h) => h.fqdn || h.hostname).filter(Boolean).join(', ')}</li>}
    </ul>
  )
}

export function BranchJob({ onBuilt, ro, start = {}, more }) {
  const tplApi = useApi('/api/templates')
  const [template, setTemplate] = useState('')
  const [site, setSite] = useState(start.site || '')
  const [space, setSpace] = useState({ id: '', name: '' })
  const flow = useDeskFlow('branch', onBuilt)
  const { reset } = flow
  const filled = useUnfill(start.clear, (f) => {
    if (f.space && f.space === space.id) { setSpace({ id: '', name: '' }); reset() }
  })
  const pickSpace = useCallback((id, name, pre) => { if (pre) filled.current.space = id; setSpace({ id, name: name || '' }); reset() }, [reset, filled])
  const templates = useMemo(() => (Array.isArray(tplApi.data) ? tplApi.data : []).filter((t) => t.type === 'site' && t.valid), [tplApi.data])
  // A region from a planned sentence picks that region's lab template.
  useEffect(() => {
    if (!start.region || template) return
    const t = templates.find((x) => x.name.startsWith(`${start.region}/lab/`))
    if (t) setTemplate(t.name)
  }, [templates, start.region, template])
  const input = () => ({ template, site, space: space.id, space_name: space.name })

  return (
    <div className="flex flex-col gap-3">
      <Field label="Site template">
        <FilterSelect
          label="Site template"
          value={template}
          onChange={(v) => {
            setTemplate(v)
            if (!site) setSite(templates.find((t) => t.name === v)?.site || '')
            reset()
          }}
          options={templates.map((t) => ({ value: t.name, label: [t.site, t.region, t.environment].filter(Boolean).join(', ') }))}
          placeholder={tplApi.loading ? 'Loading templates…' : 'Pick a site template'}
        />
      </Field>
      <label className="flex flex-col gap-1 text-note text-muted">
        Site name
        <input {...MACHINE_TEXT} className={FIELD_CLS} value={site} placeholder="e.g. branch-boston"
          onChange={(e) => { setSite(siteText(e.target.value)); reset() }} />
      </label>
      <SpacePicker value={space.id} onChange={pickSpace} want={start.space || undefined} />
      {more?.({ template })}
      <PreviewApply
        status={flow.status}
        disabled={!template || site.length < 2 || !space.id}
        needs={[!template && 'pick a site template', site.length < 2 && 'type the site name (2 letters or more)', !space.id && 'pick an IP space']}
        applyDisabled={ro}
        applyNote="This account is read-only, so Build is off."
        onPreview={() => flow.runPreview(input())}
        onApply={() => flow.runBuild(input(), () => `Done. Branch office ${site} is set up. Remove it any time from Made with Bloxsmith.`)}
        applyLabel="Build it"
        error={flow.error}
        message={flow.message}
      >
        {flow.status === 'previewed' && (
          <PreviewBox>
            <p>This will make, for <strong>{site}</strong>{space.name ? ` in ${space.name}` : ''}:</p>
            <SitePlan res={flow.preview} />
            <Suspense><CheckedAgainst res={flow.preview} /></Suspense>
          </PreviewBox>
        )}
      </PreviewApply>
      <FetchError error={tplApi.error} stale={templates.length > 0} what="site templates" />
    </div>
  )
}

export function DemoJob({ onBuilt, ro, start = {}, more }) {
  const [space, setSpace] = useState({ id: '', name: '' })
  const [customer, setCustomer] = useState(start.customer || '')
  const [region, setRegion] = useState(start.region || 'amer')
  const [server, setServer] = useState(start.include_server ?? true)
  const flow = useDeskFlow('demo', onBuilt)
  const { reset } = flow
  const pickSpace = useCallback((id, name) => { setSpace({ id, name: name || '' }); reset() }, [reset])
  const input = () => ({ space: space.id, space_name: space.name, customer, region, include_server: server })
  const p = flow.preview

  return (
    <div className="flex flex-col gap-3">
      <SpacePicker value={space.id} onChange={pickSpace} />
      <label className="flex flex-col gap-1 text-note text-muted">
        Customer or call name
        <input {...MACHINE_TEXT} className={FIELD_CLS} value={customer} placeholder="e.g. acme-bank"
          onChange={(e) => { setCustomer(siteText(e.target.value)); reset() }} />
      </label>
      <fieldset className="flex flex-col gap-1 text-note text-muted">
        <legend>Region</legend>
        <div className="flex gap-4">
          {REGIONS.map((g) => (
            <label key={g.value} className="flex items-center gap-1 text-copy text-txt">
              <input type="radio" name="demo-region" value={g.value} checked={region === g.value}
                onChange={() => { setRegion(g.value); reset() }} />
              {g.label}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="flex items-center gap-2 text-copy text-txt">
        <input type="checkbox" checked={server} onChange={(e) => { setServer(e.target.checked); reset() }} />
        Include a demo DNS server (takes about 15 minutes, uses the Demo server settings)
      </label>
      {more?.()}
      <PreviewApply
        status={flow.status}
        disabled={!space.id || customer.length < 2}
        needs={[!space.id && 'pick an IP space', customer.length < 2 && 'type the customer or call name (2 letters or more)']}
        applyDisabled={ro}
        applyNote="This account is read-only, so Build is off."
        onPreview={() => flow.runPreview(input())}
        onApply={() => flow.runBuild(input(), () => server
          ? `The site and sample names for ${customer} are ready. The demo server is building now; its progress shows in Made with Bloxsmith.`
          : `Done. The demo for ${customer} is ready. Remove it any time from Made with Bloxsmith.`)}
        applyLabel="Build it"
        error={flow.error}
        message={flow.message}
      >
        {flow.status === 'previewed' && (
          <PreviewBox>
            <p>This will make, for <strong>{customer}</strong>{space.name ? ` in ${space.name}` : ''}:</p>
            <SitePlan res={p} />
            {(p?.sample_names ?? []).length > 0 && (
              <p>And these sample names: {(p.sample_names).map((n) => n.label).join('; ')}.</p>
            )}
            {server && p?.server && (p.server.ready
              ? <p>Then a demo DNS server that joins the Infoblox Portal.</p>
              : <p style={{ color: COLORS.warn }}>The demo server cannot start yet: {p.server.why} Turn it off above, or fix that on the <a className="underline" href="#demo">Demo server</a> page.</p>)}
            <Suspense><CheckedAgainst res={p} /></Suspense>
          </PreviewBox>
        )}
      </PreviewApply>
    </div>
  )
}

// "This network is for": a cloud keeps a few addresses of every network for
// itself, and Build holds them back so nobody hands one out by mistake.
// AWS allows no network smaller than /28.
const CLOUDS = [
  { value: '', label: 'None' },
  { value: 'aws', label: 'AWS', name: 'AWS', maxPrefix: 28, held: 3 },
  { value: 'azure', label: 'Azure', name: 'Azure', held: 3 },
  { value: 'gcp', label: 'Google Cloud', name: 'Google Cloud', held: 2 },
]

const blockLabel = (b) => withSize((b.address || '') + (b.cidr ? `/${b.cidr}` : '')) + (b.name ? `, ${b.name}` : '')

export function NetworkJob({ onBuilt, ro, start = {}, more }) {
  const [space, setSpace] = useState('')
  const blocksApi = useApi(space ? `/api/ipam/blocks?space=${encodeURIComponent(space)}` : null)
  const [blockId, setBlockId] = useState('')
  const [cidr, setCidr] = useState(String(start.cidr || 28))
  const [name, setName] = useState(start.name || '')
  const [cloud, setCloud] = useState('')
  const cloudDef = CLOUDS.find((c) => c.value === cloud)
  const sizeMax = cloudDef.maxPrefix ?? SIZE_MAX
  const flow = useDeskFlow('network', onBuilt)
  const blocks = blocksApi.data?.blocks ?? []
  const block = blocks.find((b) => b.id === blockId)
  const filled = useUnfill(start.clear, (f) => {
    const keptBlock = blockId && blockId !== f.block
    if (f.space && f.space === space && !keptBlock) { setSpace(''); setBlockId(''); flow.reset() }
    else if (f.block && f.block === blockId) { setBlockId(''); flow.reset() }
  })
  // The block it was opened on (by id or address) is picked once its space's list arrives.
  const preDone = useRef(false)
  useEffect(() => {
    if (preDone.current || blockId || !start.block) return
    const b = findRange(blocksApi.data?.blocks, start.block)
    if (b) { preDone.current = true; filled.current.block = b.id; setBlockId(b.id) }
  }, [blocksApi.data, blockId, start.block, filled])
  const input = () => ({ space, block_id: blockId, cidr: Number(cidr), name: name.trim(), ...(cloud ? { cloud } : {}) })
  const { reset } = flow
  const pickSpace = useCallback((v, _name, pre) => { if (pre) filled.current.space = v; setSpace(v); setBlockId(''); reset() }, [reset, filled])
  const would = flow.preview?.would_create
  const held = would?.held ?? []
  const pickCloud = (v) => {
    setCloud(v)
    const max = CLOUDS.find((c) => c.value === v).maxPrefix
    if (max && Number(cidr) > max) setCidr(String(max))
    flow.reset()
  }

  return (
    <div className="flex flex-col gap-3">
      <SpacePicker value={space} onChange={pickSpace} want={start.space || undefined} />
      <Field label="Address block">
        <FilterSelect
          label="Address block"
          value={blockId}
          onChange={(v) => { setBlockId(v); flow.reset() }}
          options={blocks.map((b) => ({ value: b.id, label: blockLabel(b) }))}
          placeholder={space ? 'Pick the block to take it from' : 'Pick an IP space first'}
          disabled={!space}
        />
      </Field>
      <fieldset className="flex flex-col gap-1 text-note text-muted">
        <legend>This network is for</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {CLOUDS.map((c) => (
            <label key={c.value} className="flex items-center gap-1 text-copy text-txt">
              <input type="radio" name="network-cloud" value={c.value} checked={cloud === c.value} onChange={() => pickCloud(c.value)} />
              {c.label}
            </label>
          ))}
        </div>
        {cloudDef.maxPrefix && <span>{cloudDef.name} does not allow a network smaller than /{cloudDef.maxPrefix} ({sizeWords(cloudDef.maxPrefix)}).</span>}
      </fieldset>
      <DevicesInput prefix={cidr} minPrefix={SIZE_MIN} maxPrefix={sizeMax} held={cloudDef.held ?? 0} onPrefix={(p) => { setCidr(p); flow.reset() }} />
      <label className="flex flex-col gap-1 text-note text-muted">
        Name (optional)
        <input {...MACHINE_TEXT} className={FIELD_CLS} value={name} placeholder="e.g. demo-lab"
          onChange={(e) => { setName(e.target.value); flow.reset() }} />
      </label>
      {more?.({ space, block: blockId, cidr, name })}
      <PreviewApply
        status={flow.status}
        disabled={!blockId || !cidr}
        needs={[!blockId && 'pick an address block', !cidr && 'enter how many devices need an address']}
        applyDisabled={ro}
        applyNote="This account is read-only, so Build is off."
        onPreview={() => flow.runPreview(input())}
        onApply={() => flow.runBuild(input(), (j) => {
          const got = j.run?.objects?.find((o) => o.kind === 'subnet')?.label
          const kept = (j.run?.objects ?? []).filter((o) => o.kind === 'address').length
          const done = got ? `Done. ${got} is made${kept ? `, with ${kept} address${kept === 1 ? '' : 'es'} held back for ${cloudDef.name}` : ''}. Remove it any time from Made with Bloxsmith.` : 'Done.'
          return j.run?.note ? `${done} ${j.run.note}` : done
        })}
        applyLabel="Build it"
        error={flow.error}
        message={flow.message}
      >
        {flow.status === 'previewed' && (
          <PreviewBox>
            {would?.address && would.address_preview == null
              ? <p>This will make <strong>{would.address}/{cidr}</strong> ({sizeWords(cidr)}){block ? ` in ${blockLabel(block)}` : ''}{name.trim() ? `, named ${name.trim()}` : ''}.</p>
              : would?.address_preview === 'none-available'
                ? <p>This block has no free network of that size. Pick a smaller size or another block.</p>
                : <p>Infoblox could not say which network it would make{would?.reason ? ` (${would.reason})` : ''}. Try Preview again.</p>}
            {held.length > 0 && (
              <div data-held="">
                <p>{cloudDef.name} keeps {held.length} addresses in every network, so Build holds them back:</p>
                <ul className="list-disc pl-5">
                  {held.map((h) => <li key={h.address}>{h.address} ({h.label.replace(/^Kept by [^:]+: /, '')})</li>)}
                </ul>
                <p>That leaves {usableCount(cidr) - held.length} for devices.</p>
              </div>
            )}
            <Suspense><CheckedAgainst res={flow.preview} /></Suspense>
          </PreviewBox>
        )}
      </PreviewApply>
      {showPlaybook(flow.status) && <Suspense><CopyRecipe job="network" input={input()} /></Suspense>}
      <FetchError error={blocksApi.error} stale={blocks.length > 0} what="address blocks" />
    </div>
  )
}
