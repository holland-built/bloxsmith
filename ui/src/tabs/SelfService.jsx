import { useOnPartOff } from '../lib/groups.js'
import Button from '../components/ax/Button.jsx'
import '../components/ax/choices.css'
import './RecordTable.css'
import TextInput from '../components/ax/TextInput.jsx'
// This tab's feature set — next-available-subnet allocation from a tagged address
// block, subnet plus forward/reverse DNS zones in one action, record editing, and
// IP allocate/release — is derived from Chris Marrison's BSD-2-Clause
// uddi_self_service_example. See NOTICE.md at the repo root for the attribution
// and the upstream copyright notice.
//
// This comment is a signpost for whoever is reading the source. It is NOT the
// attribution itself: this file is minified into go/web/, so nothing here reaches
// a user. NOTICE.md ships inside the release archive and the container image, and
// that is what carries the notice.
import ItemLink from '../components/ItemLink.jsx'
import ScrollBox from '../components/ScrollBox.jsx'
import { lazy, Suspense, useEffect, useEffectEvent, useId, useMemo, useRef, useState } from 'react'
import { RECORDS_TITLE_EVENT, recordsTitle } from '../lib/automateJobs.js'
import { dotParts } from '../lib/dotBreaks.js'
import { failureText, isNoPermission, NO_PERMISSION, SHARE_PICKER, useApi } from '../lib/api.js'
import { isUnclear, WRITE_UNKNOWN, writeFailureText } from '../lib/writeFailure.js'
import { useSpaceOptions } from '../lib/spaceOptions.js'
import { withSize } from '../lib/sizes.js'
import { FormColumns } from '../components/kit.jsx'
// Fetched once a preview is shown.
const CopyRecipe = lazy(() => import('../components/CopyRecipe.jsx'))
import { COLORS, deletedMsg, Empty, FetchError, FieldError, FIELD_CLS, FormHint, PreviewApply } from '../components/ui.jsx'
import { MACHINE_TEXT } from '../lib/machineText.js'
import FilterSelect from '../components/FilterSelect.jsx'
import { EDITABLE_RTYPES } from '../lib/itemActions.js'
import { isReverseZone, pickedZone, zoneName, zoneOptions } from '../lib/zoneOptions.js'
import { checkedEntry, deleteEntry } from '../lib/deleteWords.js'
import { readLast, saveLast, stillThere } from '../lib/lastAllocate.js'
import { tokenFetch } from '../lib/authFetch.js'
import { useWriteFlow } from '../lib/writeFlow.js'
import { useHeld } from '../lib/useHold.js'
import { findRange, findSpace, useNetworkPrefill } from '../lib/prefill.js'
import { ConfirmStep } from '../components/DeleteCheck.jsx'
import WritePreview from '../components/WritePreview.jsx'
import BeforeAfter, { Facts } from '../components/BeforeAfter.jsx'
import { ChangeInDoubt, ChangeLeft } from '../components/ListChange.jsx'
import { useListChange } from '../lib/listChange.js'
import JobStop from '../components/JobStop.jsx'
import { allocateLines, changesLabel, recordLines, tickedCount } from '../lib/writeLines.js'
import { checkDelete, confirmDelete, whoMade } from '../lib/madeDelete.js'
import Select from '../components/ax/Select.jsx'

const inputCls = FIELD_CLS
const RTYPES = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'SRV', 'PTR', 'NS', 'CAA']
// The four most people need, listed first; the rest sit under "More types".
const COMMON_RTYPES = ['A', 'AAAA', 'CNAME', 'TXT']

// A search box plus its dropdown is two controls, so that field is a named
// group rather than one <label> wrapped around both.
function Field({ label, group = false, children }) {
  const id = useId()
  const cls = 'flex flex-col gap-1 text-note text-muted'
  return group ? (
    <div role="group" aria-labelledby={id} className={cls}>
      <span id={id}>{label}</span>
      {children}
    </div>
  ) : (
    <label className={cls}>
      {label}
      {children}
    </label>
  )
}

// ---------- allocate ----------

// Name the address the server actually reserved; it can differ from the preview.
function allocatedMsg(j, dnsName) {
  const msg = allocatedText(j, dnsName)
  return j?.warning ? `${msg} Note: ${j.warning}.` : msg
}

function allocatedText(j, dnsName) {
  const got = (j?.addresses || []).map((a) => a?.address).filter(Boolean)
  const fixed = j?.fixed_address
  if (fixed?.ok) return `Done. ${fixed.address} is reserved for the device ${fixed.mac}${dnsName && j?.record?.ok ? `, and ${dnsName} now points to it` : ''}.`
  if (got.length === 1 && dnsName && j?.record?.ok) return `Done. ${got[0]} is yours, and ${dnsName} now points to it.`
  if (got.length === 1) return `Done. ${got[0]} is yours.`
  if (got.length > 1) return `Done. These ${got.length} addresses are yours: ${got.join(', ')}.`
  return 'Address allocated.'
}

// Forward and reverse zones together made one list too long to search
// (owner, 2026-11-09), so each picker lists one kind (lib/zoneOptions.js).

const subnetLabel = (s) => withSize((s.address || '') + (s.cidr ? `/${s.cidr}` : '')) + (s.name ? `, ${s.name}` : '')

// A refused delete keeps the server's reason and says the item was not changed.
function deleteFailure(status, data, what, notDone) {
  if (isNoPermission({ status })) {
    const said = (data?.error || '').trim()
    if (!said || /^delete failed \(status 40[13]\)/.test(said)) return `${NO_PERMISSION} ${notDone}`
    return `${said}${/[.!?]$/.test(said) ? '' : '.'} ${notDone}`
  }
  return writeFailureText(status, data, what)
}

// The form is one column and its preview sits under it, as in the picked
// mockup (2026-12-01).
const ONE_COL = ''

