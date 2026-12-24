import TextInput from '../components/ax/TextInput.jsx'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useApi } from '../lib/api.js'
import { CLOUDS, SIZE_MAX, SIZE_MIN } from '../lib/buildChoices.js'
import { useDeskFlow } from '../lib/deskFlow.js'
import { DevicesInput } from '../components/kit.jsx'
import { FetchError, FIELD_CLS, PreviewApply } from '../components/ui.jsx'
import { MACHINE_TEXT } from '../lib/machineText.js'
import FilterSelect from '../components/FilterSelect.jsx'
// Shown only under a preview.
const LazyDeskPreview = lazy(() => import('../components/DeskPreview.jsx'))
// Fetched once a preview is shown.
const CopyRecipe = lazy(() => import('../components/CopyRecipe.jsx'))
import { blockLabel, sizeWords } from '../lib/sizes.js'
import { findRange, findSpace } from '../lib/prefill.js'
import { firstStep } from '../lib/automateJobs.js'
import JobChoices from '../components/JobChoices.jsx'
import Wizard, { MoreJobOptions } from '../components/Wizard.jsx'
import { setHashParams } from '../lib/hash.js'
import { useWriteFlow } from '../lib/writeFlow.js'
import { cleanAnswers, plainJobError, readDraft, saveDraft } from '../lib/wizardState.js'
import { recordLines } from '../lib/writeLines.js'
import { quickJobMessage, quickRecipe } from '../lib/quickJobs.js'
import { quickDetailsNeeds } from '../lib/quickJobDetails.js'
import ViaLine from '../components/ViaLine.jsx'
import JobStop from '../components/JobStop.jsx'
import { writeAfter } from '../lib/via.js'
import { pickedZone, zoneOptions as optionsOf } from '../lib/zoneOptions.js'
import Select from '../components/ax/Select.jsx'
import '../components/ax/choices.css'
const QuickWritePreview = lazy(() => import('../components/WritePreview.jsx'))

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

export function NetworkJob({ onBuilt, ro, start = {}, more, account, onRestart }) {
  const [space, setSpace] = useState('')
  const blocksApi = useApi(space ? `/api/ipam/blocks?space=${encodeURIComponent(space)}` : null)
  const [blockId, setBlockId] = useState('')
  const [cidr, setCidr] = useState(String(start.cidr || 28))
  const [name, setName] = useState(start.name || '')
  const [cloud, setCloud] = useState('')
  const cloudDef = CLOUDS.find((c) => c.value === cloud)
  const sizeMax = cloudDef.maxPrefix ?? SIZE_MAX
  const flow = useDeskFlow('network', onBuilt, account)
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
        <TextInput {...MACHINE_TEXT} className={FIELD_CLS} value={name} placeholder="e.g. office"
          onChange={(e) => { setName(e.target.value); flow.reset() }} />
      </label>
      {more?.({ space, block: blockId, cidr, name })}
      {flow.stuck || flow.unsaved ? <JobStop flow={flow} onRestart={onRestart} /> : <PreviewApply
        status={flow.status}
        disabled={!blockId || !cidr}
        needs={[!blockId && 'pick an address block', !cidr && 'enter how many devices need an address']}
        applyDisabled={ro}
        applyNote={`${ro}, so Build is off.`}
        onPreview={() => flow.runPreview(input())}
        onApply={() => flow.runBuild(input(), (j) => {
          const got = j.run?.objects?.find((o) => o.kind === 'subnet')?.label
          const kept = (j.run?.objects ?? []).filter((o) => o.kind === 'address').length
          const done = got ? `Done. ${got} is made${kept ? `, with ${kept} address${kept === 1 ? '' : 'es'} held back for ${cloudDef.name}` : ''}. Remove it any time from Made in Bloxsmith.` : 'Done.'
          return j.run?.note ? `${done} ${j.run.note}` : done
        })}
        applyLabel="Build it"
        error={flow.error || flow.doubt}
        message={flow.message}
        mcpWrite
        via={flow.via}
      >
        {(apply) => flow.status === 'previewed' && (
          <DeskPreview res={flow.preview} apply={apply}
            args={{ cidr, name: name.trim(), blockText: block ? blockLabel(block) : '', size: sizeWords(cidr), cloudName: cloudDef.name }} />
        )}
      </PreviewApply>}
      {showPlaybook(flow.status) && <Suspense><CopyRecipe job="network" input={input()} /></Suspense>}
      <FetchError error={blocksApi.error} stale={blocks.length > 0} what="address blocks" />
    </div>
  )
}

