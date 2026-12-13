// The preview and the result of Build a site and Create a network
// (BuildJob.jsx). One file, fetched for the preview, so a result never waits
// for a download after the change was made.
import { lazy, Suspense } from 'react'
import { CLOUDS } from '../lib/buildChoices.js'
import { builtParts, leftParts, skippedRanges } from '../lib/buildResult.js'
import { quickRecipe } from '../lib/quickJobs.js'
import { blockLabel, sizeWords } from '../lib/sizes.js'
import { writeAfter, WRITE_WHY } from '../lib/via.js'
import { FOCUS_RING } from '../components/ui.jsx'
import DeskPreview from '../components/DeskPreview.jsx'
import Facts from '../components/Facts.jsx'
import ViaLine from '../components/ViaLine.jsx'

const CopyRecipe = lazy(() => import('../components/CopyRecipe.jsx'))
const LINK = `text-copy text-link underline underline-offset-2 ${FOCUS_RING}`
// Where something History does not list is found and removed.
const EDIT = '#automate?job=edit'
const cloudName = (a) => CLOUDS.find((c) => c.value === a.cloud)?.name

function Items({ title, items, children }) {
  return (items.length > 0 || children) && <section className="build-part"><h3>{title}</h3>
    {children}{items.length > 0 && <ul>{items.map((v, i) => <li key={i}>{v}</li>)}</ul>}</section>
}

// After a Build that failed: what may still be in Infoblox.
function Left({ left }) {
  const { still, notes, cleaned, inUndo, byHand } = leftParts(left)
  return <>
    {cleaned && <p>Everything it had made was taken out again.</p>}
    {(still.length > 0 || notes.length > 0) && <Items title="May be left behind" items={still}>{notes.map((n) => <p key={n}>{n}</p>)}</Items>}
    {inUndo && <p><a className={LINK} href="#made">Check it under Undo a job</a></p>}
    {byHand && <p><a className={LINK} href={EDIT}>Check it under Create or edit an item</a></p>}
  </>
}

// Whether a finished Build needs a look before anyone relies on it.
// eslint-disable-next-line react/only-export-components
export const needsLook = (reply) => builtParts(reply).check

export function Review({ site, a, spaceName, block, template, flow, apply, goTo, input }) {
  if (flow.status !== 'previewed') return flow.status === 'idle' && flow.left ? <Left left={flow.left} /> : null
  const would = flow.preview?.would_create
  const found = site || (would?.address && would.address_preview == null)
  const skipped = site ? skippedRanges(flow.preview) : []
  const recipe = !site && found && quickRecipe('network', a, {})
  return <>
    {found && <p className="ip-offer">{site ? a.site : `${would.address}/${a.cidr}`}</p>}
    <Facts rows={site ? [['Template', template?.site || a.template], ['IP space', spaceName]]
      : [['Name', input.name || 'None'], ['IP space', spaceName], ['Address block', block && blockLabel(block)], ['Size', sizeWords(a.cidr)], ['For', cloudName(a)]]} />
    <Items title="Will be skipped" items={skipped} />
    <DeskPreview kind={site ? 'site' : 'network'} res={flow.preview} where={`IP space ${spaceName}`} apply={apply}
      args={{ cidr: a.cidr, name: a.name.trim(), blockText: block ? blockLabel(block) : '', size: sizeWords(a.cidr), cloudName: cloudName(a) }} />
    {!found && <p className="ip-sum"><button type="button" className={LINK} onClick={() => goTo(1)}>Pick another block</button>
      <button type="button" className={LINK} onClick={() => goTo(2)}>Change the size</button></p>}
    {recipe && <Suspense><CopyRecipe job="network" input={recipe} /></Suspense>}
  </>
}

export function Result({ site, a, spaceName, block, template, flow }) {
  const { made, skipped, left, notes, unsaved } = builtParts(flow.reply)
  return <>
    <p role="status">{flow.message}</p>
    {notes.map((n) => <p key={n} className="text-warn">{n}</p>)}
    <Items title="May be left behind" items={left} />
    <Items title="Skipped" items={skipped} />
    {/* Before what was made, which can be a long list, so undo is on screen without a scroll. */}
    <div className="ip-nexts"><div className="ip-next"><h3>What to do next</h3>
      <p>{site ? 'See its networks and reserve addresses for the office’s devices.' : 'Reserve addresses in it for your devices.'}</p>
      <a className={LINK} href="#network">Open Networks and DHCP</a></div>
    <div className="ip-next"><h3>How to undo this job</h3>
      {unsaved ? <><p>History has no record of it. Remove it by hand under Create or edit an item.</p>
        <a className={LINK} href={EDIT}>Open Create or edit an item</a></>
        : <><p>In History, check what will be removed before you confirm.</p>
          <a className={LINK} href="#made">Open history</a></>}</div></div>
    <Items title="Created" items={made} />
    <Facts rows={site ? [['Template', template?.site || a.template], ['IP space', spaceName]] : [['IP space', spaceName], ['Address block', block && blockLabel(block)]]} />
    <ViaLine text={writeAfter(flow.via ?? (site ? { mcp: 0, api: 1, why: WRITE_WHY } : null))} />
  </>
}
