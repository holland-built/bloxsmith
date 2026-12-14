// Build a site and Create a network, step by step (look step 9b): first where it
// goes, then what it is, then its name, the preview and what was really made.
// Only the first question is in this file, so the page that opens it stays small:
// BuildSteps.jsx holds the next two, BuildReview.jsx the preview and the result.
import { lazy, Suspense, useEffect, useState } from 'react'
import { useApi } from '../lib/api.js'
import { useDeskFlow } from '../lib/deskFlow.js'
import { setHashParams } from '../lib/hash.js'
import { ignoreSecond } from '../lib/ignoreSecond.js'
import { cidrText, findRange, findSpace } from '../lib/places.js'
import { blockLabel } from '../lib/sizes.js'
import { siteNameNeeds, sizeNeeds } from '../lib/quickJobDetails.js'
import { cleanAnswers, readDraft, saveDraft } from '../lib/wizardState.js'
import { FetchError } from '../components/ui.jsx'
import PickCards, { CARDS_MAX } from '../components/PickCards.jsx'
import Wizard, { MoreJobOptions } from '../components/Wizard.jsx'
import './reserve-ip.css'

const FilterSelect = lazy(() => import('../components/FilterSelect.jsx'))
const part = (load, name) => lazy(() => load().then((m) => ({ default: m[name] })))
const steps = () => import('./BuildSteps.jsx')
const Second = part(steps, 'Second')
const Third = part(steps, 'Third')
// The review is always read before its button can be pressed, so by the time
// there is a result this can say whether it needs a look.
let needsLook = () => false
const review = () => import('./BuildReview.jsx').then((m) => { needsLook = m.needsLook; return m })
const Review = part(review, 'Review')
const Result = part(review, 'Result')

const BLANK = { space: '', spaceName: '', block: '', template: '', site: '', cidr: '28', cloud: '', name: '' }
const WAIT = <p role="status">Loading…</p>

// Up to six choices are cards; more are one box to search.
function Pick({ label, value, options, onPick, placeholder }) {
  return options.length <= CARDS_MAX
    ? <PickCards label={label} value={value} options={options} onPick={onPick} />
    : <div role="group" aria-label={label} className="ip-field"><span aria-hidden="true">{label}</span>
      <Suspense fallback={WAIT}><FilterSelect label={label} value={value || ''} options={options} onChange={onPick} placeholder={placeholder} search /></Suspense></div>
}

