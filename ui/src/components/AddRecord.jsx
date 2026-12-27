// Add a DNS record: the one short form, wherever it is opened. The zone list and
// the zone's page open it in place (AddRecord); an address that names the job
// (#automate?job=dns&…), Describe a job and Ask AI open AddRecordJob, which asks
// for the zone too. Every answer is checked as it is typed (a dry run), and
// Create sends what that check was made for.
import { lazy, Suspense, useEffect, useId, useRef, useState } from 'react'
import InlineChange from './InlineChange.jsx'
import FilterSelect from './FilterSelect.jsx'
import TextInput from './ax/TextInput.jsx'
import { FetchError } from './ui.jsx'
import { SHARE_PICKER, useApi } from '../lib/api.js'
import { setHashParams } from '../lib/hash.js'
import { MACHINE_TEXT } from '../lib/machineText.js'
import { quickRecipe, recordMade } from '../lib/quickJobs.js'
import { lifetimeProblem, RECORD_TYPES, REVERSE_RECORD_TYPES, VALUE_LIKE } from '../lib/recordForm.js'
import { pageHeld } from '../lib/wizardState.js'
import { ptrLine } from '../lib/writeLines.js'
import { useReadOnly } from '../lib/writeTarget.js'
import { isReverseZone, pickedZone, zoneName, zoneOptions } from '../lib/zoneOptions.js'
import './ax/choices.css'
import './AddRecord.css'

const CopyRecipe = lazy(() => import('./CopyRecipe.jsx'))

const bare = (n) => String(n || '').replace(/\.$/, '')
const quiet = () => {}

// An account switched while the change is on its way keeps this form until it is
// said how it ended (useHold.js); any other switch starts it afresh.
export default function AddRecord(props) {
  const { id } = props.target
  const [n, setN] = useState(0)
  const account = useRef(id)
  if (!pageHeld()) account.current = id
  return <RecordForm key={`${account.current}:${n}`} {...props} onRestart={() => { setN(n + 1); props.onRestart?.() }} />
}

