// Reserve an IP, step by step: Network, Addresses, Device, Preview, Result
// (look step 9a). Its own file, so the job page loads it only when it opens.
// The longer single-page form (SelfService.jsx AllocatePanel) stays for old
// more=1 links and for Ask AI.
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useApi } from '../lib/api.js'
import { setHashParams } from '../lib/hash.js'
import { MACHINE_TEXT } from '../lib/machineText.js'
import { num } from '../lib/measured.js'
import { cidrText, findRange, findSpace, useNetworkPrefill } from '../lib/prefill.js'
import { networkWithRoom, quickJobMessage, quickRecipe } from '../lib/quickJobs.js'
import { reserveNeeds } from '../lib/reserveNeeds.js'
import { withSize } from '../lib/sizes.js'
import { useWriteFlow } from '../lib/writeFlow.js'
import { allocateLines } from '../lib/writeLines.js'
import { cleanAnswers, plainJobError, readDraft, saveDraft } from '../lib/wizardState.js'
import { writeAfter } from '../lib/via.js'
import { FetchError, FieldError, FIELD_CLS, FOCUS_RING } from '../components/ui.jsx'
import FilterSelect from '../components/FilterSelect.jsx'
import PickCards, { CARDS_MAX } from '../components/PickCards.jsx'
import TextInput from '../components/ax/TextInput.jsx'
import ViaLine from '../components/ViaLine.jsx'
import Wizard from '../components/Wizard.jsx'
import '../components/ax/choices.css'
import './reserve-ip.css'

const WritePreview = lazy(() => import('../components/WritePreview.jsx'))
const CopyRecipe = lazy(() => import('../components/CopyRecipe.jsx'))

const DRAFT = 'job-ip'
const LINK = `text-copy text-link underline underline-offset-2 ${FOCUS_RING}`
const BLANK = { space: '', spaceName: '', subnet: '', block: '', name: '', count: 1, mac: '', device: false, dnsOn: false, dnsZone: '' }
const goTo = (step) => setHashParams('automate', { job: 'ip', step })
// How many addresses are left, or null when Infoblox did not say.
const leftIn = (n) => num(n?.utilization?.free)
const freeWords = (n) => (leftIn(n) == null ? 'Free: not known' : `${leftIn(n).toLocaleString()} free`)
const rangeLabel = (r) => withSize(cidrText(r)) + (r.name ? `, ${r.name}` : '')