export function AllocatePanel({ start = {}, ro = false, account, onRestart }) {
  const spacesApi = useApi('/api/ipam/spaces', SHARE_PICKER)
  const spaceOpts = useSpaceOptions(spacesApi)
  const [space, setSpace] = useState('')
  const blocksApi = useApi(space ? `/api/ipam/blocks?space=${encodeURIComponent(space)}` : null)
  const [block, setBlock] = useState('')
  const subnetsApi = useApi(
    space ? `/api/ipam/subnets?space=${encodeURIComponent(space)}${block ? `&block=${encodeURIComponent(block)}` : ''}` : null
  )
  const [subnetId, setSubnetId] = useState('')
  const [name, setName] = useState(start.name || '')
  // "Also give it a DNS name": the server reserves the address and makes the
  // record in one step, and hands the address back if the record fails.
  const [dnsOn, setDnsOn] = useState(!!start.dns_zone)
  const [zoneId, setZoneId] = useState('')
  // The preview's ticks (WritePreview.jsx): the DNS name starts ticked when the
  // form asked for one; the reverse record starts unticked.
  const [ticks, setTicks] = useState({ dns: true, ptr: false })
  const zonesApi = useApi(dnsOn ? '/api/dns/zones' : null, SHARE_PICKER)
  const zones = useMemo(() => zonesApi.data?.zones ?? [], [zonesApi.data])
  // "Lock it to a device": a DHCP reservation, so only that MAC address gets it.
  const [deviceOn, setDeviceOn] = useState(false)
  const [mac, setMac] = useState(start.mac || '')
  // More options starts folded, and opens by itself when a link fills one in.
  const [moreOpen, setMoreOpen] = useState(!!start.dns_zone)
  // A demo example names its zone by ID (start.dns_zone); it is picked once
  // the zone list holds it.
  useEffect(() => {
    if (!start.dns_zone || zoneId) return
    if (zones.some((z) => z.id === start.dns_zone)) setZoneId(start.dns_zone)
  }, [zones, start.dns_zone, zoneId])

  const flow = useWriteFlow('/api/selfservice/allocate', 'ip', account)

  const spaces = spacesApi.data?.spaces ?? []
  const blocks = blocksApi.data?.blocks ?? []
  const subnets = subnetsApi.data?.subnets ?? []

  // Start where the last address was handed out, once, and only with ids the
  // lists still hold. Anyone who has already picked keeps their pick.
  const tenant = useApi('/api/vault/status').data?.active
  // `pending` is the remembered pick while its subnet list loads; it belongs
  // to one space, so a list for any other space never fills it.
  const tried = useRef(false)
  const pending = useRef(null)
  // #automate?job=ip&space=…&subnet=…&network=…&reserve=1, from a network's
  // menu: that space and network, locked to a device when it was Reserve an
  // address. It wins over the remembered pick. A later address without it (a
  // plain #automate) takes back what it filled in, unless the person has changed
  // that since, and following the link again fills it in again.
  const hp = useMemo(
    () => ({ space: start.space || '', subnet: start.subnet || '', network: start.network || '', reserve: start.reserve || '' }),
    [start.space, start.subnet, start.network, start.reserve],
  )
  const preKey = [hp.space, hp.subnet, hp.network, hp.reserve].join('|')
  const opened = !!(hp.space || hp.subnet || hp.network)
  const pre = useNetworkPrefill(opened ? hp : {})
  const preStep = useRef(opened ? 'space' : 'done')
  const filled = useRef({})
  const preSpace = useRef('')
  const lastKey = useRef(preKey)
  if (opened) tried.current = true
  useEffect(() => {
    if (preKey === lastKey.current) return
    lastKey.current = preKey
    const f = filled.current
    filled.current = {}
    // A link never fills Block. One picked by hand, or a subnet picked by
    // hand, keeps the space it was picked in.
    const keptPick = block || (subnetId && subnetId !== f.subnet)
    if (f.space && f.space === space && !keptPick) { setSpace(''); setSubnetId('') }
    else if (f.subnet && f.subnet === subnetId) setSubnetId('')
    if (f.device && deviceOn) setDeviceOn(false)
    flow.markStale()
    preStep.current = opened ? 'space' : 'done'
    // Only a change of link matters here; the fields are read as they are now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preKey])
  useEffect(() => {
    if (preStep.current !== 'space' || pre.pending || !spacesApi.data) return
    preStep.current = 'subnet'
    const sp = findSpace(spacesApi.data.spaces, pre.space)
    if (sp) { filled.current.space = sp.id; preSpace.current = sp.id; setSpace(sp.id) }
    else preStep.current = 'done'
    if (hp.reserve === '1') { filled.current.device = true; setDeviceOn(true); setMoreOpen(true) }
  }, [preKey, pre.pending, pre.space, spacesApi.data, hp.reserve])
  useEffect(() => {
    // Only the list for the space this link set: one still showing for the
    // space before it would not hold the link's subnet.
    if (preStep.current !== 'subnet' || space !== preSpace.current || subnetsApi.loading || !subnetsApi.data) return
    preStep.current = 'done'
    const sn = findRange(subnetsApi.data.subnets, pre.subnet) || findRange(subnetsApi.data.subnets, hp.network)
    if (sn) { filled.current.subnet = sn.id; setSubnetId(sn.id) }
  }, [preKey, space, subnetsApi.data, subnetsApi.loading, pre.subnet, hp.network])
  useEffect(() => {
    if (tried.current || !tenant || !spacesApi.data) return
    tried.current = true
    const last = readLast(tenant)
    const s = last && !space ? stillThere(last.space, (spacesApi.data.spaces ?? []).map((x) => x.id)) : ''
    if (!s) return
    pending.current = last
    setSpace(s)
  }, [tenant, spacesApi.data, space])
  useEffect(() => {
    const want = pending.current
    if (!want || !subnetsApi.data) return
    pending.current = null
    if (want.space !== space || block || subnetId) return
    const id = stillThere(want.subnet, (subnetsApi.data.subnets ?? []).map((x) => x.id))
    if (id) setSubnetId(id)
  }, [subnetsApi.data, space, subnetId, block])

  // "Any network with room": left unpicked, the subnet with the most free
  // addresses in the chosen space (and block) is used. Preview pins it, so a
  // refreshed list cannot move Allocate to a network the preview did not name.
  const roomiest = useMemo(() => [...(subnetsApi.data?.subnets ?? [])]
    .filter((s) => Number(s.utilization?.free) >= 1)
    .sort((a, b) => Number(b.utilization?.free) - Number(a.utilization?.free))[0], [subnetsApi.data])
  const target = subnetId || roomiest?.id || ''
  const targetSubnet = subnets.find((s) => s.id === target)
  const zone = pickedZone(zonesApi.data, zoneId)
  const dnsName = dnsOn && zone && name.trim() ? `${name.trim()}.${String(zone.fqdn || zone.name || '').replace(/\.$/, '')}` : ''
  const dnsIncomplete = dnsOn && !dnsName
  const device = deviceOn
  const macOk = /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i.test(mac.trim())
  const macBad = mac.trim() !== '' && !macOk
  // Reserve takes the exact address the preview showed, so what is reserved is
  // what was previewed; the server refuses if it was taken meanwhile.
  const previewed = flow.stale ? '' : flow.previewReply?.fixed_address?.address || ''
  const rtype = String(targetSubnet?.address || '').includes(':') ? 'AAAA' : 'A'
  // A changed form hides the preview: it no longer says what would be sent.
  const reply = flow.status === 'previewed' && !flow.stale ? flow.previewReply : null
  // The preview's lines, and the same ticks decide what Make sends: an
  // unticked DNS name is left out of the request, and the reverse record is
  // asked for only when ticked and a reverse zone can hold it.
  const plan = allocateLines({ reply, subnet: targetSubnet, name: name.trim(), mac: mac.trim(), dnsName, zone, rtype, ticks,
    spaceName: (spaces.find((s) => s.id === space) || {}).name || space })
  // Preview always asks with the DNS name, so its line can be offered.
  const wantDns = (apply) => !!dnsName && (!apply || plan.dnsOn)
  const body = (apply) => ({
    subnet_id: target,
    count: 1,
    name,
    ...(wantDns(apply) ? { dns: { zone_id: zoneId, name: name.trim(), type: rtype, ...(apply && plan.ptrOn ? { create_ptr: true } : {}) } } : {}),
    ...(device ? { dhcp: { mac: mac.trim(), name: name.trim(), ...(apply && previewed ? { address: previewed } : {}) } } : {}),
  })

  // One set of props for both halves of the Preview/Apply flow, so the button
  // under the inputs and the Allocate beside the preview never disagree.
  const applyProps = {
    applyDisabled: ro,
    applyNote: 'This account is look only, so Apply is off.',
    status: flow.status,
    stale: flow.stale,
    disabled: !target || dnsIncomplete || (device && !macOk),
    needs: [
      !space && 'pick an IP space',
      space && !target && !subnetsApi.loading && (subnets.length === 0
        ? (block ? 'pick another block (this one has no networks)' : 'pick another IP space (this one has no networks)')
        : 'pick a network (none has a free address)'),
      dnsIncomplete && !name.trim() && 'type a Name (it becomes the DNS name)',
      dnsIncomplete && !zone && 'pick a DNS zone',
      device && !mac.trim() && "type the device's MAC address",
      device && mac.trim() && !macOk && 'fix the MAC address',
    ],
    onPreview: () => { if (!subnetId && target) setSubnetId(target); setTicks({ dns: true, ptr: false }); flow.runPreview(body(false), device ? 'Reserve' : 'Allocate') },
    onApply: () => !ro && flow.runApply(body(true), (j) => { saveLast(tenant, space, target); return allocatedMsg(j, plan.dnsOn ? dnsName : '') }),
    applyLabel: changesLabel(tickedCount(plan.lines)),
    error: flow.error,
    // The preview says itself that nothing has changed yet.
    message: flow.status === 'previewed' ? null : flow.message,
    // One address or one record: the Infoblox MCP first.
    mcpWrite: true,
    via: flow.via,
  }

  return (
    <FormColumns cols={ONE_COL} form={
    <div>
      <div className="flex flex-col gap-3 mb-3">
        <Field label="IP space" group>
          <FilterSelect
            label="IP space"
            value={space}
            onChange={(v) => { setSpace(v); setBlock(''); setSubnetId(''); flow.markStale() }}
            options={spaceOpts.options.length ? spaceOpts.options : spaces.map((s) => ({ value: s.id, label: s.name || s.id }))}
            placeholder="Pick an IP space"
          />
          {/* Each load error sits under the box it is about (audit R2-D1). */}
          <FetchError error={spacesApi.error} stale={spaces.length > 0} what="IP spaces" />
          {!spacesApi.loading && !spacesApi.error && spaces.length === 0 && <Empty>No IP spaces yet.</Empty>}
        </Field>
        <Field label="Network" group>
          <FilterSelect
            label="Network"
            value={subnetId}
            onChange={(v) => { setSubnetId(v); flow.markStale() }}
            options={subnets.map((s) => ({ value: s.id, label: subnetLabel(s) }))}
            placeholder={roomiest ? `Any network with room (now ${subnetLabel(roomiest)})` : space ? 'Pick a network' : 'Pick an IP space first'}
            disabled={!space}
          />
          <FetchError error={subnetsApi.error} stale={subnets.length > 0} what="networks" />
        </Field>
        <Field label="Name (optional)">
          <TextInput {...MACHINE_TEXT}
            className={inputCls}
            value={name}
            onChange={(e) => { setName(e.target.value); flow.markStale() }}
            placeholder="e.g. host-01"
          />
        </Field>
      </div>

      <details className="mb-3" open={moreOpen} onToggle={(e) => setMoreOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer text-copy text-link">More options</summary>
      <div className="flex flex-col gap-3 mt-3 text-copy">
        <label className="flex items-center gap-2">
          <input type="checkbox" className="ax-choice" checked={deviceOn} onChange={(e) => { setDeviceOn(e.target.checked); flow.markStale() }} />
          Lock to one device (MAC address)
        </label>
        {device && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pl-6">
            <div className="flex flex-col gap-1">
            <Field label="Device MAC address">
              <TextInput {...MACHINE_TEXT}
                className={inputCls}
                value={mac}
                onChange={(e) => { setMac(e.target.value); flow.markStale() }}
                placeholder="e.g. aa:bb:cc:dd:ee:ff"
                aria-invalid={macBad}
                aria-describedby={macBad ? 'ss-mac-error' : undefined}
              />
            </Field>
            {/* A bad MAC says why under the box, in red, linked to it (DESIGN.md Fields). */}
            {macBad && <FieldError id="ss-mac-error">Six pairs of letters or digits, like aa:bb:cc:dd:ee:ff.</FieldError>}
            </div>
            {!macBad && <p className="text-note text-muted self-end">Preview checks this device has no reservation yet.</p>}
          </div>
        )}
        <label className="flex items-center gap-2">
          <input type="checkbox" className="ax-choice" checked={dnsOn} onChange={(e) => { setDnsOn(e.target.checked); flow.markStale() }} />
          Also give it a DNS name
        </label>
        {dnsOn && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pl-6">
            <Field label="Zone" group>
              <FilterSelect
                label="Zone"
                value={zoneId}
                onChange={(v) => { setZoneId(v); flow.markStale() }}
                options={zoneOptions(zonesApi.data, false)}
                placeholder="Pick a DNS zone"
              />
            </Field>
            <p className="text-note text-muted self-end">
              {dnsName ? `It will be ${dnsName}.` : name.trim() ? 'Pick the zone the name goes in.' : 'Type a Name above; it becomes the DNS name.'}
            </p>
            <FetchError error={zonesApi.error} stale={zones.length > 0} what="DNS zones" />
          </div>
        )}
        <Field label="Address block" group>
          <FilterSelect
            label="Address block"
            value={block}
            onChange={(v) => { setBlock(v); setSubnetId(''); flow.markStale() }}
            options={blocks.map((b) => ({ value: b.id, label: b.address ? `${withSize(`${b.address}${b.cidr ? `/${b.cidr}` : ''}`)}${b.name ? `, ${b.name}` : ''}` : b.name || b.id }))}
            placeholder={space ? 'Any address block' : 'Pick an IP space first'}
            disabled={!space}
          />
          <FetchError error={blocksApi.error} stale={blocks.length > 0} what="address blocks" />
        </Field>
      </div>
      </details>

      {flow.stuck ? <JobStop flow={flow} onRestart={onRestart} /> : <PreviewApply {...applyProps} part="start" />}
    </div>
    } result={
    <section aria-label="Preview" data-result-of="allocate">
      {!flow.stuck && <PreviewApply {...applyProps} error={flow.error || flow.doubt} part="outcome">
        {(apply) => (reply && plan.lines.length ? (
          <WritePreview lines={plan.lines} onToggle={(k, on) => setTicks((t) => ({ ...t, [k]: on }))}
            checkedRes={reply} about={plan.about} tech={plan.tech} apply={apply} />
        ) : !flow.message && <FormHint missing={spacesApi.error && spaces.length === 0 && 'IP spaces'}>Pick a space and press Preview to see which address you would get. Nothing is taken until you press the button that appears after Preview.</FormHint>)}
      </PreviewApply>}
      {/* The recipes take one address and nothing else, so they are offered only for that. */}
      {flow.status === 'previewed' && !flow.stale && !dnsOn && !device && (
        <div className="mt-3"><Suspense><CopyRecipe job="ip" input={{ space, subnet_id: target, name: name.trim() }} /></Suspense></div>
      )}
    </section>
    } />
  )
}

// ---------- dns ----------

export function DnsPanel({ start = {}, ro = false, account, onRestart }) {
  const zonesApi = useApi('/api/dns/zones', SHARE_PICKER)
  const [zoneId, setZoneId] = useState('')
  const [name, setName] = useState(start.name_in_zone || '')
  const [type, setType] = useState(start.type || 'A')
  const [value, setValue] = useState(start.value || '')
  const [ttl, setTtl] = useState('')
  // The preview's reverse record box (WritePreview.jsx); starts unticked.
  const [ticks, setTicks] = useState({ ptr: false })

  const flow = useWriteFlow('/api/dns/records', 'dns', account)

  const zones = useMemo(() => zonesApi.data?.zones ?? [], [zonesApi.data])
  // A zone from a zone's menu (#automate?job=dns&zone=…&zone_id=…) or from Plan
  // it is picked once the zones have loaded. The id tells two views' same-named
  // zones apart. A later plain #automate (start.clear) takes it back out, unless
  // another was picked since.
  const filledZone = useRef('')
  const wantZone = (start.zone_name || '').replace(/\.$/, '').toLowerCase()
  // A name that several zones have picks none of them.
  const namedZones = zones.filter((x) => wantZone && zoneName(x).replace(/\.$/, '').toLowerCase() === wantZone)
  const shared = namedZones.length > 1 && !zones.some((x) => x.id === start.zone_id)
  useEffect(() => {
    if ((!wantZone && !start.zone_id) || zoneId) return
    const z = zones.find((x) => start.zone_id && x.id === start.zone_id) || (namedZones.length === 1 && namedZones[0])
    if (z) { filledZone.current = z.id; setZoneId(z.id) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zones, wantZone, zoneId, start.zone_id])
  useEffect(() => {
    if (!start.clear || !filledZone.current) return
    if (filledZone.current === zoneId) { setZoneId(''); flow.markStale() }
    filledZone.current = ''
    // Only a plain #automate matters here; the fields are read as they are now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start.clear])
  // A reverse record exists only for an address, so the box is offered for A and AAAA.
  const canPtr = type === 'A' || type === 'AAAA'

  const zone = pickedZone(zonesApi.data, zoneId)
  const fqdn = zone ? String(zone.fqdn || zone.name || '').replace(/\.$/, '') : ''
  const owner = !name.trim() || name.trim() === '@' ? fqdn : `${name.trim()}.${fqdn}`
  // The preview's lines (lib/writeLines.js): the record, and for an address its
  // reverse record, which Create asks for only when ticked.
  // A changed form hides the preview: it no longer says what would be sent.
  const reply = flow.status === 'previewed' && !flow.stale ? flow.previewReply : null
  const plan = recordLines({ reply, type, owner, value: value.trim(), zone, ticks })
  const ptr = canPtr && plan.ptrOn

  function body(apply) {
    const b = { zone_id: zoneId, name_in_zone: name, type, value }
    if (ttl !== '') b.ttl = Number(ttl)
    if (apply && ptr) b.create_ptr = true
    return b
  }
  const unchecked = reply?.duplicate_check === 'unavailable'

  const applyProps = {
    applyDisabled: ro,
    applyNote: 'This account is look only, so Apply is off.',
    status: flow.status,
    stale: flow.stale,
    disabled: !zoneId || !value,
    needs: [!zoneId && 'pick a zone', !value && 'type a value'],
    onPreview: () => { setTicks({ ptr: false }); flow.runPreview(body(false), 'Create') },
    onApply: () => !ro && flow.runApply(body(true), () => `Done. ${owner} now points to ${value.trim()}${ptr ? ', and its reverse record is made' : ''}.`),
    applyLabel: changesLabel(tickedCount(plan.lines)),
    error: flow.error,
    // The preview says itself that nothing has changed yet.
    message: flow.status === 'previewed' ? null : flow.message,
    // One address or one record: the Infoblox MCP first.
    mcpWrite: true,
    via: flow.via,
  }

  return (
    <FormColumns cols={ONE_COL} form={
    <div>
      <div className="flex flex-col gap-3 mb-3">
        <Field label={type === 'PTR' ? 'Zone (reverse zones)' : 'Zone'} group>
          <FilterSelect
            label="Zone"
            value={zoneId}
            onChange={(v) => { setZoneId(v); flow.markStale() }}
            options={zoneOptions(zonesApi.data, type === 'PTR')}
            placeholder="Pick a DNS zone"
          />
        </Field>
        {shared && !zoneId && <p role="status" className="text-copy">{start.zone_name.replace(/\.$/, '')} is in more than one DNS view. Pick the one you want.</p>}
        <Field label="Type">
          <Select className={inputCls} value={type} onChange={(e) => {
            // PTR lives in reverse zones and everything else in forward ones, so
            // crossing that line drops a zone the new list no longer holds.
            if ((e.target.value === 'PTR') !== (type === 'PTR')) setZoneId('')
            setType(e.target.value); flow.markStale()
          }}>
            {COMMON_RTYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            <optgroup label="More types">
              {RTYPES.filter((t) => !COMMON_RTYPES.includes(t)).map((t) => <option key={t} value={t}>{t}</option>)}
            </optgroup>
          </Select>
        </Field>
        <Field label="Name">
          <TextInput {...MACHINE_TEXT} className={inputCls} value={name} onChange={(e) => { setName(e.target.value); flow.markStale() }} placeholder="host or @" />
        </Field>
        <Field label="Value">
          <TextInput {...MACHINE_TEXT} className={inputCls} value={value} onChange={(e) => { setValue(e.target.value); flow.markStale() }} placeholder="e.g. 192.0.2.10" />
        </Field>
      </div>
      <details className="mb-3" open={ttl !== ''}>
        <summary className="cursor-pointer text-copy text-link">More options</summary>
        <div className="flex flex-col gap-3 mt-3">
          <Field label="TTL (optional)">
            <TextInput {...MACHINE_TEXT} className={inputCls} type="number" min="0" value={ttl} onChange={(e) => { setTtl(e.target.value); flow.markStale() }} />
          </Field>
        </div>
      </details>
      {flow.stuck ? <JobStop flow={flow} onRestart={onRestart} /> : <PreviewApply {...applyProps} part="start" />}

      <FetchError error={zonesApi.error} stale={zones.length > 0} what="DNS zones" />
      {!zonesApi.loading && !zonesApi.error && zones.length === 0 && <Empty>no DNS zones</Empty>}
    </div>
    } result={
    <section aria-label="Preview" data-result-of="record">
      {!flow.stuck && <PreviewApply {...applyProps} error={flow.error || flow.doubt} part="outcome">
        {(apply) => (reply
          ? (
            <WritePreview lines={plan.lines} onToggle={(k, on) => setTicks((t) => ({ ...t, [k]: on }))} tech={plan.tech} apply={apply}
              checked={unchecked ? null : `No identical record exists in ${fqdn}.`}>
              {unchecked && <p className="mb-3 text-note text-warn">It could not check whether this record already exists.</p>}
            </WritePreview>
          )
          : !flow.message && <FormHint missing={zonesApi.error && zones.length === 0 && 'DNS zones'}>Fill in the record and press Preview. Infoblox checks it first, and nothing is created until you press the button that appears after Preview.</FormHint>)}
      </PreviewApply>}
      {/* The recipes set no TTL and make no reverse record, so they are offered only without them. */}
      {flow.status === 'previewed' && !flow.stale && ttl === '' && !ptr && (
        <div className="mt-3"><Suspense><CopyRecipe job="dns" input={{ zone_id: zoneId, name_in_zone: name.trim() || '@', type, value: value.trim() }} /></Suspense></div>
      )}
    </section>
    } />
  )
}

// ---------- manage records ----------

function truncNote(data, rows) {
  if (data == null) return null
  if (data.total != null) return `showing ${rows.length} of ${data.total}`
  if (data.truncated === true) return `showing first ${rows.length}, more may exist`
  return null
}

// A list that starts with the first 200 rows and can load the next 200 on
// request, so nothing past the first page is out of reach.
function usePagedList(url) {
  // The rows of a change on its way stay through a switch of account (useHold.js).
  const api = useHeld(useApi(url), url)
  const [more, setMore] = useState({ url: null, rows: [], data: null, busy: false, error: null })
  // Rows loaded by "Show more" belong to the list they were loaded for.
  const extra = more.url === url ? more : { rows: [], data: null, busy: false, error: null }
  return { api, extra, setMore, url }
}

function pagedRows(list, key) {
  // After a delete the first page moves up by one, so a row can arrive on both
  // pages; show it once.
  const seen = new Set()
  return [...(list.api.data?.[key] ?? []), ...list.extra.rows].filter((x) => !seen.has(x.id) && seen.add(x.id))
}

// The newest answer's total: only the first page is read again after a delete,
// so its total then replaces the one a later page brought before it.
function pagedTotal({ api, extra }) {
  const newest = extra.data && extra.first === api.data ? extra.data : api.data ?? extra.data
  return newest?.total != null ? Number(newest.total) : null
}

function pagedHasMore(list, shown) {
  const last = list.extra.data ?? list.api.data
  if (!last) return false
  const total = pagedTotal(list)
  if (total != null) return shown < total
  return last.truncated === true
}

function showMore(list, key, shown) {
  const { url, setMore } = list
  const first = list.api.data // the first page as it was when this page was asked for
  setMore((m) => ({ ...(m.url === url ? m : { rows: [], data: null }), url, busy: true, error: null }))
  fetch(`${url}&_offset=${shown}`, { cache: 'no-store' })
    .then(async (r) => {
      const j = await r.json().catch(() => ({}))
      if (r.status === 401 || r.status === 403) throw new Error(NO_PERMISSION)
      if (!r.ok || j.error) throw new Error(j.error || failureText(r.status, 'load more rows'))
      setMore((m) => (m.url === url ? { ...m, rows: [...m.rows, ...(j[key] ?? [])], data: j, first, busy: false } : m))
    })
    .catch((e) => setMore((m) => (m.url === url ? { ...m, busy: false, error: String(e?.message || e) } : m)))
}

// Keep rows loaded by "Show more" in step with a write: drop a deleted row,
// or update an edited one in place, so the list doesn't show old details.
function patchMore(list, id, fields) {
  list.setMore((m) => ({
    ...m,
    rows: fields ? m.rows.map((x) => (x.id === id ? { ...x, ...fields } : x)) : m.rows.filter((x) => x.id !== id),
  }))
}

function ShowMore({ list }) {
  if (!list.canMore && !list.extra.error) return null
  return (
    <div className="mt-2 flex items-center gap-2">
      {list.canMore && (
        <Button onClick={list.more} disabled={list.extra.busy} label={list.extra.busy ? 'Loading…' : 'Show 200 more'} />
      )}
      {list.extra.error && <span className="text-note" style={{ color: 'var(--color-crit)' }}>{list.extra.error === NO_PERMISSION ? `${NO_PERMISSION} No more rows were loaded.` : `Couldn't load more: ${list.extra.error}`}</span>}
    </div>
  )
}

// The first 25 rows of a list, and 25 more at each press. A new list starts again at 25.
export const ROWS_AT_ONCE = 25
function useRowCount(url) {
  const [at, setAt] = useState({ url, count: ROWS_AT_ONCE })
  if (at.url !== url) setAt({ url, count: ROWS_AT_ONCE })
  const count = at.url === url ? at.count : ROWS_AT_ONCE
  return { count, more: () => setAt((a) => ({ ...a, count: a.count + ROWS_AT_ONCE })) }
}

// "Show 25 more" and how many are on screen. Past the rows read, it reads the
// next page as well.
function RowsMore({ rows, list, shown, loaded, word }) {
  const data = list.extra.data ?? list.api.data
  const more = shown < loaded || list.canMore
  // truncated: false is the server's word that the rows read are all of them.
  const total = pagedTotal(list) ?? (data?.truncated === false ? loaded : null)
  const n = total ?? loaded
  const all = `${n.toLocaleString('en-US')} ${n === 1 ? word.replace(/s$/, '') : word}`
  const said = total != null ? `Showing ${shown.toLocaleString('en-US')} of ${all}`
    : more ? `Showing ${shown.toLocaleString('en-US')} of at least ${all}` : `At least ${all}`
  const press = () => {
    if (shown + ROWS_AT_ONCE > loaded && list.canMore && !list.extra.busy) list.more()
    rows.more()
  }
  if (!loaded) return null
  return (
    <div className="rec-more">
      {more && <Button onClick={press} disabled={list.extra.busy} label={list.extra.busy ? 'Loading…' : `Show ${ROWS_AT_ONCE} more`} />}
      <span data-record-count="" className="text-muted">{said}</span>
      {list.extra.error && <span className="text-note" style={{ color: 'var(--color-crit)' }}>{list.extra.error === NO_PERMISSION ? `${NO_PERMISSION} No more rows were loaded.` : `Couldn't load more: ${list.extra.error}`}</span>}
    </div>
  )
}

// The search box over a managed list. It waits a moment after typing stops,
// so each key press doesn't send a request.
function useSearchTerm(initial = '') {
  const [text, setText] = useState(initial)
  const [term, setTerm] = useState(initial)
  useEffect(() => {
    const id = setTimeout(() => setTerm(text.trim()), 300)
    return () => clearTimeout(id)
  }, [text])
  return { text, setText, term }
}

const bare = (n) => String(n || '').replace(/\.$/, '')
const orNone = (v) => (v === '' || v == null ? 'None' : String(v))
const ttlSaid = (v) => (v === '' || v == null ? 'Set by the zone' : `${v} seconds`)
// The list is taller while one row holds a form or a check, which comes into view as it opens.
const OPEN_BOX = 'max-h-[max(420px,75dvh)]'
function useInView(on, what) {
  const ref = useRef(null)
  useEffect(() => { if (on) ref.current?.querySelector(what)?.scrollIntoView({ block: 'nearest' }) }, [on, what])
  return ref
}
const SWITCHED_FIRST = 'The Infoblox account was switched before the change was sent. Nothing was changed.'
// A failed change: whether Infoblox gave a clear answer decides how it is said.
const failure = (what, text, data) => { const clear = !isUnclear(data, text); return [{ what, tone: clear ? 'crit' : 'warn', text }, { clear }] }
const toneOf = (change) => (change.result?.tone === 'warn' ? COLORS.warn : COLORS.crit)

// start: a zone and a search, from a demo example (#automate job=records).
export function ManageRecordsPanel({ start = {}, ro = false }) {
  const zonesApi = useApi('/api/dns/zones', SHARE_PICKER)
  const [zoneId, setZoneId] = useState(start.zone_id || '')
  const [reverse, setReverse] = useState(() => isReverseZone({ fqdn: start.zone_name }))
  const search = useSearchTerm(start.q || '')
  const listUrl = zoneId ? `/api/dns/records?zone=${encodeURIComponent(zoneId)}&_limit=200${search.term ? `&q=${encodeURIComponent(search.term)}` : ''}` : null
  const paged = usePagedList(listUrl)
  const recordsApi = paged.api
  const feed = useRef(recordsApi)
  feed.current = recordsApi

  const zones = zonesApi.data?.zones ?? []
  // A row read on its own is newer than the list it came from.
  const [fixed, setFixed] = useState({})
  const records = pagedRows(paged, 'records').map((x) => (fixed.of === recordsApi.data && fixed.row?.id === x.id ? { ...x, ...fixed.row } : x))
  const change = useListChange('records')
  const zoneRow = zones.find((z) => z.id === zoneId)
  const zoneSaid = zoneRow ? bare(zoneName(zoneRow)) : start.zone_name || zoneId
  const viewName = zonesApi.data?.views?.find((v) => v.id === zoneRow?.view)?.name
  const viewSaid = viewName || zoneRow?.view
  const recordSaid = (row) => `${row.name_in_zone || '@'} ${row.type} in ${zoneSaid}`
  const whereFacts = (row) => [['DNS zone', zoneSaid], viewSaid && ['DNS view', viewSaid], ['Name', row.name_in_zone || '@'], ['Type', row.type]]
  const list = { ...paged, canMore: pagedHasMore(paged, records.length), more: () => showMore(paged, 'records', records.length) }
  // Re-read one record by its exact name and type, wherever it sits in the list.
  const rereadUrl = (row) => `/api/dns/records?zone=${encodeURIComponent(zoneId)}&_limit=200&name=${encodeURIComponent(row.name_in_zone ?? '')}&type=${encodeURIComponent(row.type ?? '')}`

  // edit state — one row editable at a time
  const [editingId, setEditingId] = useState(null)
  // The page's title: Records in the zone, and Edit DNS record only once a
  // record's Edit is pressed (UX round 3).
  const titleSaid = recordsTitle({ zone: !zoneId ? '' : zoneRow ? zoneSaid : start.zone_name || start.zone || '', editing: editingId != null })
  useEffect(() => { window.dispatchEvent(new CustomEvent(RECORDS_TITLE_EVENT, { detail: titleSaid })) }, [titleSaid])
  useEffect(() => () => window.dispatchEvent(new CustomEvent(RECORDS_TITLE_EVENT, { detail: null })), [])
  const [value, setValue] = useState('')
  const [ttl, setTtl] = useState('')
  const [comment, setComment] = useState('')
  const [held, setHeld] = useState(null) // snapshot taken at Preview time
  const previewedOn = useRef() // the account that Preview was made for; the server refuses Update on any other
  const [status, setStatus] = useState('idle')
  const [stale, setStale] = useState(false)
  const [preview, setPreview] = useState(null)
  const [message, setMessage] = useState(null)
  const [error, setError] = useState(null)
  const [deleteError, setDeleteError] = useState(null)
  // Panel-level confirmation — the row-scoped `message` above dies with the row
  // it lives in (Edit closes / Delete removes the row in the same tick), so a
  // successful apply/delete needs its own state that survives that unmount.
  const [panelMessage, setPanelMessage] = useState(null)
  const editedWhileBusy = useRef(false)
  // The row as it was when its form was filled in. Read again after a conflict,
  // a field nobody touched here follows the record instead of putting the old value back.
  const base = useRef(null)
  const [conflict, setConflict] = useState(false)
  // Each preview gets a number: closing the form, another row or another zone
  // retires the one on its way, so its late answer cannot arm what is open now.
  const previewRef = useRef(0)
  useOnPartOff('automation', () => {
    if (change.sending || !['previewed', 'busy'].includes(status)) return
    previewRef.current++
    setStatus('idle'); setPreview(null); setStale(false); setHeld(null); setMessage(null)
  })

  function closeEdit() {
    previewRef.current += 1
    setEditingId(null)
    setStatus('idle'); setPreview(null); setHeld(null); setConflict(false)
  }

  function markStale() {
    if (status === 'previewed') setStale(true)
    if (status === 'busy') editedWhileBusy.current = true
  }

  function startEdit(row) {
    closeConfirm()
    setEditingId(row.id)
    setValue(row.dns_rdata ?? '')
    setTtl(row.ttl ?? '')
    setComment(row.comment ?? '')
    base.current = { value: row.dns_rdata ?? '', ttl: row.ttl ?? '', comment: row.comment ?? '' }
    previewRef.current += 1
    setHeld(null); setConflict(false)
    setStatus('idle'); setStale(false); setPreview(null); setMessage(null); setError(null)
    setDeleteError(null); setPanelMessage(null); change.clear()
  }

  // A record page knows the zone name and view. Use the picker's id only
  // for one matching zone, and open only the record with the same id.
  const fromRecord = useRef(start.record_id)
  const editFromLink = useEffectEvent(startEdit)
  useEffect(() => {
    if (!fromRecord.current || !zonesApi.data || zonesApi.kept) return
    if (!zoneId) {
      const matches = (zonesApi.data.zones ?? []).filter((z) => bare(zoneName(z)).toLowerCase() === bare(start.zone_name).toLowerCase()
        && (!start.view || z.view === start.view))
      if (matches.length === 1 && matches[0].id) setZoneId(matches[0].id)
      else fromRecord.current = null
      return
    }
    if (!recordsApi.data || recordsApi.kept || change.sending) return
    const row = recordsApi.data.records?.find((r) => r.id === fromRecord.current)
    fromRecord.current = null
    if (row && EDITABLE_RTYPES.includes(row.type)) editFromLink(row)
  }, [zonesApi.data, zonesApi.kept, zoneId, recordsApi.data, recordsApi.kept, change.sending, start.zone_name, start.view])

  // The list as it is now. Rows past the first page are dropped and can be loaded again.
  async function readAgain() {
    if (!await change.reread(feed)) return
    change.clear()
    closeConfirm(); closeEdit(); setError(null); setDeleteError(null); setPanelMessage(null)
    paged.setMore({ url: null, rows: [], data: null, busy: false, error: null })
  }
  // One record as it is now, wherever it sits in the list. The form stays open.
  function readRecord(row) {
    setStatus('busy'); setError(null)
    const mine = ++previewRef.current
    fetch(rereadUrl(row), { cache: 'no-store' })
      .then((r) => { if (!r.ok) throw new Error(failureText(r.status, 'read the record')); return r.json() })
      .then((j) => {
        if (mine !== previewRef.current) return
        const now = (j.records || []).find((x) => x.id === row.id)
        setStatus('idle')
        if (!now) { closeEdit(); patchMore(paged, row.id); recordsApi.refetch(); setDeleteError('That record is no longer there. The list has been refreshed.'); return }
        const is = { value: now.dns_rdata ?? '', ttl: now.ttl ?? '', comment: now.comment ?? '' }
        const was = base.current
        if (value === was.value) setValue(is.value)
        if (String(ttl) === String(was.ttl)) setTtl(is.ttl)
        if (comment === was.comment) setComment(is.comment)
        base.current = is
        setFixed({ of: recordsApi.data, row: { id: now.id, dns_rdata: now.dns_rdata, ttl: now.ttl, comment: now.comment } })
        setConflict(false)
      })
      .catch((e) => { if (mine === previewRef.current) { setStatus('idle'); setError(String(e?.message || e)) } })
  }

  // `expected` here is the held snapshot (value/ttl/comment as they were when
  // the row was last known-good) — diff the edited fields against IT, not
  // against '', so a deliberate clear is transmitted and an untouched field
  // is not re-sent.
  function buildBody(expected) {
    const b = { id: editingId, expected }
    const expectedValue = expected?.value ?? ''
    const expectedTtl = expected?.ttl != null ? String(expected.ttl) : ''
    const expectedComment = expected?.comment ?? ''
    const ttlStr = ttl === '' ? '' : String(ttl)
    if (value !== expectedValue) b.value = value
    if (ttlStr !== expectedTtl) b.ttl = ttlStr === '' ? '' : Number(ttlStr)
    if (comment !== expectedComment) b.comment = comment
    return b
  }

  function runPreview() {
    const row = records.find((r) => r.id === editingId)
    if (!row) return
    const snapshot = { value: row.dns_rdata, ttl: row.ttl, comment: row.comment }
    const mine = ++previewRef.current
    change.clear()
    setHeld(snapshot)
    editedWhileBusy.current = false
    setStatus('busy'); setError(null); setMessage(null)
    tokenFetch('/api/dns/records', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...buildBody(snapshot), dry: true }),
    })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}))
        if (mine !== previewRef.current) return
        if (!r.ok || j.error) {
          if (r.status === 409) setConflict(true)
          setError(j.error || failureText(r.status, 'preview the change'))
          setStatus('idle'); setPreview(null)
          return
        }
        previewedOn.current = j.account
        setPreview(j.would_update || j)
        setStale(editedWhileBusy.current)
        setStatus('previewed')
        setMessage('Preview only. Nothing has been committed. Review it, then press Make this change.')
      })
      .catch((e) => { if (mine !== previewRef.current) return; setError(String(e?.message || e)); setStatus('idle'); setPreview(null) })
  }

  // Held snapshot is captured once at Preview time and never refreshed before
  // Apply. Right before firing Apply we re-read the row directly (not
  // useApi's refetch, which isn't promise-based) and compare it against that
  // held snapshot — if anything differs, Apply is aborted rather than
  // silently committing against a record that moved under us.
  function runApply() {
    if (!held || ro) return
    const editing = records.find((r) => r.id === editingId)
    if (!editing || !change.start()) return
    const what = `Change DNS record ${recordSaid(editing)}`
    // Back to the form, with the reason. How it ended is kept for an account switch.
    const stop = (text, opts, data) => {
      setError(text)
      setStatus('idle'); setPreview(null); setStale(false); setHeld(null)
      const [said, end] = failure(what, text, data)
      change.end(said, { ...end, ...opts })
    }
    setStatus('busy'); setError(null)
    fetch(rereadUrl(editing), { cache: 'no-store' })
      .then(async (r) => {
        if (!r.ok) throw new Error(failureText(r.status, 're-check the record'))
        return r.json()
      })
      .then((j) => {
        if (change.moved()) { stop(SWITCHED_FIRST, { went: false }); return null }
        const fresh = (j.records || []).find((x) => x.id === editingId)
        const currentSnap = fresh ? { value: fresh.dns_rdata, ttl: fresh.ttl, comment: fresh.comment } : null
        // The re-read genuinely succeeded here (a transport/parse failure would
        // have thrown above and hit the outer catch below with its own
        // "could not verify" message). A missing/differing record at this
        // point is a real conflict, not a verification failure.
        const changed = !currentSnap || currentSnap.value !== held.value || currentSnap.ttl !== held.ttl || currentSnap.comment !== held.comment
        if (changed) {
          setConflict(true)
          stop('Somebody changed this record after your preview. Nothing was sent. Preview again.', { went: false })
          return null
        }
        change.begin(what, zoneId)
        return tokenFetch('/api/dns/records', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...buildBody(held), dry: false, account: previewedOn.current }),
        }).then(async (r) => {
          const sent = await r.json().catch(() => null)
          const j2 = sent ?? {}
          if (!r.ok || j2.error || sent === null) {
            if (r.status === 409) setConflict(true)
            stop(writeFailureText(r.status, sent, 'update the record'), {}, sent)
            return
          }
          setPreview(null); setStale(false); setStatus('applied')
          setEditingId(null)
          setPanelMessage('DNS record updated.')
          change.end({ what, tone: 'ok', text: 'DNS record updated.' }, { made: true })
          const b = buildBody(held)
          patchMore(paged, editingId, {
            ...(b.value !== undefined && { dns_rdata: b.value }),
            ...(b.ttl !== undefined && { ttl: b.ttl === '' ? null : b.ttl }),
            ...(b.comment !== undefined && { comment: b.comment }),
          })
          recordsApi.refetch()
          // The update was already sent, so this is not a failed re-check.
        }, () => stop(WRITE_UNKNOWN))
      })
      .catch(() => stop('Bloxsmith could not read the record again, so nothing was sent. Try again.', { went: false }))
  }

  // Delete opens a confirm box after re-reading the row, so the box shows the
  // current identity. The button itself only opens and closes the box.
  const [armedId, setArmedId] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const [armLabel, setArmLabel] = useState('')
  const [armed, setArmed] = useState(null) // the record as the check found it
  const confirmRef = useRef(null)
  // Each check gets a number. Cancel, a new check or a new list retires the
  // running one, so its late answer cannot open a confirm box.
  const checkRef = useRef(0)
  function closeConfirm() {
    checkRef.current += 1
    setArmedId(null)
  }
  // Another zone or another search is another list, so nothing stays armed.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => closeConfirm(), [listUrl])
  useOnPartOff('automation', closeConfirm)

  function handleDeleteClick(row) {
    if (armedId === row.id) { closeConfirm(); return }
    {
      // A box already open stays, with its Cancel, until this check has ended.
      setDeleteError(null)
      setPanelMessage(null)
      change.clear()
      // Arm only on a fresh read that still finds the row, so the confirm
      // label never shows details that may have changed.
      const run = ++checkRef.current
      let checkStatus = 0
      fetch(rereadUrl(row), { cache: 'no-store' })
        .then((r) => { checkStatus = r.status; return r.ok ? r.json() : null })
        .catch(() => null)
        .then((j) => {
          if (run !== checkRef.current) return
          const fresh = j && (j.records || []).find((x) => x.id === row.id)
          const left = () => { closeConfirm(); setDeleteError('That record is no longer there. The list has been refreshed.'); patchMore(paged, row.id); recordsApi.refetch() }
          if (j && !fresh) return left()
          if (!fresh) {
            closeConfirm()
            setDeleteError(isNoPermission({ status: checkStatus }) ? `${NO_PERMISSION} The record was not deleted.` : "Couldn't re-check that record, so it wasn't deleted. Try again.")
            return
          }
          // The one "are you sure": says whether Bloxsmith made it.
          return checkDelete('dns_record', row.id).then((c) => {
            if (run !== checkRef.current) return
            if (!c.ok || c.data?.blocked) {
              closeConfirm()
              setDeleteError(c.data?.blocked || c.data?.error || "Couldn't check that record, so it wasn't deleted. Try again.")
              return
            }
            if (c.data?.gone) return left()
            // The words come from the check that gave the code, not the read
            // before it, and a record that is not the one pressed stops here.
            const is = c.data?.item
            const zoneKnown = zoneRow || start.zone_name
            const { stop } = checkedEntry(deleteEntry({ kind: 'record', q: zoneKnown ? [row.name_in_zone, zoneSaid].filter(Boolean).join('.') : is?.value || row.name_in_zone || '@',
              id: row.id, scope: viewName, scopeId: zoneRow?.view, recordType: row.type }), c.data)
            if (stop) { closeConfirm(); setDeleteError(stop); return }
            confirmRef.current = c.data
            setArmLabel(`${whoMade(c.data)} This deletes ${is.type} ${row.name_in_zone || '@'} -> ${is.data}`)
            setArmed({ ...fresh, item: is })
            setArmedId(row.id)
          })
        })
    }
  }

  function confirmDeleteRow(row) {
    if (ro || !change.start()) return
    const what = `Delete DNS record ${recordSaid(row)}`
    closeConfirm()
    setDeleteError(null)
    // The Edit form can still be open, so the "Deleting" line asks this, not it.
    setDeleting(true)
    change.begin(what, zoneId)
    confirmDelete('dns_record', row.id, confirmRef.current)
      .catch(() => ({ ok: false, status: 0, data: null }))
      .then(({ ok, status: code, data }) => {
        const j = data || {}
        setDeleting(false)
        if (!ok || !data || j.error || j.ok === false) {
          const text = deleteFailure(code, data, 'delete the record', 'The record was not deleted.')
          setDeleteError(text)
          change.end(...failure(what, text, data))
          return
        }
        if (editingId === row.id) closeEdit()
        setPanelMessage(deletedMsg(j, 'DNS record'))
        change.end({ what, tone: 'ok', text: deletedMsg(j, 'DNS record') }, { made: true })
        patchMore(paged, row.id)
        recordsApi.refetch()
      })
  }

  // How many of the rows read are on screen: 25, then 25 more each time (B 1).
  const rows = useRowCount(listUrl)

  const viewRef = useInView(status === 'previewed', '[data-write-preview]')
  if (change.switched) return <ChangeLeft change={change} onClose={change.clear} />

  return (
    <FormColumns cols={ONE_COL} form={
    <div>
      {change.stuck && !change.sending && <ChangeInDoubt what="record" where="zone" doubt={change.doubt} list={zoneId} onRead={readAgain} />}
      <div className="mb-3">
        <fieldset className="flex gap-4 mb-2 text-copy">
          <legend className="sr-only">Which zones to list</legend>
          {[[false, 'Forward zones'], [true, 'Reverse zones']].map(([rev, text]) => (
            <label key={text} className="flex items-center gap-2">
              <input type="radio" className="ax-choice" name="ss-records-zone-kind" checked={reverse === rev} disabled={change.sending} onChange={() => { setReverse(rev); setZoneId(''); closeEdit(); closeConfirm(); setDeleteError(null); setPanelMessage(null); change.clear() }} />
              {text}
            </label>
          ))}
        </fieldset>
        <Field label="Zone" group>
          <FilterSelect
            label="Zone"
            value={zoneId}
            disabled={change.sending}
            onChange={(v) => { setZoneId(v); closeEdit(); closeConfirm(); setDeleteError(null); setPanelMessage(null); change.clear() }}
            options={zoneOptions(zonesApi.data, reverse)}
            placeholder="Pick a DNS zone"
          />
        </Field>
      </div>

      <FetchError error={zonesApi.error} stale={zones.length > 0} what="DNS zones" />
      {!zonesApi.loading && !zonesApi.error && zones.length === 0 && <Empty>no DNS zones</Empty>}
      {zoneId && (
          <TextInput
            {...MACHINE_TEXT}
            type="search"
            className={`${inputCls} w-full mb-2`}
            aria-label="Find a record"
            placeholder="Find a record by name or value"
            value={search.text}
            onChange={(e) => search.setText(e.target.value)}
          />
      )}
    </div>
    } result={
    <section ref={viewRef} aria-label="Records" data-result-of="records">
      {!zoneId && <FormHint missing={zonesApi.error && zones.length === 0 && 'DNS zones'}>Pick a zone to list its records. Each one can be changed or deleted here.</FormHint>}
      {zoneId && (
        <>
          <FetchError error={recordsApi.error} stale={records.length > 0} what="DNS records" />
          {deleteError && <div role="alert" className="text-note mb-2" style={{ color: toneOf(change) }}>{deleteError}</div>}
          {change.sending && (deleting || !editingId) && <p role="status" className="text-note mb-2">Deleting the record…</p>}
          {!deleteError && panelMessage && <div role="status" className="text-note mb-2" style={{ color: COLORS.ok }}>{panelMessage}</div>}
          {!recordsApi.loading && !recordsApi.error && records.length === 0 && <Empty>{search.term ? 'no records match that search' : 'no records in this zone'}</Empty>}
          {records.length > 0 && (
            <>
            {/* The list is the page's main thing: a table at normal text size that
                grows with the page, 25 rows at a time, with no box of its own that
                scrolls (UX round 5, the owner's pick B 1). Each record is its own
                body, so an open Edit or Delete sits under its row. */}
            <table className="rec-table" data-record-table="">
              <thead>
                <tr data-record-heads="">
                  <th scope="col">Name</th><th scope="col">Type</th><th scope="col">TTL</th><th scope="col">Value</th><th scope="col">Comment</th>
                  <th scope="col"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              {records.slice(0, rows.count).map((row) => {
                const editable = EDITABLE_RTYPES.includes(row.type)
                const isEditing = editingId === row.id
                const isArmed = armedId === row.id
                return (
                  <tbody key={row.id} data-record-row="" data-open={isEditing || isArmed ? '' : undefined}>
                    <tr>
                      {/* A long name (an SRV record's) wraps at its dots first, in a
                          column wide enough for most (UX round 3). */}
                      <td data-record-name="" className="font-mono [overflow-wrap:anywhere]" title={row.name_in_zone || '@'}>{dotParts(row.name_in_zone || '@').map((part, i) => <span key={i} className="inline-block max-w-full">{part}</span>)}</td>
                      <td>{row.type}</td>
                      <td className="tabular-nums">{row.ttl}</td>
                      <td data-record-value="" className="truncate" title={row.dns_rdata}>{row.dns_rdata}</td>
                      <td className="truncate text-muted" title={row.comment}>{row.comment}</td>
                      <td className="rec-act">
                      {editable ? (
                        // Delete is inside Edit, so it never sits beside Edit to be pressed by mistake.
                        // Closing the form also stops a Delete started from it.
                        <Button disabled={change.sending || paged.api.kept} onClick={() => { if (isEditing) { closeConfirm(); closeEdit() } else startEdit(row) }} label={isEditing ? 'Cancel' : 'Edit'} />
                      ) : (
                        <span className="text-note text-dim">look only type</span>
                      )}
                      </td>
                    </tr>
                    {(isArmed || isEditing) && <tr className="rec-open"><td colSpan={6}>
                    {isArmed && (
                      <div className="flex flex-col">
                        <ConfirmStep warn takeFocus yesLabel="Confirm delete" yesDisabled={!!ro || change.stuck} note={ro ? `${ro}, so the final Delete is off.` : undefined}
                          extra={<Facts items={[['DNS zone', zoneSaid], ['DNS view', armed.item.scope], ['Name', bare(armed.item.value)], ['Type', armed.item.type], ['Value', orNone(armed.item.data)], ['TTL', ttlSaid(armed.ttl)], ['Comment', orNone(armed.comment)], ['What is removed', 'Only this DNS record']]} />}
                          onYes={() => confirmDeleteRow(row)} onCancel={() => closeConfirm()}>
                          {armLabel}
                        </ConfirmStep>
                      </div>
                    )}
                    {isEditing && (
                      <div className="mt-2 flex flex-col gap-2">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <Field label="Value">
                            <TextInput {...MACHINE_TEXT} className={inputCls} value={value} onChange={(e) => { setValue(e.target.value); markStale() }} />
                          </Field>
                          <Field label="TTL">
                            <TextInput {...MACHINE_TEXT} className={inputCls} type="number" min="0" value={ttl} onChange={(e) => { setTtl(e.target.value); markStale() }} />
                          </Field>
                          <Field label="Comment">
                            <TextInput className={inputCls} value={comment} onChange={(e) => { setComment(e.target.value); markStale() }} />
                          </Field>
                        </div>
                        <PreviewApply
                          status={status}
                          stale={stale}
                          hideChangeRef={!!armedId}
                          mcpWrite
                          unclear={change.result?.tone === 'warn'}
                          onPreview={runPreview}
                          onApply={runApply}
                          applyLabel={changesLabel(1)}
                          applyDisabled={ro || change.stuck}
                          applyNote={ro ? `${ro}, so this change is off.` : 'The last change here may have worked. Check it first.'}
                          error={error}
                          message={status === 'previewed' ? null : message}
                        >
                          {(apply) => status === 'previewed' && preview && held && (() => {
                            const sent = buildBody(held)
                            const owner = `${row.name_in_zone || '@'} ${row.type}`
                            const what = [
                              sent.value !== undefined && `value to ${sent.value}`,
                              sent.ttl !== undefined && (sent.ttl === '' ? 'clear the TTL' : `TTL to ${sent.ttl}`),
                              sent.comment !== undefined && (sent.comment === '' ? 'clear the comment' : `comment to ${sent.comment}`),
                            ].filter(Boolean)
                            return (
                              <WritePreview apply={apply}
                                lines={[{ key: 'update', fixed: true, title: `Change DNS record ${owner}`, sub: what.length ? `Set ${what.join(', ')}.` : 'Nothing changed on the form yet.' }]}
                                tech={[`Update DNS record ${owner} (${row.id})`, `Only if it still holds ${held.value ?? ''}, TTL ${held.ttl ?? 'default'}`]}>
                                <BeforeAfter facts={whereFacts(row)} rows={[
                                  sent.value !== undefined && { label: 'value', now: orNone(held.value), after: orNone(sent.value) },
                                  sent.ttl !== undefined && { label: 'TTL', now: ttlSaid(held.ttl), after: ttlSaid(sent.ttl) },
                                  sent.comment !== undefined && { label: 'comment', now: orNone(held.comment), after: orNone(sent.comment) },
                                ].filter(Boolean)} same="Zone settings and every other record stay the same." />
                              </WritePreview>
                            )
                          })()}
                        </PreviewApply>
                        {conflict && !change.sending && <div><Button disabled={status === 'busy'} onClick={() => readRecord(row)} label="Read this record again" /></div>}
                        <div className="border-t border-border pt-2">
                          {/* The form stays open, so cancelling the Delete keeps what was typed. */}
                          <Button disabled={change.sending || paged.api.kept || status === 'busy'} aria-expanded={isArmed} onClick={() => handleDeleteClick(row)} label="Delete" />
                        </div>
                      </div>
                    )}
                    </td></tr>}
                  </tbody>
                )
              })}
            </table>
            </>
          )}
          <RowsMore rows={rows} list={list} shown={Math.min(rows.count, records.length)} loaded={records.length} word="records" />
        </>
      )}
    </section>
    } />
  )
}