export default function BuildJob({ job, start = {}, account, ro, tenant, onBuilt, onRestart, onMore, sending }) {
  const site = job === 'branch'
  const draftId = `job-${job}`
  const wantBlock = site ? '' : start.block || start.block_id || ''
  const linked = !!(start.space || wantBlock)
  const goTo = (step) => setHashParams('automate', { job, step })
  const [a, setA] = useState(() => {
    const draft = readDraft(localStorage, draftId, account)
    return { ...BLANK, ...(draft.completed ? {} : draft), ...cleanAnswers(start),
      ...(linked ? { space: '', spaceName: '', block: '' } : {}), ...(start.region && !start.template ? { template: '' } : {}) }
  })
  // What the link names is looked up first; until then nothing is picked.
  const [settled, setSettled] = useState(!linked)
  const [missed, setMissed] = useState('')
  const [gone, setGone] = useState('') // what was picked and is no longer listed
  // A region in the link picks its template once; nothing that went is swapped for it.
  const [region, setRegion] = useState(start.template ? '' : start.region)
  const flow = useDeskFlow(job, onBuilt, account)
  if (sending) sending.current = flow.applying
  // The answers of a change on its way, or made, are not asked for again.
  const kept = flow.applying || flow.status === 'applied'
  const change = (values) => { setA((v) => ({ ...v, ...values })); if ('template' in values) setRegion(''); flow.reset() }
  useEffect(() => { if (!flow.stuck) saveDraft(localStorage, draftId, account, { ...a, completed: flow.status === 'applied' }) }, [a, account, draftId, flow.status, flow.stuck])

  const spacesApi = useApi('/api/desk/spaces')
  const blocksApi = useApi(!site && a.space ? `/api/ipam/blocks?space=${encodeURIComponent(a.space)}` : null)
  const tplApi = useApi(site ? '/api/templates' : null)
  const spaces = spacesApi.data?.spaces
  const blocks = blocksApi.data?.blocks
  const templates = Array.isArray(tplApi.data) ? tplApi.data.filter((t) => t.type === 'site' && t.valid) : null
  const space = spaces?.find((s) => s.id === a.space)
  // The name it has now; the saved one only until the list is here.
  const spaceName = space ? space.name || '' : a.spaceName
  const block = blocks?.find((b) => b.id === a.block)
  const template = templates?.find((t) => t.name === a.template)

  // The link first. Anything it names that is not here is said, not guessed.
  useEffect(() => {
    if (settled || !spaces) return
    const s = findSpace(spaces, start.space)
    const done = (why) => { setMissed(why); setSettled(true) }
    if (!s) { done(start.space ? 'space' : 'which'); return }
    if (a.space !== s.id) { setA((v) => ({ ...v, space: s.id, spaceName: s.name || '' })); return }
    if (!wantBlock) { done(''); return }
    if (!blocks) return
    const b = findRange(blocks, wantBlock)
    setA((v) => ({ ...v, block: b?.id || '' }))
    done(b ? '' : 'block')
  }, [settled, spaces, blocks, a.space, start.space, wantBlock])
  // Then the only space, or the one the server marks as yours, with its reason.
  // Something picked that is no longer listed is never swapped for another.
  const usual = spaces?.[0] && (spaces[0].yours || spaces.length === 1) ? spaces[0] : null
  const lost = !settled || kept ? '' : a.space && spaces && !space ? 'space' : a.block && blocks && !block ? 'block' : a.template && templates && !template ? 'template' : ''
  const unset = settled && !kept && !a.space && !gone && !linked
  useEffect(() => {
    if (lost) {
      setGone(lost === 'space' ? a.spaceName || 'The IP space you picked' : lost === 'block' ? 'The address block you picked' : 'The site template you picked')
      setRegion('')
      change({ [lost]: '', ...(lost === 'space' ? { spaceName: '', block: '' } : {}) })
      if (flow.status !== 'idle') goTo(lost === 'template' ? 2 : 1)
    } else if (unset && usual) setA((v) => ({ ...v, space: usual.id, spaceName: usual.name || '' }))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lost, unset, usual])
  // A space renamed since the preview: what was reviewed is not what would be sent.
  const renamed = settled && !kept && a.spaceName !== spaceName
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (renamed) change({ spaceName }) }, [renamed, spaceName])
  const pickSpace = (id) => {
    setSettled(true); setMissed(''); setGone('')
    if (id !== a.space) change({ space: id, spaceName: spaces.find((s) => s.id === id)?.name || '', block: '' })
    if (site && id) { ignoreSecond(); goTo(2) }
  }
  const pick = (key) => (value) => {
    setSettled(true); setMissed(''); setGone('')
    if (value !== a[key]) change({ [key]: value })
    if (value) { ignoreSecond(); goTo(key === 'block' ? 2 : 3) }
  }

  // The site's builder finds its space by name, so one without a name cannot be sent.
  const placeNeeds = [!a.space && 'pick an IP space', a.space && !spaces && 'wait for the IP spaces to load', site && space && !spaceName && 'pick an IP space that has a name',
    !site && a.space && !settled && 'wait until the address block in the link is found', !site && a.space && settled && !block && 'pick an address block']
  const secondNeeds = site ? [!template && 'pick a site template'] : sizeNeeds(a)
  const thirdNeeds = site ? siteNameNeeds(a) : []
  const ready = ![...placeNeeds, ...secondNeeds, ...thirdNeeds].some(Boolean)
  const input = () => (site ? { space: a.space, space_name: spaceName, template: a.template, site: a.site }
    : { space: a.space, block_id: a.block, cidr: Number(a.cidr), name: a.name.trim(), ...(a.cloud ? { cloud: a.cloud } : {}) })
  const onPreview = () => { if (ready) flow.runPreview(input()) }
  const onApply = () => {
    if (ro || flow.status !== 'previewed' || !ready) return
    flow.runBuild(input(), (j) => `Done. ${site ? `Site ${a.site} is built` : `${j.run?.objects?.find((o) => o.kind === 'subnet')?.label || 'The network'} is made`}${needsLook(j) ? '. Check the notes below' : ''}.`)
  }

  const goneNote = gone && <p role="status" className="text-warn">{gone} is no longer in this account’s list. Pick another one.</p>
  const chosenFor = usual && space === usual && !linked
    ? `${spaces.length === 1 ? 'Picked for you: it is your only IP space.' : `Picked for you: ${usual.reason || 'you built here before'}.`}` : ''
  const place = <>
    {missed && <p role="status" className="text-warn">{missed === 'which' ? 'The link does not say which IP space its address block is in. Pick the IP space, then the block.'
      : `The ${missed === 'space' ? 'IP space' : 'address block'} in the link could not be found in this account. Pick one below.`}</p>}
    {goneNote}
    {!spaces && !spacesApi.error && <p role="status">Loading IP spaces…</p>}
    <FetchError error={spacesApi.error} stale={!!spaces?.length} what="IP spaces" />
    {spaces?.length === 0 && !spacesApi.error && <p>You have no IP spaces yet. Create one in Infoblox first, then come back.</p>}
    {spaces?.length > 0 && <Pick label="IP space" value={a.space} onPick={pickSpace} placeholder="Pick an IP space"
      options={spaces.map((s) => ({ value: s.id, label: s.name || s.id, note: s.reason }))} />}
    {chosenFor && <p className="ip-why">{chosenFor}</p>}
    {!site && a.space && <>
      {!blocks && !blocksApi.error && <p role="status">Loading address blocks…</p>}
      <FetchError error={blocksApi.error} stale={!!blocks?.length} what="address blocks" />
      {blocks?.length === 0 && !blocksApi.error && <p>You have no address blocks here yet. Create one in Infoblox first, then come back.</p>}
      {blocks?.length > 0 && <Pick label="Address block" value={settled ? a.block : ''} onPick={pick('block')} placeholder="Pick an address block"
        options={blocks.map((b) => ({ value: b.id, label: blockLabel(b), title: cidrText(b), sub: b.name }))} />}
    </>}
  </>

  const shared = { site, a, change, spaceName: spaceName || a.space, block, template }
  const later = (body) => <Suspense fallback={WAIT}>{body}</Suspense>
  const applyLabel = site ? 'Build site and networks' : 'Create network'
  return <Wizard id={draftId} title="Do a job" route="automate" job={job} tenant={tenant} openAt={1} maxStep={flow.status === 'applied' ? 5 : 4}
    onRestart={onRestart} onFinish={onRestart} finishLabel="Start another" applyLabel={applyLabel}
    footer={<MoreJobOptions job={job} onOpen={() => onMore?.(a)} />}
    flow={{ ...flow, mcpWrite: !site, readOnly: ro, onPreview, onApply,
      renderPreview: (apply) => later(<Review {...shared} flow={flow} apply={() => apply(applyLabel)} goTo={goTo} input={input()} />) }}
    steps={[
      { title: site ? 'Choose an IP space' : 'Choose an address block', short: site ? 'IP space' : 'Address block', needs: kept ? [] : placeNeeds, body: place },
      { title: site ? 'Choose a template' : 'How big should it be?', short: site ? 'Site template' : 'Size', needs: kept ? [] : secondNeeds,
        body: later(<Second {...shared} note={goneNote} templates={templates} region={region} api={tplApi} onPick={pick('template')} Pick={Pick} />) },
      { title: site ? 'Name your site' : 'Name the network', short: site ? 'Site name' : 'Name', needs: kept ? [] : thirdNeeds, body: later(<Third {...shared} />), next: 'Preview' },
      { title: 'Check what will be made', write: true, body: <p>Preview only. Nothing changes until you press {applyLabel}.</p> },
      { title: flow.status === 'applied' && needsLook(flow.reply) ? `${site ? 'Site built' : 'Network created'}, but check it` : site ? 'Site built' : 'Network created', short: 'Result', body: later(<Result {...shared} flow={flow} />) },
    ]} />
}
