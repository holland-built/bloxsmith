import TextInput from '../components/ax/TextInput.jsx'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useApi } from '../lib/api.js'
import { FetchError, FIELD_CLS } from '../components/ui.jsx'
import { MACHINE_TEXT } from '../lib/machineText.js'
import FilterSelect from '../components/FilterSelect.jsx'
// Fetched once a preview is shown.
const CopyRecipe = lazy(() => import('../components/CopyRecipe.jsx'))
import { firstStep } from '../lib/automateJobs.js'
import JobChoices from '../components/JobChoices.jsx'
import Wizard from '../components/Wizard.jsx'
import { setHashParams } from '../lib/hash.js'
import { useWriteFlow } from '../lib/writeFlow.js'
import { cleanAnswers, plainJobError, readDraft, saveDraft } from '../lib/wizardState.js'
import { recordLines } from '../lib/writeLines.js'
import { quickJobMessage, quickRecipe } from '../lib/quickJobs.js'
import { quickDetailsNeeds } from '../lib/quickJobDetails.js'
import ViaLine from '../components/ViaLine.jsx'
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

// Add a DNS record, step by step. Ask AI shows its one-page form instead (SelfService.jsx).
export function QuickJob({ job, start = {}, account, ro, tenant, onBuilt, allowed, onRestart, sending }) {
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
