// The second and third questions of Build a site and Create a network
// (BuildJob.jsx), fetched when the first one is answered, and what the first
// one needs only sometimes: its search box and its notes.
import { useEffect } from 'react'
import { CLOUDS, siteText, SIZE_MAX, SIZE_MIN } from '../lib/buildChoices.js'
import { MACHINE_TEXT } from '../lib/machineText.js'
import { blockLabel, sizeWords } from '../lib/sizes.js'
import { DevicesInput } from '../components/kit.jsx'
import { FetchError, FIELD_CLS } from '../components/ui.jsx'
import Facts from '../components/Facts.jsx'
import FilterSelect from '../components/FilterSelect.jsx'
import TextInput from '../components/ax/TextInput.jsx'
import '../components/ax/choices.css'

export const Search = ({ label, value, options, onPick, placeholder }) => <div role="group" aria-label={label} className="ip-field"><span aria-hidden="true">{label}</span>
  <FilterSelect label={label} value={value || ''} options={options} onChange={onPick} placeholder={placeholder} search /></div>

const WHAT = { space: 'IP space', block: 'address block', template: 'site template' }
// gone: what was picked and is not listed any more, by name or by kind.
// missed: what the link names and this account does not have.
export function PlaceNote({ gone, missed, none }) {
  if (none) return <p>{`You have no ${none} yet. Create one in Infoblox first, then come back.`}</p>
  return <p role="status" className="text-warn">{gone ? `${WHAT[gone] ? `The ${WHAT[gone]} you picked` : gone} is no longer in this account’s list. Pick another one.`
    : missed === 'which' ? 'The link does not say which IP space its address block is in. Pick the IP space, then the block.'
      : `The ${WHAT[missed]} in the link could not be found in this account. Pick one below.`}</p>
}

const templateWords = (t) => [t.region, t.environment].filter(Boolean).join(', ')
const cloudOf = (a) => CLOUDS.find((c) => c.value === a.cloud) || CLOUDS[0]

function Template({ a, change, note, templates, region, api, onPick, Pick }) {
  // A region from a sentence the AI read picks that region's lab template.
  const wanted = region && !a.template && templates?.find((t) => t.name.startsWith(`${region}/lab/`))?.name
  useEffect(() => {
    if (wanted) change({ template: wanted })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted])
  return <>
    {note}
    {!templates && !api.error && <p role="status">Loading site templates…</p>}
    <FetchError error={api.error} stale={!!templates?.length} what="site templates" />
    {templates?.length === 0 && !api.error && <p>No site templates are ready. Add a site template in Bloxsmith’s templates folder, then come back.</p>}
    {templates?.length > 0 && <Pick label="Site template" value={a.template} onPick={onPick} placeholder="Find a site template"
      options={templates.map((t) => ({ value: t.name, title: t.site || t.name, sub: templateWords(t), label: [t.site, templateWords(t)].filter(Boolean).join(', ') || t.name }))} />}
  </>
}

function Size({ a, change }) {
  const cloud = cloudOf(a)
  return <>
    <fieldset className="build-clouds"><legend>This network is for</legend>
      {CLOUDS.map((c) => <label key={c.value} className="ip-tick"><input type="radio" className="ax-choice" name="network-cloud" checked={a.cloud === c.value}
        onChange={() => change({ cloud: c.value, cidr: c.maxPrefix && Number(a.cidr) > c.maxPrefix ? String(c.maxPrefix) : a.cidr })} /> {c.label}</label>)}</fieldset>
    {cloud.held && <p className="ip-why">{cloud.name} keeps {cloud.held} addresses in every network, so they are held back.{cloud.maxPrefix ? ` ${cloud.name} does not allow a network smaller than /${cloud.maxPrefix} (${sizeWords(cloud.maxPrefix)}).` : ''}</p>}
    <DevicesInput prefix={a.cidr} minPrefix={SIZE_MIN} maxPrefix={cloud.maxPrefix ?? SIZE_MAX} held={cloud.held ?? 0} onPrefix={(cidr) => change({ cidr })} />
  </>
}

export const Second = (props) => (props.site ? <Template {...props} /> : <Size {...props} />)

export function Third({ site, a, change, spaceName, block, template }) {
  const [key, label, hint] = site ? ['site', 'Site name', 'e.g. branch-boston'] : ['name', 'Name (optional)', 'e.g. demo-lab']
  return <>
    <label className="ip-field">{label}
      <TextInput {...MACHINE_TEXT} className={FIELD_CLS} value={a[key]} placeholder={hint} onChange={(e) => change({ [key]: site ? siteText(e.target.value) : e.target.value })} /></label>
    {site && <p className="ip-why">Small letters, numbers and hyphens. It becomes part of the site’s DNS name.</p>}
    <Facts rows={site ? [['IP space', spaceName], ['Template', template && [template.site || template.name, templateWords(template)].filter(Boolean).join(', ')]]
      : [['IP space', spaceName], ['Address block', block && blockLabel(block)], ['Size', sizeWords(a.cidr)], ['For', cloudOf(a).name]]} />
  </>
}
