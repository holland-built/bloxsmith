// The second and third questions of Create a network
// (BuildJob.jsx), fetched when the first one is answered, and what the first
// one needs only sometimes: its search box and its notes.
import { CLOUDS, SIZE_MAX, SIZE_MIN } from '../lib/buildChoices.js'
import { MACHINE_TEXT } from '../lib/machineText.js'
import { blockLabel, sizeWords } from '../lib/sizes.js'
import { DevicesInput } from '../components/kit.jsx'
import { FIELD_CLS } from '../components/ui.jsx'
import Facts from '../components/Facts.jsx'
import FilterSelect from '../components/FilterSelect.jsx'
import TextInput from '../components/ax/TextInput.jsx'
import '../components/ax/choices.css'

export const Search = ({ label, value, options, onPick, placeholder }) => <div role="group" aria-label={label} className="ip-field"><span aria-hidden="true">{label}</span>
  <FilterSelect label={label} value={value || ''} options={options} onChange={onPick} placeholder={placeholder} search /></div>

const WHAT = { space: 'IP space', block: 'address block' }
// gone: what was picked and is not listed any more, by name or by kind.
// missed: what the link names and this account does not have.
export function PlaceNote({ gone, missed, none }) {
  if (none) return <p>{`You have no ${none} yet. Create one in Infoblox first, then come back.`}</p>
  return <p role="status" className="text-warn">{gone ? `${WHAT[gone] ? `The ${WHAT[gone]} you picked` : gone} is no longer in this account’s list. Pick another one.`
    : missed === 'which' ? 'The link does not say which IP space its address block is in. Pick the IP space, then the block.'
      : `The ${WHAT[missed]} in the link could not be found in this account. Pick one below.`}</p>
}

const cloudOf = (a) => CLOUDS.find((c) => c.value === a.cloud) || CLOUDS[0]

export function Second({ a, change }) {
  const cloud = cloudOf(a)
  return <>
    <fieldset className="build-clouds"><legend>This network is for</legend>
      {CLOUDS.map((c) => <label key={c.value} className="ip-tick"><input type="radio" className="ax-choice" name="network-cloud" checked={a.cloud === c.value}
        onChange={() => change({ cloud: c.value, cidr: c.maxPrefix && Number(a.cidr) > c.maxPrefix ? String(c.maxPrefix) : a.cidr })} /> {c.label}</label>)}</fieldset>
    {cloud.held && <p className="ip-why">{cloud.name} keeps {cloud.held} addresses in every network, so they are held back.{cloud.maxPrefix ? ` ${cloud.name} does not allow a network smaller than /${cloud.maxPrefix} (${sizeWords(cloud.maxPrefix)}).` : ''}</p>}
    <DevicesInput prefix={a.cidr} minPrefix={SIZE_MIN} maxPrefix={cloud.maxPrefix ?? SIZE_MAX} held={cloud.held ?? 0} onPrefix={(cidr) => change({ cidr })} />
  </>
}

export function Third({ a, change, spaceName, block }) {
  return <>
    <label className="ip-field">Name (optional)
      <TextInput {...MACHINE_TEXT} className={FIELD_CLS} value={a.name} placeholder="e.g. office" onChange={(e) => change({ name: e.target.value })} /></label>
    <Facts rows={[['IP space', spaceName], ['Address block', block && blockLabel(block)], ['Size', sizeWords(a.cidr)], ['For', cloudOf(a).name]]} />
  </>
}
