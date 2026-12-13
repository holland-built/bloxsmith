import TextInput from '../components/ax/TextInput.jsx'
// The jobs that Build a thing and record it (go/internal/runs): Make a new
// network, Build a site and Build a demo. The page that lists
// them is AutomatePage.jsx. Every Build is recorded with the exact Infoblox IDs
// it made, so Made with Bloxsmith can remove exactly that.
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { failureText, useApi } from '../lib/api.js'
import { authFetch } from '../lib/authFetch.js'
import { DevicesInput } from '../components/kit.jsx'
import { FetchError, FieldError, FIELD_CLS, PreviewApply } from '../components/ui.jsx'
import { MACHINE_TEXT } from '../lib/machineText.js'
import FilterSelect from '../components/FilterSelect.jsx'
// Shown only under a preview.
const LazyDeskPreview = lazy(() => import('../components/DeskPreview.jsx'))
// Fetched once a preview is shown.
const CopyRecipe = lazy(() => import('../components/CopyRecipe.jsx'))
import { sizeWords, withSize } from '../lib/sizes.js'
import { findRange, findSpace, useNetworkPrefill } from '../lib/prefill.js'
import Wizard, { JobChoices, MoreJobOptions } from '../components/Wizard.jsx'
import { setHashParams } from '../lib/hash.js'
import { useWriteFlow } from '../lib/writeFlow.js'
import { cleanAnswers, plainJobError, readDraft, saveDraft } from '../lib/wizardState.js'
import { allocateLines, recordLines } from '../lib/writeLines.js'
import { networkWithRoom, quickJobMessage, quickRecipe } from '../lib/quickJobs.js'
import { quickDetailsNeeds } from '../lib/quickJobDetails.js'
import ViaLine from '../components/ViaLine.jsx'
import { writeAfter, WRITE_WHY } from '../lib/via.js'
import Select from '../components/ax/Select.jsx'
import '../components/ax/choices.css'
const QuickWritePreview = lazy(() => import('../components/WritePreview.jsx'))

const REGIONS = [
  { value: 'amer', label: 'Americas' },
  { value: 'emea', label: 'Europe' },
  { value: 'apac', label: 'Asia Pacific' },
]

// Site and customer names become a DNS label, so the box lowercases as you type.
const siteText = (v) => v.toLowerCase().replace(/[^a-z0-9-]/g, '-')

// The Create a network job offers /24 (254 devices) down to /29 (6 devices).
const SIZE_MIN = 24
const SIZE_MAX = 29