// The existing single-page forms above remain available to Ask AI and More options.
export function QuickJob({ job, start = {}, account, ro, tenant, onBuilt, allowed, onRestart, onMore, sending }) {
  const initial = () => ({ zone: '',
    name: '', type: 'A', value: '', ttl: '',
    ...readDraft(localStorage, `job-${job}`, account), ...cleanAnswers(start),
    ...(start.zone_id ? { zone: start.zone_id } : {}),
    ...(start.name_in_zone ? { name: start.name_in_zone } : {}) })
  const [a, setA] = useState(initial)
  const [ticks, setTicks] = useState({ ptr: false })
  const ticked = useRef('') // the answers those ticks were made for
  const f = useWriteFlow('/api/dns/records', job, account)
  if (sending) sending.current = f.applying
  const reset = () => f.reset()
  const change = (values) => { setA((v) => ({ ...v, ...values })); f.markStale() }
  useEffect(() => { if (!f.stuck) saveDraft(localStorage, `job-${job}`, account, { ...a, completed: f.status === 'applied' }) }, [a, account, job, f.status, f.stuck])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (f.status === 'applied') onBuilt?.() }, [f.status])
  const zonesApi = useApi('/api/dns/zones')
  const zones = zonesApi.data?.zones || []
  const zone = pickedZone(zonesApi.data, a.zone)
  const fqdn = String(zone?.fqdn || zone?.name || '').replace(/\.$/, '')
  const owner = a.name.trim() && a.name !== '@' ? `${a.name.trim()}.${fqdn}` : fqdn
  const reply = f.status === 'previewed' && !f.stale ? f.previewReply : null
  const plan = recordLines({ reply, type: a.type, owner, value: a.value.trim(), zone, ticks })
  // Resolve old deep links by name as well as id once the lists arrive.
  const zoneNamed = useRef(start.zone_name || '')
  const [shared, setShared] = useState('') // the link's zone name, when several zones have it
  useEffect(() => {
    // Once, so the link's zone wins over a remembered one and not over a later pick.
    if (!start.zone_id && zoneNamed.current && zones.length) {
      const name = zoneNamed.current.replace(/\.$/, '')
      const wanted = zones.filter((z) => String(z.fqdn || z.name).replace(/\.$/, '') === name)
      zoneNamed.current = ''
      if (wanted.length > 1) setShared(name)
      setA((v) => ({ ...v, zone: wanted.length === 1 ? wanted[0].id : '' }))
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zonesApi.data])
  const field = (key, label, extra = {}) => <label className="flex flex-col gap-1 text-note text-muted">{label}<TextInput {...MACHINE_TEXT} className={FIELD_CLS}
    value={a[key]} onChange={(e) => change({ [key]: e.target.value })} {...extra} /></label>
  const picker = (key, label, options, placeholder) => <Field label={label}><FilterSelect label={label} value={a[key]} options={options}
    onChange={(v) => change({ [key]: v })} placeholder={placeholder} /></Field>
  const zoneOptions = optionsOf(zonesApi.data, a.type === 'PTR')
  // The answers of a change on its way, or made, are not asked for again.
  const kept = f.applying || f.status === 'applied'
  const whereNeeds = kept ? [] : [!zone && 'pick a DNS zone']
  const detailsNeeds = quickDetailsNeeds(a)
  function input(apply = false) {
    return { zone_id: a.zone, name_in_zone: a.name, type: a.type, value: a.value, ...(a.ttl !== '' ? { ttl: Number(a.ttl) } : {}), ...(apply && plan.ptrOn ? { create_ptr: true } : {}) }
  }
  const where = <>
    {picker('zone', 'Zone', zoneOptions, 'Pick a DNS zone')}
    {shared && !a.zone && <p role="status">{shared} is in more than one DNS view. Pick the one you want.</p>}
    {!zonesApi.loading && !zonesApi.error && !zones.length && <p>You have no DNS zones yet. Create one in Infoblox first, then come back.</p>}
    <FetchError error={zonesApi.error} stale={zones.length > 0} what="DNS zones" />
  </>
  const details = <>
    <label className="flex flex-col gap-1">Type<Select className={FIELD_CLS} value={a.type} onChange={(e) => {
      const type = e.target.value; change({ type, ...((type === 'PTR') !== (a.type === 'PTR') ? { zone: '' } : {}) })
    }}>{['A', 'AAAA', 'CNAME', 'TXT', 'MX', 'SRV', 'PTR', 'NS', 'CAA'].map((v) => <option key={v}>{v}</option>)}</Select></label>
    {a.type === 'PTR' && picker('zone', 'Zone (reverse zones)', zoneOptions, 'Pick a reverse DNS zone')}
    {field('name', 'Name', { placeholder: 'host or @' })}{field('value', 'Value', { placeholder: 'e.g. 192.0.2.10' })}{field('ttl', 'Lifetime in seconds (optional)', { type: 'number', min: 0 })}
  </>
  const onPreview = () => {
    if ([...whereNeeds, ...detailsNeeds].some(Boolean)) return
    const answers = JSON.stringify(input())
    if (ticked.current !== answers) setTicks({ ptr: false })
    ticked.current = answers
    f.runPreview(input(), 'Create')
  }
  const onApply = () => {
    if (ro || f.status !== 'previewed' || f.stale || [...whereNeeds, ...detailsNeeds].some(Boolean)) return
    f.runApply(input(true), (j) => quickJobMessage(job, j, { owner, value: a.value, ptr: plan.ptrOn }))
  }
  const applyLabel = 'Create'
  const recipe = quickRecipe(job, a, plan)
  const unchecked = reply?.duplicate_check === 'unavailable'
  const renderPreview = (apply) => reply && <Suspense><QuickWritePreview lines={plan.lines} tech={plan.tech} checkedRes={reply} about={plan.about}
    checked={!unchecked ? `No identical record exists in ${fqdn}.` : null}
    onToggle={(k, on) => setTicks((v) => ({ ...v, [k]: on }))} apply={() => apply(applyLabel)}
    back={{ label: 'Change the form', onClick: () => setHashParams('automate', { job, step: 3 }) }}>
      {unchecked && <p className="mb-3 text-note text-warn">It could not check whether this record already exists.</p>}
    </QuickWritePreview></Suspense>
  return <Wizard id={`job-${job}`} title="Do a job" route="automate" job={job} tenant={tenant} initialStep={2} openAt={1} maxStep={f.status === 'applied' ? 5 : 4}
    onRestart={onRestart} onFinish={onRestart} finishLabel="Start another"
    footer={<MoreJobOptions job={job} onOpen={() => onMore?.(a)} />}
    applyLabel={applyLabel} flow={{ ...f, mcpWrite: true, readOnly: ro, onPreview, onApply, renderPreview, error: plainJobError(f.error), reset,
      recipe: recipe && <Suspense><CopyRecipe job={job} input={recipe} /></Suspense> }}
    steps={[
      { title: 'What do you want to do', body: <JobChoices job={job} account={account} allowed={allowed} onPick={(id) => setHashParams('automate', { job: id, step: firstStep(id) })} /> },
      { title: 'Where', needs: whereNeeds, body: where },
      { title: 'Details', needs: detailsNeeds, body: details },
      { title: 'Check what will be made', write: true, body: <p>Preview only. Nothing changes until you press {applyLabel}.</p> },
      { title: 'Built', body: <><p role="status">{f.message}</p><ViaLine text={writeAfter(f.via)} />
        <a className="text-link underline" href="#made">Remove what was made</a></> },
    ]} />
}