// ---------- manage addresses ----------

// Which DNS records point at an address. Read only when asked for, because it
// is one more question to Infoblox. They are never removed with the address.
function LinkedRecords({ address }) {
  const [found, setFound] = useState(null) // null, 'busy', 'failed' or { rows, truncated }
  async function look() {
    setFound('busy')
    const j = await fetch(`/api/search/dns?q=${encodeURIComponent(address)}`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
    setFound(j?.availability === 'ok' && Array.isArray(j.rows) ? j : 'failed')
  }
  const rows = found?.rows
  return (
    <div className="flex flex-col items-start gap-1 text-note text-txt" data-linked-records="">
      <div role="status">
        {!found && <p>DNS records that point at {address} were not checked. They stay when it is released.</p>}
        {found === 'busy' && <p>Checking DNS records…</p>}
        {found === 'failed' && <p className="text-warn">Could not check which DNS records point at {address}. They stay when it is released.</p>}
        {rows?.length === 0 && <p>No DNS record points at {address}.</p>}
        {rows?.length > 0 && <>
          <p>{found.truncated ? 'At least these' : 'These'} DNS records point at {address}. They stay when it is released.</p>
          <ul className="list-disc pl-5">{rows.map((x) => <li key={x.id} className="[overflow-wrap:anywhere]">{bare(x.absolute_name_spec) || x.name_in_zone || '@'} {x.type}</li>)}</ul>
        </>}
      </div>
      {(!found || found === 'failed') && <Button onClick={look} label="Check DNS records" />}
    </div>
  )
}

// start: a space, a subnet and a search, from a demo example (#automate job=giveback).
export function ManageAddressesPanel({ start = {}, ro = false }) {
  const spacesApi = useApi('/api/ipam/spaces', SHARE_PICKER)
  const [space, setSpace] = useState(start.space || '')
  const subnetsApi = useApi(space ? `/api/ipam/subnets?space=${encodeURIComponent(space)}` : null)
  const [subnetId, setSubnetId] = useState(start.subnet || '')
  const search = useSearchTerm(start.q || '')
  const listUrl = subnetId ? `/api/ipam/addresses?subnet=${encodeURIComponent(subnetId)}&_limit=200${search.term ? `&q=${encodeURIComponent(search.term)}` : ''}` : null
  const paged = usePagedList(listUrl)
  const addressesApi = paged.api
  const feed = useRef(addressesApi)
  feed.current = addressesApi
  const change = useListChange('giveback')
  const [panelMessage, setPanelMessage] = useState(null)

  const spaces = spacesApi.data?.spaces ?? []
  const subnets = subnetsApi.data?.subnets ?? []
  const addresses = pagedRows(paged, 'addresses')
  const list = { ...paged, canMore: pagedHasMore(paged, addresses.length), more: () => showMore(paged, 'addresses', addresses.length) }
  // Re-read one address by its exact IP, wherever it sits in the list.
  const rereadUrl = (row) => `/api/ipam/addresses?subnet=${encodeURIComponent(subnetId)}&_limit=200&q=${encodeURIComponent(row.address ?? '')}`

  const [armedId, setArmedId] = useState(null)
  const [armLabel, setArmLabel] = useState('')
  const [armed, setArmed] = useState(null) // the address as the check found it
  const [releaseError, setReleaseError] = useState(null)
  const confirmRef = useRef(null)
  // Each check gets a number. Cancel, a new check or a new list retires the
  // running one, so its late answer cannot open a confirm box.
  const checkRef = useRef(0)
  function closeConfirm() {
    checkRef.current += 1
    setArmedId(null)
  }
  // Another network or another search is another list, so nothing stays armed.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => closeConfirm(), [listUrl])
  useOnPartOff('automation', closeConfirm)
  const subnetSaid = (() => { const n = subnets.find((x) => x.id === subnetId); return n ? subnetLabel(n) : start.network || subnetId })()
  // The list as it is now, for a change with no clear answer.
  async function readAgain() {
    if (!await change.reread(feed)) return
    change.clear()
    closeConfirm(); setReleaseError(null); setPanelMessage(null)
    paged.setMore({ url: null, rows: [], data: null, busy: false, error: null })
  }
  const newList = () => { closeConfirm(); setReleaseError(null); setPanelMessage(null); change.clear() }

  function handleRelease(row) {
    if (armedId === row.id) { closeConfirm(); return }
    {
      // A box already open stays, with its Cancel, until this check has ended.
      setReleaseError(null); setPanelMessage(null); change.clear()
      const run = ++checkRef.current
      let checkStatus = 0
      fetch(rereadUrl(row), { cache: 'no-store' })
        .then((r) => { checkStatus = r.status; return r.ok ? r.json() : null })
        .catch(() => null)
        .then((j) => {
          if (run !== checkRef.current) return
          const fresh = j && (j.addresses || []).find((x) => x.id === row.id)
          const left = () => { closeConfirm(); setReleaseError('That address is no longer there. The list has been refreshed.'); patchMore(paged, row.id); addressesApi.refetch() }
          if (j && !fresh) return left()
          if (!fresh) {
            closeConfirm()
            setReleaseError(isNoPermission({ status: checkStatus }) ? `${NO_PERMISSION} The address was not released.` : "Couldn't re-check that address, so it wasn't released. Try again.")
            return
          }
          // The one "are you sure": says whether Bloxsmith made it.
          return checkDelete('address', row.id).then((c) => {
            if (run !== checkRef.current) return
            if (!c.ok || c.data?.blocked) {
              closeConfirm()
              setReleaseError(c.data?.blocked || c.data?.error || "Couldn't check that address, so it wasn't released. Try again.")
              return
            }
            if (c.data?.gone) return left()
            // As for a record: the words come from the check that gave the code,
            // and an address that is not the one pressed stops here.
            const { stop } = checkedEntry(deleteEntry({ kind: 'address', q: row.address, id: row.id, scope: spaces.find((s) => s.id === space)?.name, scopeId: space, name: row.name || '' }), c.data)
            if (stop) { closeConfirm(); setReleaseError(stop); return }
            const is = c.data.item
            confirmRef.current = c.data
            setArmLabel(`${whoMade(c.data)} This releases ${is.value}${is.name ? ` (${is.name})` : ''}`)
            setArmed({ ...fresh, item: is })
            setArmedId(row.id)
          })
        })
    }
  }

  function confirmRelease(row) {
    if (ro || !change.start()) return
    const what = `Release ${row.address}${row.name ? ` (${row.name})` : ''}`
    closeConfirm()
    setReleaseError(null)
    change.begin(what, subnetId)
    confirmDelete('address', row.id, confirmRef.current)
      .catch(() => ({ ok: false, status: 0, data: null }))
      .then(({ ok, status, data }) => {
        const j = data || {}
        if (!ok || !data || j.error || j.ok === false) {
          const text = deleteFailure(status, data, 'release the address', 'The address was not released.')
          setReleaseError(text)
          change.end(...failure(what, text, data))
          return
        }
        const text = j.already_gone ? `${row.address} was already gone.` : `${row.address} was released.`
        setPanelMessage(text)
        change.end({ what, tone: 'ok', text }, { made: true })
        patchMore(paged, row.id)
        addressesApi.refetch()
      })
  }

  const note = truncNote(addressesApi.data && { ...(paged.extra.data ?? addressesApi.data), total: pagedTotal(paged) }, addresses)

  if (change.switched) return <ChangeLeft change={change} onClose={change.clear} />

  return (
    <FormColumns cols={ONE_COL} form={
    <div>
      {change.stuck && !change.sending && <ChangeInDoubt what="address" where="network" doubt={change.doubt} list={subnetId} onRead={readAgain} />}
      <div className="flex flex-col gap-3 mb-3">
        <Field label="IP space" group>
          <FilterSelect
            label="IP space"
            value={space}
            disabled={change.sending}
            onChange={(v) => { setSpace(v); setSubnetId(''); newList() }}
            options={spaces.map((s) => ({ value: s.id, label: s.name || s.id }))}
            placeholder="Pick an IP space"
          />
          <FetchError error={spacesApi.error} stale={spaces.length > 0} what="IP spaces" />
          {!spacesApi.loading && !spacesApi.error && spaces.length === 0 && <Empty>No IP spaces yet.</Empty>}
        </Field>
        <Field label="Network" group>
          <FilterSelect
            label="Network"
            value={subnetId}
            onChange={(v) => { setSubnetId(v); newList() }}
            options={subnets.map((s) => ({ value: s.id, label: subnetLabel(s) }))}
            placeholder={space ? 'Pick a network' : 'Pick an IP space first'}
            disabled={!space || change.sending}
          />
          <FetchError error={subnetsApi.error} stale={subnets.length > 0} what="networks" />
        </Field>
      </div>
      {subnetId && (
          <TextInput
            {...MACHINE_TEXT}
            type="search"
            className={`${inputCls} w-full mb-2`}
            aria-label="Find an address"
            placeholder="Find by full IP address or comment"
            value={search.text}
            onChange={(e) => search.setText(e.target.value)}
          />
      )}
    </div>
    } result={
    <section aria-label="Addresses" data-result-of="addresses">
      {!subnetId && <FormHint missing={spacesApi.error && spaces.length === 0 && 'IP spaces'}>Pick a space and a network to list the addresses in use. Release one to give it back.</FormHint>}
      {subnetId && (
        <>
          <FetchError error={addressesApi.error} stale={addresses.length > 0} what="addresses" />
          {releaseError && <div role="alert" className="text-note mb-2" style={{ color: toneOf(change) }}>{releaseError}</div>}
          {!releaseError && panelMessage && <div role="status" className="text-note mb-2" style={{ color: COLORS.ok }}>{panelMessage}</div>}
          {change.sending && <p role="status" className="text-note mb-2">Releasing the address…</p>}
          {note && <div className="text-note text-dim mb-2">{note}</div>}
          {!addressesApi.loading && !addressesApi.error && addresses.length === 0 && <Empty>{search.term ? 'no addresses match that search' : 'no addresses in this network'}</Empty>}
          {addresses.length > 0 && (
            <ScrollBox label="Scrollable addresses" className={armedId ? OPEN_BOX : undefined}>
            <div className="flex flex-col gap-1.5">
              {addresses.map((row) => {
                const isArmed = armedId === row.id
                return (
                  <div key={row.id} className="rounded-surface border border-border p-2">
                    <div className="flex flex-wrap items-center gap-2 text-copy">
                      <span className="font-mono text-note w-[140px] shrink-0 truncate" title={row.address}><ItemLink kind="address" value={row.address} /></span>
                      <span className="text-note text-muted w-[80px] shrink-0 truncate" title={row.state}>{row.state}</span>
                      <span className="text-note flex-1 basis-full sm:basis-0 min-w-0 truncate" title={row.name}>{row.name}</span>
                      <span className="text-note text-dim flex-1 min-w-0 truncate" title={row.comment}>{row.comment}</span>
                      <Button disabled={change.sending || paged.api.kept} aria-expanded={isArmed} onClick={() => handleRelease(row)} label="Release" />
                    </div>
                    {isArmed && (
                      <div className="flex flex-col mt-2">
                        <ConfirmStep warn takeFocus refVerb="release" yesLabel="Confirm release" yesDisabled={!!ro || change.stuck} note={ro ? `${ro}, so the final Release is off.` : undefined}
                          extra={<><Facts items={[['IP address', armed.item.value], ['Held by', armed.item.name || 'No name recorded'], ['IP space', armed.item.scope], ['State', orNone(armed.state)], ['Comment', orNone(armed.comment)], ['Network', subnetSaid], ['What is removed', 'Only this address']]} /><LinkedRecords address={armed.item.value} /></>}
                          onYes={() => confirmRelease(row)} onCancel={() => closeConfirm()}>
                          {armLabel}
                        </ConfirmStep>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
            </ScrollBox>
          )}
          <ShowMore list={list} />
        </>
      )}
    </section>
    } />
  )
}