// Preview and Build for one job. Preview posts dry:true and records nothing;
// Build posts the same input with dry:false. Changing any answer clears the
// preview, so a Build always matches what was last shown. The Build carries the
// account its preview was made for, and the server refuses it on any other.
function useDeskFlow(job, onBuilt) {
  const [status, setStatus] = useState('idle')
  const [live, setLive] = useState(false) // the request under way is the change itself
  const [preview, setPreview] = useState(null)
  const [message, setMessage] = useState(null)
  const [via, setVia] = useState(null)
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

  async function post(input, dry, account) {
    const mine = ++gen.current
    setStatus('busy')
    setLive(!dry)
    setError(null)
    setMessage(null)
    const r = await authFetch('/api/desk/run', { method: 'POST', body: JSON.stringify({ job, input, dry, account }) })
    const j = r.data || {}
    if (mine !== gen.current && dry) return null
    if (!r.ok || j.ok === false || (j.error && !j.run) || (!dry && r.data == null)) {
      const notAllowed = !j.error && r.tokenRequired ? 'Not allowed: set the dashboard token in Settings.' : null
      // Only a failed Build needs the write-failure wording, so it is fetched then.
      const failed = dry ? null : (await import('../lib/writeFailure.js')).writeFailureText(r.status, r.data, 'run this job')
      setError(plainJobError(notAllowed || (dry ? j.error || failureText(r.status, 'run this job') : failed)))
      setStatus('idle')
      setPreview(null)
      if (j.run) onBuilt?.()
      return null
    }
    return j
  }

  return {
    status, applying: live && status === 'busy', preview, account: preview?.account, message, error, reset, via,
    async runPreview(input) {
      const j = await post(input, true)
      if (!j) return
      setPreview(j)
      setStatus('previewed')
    },
    async runBuild(input, doneMsg) {
      const j = await post(input, false, preview?.account)
      if (!j) return
      setPreview(null)
      setVia(j._via ?? null)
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
// the spaces (yours first, then the most room) and gives each a reason,
// shown beside its name in the list.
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
  return (
    <Field label="IP space">
      <FilterSelect
        label="IP space"
        value={value}
        onChange={(v) => { picked.current = true; onChange(v, spaces.find((s) => s.id === v)?.name) }}
        options={spaces.map((s) => ({ value: s.id, label: s.name || s.id, note: s.reason }))}
        placeholder={api.loading ? 'Loading IP spaces…' : 'Pick an IP space'}
      />
      <FetchError error={api.error} stale={spaces.length > 0} what="IP spaces" />
      {!api.loading && !api.error && !spaces.length && <p>You have no IP spaces yet. Create one in Infoblox first, then come back.</p>}
    </Field>
  )
}

const showPlaybook = (status) => status === 'previewed' || status === 'applied'

// A job's preview (DeskPreview.jsx, mockup A 1), fetched once shown.
const DeskPreview = (props) => <Suspense><LazyDeskPreview {...props} /></Suspense>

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
        <TextInput {...MACHINE_TEXT} className={FIELD_CLS} value={site} placeholder="e.g. branch-boston"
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
        onApply={() => flow.runBuild(input(), () => `Done. Branch office ${site} is set up. Remove it any time from Undo a job.`)}
        applyLabel="Build it"
        error={flow.error}
        message={flow.message}
      >
        {(apply) => flow.status === 'previewed' && (
          <DeskPreview kind="site" res={flow.preview} where={space.name ? `IP space ${space.name}` : ''} apply={apply} />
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
        <TextInput {...MACHINE_TEXT} className={FIELD_CLS} value={customer} placeholder="e.g. acme-bank"
          onChange={(e) => { setCustomer(siteText(e.target.value)); reset() }} />
      </label>
      <fieldset className="flex flex-col gap-1 text-note text-muted">
        <legend>Region</legend>
        <div className="flex gap-4">
          {REGIONS.map((g) => (
            <label key={g.value} className="flex items-center gap-1 text-copy text-txt">
              <input type="radio" className="ax-choice" name="demo-region" value={g.value} checked={region === g.value}
                onChange={() => { setRegion(g.value); reset() }} />
              {g.label}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="flex items-center gap-2 text-copy text-txt">
        <input type="checkbox" className="ax-choice" checked={server} onChange={(e) => { setServer(e.target.checked); reset() }} />
        Include a demo DNS server (takes about 15 minutes, uses the settings on Demos &gt; Demo server)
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
          ? `The site and sample names for ${customer} are ready. The demo server is building now; its progress shows under Undo a job.`
          : `Done. The demo for ${customer} is ready. Remove it any time from Undo a job.`)}
        applyLabel="Build it"
        error={flow.error}
        message={flow.message}
      >
        {(apply) => flow.status === 'previewed' && (
          <DeskPreview kind="site" res={p} args={{ server }} where={space.name ? `IP space ${space.name}` : ''} apply={apply}>
            {p?.sample_note && <p className="mb-3 text-note text-warn">{p.sample_note}</p>}
          </DeskPreview>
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
              <input type="radio" className="ax-choice" name="network-cloud" value={c.value} checked={cloud === c.value} onChange={() => pickCloud(c.value)} />
              {c.label}
            </label>
          ))}
        </div>
        {cloudDef.maxPrefix && <span>{cloudDef.name} does not allow a network smaller than /{cloudDef.maxPrefix} ({sizeWords(cloudDef.maxPrefix)}).</span>}
      </fieldset>
      <DevicesInput prefix={cidr} minPrefix={SIZE_MIN} maxPrefix={sizeMax} held={cloudDef.held ?? 0} onPrefix={(p) => { setCidr(p); flow.reset() }} />
      <label className="flex flex-col gap-1 text-note text-muted">
        Name (optional)
        <TextInput {...MACHINE_TEXT} className={FIELD_CLS} value={name} placeholder="e.g. demo-lab"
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
          const done = got ? `Done. ${got} is made${kept ? `, with ${kept} address${kept === 1 ? '' : 'es'} held back for ${cloudDef.name}` : ''}. Remove it any time from Undo a job.` : 'Done.'
          return j.run?.note ? `${done} ${j.run.note}` : done
        })}
        applyLabel="Build it"
        error={flow.error}
        message={flow.message}
        mcpWrite
        via={flow.via}
      >
        {(apply) => flow.status === 'previewed' && (
          <DeskPreview kind="network" res={flow.preview} apply={apply}
            args={{ cidr, name: name.trim(), blockText: block ? blockLabel(block) : '', size: sizeWords(cidr), cloudName: cloudDef.name }} />
        )}
      </PreviewApply>
      {showPlaybook(flow.status) && <Suspense><CopyRecipe job="network" input={input()} /></Suspense>}
      <FetchError error={blocksApi.error} stale={blocks.length > 0} what="address blocks" />
    </div>
  )
}