function Facts({ rows }) {
  return <dl className="ip-facts">{rows.filter(([, v]) => v || v === 0).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
}

// Up to six choices are cards; more are one box to search.
function Pick({ label, value, options, onPick, placeholder, cards = options.length <= CARDS_MAX }) {
  return cards
    ? <PickCards label={label} value={value} options={options} onPick={onPick} />
    : <div role="group" aria-label={label} className="ip-field"><span aria-hidden="true">{label}</span>
      <FilterSelect label={label} value={value || ''} options={options} onChange={onPick} placeholder={placeholder} search /></div>
}

// A press on a card shows the next question, so the second click of a
// double-click lands on whatever is there by then. It does nothing in the job;
// the header and menu are somewhere else, so a press there counts.
function ignoreSecond() {
  const at = Date.now()
  window.addEventListener('click', (e) => {
    if (!e.target.closest('.wizard')) return
    if (e.detail > 1 || (e.detail && e.pointerType !== 'mouse' && Date.now() - at < 400)) { e.stopPropagation(); e.preventDefault() }
  }, { capture: true, once: true })
}
const namesPlace = () => /[?&](space|subnet|network|block)=/.test(window.location.hash)

/** Every new link, and Start another, opens a form of its own, so no review or
 *  answer of the job before it is left behind. One that is sending a change
 *  stays, so its result is seen. */
export default function ReserveIp({ start = {}, account, sending, ...props }) {
  const link = JSON.stringify(start)
  // link: the newest one seen. start: what the form on screen opened with.
  const [form, setForm] = useState({ n: 0, link, start })
  if (form.link !== link) setForm(sending?.current ? { ...form, link } : { n: form.n + 1, link, start })
  const restart = () => {
    saveDraft(localStorage, DRAFT, account, {})
    // A link pressed after the job finished is where the next one starts.
    const linked = namesPlace()
    setForm((f) => ({ n: f.n + 1, link, start: linked ? start : {} }))
    if (!linked) setHashParams('automate', { job: 'ip' })
  }
  return <ReserveForm key={form.n} start={form.start} account={account} sending={sending} {...props} onRestart={restart} />
}

export function ReserveForm({ start, account, ro, tenant, onBuilt, onRestart, sending }) {
  const linked = !!(start.space || start.subnet || start.network || start.block)
  const [a, setA] = useState(() => {
    const draft = readDraft(localStorage, DRAFT, account)
    const { space: _s, subnet: _n, block: _b, ...given } = cleanAnswers(start)
    const v = { ...BLANK, ...(draft.completed ? {} : draft), ...given,
      ...(start.dns_zone ? { dnsOn: true, dnsZone: start.dns_zone } : {}), ...(start.reserve || start.mac ? { device: true } : {}),
      ...(linked ? { space: '', spaceName: '', subnet: '', block: '' } : {}) }
    // An old draft can hold a device that was switched off again.
    return v.device ? v : { ...v, mac: '' }
  })
  // Asked for as "for one device", so its hardware address is needed until the
  // person says otherwise.
  const [forDevice, setForDevice] = useState(!!start.reserve || (a.device && !a.mac))
  // What the link names is looked up first; until then nothing is picked.
  const [settled, setSettled] = useState(!linked)
  const [missed, setMissed] = useState('')
  const [gone, setGone] = useState('') // the IP space that was picked and is no longer listed
  const [auto, setAuto] = useState('') // the network a review was made for, when none was picked
  const [ticks, setTicks] = useState({ dns: true, ptr: false })
  const ticked = useRef('') // the answers those ticks were made for
  const [made, setMade] = useState(null)
  const link = useNetworkPrefill(start)
  const flow = useWriteFlow('/api/selfservice/allocate', 'ip', account)
  if (sending) sending.current = flow.applying
  // The answers of a change on its way, or made, are not asked for again.
  const kept = flow.applying || flow.status === 'applied'
  const change = (values) => { setA((v) => ({ ...v, ...values })); setAuto(''); flow.markStale() }

  useEffect(() => { if (!flow.stuck) saveDraft(localStorage, DRAFT, account, { ...a, completed: flow.status === 'applied' }) }, [a, account, flow.status, flow.stuck])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (flow.status === 'applied') onBuilt?.() }, [flow.status])

  const spacesApi = useApi('/api/desk/spaces')
  const blocksApi = useApi(a.space ? `/api/ipam/blocks?space=${encodeURIComponent(a.space)}` : null)
  const subnetsApi = useApi(a.space ? `/api/ipam/subnets?space=${encodeURIComponent(a.space)}${a.block ? `&block=${encodeURIComponent(a.block)}` : ''}` : null)
  const zonesApi = useApi(a.dnsOn ? '/api/dns/zones' : null)
  const spaces = spacesApi.data?.spaces
  const blocks = blocksApi.data?.blocks
  const subnets = subnetsApi.data?.subnets
  const zones = zonesApi.data?.zones || []

  // The link first. Anything it names that is not here is said, not guessed,
  // and a lookup that failed is waited for.
  useEffect(() => {
    if (settled || link.pending || link.error) return
    const done = (found) => { setSettled(true); setMissed(found ? '' : link.many ? 'many' : 'none') }
    if (!a.space) {
      if (!spaces) return
      const s = findSpace(spaces, link.space)
      if (s) setA((v) => ({ ...v, space: s.id, spaceName: s.name || '' }))
      else done(false)
      return
    }
    const wantNet = !!(link.subnet || start.network)
    if ((start.block && !blocks) || (wantNet && !subnets)) return
    const block = start.block ? findRange(blocks, start.block) : null
    const net = wantNet ? findRange(subnets, link.subnet) || findRange(subnets, start.network) : null
    setA((v) => ({ ...v, block: block?.id || '', subnet: net?.id || '' }))
    done((!start.block || block) && (!wantNet || net))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled, link.pending, link.error, link.space, link.subnet, a.space, spaces, blocks, subnets])
  // Then the only space, or the one the server marks as yours: where you built
  // before, with the reason to show. A picked or remembered space that is no
  // longer listed is never swapped for another: the person picks again.
  const usual = spaces?.[0] && (spaces[0].yours || spaces.length === 1) ? spaces[0] : null
  useEffect(() => {
    if (!settled || kept || !spaces || spaces.some((s) => s.id === a.space)) return
    if (a.space) {
      setGone(a.spaceName || 'The IP space you picked')
      change({ space: '', spaceName: '', subnet: '', block: '' })
      if (flow.status !== 'idle') goTo(1)
    } else if (usual && !gone && !linked) setA((v) => ({ ...v, space: usual.id, spaceName: usual.name || '', subnet: '', block: '' }))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled, kept, linked, spaces, a.space, usual, gone])

  const count = Number(a.count)
  const single = count === 1
  const subnet = settled ? networkWithRoom(subnets || [], a.subnet || auto, count) : undefined
  // Step 1 only needs a network to take one address from; step 2 says when
  // there is no room for more, so typing a number never jumps back a step.
  const anyNet = settled ? networkWithRoom(subnets || [], '', 1) : undefined
  const zone = zones.find((z) => z.id === a.dnsZone)
  const fqdn = String(zone?.fqdn || zone?.name || '').replace(/\.$/, '')
  const name = a.name.trim()
  const dnsName = a.dnsOn && single && name && zone ? `${name}.${fqdn}` : ''
  const rtype = String(subnet?.address || '').includes(':') ? 'AAAA' : 'A'
  const reply = flow.status === 'previewed' && !flow.stale ? flow.previewReply : null
  const offered = (reply?.addresses || []).map((v) => v.address).filter(Boolean)
  // Infoblox lists what is left, so a full network answers with fewer, or none.
  const short = !!reply && offered.length < count
  const plan = allocateLines({ reply, subnet, name, dnsName, zone, rtype, ticks, spaceName: a.spaceName })
  const mac = a.mac.trim()
  const macBad = mac !== '' && !/^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i.test(mac)

  const body = (live = false) => ({ subnet_id: subnet?.id, count, name: a.name,
    ...(dnsName && (!live || plan.dnsOn) ? { dns: { zone_id: a.dnsZone, name, type: rtype, ...(live && plan.ptrOn ? { create_ptr: true } : {}) } } : {}),
    ...(a.device && single ? { dhcp: { mac, name, ...(live && reply?.fixed_address?.address ? { address: reply.fixed_address.address } : {}) } } : {}) })

  const netNeeds = [!a.space && 'pick an IP space', a.space && !settled && 'wait until the network in the link is found',
    a.space && settled && !(a.subnet ? subnet : anyNet) && 'pick a network']
  const [countNeed, ...deviceNeeds] = reserveNeeds(a, zone)
  const countNeeds = [countNeed, !countNeed && count > 64 && 'ask for 64 addresses or fewer', !countNeed && count <= 64 && !subnet && 'pick fewer addresses, or a network with more room']
  const ready = ![...netNeeds, ...countNeeds, ...deviceNeeds].some(Boolean)

  const pickSpace = (id) => {
    setSettled(true); setMissed(''); setGone(''); setAuto('')
    setA((v) => (v.space === id ? v : { ...v, space: id, spaceName: spaces?.find((s) => s.id === id)?.name || '', subnet: '', block: '' }))
    flow.markStale()
  }
  // Picking a network moves on. One address is already filled in, so the next
  // question is the device; Addresses stays one press back.
  const pickNetwork = (id) => {
    ignoreSecond()
    setSettled(true); setMissed('')
    change({ subnet: id })
    if (id || anyNet) goTo(single ? 3 : 2)
  }

  const anyWords = anyNet ? `now ${cidrText(anyNet)}` : 'none has a known free address'
  const netOptions = (subnets || []).map((s) => ({ value: s.id, label: rangeLabel(s), title: cidrText(s), sub: s.name, note: freeWords(s) }))
  const netCards = netOptions.length <= CARDS_MAX
  const chosenSpace = spaces?.find((s) => s.id === a.space)
  const usualNote = usual && chosenSpace === usual && !linked
    ? `${spaces.length === 1 ? 'Picked for you: it is your only IP space.' : `Picked for you: ${usual.reason || 'you built here before'}.`}` : ''
  const netStep = <>
    {missed && <p role="status" className="text-warn">{missed === 'many' ? 'The network in the link is in more than one IP space. Pick the IP space, then the network.'
      : 'What the link points to could not be found in this account. Pick a network below.'}</p>}
    {!settled && link.error && <><FetchError error={link.error} what="the network in the link" />
      <p>Could not check where the link points, so nothing is picked yet. Wait for the answer, or pick the network yourself.</p>
      {/* A failed read that came back as an answer is not asked again by itself. */}
      {typeof link.error === 'string' && <p><button type="button" className={LINK} onClick={() => link.retry()}>Check the link again</button></p>}</>}
    {gone && <p role="status" className="text-warn">{gone} is no longer in this account’s list of IP spaces. Pick another one.</p>}
    {!spaces && !spacesApi.error && <p role="status">Loading IP spaces…</p>}
    <FetchError error={spacesApi.error} stale={!!spaces?.length} what="IP spaces" />
    {spaces?.length === 0 && !spacesApi.error && <p>You have no IP spaces yet. Create one in Infoblox first, then come back.</p>}
    {spaces?.length > 0 && <Pick label="IP space" value={a.space} onPick={pickSpace} placeholder="Find an IP space"
      options={spaces.map((s) => ({ value: s.id, label: s.name || s.id, note: s.reason }))} />}
    {usualNote && <p className="ip-why">{usualNote}</p>}
    {a.space && !subnets && !subnetsApi.error && <p role="status">Loading networks…</p>}
    <FetchError error={subnetsApi.error} stale={!!subnets?.length} what="networks" />
    {subnets?.length === 0 && !subnetsApi.error && <p>{a.block ? 'There are no networks in this address block.' : 'You have no networks in this IP space yet. Create one in Infoblox first, then come back.'}</p>}
    {subnets?.length > 0 && <Pick label="Network" value={settled ? a.subnet : null} onPick={pickNetwork} cards={netCards} placeholder={`Any network with room (${anyWords})`}
      options={netCards && anyNet ? [{ value: '', label: 'Any network with room', sub: anyWords, note: freeWords(anyNet) }, ...netOptions] : netOptions} />}
    {subnets?.length > 0 && !netCards && subnet && <Facts rows={[['Network', rangeLabel(subnet)], ['Free addresses', leftIn(subnet)?.toLocaleString() ?? 'Not known']]} />}
    <FetchError error={blocksApi.error} stale={!!blocks?.length} what="address blocks" />
    {blocks?.length > 0 && <details className="ip-more" open={!!a.block || undefined}><summary className={FOCUS_RING}>Show one address block only</summary>
      <FilterSelect label="Address block" value={a.block} options={blocks.map((b) => ({ value: b.id, label: rangeLabel(b) }))}
        onChange={(v) => { setSettled(true); change({ block: v, subnet: '' }) }} placeholder="Any address block" /></details>}
  </>

  const field = (key, label, extra) => <label className="ip-field">{label}
    <TextInput {...MACHINE_TEXT} className={FIELD_CLS} value={a[key]} onChange={(e) => change({ [key]: e.target.value })} {...extra} /></label>
  const free = leftIn(subnet)
  const countStep = <>
    {field('count', 'How many addresses', { type: 'number', min: 1, max: 64 })}
    <Facts rows={[['Network', subnet ? rangeLabel(subnet) : 'None has enough room'], ['Free addresses', subnet ? free?.toLocaleString() ?? 'Not known' : '']]} />
    {free != null && count > free && <p className="text-warn">Only {free.toLocaleString()} {free === 1 ? 'was' : 'were'} free when Infoblox last counted. Preview checks again.</p>}
  </>

  const zoneOptions = zones.filter((z) => !/(^|\.)(in-addr|ip6)\.arpa\.?$/i.test(z.fqdn || z.name || '')).map((z) => ({ value: z.id, label: z.fqdn || z.name || z.id }))
  const deviceStep = <>
    <p>{forDevice && single ? 'This address is for one device, so its MAC address is needed.' : 'Optional. Leave it empty to just take the address.'}</p>
    <p className="ip-sum"><span>{single ? '1 address' : `${count} addresses`} from {cidrText(subnet)}</span>
      <button type="button" className={LINK} onClick={() => goTo(2)}>Change how many</button></p>
    {field('name', 'Name (optional)', { placeholder: 'host-01' })}
    {single ? <>
      <label className="ip-field">{forDevice ? 'Device MAC address' : 'Device MAC address (optional)'}
        <TextInput {...MACHINE_TEXT} className={FIELD_CLS} value={a.mac} placeholder="aa:bb:cc:dd:ee:ff"
          aria-invalid={macBad} aria-describedby={macBad ? 'ip-mac-error' : 'ip-mac-hint'}
          onChange={(e) => change({ mac: e.target.value, device: forDevice || e.target.value.trim() !== '' })} /></label>
      {macBad ? <FieldError id="ip-mac-error">Six pairs of letters or digits, like aa:bb:cc:dd:ee:ff.</FieldError>
        : <p id="ip-mac-hint" className="ip-why">With it, only this device gets the address. Preview checks it has no reservation yet.</p>}
      {forDevice && <p><button type="button" className={LINK} onClick={() => { setForDevice(false); change({ device: false, mac: '' }) }}>Reserve it without a device</button></p>}
      <label className="ip-tick"><input type="checkbox" className="ax-choice" checked={a.dnsOn} onChange={(e) => change({ dnsOn: e.target.checked })} /> Also give it a DNS name</label>
      {a.dnsOn && <><div role="group" aria-label="Zone" className="ip-field"><span aria-hidden="true">Zone</span>
        <FilterSelect label="Zone" value={a.dnsZone} options={zoneOptions} onChange={(v) => change({ dnsZone: v })} placeholder={zonesApi.loading ? 'Loading DNS zones…' : 'Pick a DNS zone'} /></div>
        <FetchError error={zonesApi.error} stale={zones.length > 0} what="DNS zones" />
        {!zonesApi.loading && !zonesApi.error && !zoneOptions.length && <p>You have no DNS zones yet. Create one in Infoblox first, then come back.</p>}</>}
    </> : <p>A device and a DNS name can be added when you take one address.</p>}
  </>

  const onPreview = () => {
    if (!ready) return
    if (!a.subnet) setAuto(subnet.id)
    const answers = JSON.stringify(body())
    if (ticked.current !== answers) setTicks({ dns: true, ptr: false })
    ticked.current = answers
    flow.runPreview(body(), 'reserve it')
  }
  const onApply = () => {
    if (ro || flow.status !== 'previewed' || flow.stale || !ready || short) return
    const asked = { offered, network: rangeLabel(subnet), space: a.spaceName, dnsName: plan.dnsOn ? dnsName : '' }
    flow.runApply(body(true), (j) => {
      const got = (j.addresses || []).map((v) => v.address).filter(Boolean)
      setMade({ ...asked, got, mac: j.fixed_address?.mac || '', dnsMade: !!asked.dnsName && !!j.record?.ok,
        // The server's warning names a name that was refused, or may have been.
        name: /the name "/.test(j.warning || '') ? '' : name })
      return quickJobMessage('ip', j, { dnsName: asked.dnsName })
    })
  }
  const applyLabel = single ? 'Reserve an IP' : `Reserve ${count} IPs`
  // Read from the request itself, so the review cannot name anything else.
  const review = () => {
    const { name: called, dhcp, count: many } = body()
    return <Facts rows={[['Network', rangeLabel(subnet)], ['IP space', a.spaceName || a.space], ['Device name', called.trim() || 'None'],
      ['MAC address', single && (dhcp?.mac || 'Any device')], ['Addresses', many]]} />
  }
  const renderPreview = (apply) => reply && (short ? <>{review()}
    <p role="status" className="text-warn">{offered.length ? `Only ${offered.length} of the ${count} addresses you asked for ${offered.length === 1 ? 'is' : 'are'} free in this network.` : 'This network has no free address.'} Nothing was reserved.</p>
    <p className="ip-sum"><button type="button" className={LINK} onClick={() => goTo(1)}>Pick another network</button>
      {offered.length > 0 && <button type="button" className={LINK} onClick={() => goTo(2)}>Change how many</button>}</p></>
    : <><p className="ip-offer">{offered[0]}{offered.length > 1 && ` and ${offered.length - 1} more`}</p>{review()}<Suspense><WritePreview lines={plan.lines} tech={plan.tech} checkedRes={reply} about={plan.about}
      onToggle={(k, on) => setTicks((v) => ({ ...v, [k]: on }))} apply={() => apply(applyLabel)}
      back={{ label: 'Change the form', onClick: () => goTo(3) }} /></Suspense></>)
  const recipe = !short && quickRecipe('ip', { ...a, count, subnet: subnet?.id }, plan)

  const got = made?.got || []
  const moved = got.length > 0 && made.offered.length > 0 && got.join() !== made.offered.join()
  const result = <>
    {got.length > 0 && <p className="ip-got">{got.join(', ')}</p>}
    <p role="status">{flow.message}</p>
    {moved && <p className="text-warn">The preview offered {made.offered.join(', ')}. Infoblox gave {got.join(', ')} instead.</p>}
    {/* Before the facts, so undo is on screen without a scroll. */}
    <div className="ip-nexts"><div className="ip-next"><h3>What to do next</h3>
      <p>{made?.mac ? `Set the device to get its address automatically (DHCP). It gets ${got[0] || 'this address'} the next time it asks.`
        : got.length > 1 ? 'Type one of these addresses into each device’s own network settings.' : 'Type this address into the device’s own network settings.'}</p></div>
    <div className="ip-next"><h3>How to undo this job</h3>
      <p>In History, check what will be removed before you confirm.</p>
      <a className={LINK} href="#made">Open history</a></div></div>
    {made && <Facts rows={[['Network', made.network], ['IP space', made.space], ['Name', made.name], ['DNS name', made.dnsMade ? made.dnsName : '']]} />}
    <ViaLine text={writeAfter(flow.via)} />
  </>

  return <Wizard id={DRAFT} title="Reserve an IP" route="automate" job="ip" tenant={tenant} maxStep={flow.status === 'applied' ? 5 : 4} openAt={1}
    onRestart={onRestart} onFinish={onRestart} finishLabel="Start another" applyLabel={applyLabel}
    flow={{ ...flow, mcpWrite: true, readOnly: ro, onPreview, onApply, renderPreview, error: plainJobError(flow.error),
      recipe: recipe && <Suspense><CopyRecipe job="ip" input={recipe} /></Suspense> }}
    steps={[
      { title: 'Choose a network', short: 'Network', needs: kept ? [] : netNeeds, body: netStep },
      { title: 'How many addresses?', short: 'Addresses', needs: kept ? [] : countNeeds, body: countStep },
      { title: 'Name the device', short: 'Device', needs: kept ? [] : deviceNeeds, body: deviceStep, next: 'Preview' },
      { title: 'Check what will be made', write: true, body: <p>Preview only. Nothing changes until you press {applyLabel}.</p> },
      { title: got.length > 1 ? 'Addresses reserved' : 'Address reserved', short: 'Result', body: result },
    ]} />
}