// zone and named: the zone it goes in and what that is called, with its DNS view
// when two zones share the name. Without them the form asks (start: what an
// address or the AI filled in).
function RecordForm({ zone: given, named: called, start = {}, target, close, onApplying = quiet, onMade, onRestart, focus = true, recipes }) {
  const zonesApi = useApi(given ? null : '/api/dns/zones', SHARE_PICKER)
  const zones = zonesApi.data?.zones ?? []
  const [picked, setPicked] = useState('')
  const [type, setType] = useState(start.type || (given && isReverseZone(given) ? 'PTR' : 'A'))
  const [name, setName] = useState(start.name_in_zone || '')
  const [value, setValue] = useState(start.value || '')
  const [ttl, setTtl] = useState(String(start.ttl ?? ''))
  const [ptr, setPtr] = useState(false)
  // Whether a reverse zone holds this address, as the last check found.
  const [reverse, setReverse] = useState({ of: '', kind: '' })
  const box = useRef(null)
  const group = useId() // two of these forms can be on one page (Ask AI)

  // The zone a link names, once the list is here: by its id, or by its name when
  // only one zone has it. After that the pick is the person's.
  const linked = useRef(!given && !!(start.zone_id || start.zone_name))
  const wanted = bare(start.zone_name).toLowerCase()
  const sameName = wanted ? zones.filter((z) => bare(zoneName(z)).toLowerCase() === wanted) : []
  useEffect(() => {
    if (!linked.current || !zones.length) return
    linked.current = false
    const z = zones.find((x) => x.id === start.zone_id) || (sameName.length === 1 ? sameName[0] : null)
    if (!z) return
    setPicked(z.id)
    if (!start.type && isReverseZone(z)) setType('PTR')
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zonesApi.data])

  const zone = given || pickedZone(zonesApi.data, picked)
  const fqdn = zone ? bare(zoneName(zone)) : ''
  const named = called || (zone ? fqdn + (zone.inView ? ` (${zone.inView})` : '') : '')
  const types = !given ? [...RECORD_TYPES, 'PTR'] : isReverseZone(given) ? REVERSE_RECORD_TYPES : RECORD_TYPES
  const isAddress = type === 'A' || type === 'AAAA'
  const address = value.trim()
  const about = `${zone?.id}|${address}`
  const line = isAddress && address ? ptrLine({ address, name: name.trim() || fqdn, kind: reverse.of === about ? reverse.kind : '', on: ptr }) : null
  const ptrOn = !!line?.on && !line.off
  const wrongTtl = lifetimeProblem(ttl)
  const input = zone?.id && name.trim() && address && !wrongTtl
    ? { zone_id: zone.id, name_in_zone: name.trim(), type, value, ...(ttl.trim() ? { ttl: Number(ttl) } : {}), ...(ptrOn ? { create_ptr: true } : {}) } : null
  const [onReply] = useState(() => (reply) => {
    const r = reply.reverse_zone
    if (r) setReverse((was) => (was.kind === r && was.of === latest.current ? was : { of: latest.current, kind: r }))
  })
  const latest = useRef(about)
  latest.current = about

  // The first thing to fill in: the zone when none is picked yet, else the name.
  useEffect(() => {
    if (!focus) return undefined
    const t = setTimeout(() => box.current?.querySelector(given || start.zone_id || start.zone_name ? '[data-record-name-box]' : 'input, select, [role="combobox"]')?.focus(), 0)
    return () => clearTimeout(t)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const pickType = (next) => {
    // PTR records live in reverse zones and the rest in forward ones, so the
    // list of zones changes with it.
    if (!given && (next === 'PTR') !== (type === 'PTR')) setPicked('')
    setType(next)
  }
  const recipe = recipes && !ptrOn ? quickRecipe('dns', { zone: zone?.id, name, type, value, ttl }, { ptrOn }) : null
  const owner = !name.trim() || name.trim() === '@' ? fqdn : `${name.trim()}.${fqdn}`

  return <div ref={box} data-add-record=""><InlineChange className="add-record" job="dns" onApplying={onApplying} target={target} url="/api/dns/records" input={input} verb="Create" onClose={close}
    title={named ? `New record in ${named}` : 'New record'} check={(reply) => !!reply.record} onReply={onReply} onRestart={onRestart} checkOnly
    result={(reply) => { onMade?.(); return recordMade(reply, { type, owner, named, ptr: ptrOn }) }}
    after={({ reply, done }) => <>
      {done && <p><a className="text-link underline underline-offset-2" href="#made">Remove what was made</a></p>}
      {done && !given && zone && <p><a className="text-link underline underline-offset-2" href={`#dossier?${new URLSearchParams({ kind: 'zone', q: zoneName(zone), id: zone.id })}`}>See the records in {named}</a></p>}
      {reply && recipe && <Suspense><CopyRecipe job="dns" input={recipe} /></Suspense>}
    </>}>
    {!given && <div role="group" aria-label={type === 'PTR' ? 'Zone (reverse zones)' : 'Zone'} className="add-record-zone">
      <span>{type === 'PTR' ? 'Zone (reverse zones)' : 'Zone'}</span>
      <FilterSelect label="Zone" value={picked} onChange={setPicked} options={zoneOptions(zonesApi.data, zone ? isReverseZone(zone) : type === 'PTR')} placeholder="Pick a DNS zone" />
      {sameName.length > 1 && !picked && !zones.some((z) => z.id === start.zone_id) && <p role="status">{bare(start.zone_name)} is in more than one DNS view. Pick the one you want.</p>}
      <FetchError error={zonesApi.error} stale={zones.length > 0} what="DNS zones" />
      {!zonesApi.loading && !zonesApi.error && !zones.length && <p>You have no DNS zones yet. Create one in Infoblox first, then come back.</p>}
    </div>}
    <div role="radiogroup" aria-label="Type" className="add-record-types">
      <span aria-hidden="true">Type</span>
      <span>{types.map((t) => <label key={t}><input type="radio" className="ax-choice" name={group} value={t} checked={type === t} onChange={() => pickType(t)}
        // A click moves on to the name; the arrow keys (no click count) stay on the types.
        onClick={(e) => { if (e.detail && !name) box.current?.querySelector('[data-record-name-box]')?.focus() }} />{t}</label>)}</span>
    </div>
    {/* One box: what is typed, then the zone it lands in, as the full name reads. */}
    <label>Name<span className="zone-owner"><TextInput {...MACHINE_TEXT} data-record-name-box="" aria-label="Name" placeholder="host or @" value={name} onChange={(e) => setName(e.target.value)} />
      {fqdn && <span>.{fqdn}</span>}</span></label>
    <label>Value<TextInput {...MACHINE_TEXT} aria-label="Value" placeholder={`e.g. ${VALUE_LIKE[type]}`} value={value} onChange={(e) => setValue(e.target.value)} /></label>
    <label>TTL in seconds (optional)<TextInput {...MACHINE_TEXT} aria-label="TTL in seconds (optional)" inputMode="numeric" placeholder="Set by the zone" aria-invalid={!!wrongTtl} value={ttl} onChange={(e) => setTtl(e.target.value)} /></label>
    {wrongTtl && <p className="add-record-note text-crit">{wrongTtl}</p>}
    {isAddress && <div className="add-record-note"><label><input type="checkbox" className="ax-choice" checked={ptrOn} disabled={!!line?.off} onChange={(e) => setPtr(e.target.checked)} />Also add the reverse record (PTR)</label>
      {line?.off && <p data-line-off="">{line.off}</p>}
      {line?.warn && ptrOn && <p className="text-warn">{line.warn}</p>}</div>}
  </InlineChange></div>
}

// The form as a job of its own. Every new link opens a fresh one. A link that
// comes while a change is being sent waits, so how it ended is seen, and Add
// another opens it.
export function AddRecordJob({ start = {}, onBuilt, focus = true }) {
  const target = useReadOnly()
  const sending = useRef(false)
  const [onApplying] = useState(() => (on) => { sending.current = on })
  const key = JSON.stringify(start)
  const [form, setForm] = useState({ n: 0, key, start, held: false })
  if (form.key !== key) setForm(sending.current ? { ...form, key, held: true } : { n: form.n + 1, key, start, held: false })
  const restart = () => {
    setForm((f) => ({ n: f.n + 1, key: f.key, start: f.held ? start : {}, held: false }))
    // The address keeps none of the old answers, so opening the same link again
    // is a new address and is followed.
    if (!form.held && /^#automate\?.*&/.test(window.location.hash)) setHashParams('automate', { job: 'dns' })
  }
  return <AddRecord key={form.n} start={form.start} target={target} onApplying={onApplying} onRestart={restart} onMade={onBuilt} focus={focus} recipes />
}