// The five quick jobs share the same step order and keep only ordinary answers.
// The existing single-page forms above remain available to Ask AI and More options.
export function QuickJob({ job, start = {}, account, ro, tenant, onBuilt, allowed, onRestart, onMore }) {
  const initial = () => ({ space: '', spaceName: '', subnet: '', block: '', zone: '', template: '', site: '', customer: '', region: 'amer', server: true,
    cidr: '28', cloud: '', name: '', count: 1, type: 'A', value: '', ttl: '', mac: '', device: false, dnsOn: false, dnsZone: '',
    ...readDraft(localStorage, `job-${job}`, account), ...cleanAnswers(start),
    ...(start.zone_id ? { zone: start.zone_id } : {}), ...(start.block_id ? { block: start.block_id } : {}),
    ...(start.name_in_zone ? { name: start.name_in_zone } : {}), ...(start.include_server !== undefined ? { server: start.include_server } : {}),
    ...(start.dns_zone ? { dnsOn: true, dnsZone: start.dns_zone } : {}),
    ...(start.reserve ? { device: true } : {}) })
  const [a, setA] = useState(initial)
  const linked = useNetworkPrefill(job === 'ip' ? start : {})
  const [ticks, setTicks] = useState({ dns: true, ptr: false })
  const ticked = useRef('') // the answers those ticks were made for
  const direct = useWriteFlow(job === 'ip' ? '/api/selfservice/allocate' : '/api/dns/records')
  const desk = useDeskFlow(job, onBuilt)
  const simple = job === 'ip' || job === 'dns'
  const f = simple ? direct : desk
  const reset = () => f.reset()
  const change = (values) => { setA((v) => ({ ...v, ...values })); if (simple) direct.markStale(); else desk.reset() }
  useEffect(() => { saveDraft(localStorage, `job-${job}`, account, { ...a, completed: f.status === 'applied' }) }, [a, account, job, f.status])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (simple && direct.status === 'applied') onBuilt?.() }, [direct.status])
  const blocksApi = useApi((job === 'network' || job === 'ip') && a.space ? `/api/ipam/blocks?space=${encodeURIComponent(a.space)}` : null)
  const subnetsApi = useApi(job === 'ip' && a.space ? `/api/ipam/subnets?space=${encodeURIComponent(a.space)}${a.block ? `&block=${encodeURIComponent(a.block)}` : ''}` : null)
  const zonesApi = useApi(job === 'dns' || a.dnsOn ? '/api/dns/zones' : null)
  const tplApi = useApi(job === 'branch' ? '/api/templates' : null)
  const blocks = blocksApi.data?.blocks || []
  const subnets = subnetsApi.data?.subnets || []
  const zones = zonesApi.data?.zones || []
  const templates = (Array.isArray(tplApi.data) ? tplApi.data : []).filter((t) => t.type === 'site' && t.valid)
  const subnet = networkWithRoom(subnets, a.subnet, a.count)
  const zone = zones.find((z) => z.id === (job === 'dns' ? a.zone : a.dnsZone))
  const fqdn = String(zone?.fqdn || zone?.name || '').replace(/\.$/, '')
  const owner = a.name.trim() && a.name !== '@' ? `${a.name.trim()}.${fqdn}` : fqdn
  const cloud = CLOUDS.find((c) => c.value === a.cloud) || CLOUDS[0]
  const reply = direct.status === 'previewed' && !direct.stale ? direct.previewReply : null
  const dnsName = a.dnsOn && Number(a.count) === 1 && a.name.trim() && zone ? owner : ''
  const rtype = String(subnet?.address || '').includes(':') ? 'AAAA' : 'A'
  const plan = job === 'ip'
    ? allocateLines({ reply, subnet, name: a.name.trim(), dnsName, zone, rtype, ticks, spaceName: a.spaceName })
    : recordLines({ reply, type: a.type, owner, value: a.value.trim(), zone, ticks })
  // Resolve old deep links by name as well as id once the lists arrive.
  useEffect(() => {
    if (job === 'ip' && subnets.length && !subnets.some((s) => s.id === a.subnet)) {
      const wanted = findRange(subnets, a.subnet || start.network)
      if (wanted) setA((v) => ({ ...v, subnet: wanted.id }))
    }
    if (job === 'network' && blocks.length && !blocks.some((b) => b.id === a.block)) {
      const wanted = findRange(blocks, a.block)
      if (wanted) setA((v) => ({ ...v, block: wanted.id }))
    }
    if (job === 'dns' && !a.zone && start.zone_name && zones.length) {
      const wanted = zones.find((z) => String(z.fqdn || z.name).replace(/\.$/, '') === start.zone_name.replace(/\.$/, ''))
      if (wanted) setA((v) => ({ ...v, zone: wanted.id }))
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subnetsApi.data, blocksApi.data, zonesApi.data])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const pickSpace = useCallback((id, name, fromLink) => { setA((v) => ({ ...v, space: id, spaceName: name || '', ...(v.space !== id ? { subnet: fromLink ? linked.subnet : '', block: '' } : {}) })); direct.markStale(); desk.reset() }, [desk.reset, linked.subnet])
  const field = (key, label, extra = {}) => <label className="flex flex-col gap-1 text-note text-muted">{label}<TextInput {...MACHINE_TEXT} className={FIELD_CLS}
    value={a[key]} onChange={(e) => change({ [key]: e.target.value })} {...extra} /></label>
  const picker = (key, label, options, placeholder) => <Field label={label}><FilterSelect label={label} value={a[key]} options={options}
    onChange={(v) => change({ [key]: v, ...(key === 'block' && job === 'ip' ? { subnet: '' } : {}) })} placeholder={placeholder} /></Field>
  const zoneOptions = zones.filter((z) => /(^|\.)(in-addr|ip6)\.arpa\.?$/i.test(z.fqdn || z.name || '') === (job === 'dns' && a.type === 'PTR'))
    .map((z) => ({ value: z.id, label: z.fqdn || z.name || z.id }))
  const whereNeeds = job === 'dns' ? [!zone && 'pick a DNS zone'] : [!a.space && 'pick an IP space',
    job === 'ip' && !subnet && 'pick a network', job === 'network' && !blocks.some((b) => b.id === a.block) && 'pick an address block']
  const macOk = /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i.test(a.mac.trim())
  const macBad = a.mac.trim() !== '' && !macOk
  const single = Number(a.count) === 1
  const detailsNeeds = quickDetailsNeeds(job, a, zone)
  function input(apply = false) {
    if (job === 'ip') return { subnet_id: subnet?.id, count: Number(a.count), name: a.name,
      ...(dnsName && (!apply || plan.dnsOn) ? { dns: { zone_id: a.dnsZone, name: a.name.trim(), type: rtype, ...(apply && plan.ptrOn ? { create_ptr: true } : {}) } } : {}),
      ...(a.device && Number(a.count) === 1 ? { dhcp: { mac: a.mac.trim(), name: a.name.trim(), ...(apply && reply?.fixed_address?.address ? { address: reply.fixed_address.address } : {}) } } : {}) }
    if (job === 'dns') return { zone_id: a.zone, name_in_zone: a.name, type: a.type, value: a.value, ...(a.ttl !== '' ? { ttl: Number(a.ttl) } : {}), ...(apply && plan.ptrOn ? { create_ptr: true } : {}) }
    if (job === 'network') return { space: a.space, block_id: a.block, cidr: Number(a.cidr), name: a.name.trim(), ...(a.cloud ? { cloud: a.cloud } : {}) }
    if (job === 'branch') return { space: a.space, space_name: a.spaceName, template: a.template, site: a.site }
    return { space: a.space, space_name: a.spaceName, customer: a.customer, region: a.region, include_server: a.server }
  }
  const where = <>{job !== 'dns' && <SpacePicker value={a.space} onChange={pickSpace} want={job === 'ip' && (start.subnet || start.network) ? linked.space : start.space || undefined} />}
    {job === 'ip' && <>{picker('block', 'Address block', blocks.map((b) => ({ value: b.id, label: blockLabel(b) })), a.space ? 'Any address block' : 'Pick an IP space first')}
      {picker('subnet', 'Network', subnets.map((s) => ({ value: s.id, label: withSize(`${s.address}/${s.cidr}`) + (s.name ? `, ${s.name}` : '') })), !a.subnet && subnet ? `Any network with room (now ${subnet.address}/${subnet.cidr})` : a.space ? 'Pick a network' : 'Pick an IP space first')}
      {!subnetsApi.loading && !subnetsApi.error && a.space && !subnets.length && <p>You have no networks in this IP space yet. Create one in Infoblox first, then come back.</p>}</>}
    {job === 'network' && <>{picker('block', 'Address block', blocks.map((b) => ({ value: b.id, label: blockLabel(b) })), a.space ? 'Pick the block to take it from' : 'Pick an IP space first')}
      {!blocksApi.loading && !blocksApi.error && a.space && !blocks.length && <p>You have no address blocks here yet. Create one in Infoblox first, then come back.</p>}</>}
    {job === 'dns' && <>{picker('zone', 'Zone', zoneOptions, 'Pick a DNS zone')}
      {!zonesApi.loading && !zonesApi.error && !zones.length && <p>You have no DNS zones yet. Create one in Infoblox first, then come back.</p>}</>}
    <FetchError error={blocksApi.error} stale={blocks.length > 0} what="address blocks" />
    <FetchError error={subnetsApi.error} stale={subnets.length > 0} what="networks" />
    <FetchError error={zonesApi.error} stale={zones.length > 0} what="DNS zones" />
  </>
  const details = <>
    {job === 'ip' && <>{field('count', 'How many addresses', { type: 'number', min: 1 })}{field('name', 'Name (optional)', { placeholder: 'host-01' })}
      <label><input type="checkbox" className="ax-choice" checked={a.device} disabled={Number(a.count) !== 1} onChange={(e) => change({ device: e.target.checked })} /> Lock to one device (MAC address)</label>
      {a.device && single && <>{field('mac', 'Device MAC address', { placeholder: 'aa:bb:cc:dd:ee:ff', 'aria-invalid': macBad, 'aria-describedby': macBad ? 'job-mac-error' : undefined })}
        {macBad ? <FieldError id="job-mac-error">Six pairs of letters or digits, like aa:bb:cc:dd:ee:ff.</FieldError> : <p>Preview checks this device has no reservation yet.</p>}</>}
      <label><input type="checkbox" className="ax-choice" checked={a.dnsOn} disabled={Number(a.count) !== 1} onChange={(e) => change({ dnsOn: e.target.checked })} /> Also give it a DNS name</label>
      {a.dnsOn && Number(a.count) === 1 && picker('dnsZone', 'Zone', zoneOptions, 'Pick a DNS zone')}</>}
    {job === 'dns' && <><label className="flex flex-col gap-1">Type<Select className={FIELD_CLS} value={a.type} onChange={(e) => {
      const type = e.target.value; change({ type, ...((type === 'PTR') !== (a.type === 'PTR') ? { zone: '' } : {}) })
    }}>{['A', 'AAAA', 'CNAME', 'TXT', 'MX', 'SRV', 'PTR', 'NS', 'CAA'].map((v) => <option key={v}>{v}</option>)}</Select></label>
      {a.type === 'PTR' && picker('zone', 'Zone (reverse zones)', zoneOptions, 'Pick a reverse DNS zone')}
      {field('name', 'Name', { placeholder: 'host or @' })}{field('value', 'Value', { placeholder: 'e.g. 192.0.2.10' })}{field('ttl', 'Lifetime in seconds (optional)', { type: 'number', min: 0 })}</>}
    {job === 'network' && <><fieldset><legend>This network is for</legend><div className="flex flex-wrap gap-3">{CLOUDS.map((c) => <label key={c.value}><input type="radio" className="ax-choice" name="network-cloud" checked={a.cloud === c.value}
      onChange={() => change({ cloud: c.value, cidr: c.maxPrefix && Number(a.cidr) > c.maxPrefix ? String(c.maxPrefix) : a.cidr })} /> {c.label}</label>)}</div></fieldset>
      {cloud.maxPrefix && <p>{cloud.name} does not allow a network smaller than /{cloud.maxPrefix} ({sizeWords(cloud.maxPrefix)}).</p>}
      <DevicesInput prefix={a.cidr} minPrefix={SIZE_MIN} maxPrefix={cloud.maxPrefix ?? SIZE_MAX} held={cloud.held ?? 0} onPrefix={(cidr) => change({ cidr })} />
      {field('name', 'Name (optional)', { placeholder: 'e.g. demo-lab' })}</>}
    {job === 'branch' && <>{picker('template', 'Site template', templates.map((t) => ({ value: t.name, label: [t.site, t.region, t.environment].filter(Boolean).join(', ') || t.name })), 'Pick a site template')}
      {field('site', 'Site name', { onChange: (e) => change({ site: siteText(e.target.value) }), placeholder: 'e.g. branch-boston' })}
      {!tplApi.loading && !templates.length && <p>No site templates are ready. Add a site template in Bloxsmith’s templates folder, then come back.</p>}</>}
    {job === 'demo' && <>{field('customer', 'Customer or call name', { onChange: (e) => change({ customer: siteText(e.target.value) }), placeholder: 'e.g. acme-bank' })}
      <fieldset><legend>Region</legend><div className="flex flex-wrap gap-3">{REGIONS.map((r) => <label key={r.value}><input type="radio" className="ax-choice" name="demo-region" checked={a.region === r.value} onChange={() => change({ region: r.value })} /> {r.label}</label>)}</div></fieldset>
      <label><input type="checkbox" className="ax-choice" checked={a.server} onChange={(e) => change({ server: e.target.checked })} /> Include a demo DNS server (takes about 15 minutes, uses the settings on Demos &gt; Demo server)</label></>}
  </>
  const onPreview = () => {
    if ([...whereNeeds, ...detailsNeeds].some(Boolean)) return
    if (job === 'ip' && !a.subnet && subnet) setA((v) => ({ ...v, subnet: subnet.id }))
    const answers = JSON.stringify(input())
    if (ticked.current !== answers) setTicks({ dns: true, ptr: false })
    ticked.current = answers
    if (simple) direct.runPreview(input(), job === 'ip' ? 'Get the address' : 'Create')
    else desk.runPreview(input())
  }
  const onApply = () => {
    if (ro || f.status !== 'previewed' || f.stale || [...whereNeeds, ...detailsNeeds].some(Boolean)) return
    if (simple) direct.runApply(input(true), (j) => quickJobMessage(job, j, { owner, value: a.value, dnsName: plan.dnsOn ? dnsName : '', ptr: plan.ptrOn }))
    else desk.runBuild(input(), (j) => j.run?.note || (job === 'network' ? `Done. ${j.run?.objects?.find((o) => o.kind === 'subnet')?.label || 'The network'} is made. Remove it any time from Undo a job.` : job === 'branch' ? `Done. Branch office ${a.site} is set up.` : a.server ? 'The site is ready. The demo server is building; follow its progress under Undo a job.' : `Done. The demo for ${a.customer} is ready.`))
  }
  const applyLabel = job === 'ip' ? 'Get the address' : job === 'dns' ? 'Create' : 'Build it'
  const mcpWrite = simple || job === 'network'
  const recipe = quickRecipe(job, { ...a, subnet: subnet?.id }, plan)
  const unchecked = job === 'dns' && reply?.duplicate_check === 'unavailable'
  const renderPreview = (apply) => simple ? reply && <Suspense><QuickWritePreview lines={plan.lines} tech={plan.tech} checkedRes={reply} about={plan.about}
    checked={job === 'dns' && !unchecked ? `No identical record exists in ${fqdn}.` : null}
    onToggle={(k, on) => setTicks((v) => ({ ...v, [k]: on }))} apply={() => apply(applyLabel)}
    back={{ label: 'Change the form', onClick: () => setHashParams('automate', { job, step: 3 }) }}>
      {unchecked && <p className="mb-3 text-note text-warn">It could not check whether this record already exists.</p>}
    </QuickWritePreview></Suspense>
    : f.status === 'previewed' && <DeskPreview kind={job === 'network' ? 'network' : 'site'} res={desk.preview} where={`IP space ${a.spaceName || a.space}`}
      args={{ cidr: a.cidr, name: a.name.trim(), blockText: blocks.find((b) => b.id === a.block) ? blockLabel(blocks.find((b) => b.id === a.block)) : '', size: sizeWords(a.cidr), cloudName: cloud.name, server: a.server }} apply={() => apply(applyLabel)} />
  return <Wizard id={`job-${job}`} title="Do a job" route="automate" job={job} tenant={tenant} initialStep={2} maxStep={f.status === 'applied' ? 5 : 4}
    onRestart={onRestart} onFinish={onRestart} finishLabel="Start another"
    footer={<MoreJobOptions job={job} onOpen={() => onMore?.(a)} />}
    applyLabel={applyLabel} flow={{ ...f, mcpWrite, readOnly: ro, onPreview, onApply, renderPreview, error: plainJobError(f.error), reset,
      recipe: recipe && <Suspense><CopyRecipe job={job} input={recipe} /></Suspense> }}
    steps={[
      { title: 'What do you want to do', body: <JobChoices job={job} account={account} allowed={allowed} onPick={(id) => setHashParams('automate', { job: id, step: 2 })} /> },
      { title: 'Where', needs: whereNeeds, body: where },
      { title: 'Details', needs: detailsNeeds, body: details },
      { title: 'Check what will be made', write: true, body: <p>Preview only. Nothing changes until you press {applyLabel}.</p> },
      { title: 'Built', body: <><p role="status">{f.message}</p><ViaLine text={writeAfter(f.via ?? (mcpWrite ? null : { mcp: 0, api: 1, why: WRITE_WHY }))} />
        <a className="text-link underline" href="#made">Remove what was made</a></> },
    ]} />
}
