import { useOnPartOff } from '../lib/groups.js'
import TextInput from '../components/ax/TextInput.jsx'
import { useEffect, useRef, useState } from 'react'
import { DevicesInput } from '../components/kit.jsx'
import { PrefixInput } from '../components/PrefixInput.jsx'
import { COLORS, deletedMsg, FetchError, FieldError, FIELD_CLS } from '../components/ui.jsx'
import FilterSelect from '../components/FilterSelect.jsx'
import { SHARE_PICKER, useApi } from '../lib/api.js'
import { withSize } from '../lib/sizes.js'
import { MACHINE_TEXT } from '../lib/machineText.js'
import { tokenFetch } from '../lib/authFetch.js'
import { useRefGate } from '../lib/refGate.js'
import { ConfirmStep } from '../components/DeleteCheck.jsx'
import WritePreview from '../components/WritePreview.jsx'
import { changesLabel, editorLines, tickedCount } from '../lib/writeLines.js'
import { useNetworkPrefill } from '../lib/prefill.js'
import { canDelete as madeKind, checkDelete, confirmDelete, whoMade } from '../lib/madeDelete.js'
import { failureText } from '../lib/api.js'
import { isUnclear, writeFailureText } from '../lib/writeFailure.js'
import BeforeAfter from '../components/BeforeAfter.jsx'
import { useDraftAccount } from '../lib/draftAccount.js'
import { DOUBT, useSentMark } from '../lib/sentMark.js'
import Wizard from '../components/Wizard.jsx'
import { editorFindNeeds } from '../lib/moreWizardRules.js'
import { setHashParams } from '../lib/hash.js'

const inputCls = `${FIELD_CLS} w-full`
const MISSING = 'Fill in this field.'

// Things Infoblox knows by an internal ID (a DNS view, an address block, an
// IP space) are picked from a list by name, never typed (owner: "a name, not
// an internal id"). kind 'view' | 'block' | 'space' send the ID; 'space_name'
// sends the space's name, which is what the block-tags form looks up. The
// block-tags form also picks a template and a site by name, and a block by its
// address ('block_addr', sent as address and cidr).
const TAGS_HINT = 'Each tag is a name and a value, like env=prod. Separate tags with commas.'
const FIELD_SPECS = {
  dns_zone: {
    label: 'DNS zone', endpoint: '/api/edit/dns_zone', fields: [
      { key: 'fqdn', label: 'Zone name', kind: 'text', placeholder: 'e.g. zone.example.com.', required: true },
      { key: 'view', label: 'DNS view', kind: 'view', required: true },
      { key: 'comment', label: 'Comment', kind: 'text' },
      { key: 'tags', label: 'Tags', kind: 'text', placeholder: 'e.g. env=prod, team=noc', hint: TAGS_HINT },
    ],
  },
  subnet: {
    label: 'Network', endpoint: '/api/edit/subnet', fields: [
      // The IP space only narrows the block list (listOnly: never sent). Two
      // blocks can share an address in different spaces, and the block list
      // does not say which space each is in, so blocks are picked within one.
      { key: 'block_space', label: 'IP space', kind: 'space', required: true, listOnly: true },
      { key: 'block_id', label: 'Address block', kind: 'block', required: true },
      { key: 'cidr', label: 'How many devices need an address?', kind: 'devices', required: true },
      { key: 'name', label: 'Name', kind: 'text' },
      { key: 'comment', label: 'Comment', kind: 'text' },
      { key: 'tags', label: 'Tags', kind: 'text', hint: TAGS_HINT },
    ],
  },
  address_block: {
    label: 'Address block', endpoint: '/api/edit/address_block', fields: [
      { key: 'address', label: 'Address', kind: 'text', placeholder: 'e.g. 10.20.0.0', required: true },
      { key: 'cidr', label: 'How many devices need an address?', kind: 'devices', required: true },
      { key: 'space', label: 'IP space', kind: 'space', required: true },
      { key: 'comment', label: 'Comment', kind: 'text' },
      { key: 'tags', label: 'Tags', kind: 'text', hint: TAGS_HINT },
    ],
  },
  dhcp_range: {
    label: 'DHCP range', endpoint: '/api/edit/dhcp_range', fields: [
      { key: 'start', label: 'Start address', kind: 'text', placeholder: 'e.g. 10.20.0.100', required: true },
      { key: 'end', label: 'End address', kind: 'text', placeholder: 'e.g. 10.20.0.200', required: true },
      { key: 'space', label: 'IP space', kind: 'space', required: true },
      { key: 'tags', label: 'Tags', kind: 'text', hint: TAGS_HINT },
    ],
  },
  host: {
    label: 'Host', endpoint: '/api/edit/host', fields: [
      { key: 'name', label: 'Name', kind: 'text', placeholder: 'e.g. host.example.com', required: true },
      { key: 'addresses', label: 'Addresses (comma-separated)', kind: 'text', placeholder: 'e.g. 10.0.0.5, 10.0.0.6', required: true },
      { key: 'comment', label: 'Comment', kind: 'text' },
    ],
  },
  tags: {
    label: 'Tags on address blocks', endpoint: '/api/retag/block', fields: [
      // The IP space comes first: the sites and blocks listed are that space's.
      { key: 'ip_space', label: 'IP space', kind: 'space_name' },
      { key: 'template', label: 'Site template', kind: 'template' },
      { key: 'site', label: 'Site', kind: 'site' },
      { key: 'address', label: 'Address block', kind: 'block_addr' },
      { key: 'status', label: 'Status', kind: 'text', placeholder: 'e.g. available' },
    ],
  },
}

const EDITOR_TYPES = [
  { key: 'dns_zone', label: 'DNS zone' },
  { key: 'subnet', label: 'Network' },
  { key: 'address_block', label: 'Address block' },
  { key: 'dhcp_range', label: 'DHCP range' },
  { key: 'host', label: 'Host' },
  { key: 'tags', label: 'Tags' },
]

// "DNS zone" stays "DNS zone", "Address block" reads "address block": lower
// case except acronyms, for use inside a sentence.
const nounOf = (label) => label.split(' ').map((w) => (w === w.toUpperCase() ? w : w.toLowerCase())).join(' ')

const PICK_WORDS = { view: 'DNS views', block: 'address blocks', space: 'IP spaces', space_name: 'IP spaces', template: 'site templates', site: 'sites', block_addr: 'address blocks' }
const PICK_ONE = { view: 'a DNS view', block: 'an address block', space: 'an IP space', space_name: 'an IP space', template: 'a site template', site: 'a site', block_addr: 'an address block' }

// A list picker for one ID field. A value the list does not hold (the list
// failed, or an item from a search) stays shown as itself, never dropped.
function PickField({ f, value, onChange, api, options, error, disabled, title, optional, placeholder }) {
  const lid = `ed-l-${f.key}`
  const eid = `ed-missing-${f.key}`
  const opts = value && !options.some((o) => o.value === value) ? [...options, { value, label: value }] : options
  // An empty required pick is marked on the list itself, as a typed box is:
  // aria-invalid (which also draws the red outline) and a link to the reason.
  // FilterSelect takes no such props, so they are set on its control here, again
  // when the list's length changes, since a longer list is a different control.
  const ref = useRef(null)
  useEffect(() => {
    const sel = ref.current?.querySelector('select, [role="combobox"]')
    if (!sel) return
    if (error) { sel.setAttribute('aria-invalid', 'true'); sel.setAttribute('aria-describedby', eid) }
    else { sel.removeAttribute('aria-invalid'); sel.removeAttribute('aria-describedby') }
  }, [error, eid, opts.length])
  return (
    <div ref={ref} data-field="" data-field-key={f.key} role="group" aria-labelledby={lid} title={title}
      className="text-note text-muted flex flex-col gap-1">
      <span id={lid}>{f.label}{optional ? ' (optional)' : ''}</span>
      <div className="flex flex-col gap-1">
        <FilterSelect label={f.label} value={value} onChange={onChange} options={opts} disabled={disabled}
          placeholder={placeholder || (api.loading ? 'Loading…' : `Pick ${PICK_ONE[f.kind]}`)} />
        {error && <FieldError id={eid}>{error}</FieldError>}
        <FetchError error={api.error} stale={options.length > 0} what={PICK_WORDS[f.kind]} />
      </div>
    </div>
  )
}

const EDIT_UPDATE_TYPES = ['dns_zone', 'subnet', 'dhcp_range', 'host']

// Fields Infoblox won't change on an existing item through this form (the
// server's update ignores them), so they are read-only while updating.
const UPDATE_FIXED = { dns_zone: ['fqdn', 'view'], subnet: ['block_space', 'block_id', 'cidr'], dhcp_range: ['space'] }

// What each type's search actually matches; Infoblox refuses a partial match
// on subnet and range addresses, so those take a full IP.
const FIND_HINT = {
  dns_zone: 'Find by zone name or comment',
  subnet: 'Find by name, comment or full network address',
  address_block: 'Find by address or comment',
  dhcp_range: 'Find by comment, or a full start or end IP',
  host: 'Find by name or comment',
}
const EDIT_DELETE_TYPES = ['dns_zone', 'subnet', 'dhcp_range', 'host', 'address_block']

function parseTags(str) {
  const out = {}
  String(str || '').split(',').forEach((pair) => {
    const i = pair.indexOf('=')
    if (i < 0) return
    const k = pair.slice(0, i).trim()
    if (k) out[k] = pair.slice(i + 1).trim()
  })
  return out
}

// A picked host carries each address's IP space ("ip=space, ..."), which the
// host update expects with every address. A kept address is sent once per
// space it had, so one IP held in two spaces keeps both. An address the host
// did not have gets the host's space when all its addresses share one.
function hostAddresses(raw, spaces) {
  const known = String(spaces || '').split(',').map((p) => p.trim().split('=')).filter(([a, sp]) => a && sp)
  const all = [...new Set(known.map(([, sp]) => sp))]
  const typed = [...new Set(String(raw).split(',').map((s) => s.trim()).filter(Boolean))]
  return typed.flatMap((a) => {
    const had = known.filter(([ip]) => ip === a).map(([, space]) => ({ address: a, space }))
    if (had.length) return had
    return all.length === 1 ? [{ address: a, space: all[0] }] : [{ address: a }]
  })
}

// Find an existing item by name, address or comment, instead of pasting its ID.
// A deep link (#automate?job=edit&type=&id=&q=) passes initialQ and pickId: the box starts
// with q typed in, and when that search answers, the item with that id is
// picked as if clicked. No such item: the results stay up and nothing is picked.
function FindExisting({ type, label, picked, busy, onPick, onClear, initialQ = '', pickId = '', resetKey }) {
  const [text, setText] = useState(initialQ)
  const [manualId, setManualId] = useState('')
  const [findingId, setFindingId] = useState(false)
  const idLookup = useRef(0)
  useEffect(() => { const lookup = idLookup; setFindingId(false); return () => { lookup.current++ } }, [type, resetKey])
  const [state, setState] = useState({ q: '', items: null, error: null })
  // The deep link's pick happens once, and only on the search it asked for.
  const autoPick = useRef(pickId)
  useEffect(() => {
    const q = text.trim()
    if (!q) { setState({ q: '', items: null, error: null }); return }
    let live = true
    // The deep link's own search asks for its item by id, because q alone can
    // match more than the 25 find returns. No such item: the plain q search.
    const byId = autoPick.current && q === initialQ.trim() ? autoPick.current : ''
    const get = (itemId) =>
      fetch(`/api/edit/${type}/find?q=${encodeURIComponent(q)}${itemId ? `&id=${encodeURIComponent(itemId)}` : ''}`)
        .then(async (r) => {
          const j = await r.json().catch(() => ({}))
          if (!r.ok || j.error) throw new Error(j.error || failureText(r.status, 'find that item'))
          return j.items ?? []
        })
    const id = setTimeout(() => {
      get(byId)
        .then((items) => (byId && items.length === 0 ? get('') : items))
        .then((items) => { if (live) setState({ q, items, error: null }) })
        .catch((e) => { if (live) setState({ q, items: null, error: `Couldn't search: ${String(e?.message || e)}` }) })
    }, 300)
    return () => { live = false; clearTimeout(id) }
  }, [text, type, initialQ])
  // Results for an older search are hidden until the current one answers, so
  // a click cannot pick an item the box no longer asks for.
  const fresh = state.items && state.q === text.trim()
  useEffect(() => {
    if (!autoPick.current || state.q !== initialQ.trim() || (!state.items && !state.error)) return
    const it = state.items?.find((x) => x.id === autoPick.current)
    autoPick.current = ''
    if (it) onPick(it)
  }, [state, initialQ, onPick])
  const noun = nounOf(label)
  const seen = {}
  ;(fresh ? state.items : []).forEach((it) => { seen[it.label] = (seen[it.label] || 0) + 1 })

  return (
    <div className="flex flex-col gap-1">
      <label className="text-note text-muted flex flex-col gap-1">
        <span>Change or delete an existing {noun}</span>
        <TextInput
          {...MACHINE_TEXT}
          type="search"
          className={inputCls}
          value={text}
          placeholder={FIND_HINT[type]}
          disabled={findingId || busy}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      {state.error && <div className="text-note" style={{ color: COLORS.crit }}>{state.error}</div>}
      {fresh && state.items.length === 0 && <div className="text-note text-muted">Nothing matches “{state.q}”.</div>}
      {fresh && state.items.length > 0 && (
        <ul aria-label={`Matching ${noun} items`} className="flex flex-col gap-1 max-h-56 overflow-y-auto">
          {state.items.map((it) => (
            <li key={it.id}>
              <button
                type="button"
                aria-pressed={picked === it.id}
                // Not while a Preview or Apply is running: its answer belongs
                // to the item that was picked when it was sent.
                disabled={busy || findingId}
                onClick={() => onPick(it)}
                className="w-full text-left text-copy px-2.5 py-1.5 rounded-control border border-border hover:border-border-hover"
                style={picked === it.id ? { borderColor: COLORS.accent } : undefined}
              >
                {/* Two items with the same label (one subnet in two IP spaces) get their ID too. */}
                {seen[it.label] > 1 || !it.label ? `${it.label || ''} ${it.id}`.trim() : it.label}
              </button>
            </li>
          ))}
        </ul>
      )}
      <details>
        <summary className="text-link underline cursor-pointer">Enter an ID</summary>
        <label className="flex flex-col gap-1 text-note mt-2">Item ID
          <TextInput className={inputCls} value={manualId} disabled={findingId || busy} onChange={(e) => setManualId(e.target.value)} {...MACHINE_TEXT} />
        </label>
        <button type="button" className="wizard-back" disabled={busy || findingId || !manualId.trim()} onClick={async () => {
          const id = manualId.trim()
          const generation = ++idLookup.current
          setFindingId(true)
          try {
            const r = await tokenFetch(`/api/edit/${type}/find?q=${encodeURIComponent(id)}&id=${encodeURIComponent(id)}`)
            const j = await r.json().catch(() => null)
            if (generation !== idLookup.current) return
            if (r.status !== 404 && (!r.ok || j?.error || j?.ok === false || !Array.isArray(j?.items))) {
              throw new Error(j?.error || failureText(r.status, 'load that item'))
            }
            const item = r.ok && j?.items?.find((it) => it.id === id)
            if (item) onPick(item)
            else setState({ q: '', items: null, error: 'That item could not be found. Check its ID or search by name.' })
          } catch (e) { if (generation === idLookup.current) setState({ q: '', items: null, error: `Couldn't load it: ${String(e?.message || e)}` }) }
          finally { if (generation === idLookup.current) setFindingId(false) }
        }}>{findingId ? 'Finding…' : 'Find this item'}</button>
      </details>
      {picked && (
        <button type="button" onClick={onClear} disabled={busy} className="self-start text-note text-link underline disabled:opacity-40">
          Choose a different item
        </button>
      )}
    </div>
  )
}

// start is what Automate's address asked for (type, id, q and any field). It
// changes in place only for a DHCP range; anything else is a fresh form.
export default function Editor({ start: params = {}, ro = false, tenant }) {
  const initialType = EDITOR_TYPES.some((t) => t.key === params.type) ? params.type : 'dns_zone'

  const [type, setType] = useState(initialType)
  const [creating, setCreating] = useState(false)
  // type, id and q from another page (Network's Overlapping ranges):
  // search for q and pick id, exactly as typing q and clicking the item would.
  // Until that search answers nothing is picked, so an id that does not come
  // back leaves nothing picked. Dropped once the person picks another type.
  const [deep, setDeep] = useState(() => (params.q ? { type: initialType, q: params.q, id: params.id || '' } : null))
  const [editId, setEditId] = useState(params.q ? '' : params.id || '')
  // The values an item had when it was picked from Find. Update then sends
  // only what was changed, so it never overwrites someone else's newer edit
  // to a field this person didn't touch.
  const [loaded, setLoaded] = useState(null)
  const [fields, setFields] = useState({})
  const [status, setStatus] = useState('idle') // idle | busy | previewed | applied
  const [writing, setWriting] = useState(false) // the request under way is a change or a delete, not a check
  const [stale, setStale] = useState(false)
  const [preview, setPreview] = useState(null)
  const [result, setResult] = useState(null) // { ok, msg }
  const [writeVia, setWriteVia] = useState(null) // the reply's `_via`: which way the change went
  // The required field Preview or Create found empty: marked, explained under
  // it, and given the cursor, so the person is not sent hunting for it.
  const [missingKey, setMissingKey] = useState(null)
  const formRef = useRef(null)
  // A change or delete with no clear answer is remembered, also after a reload
  // or in another tab, so it is never offered twice.
  const mark = useSentMark('edit', useDraftAccount(), true)
  const ended = (data, msg) => { if (isUnclear(data, msg)) mark.keep(); else mark.end(false); return msg }
  const [missingTick, setMissingTick] = useState(0)
  useEffect(() => {
    // A picker's list, not its search box, is the field; a typed box is its input.
    const row = missingKey && formRef.current?.querySelector(`[data-field-key="${missingKey}"]`)
    if (row) (row.querySelector('select:not(:disabled)') ?? row.querySelector('input:not(:disabled)'))?.focus()
  }, [missingKey, missingTick])

  // Re-seed the form whenever the type changes so deep-link params prefill it.
  useEffect(() => {
    const spec = FIELD_SPECS[type]
    const seed = {}
    if (spec) spec.fields.forEach((f) => { if (params[f.key] != null) seed[f.key] = params[f.key] })
    setFields(seed)
    setPreview(null)
    setStatus('idle')
    setStale(false)
    setResult(null)
    setMissingKey(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type])

  // type=dhcp_range with subnet and network, from a network's Add a DHCP
  // range: the range goes in that network's IP space, which Infoblox wants as
  // an id. A table row knows the network but not its space, so the network is
  // looked up (the same read its own page makes) and the space filled in.
  // It follows the address, so a second network's link while this form is open
  // replaces the space the first lookup filled in, but never one typed by hand.
  const live = params
  const rangeOn = live.type === 'dhcp_range'
  const rangeNet = rangeOn ? live.network || '' : ''
  const rangeLookup = useNetworkPrefill(rangeOn && !live.space ? { subnet: live.subnet, network: live.network } : {})
  const rangeFilled = useRef('')
  useEffect(() => {
    if (type !== 'dhcp_range' || rangeLookup.pending || !rangeLookup.space) return
    const was = rangeFilled.current
    rangeFilled.current = rangeLookup.space
    setFields((prev) => (prev.space && prev.space !== was ? prev : { ...prev, space: rangeLookup.space }))
    setMissingKey((k) => (k === 'space' ? null : k))
  }, [type, rangeLookup.pending, rangeLookup.space])
  const rangeSpaceMissed = type === 'dhcp_range' && rangeOn && !!(live.subnet || live.network) && !live.space &&
    !rangeLookup.pending && !rangeLookup.space && !fields.space

  const spec = FIELD_SPECS[type]
  // Each list is read only while a form that needs it is open.
  const needs = (kind) => !!spec?.fields.some((f) => f.kind === kind)
  const viewsApi = useApi(needs('view') ? '/api/dns/zones' : null, SHARE_PICKER)
  // A new subnet's blocks come from the IP space picked above them. An existing
  // subnet's block cannot change, so all blocks are read only to name it.
  const isUpdate = !!editId.trim() && EDIT_UPDATE_TYPES.includes(type)
  const blockSpace = fields.block_space || ''
  const blocksApi = useApi(!needs('block') ? null
    : blockSpace ? `/api/ipam/blocks?space=${encodeURIComponent(blockSpace)}`
    : isUpdate ? '/api/ipam/blocks' : null)
  const spacesApi = useApi(needs('space') || needs('space_name') ? '/api/ipam/spaces' : null, SHARE_PICKER)
  // The block-tags form: templates as Provision and Compare a site read
  // them, and the picked IP space's blocks, for their addresses and the sites
  // tagged on them. Only that space's: two spaces can hold the same address,
  // and the server looks the block up by address within the space it is sent.
  const templatesApi = useApi(needs('template') ? '/api/templates' : null, SHARE_PICKER)
  const tagSpaceId = (spacesApi.data?.spaces ?? []).find((sp) => sp.name && sp.name === fields.ip_space)?.id || ''
  const allBlocksApi = useApi((needs('site') || needs('block_addr')) && tagSpaceId
    ? `/api/ipam/blocks?space=${encodeURIComponent(tagSpaceId)}` : null)
  const allBlocks = tagSpaceId ? allBlocksApi.data?.blocks ?? [] : []
  // While the space's blocks load, or after that load fails, the list may
  // still hold another space's, so it cannot be picked from.
  const tagListOff = !tagSpaceId || allBlocksApi.loading || !!allBlocksApi.error
  const pickOptions = {
    view: (viewsApi.data?.views ?? []).map((v) => ({ value: v.id, label: v.name || v.id })),
    block: (blocksApi.data?.blocks ?? []).map((b) => ({
      value: b.id,
      label: b.address ? `${withSize(`${b.address}${b.cidr ? `/${b.cidr}` : ''}`)}${b.name ? `, ${b.name}` : ''}` : b.name || b.id,
    })),
    space: (spacesApi.data?.spaces ?? []).map((sp) => ({ value: sp.id, label: sp.name || sp.id })),
    space_name: (spacesApi.data?.spaces ?? []).filter((sp) => sp.name).map((sp) => ({ value: sp.name, label: sp.name })),
    template: (Array.isArray(templatesApi.data) ? templatesApi.data : [])
      .filter((t) => t.name && (!t.type || t.type === 'site')).map((t) => ({ value: t.name, label: t.name })),
    site: [...new Set(allBlocks.map((b) => b.tags?.Site).filter((v) => v && v !== 'unassigned'))].sort()
      .map((v) => ({ value: v, label: v })),
    block_addr: allBlocks.filter((b) => b.address && b.cidr).map((b) => ({
      value: `${b.address}/${b.cidr}`,
      label: `${withSize(`${b.address}/${b.cidr}`)}${b.name ? `, ${b.name}` : ''}`,
    })),
  }
  const pickApi = { view: viewsApi, block: blocksApi, space: spacesApi, space_name: spacesApi, template: templatesApi, site: allBlocksApi, block_addr: allBlocksApi }
  // Preview stays grey, with a hint naming each empty required box, until a
  // new one can be sent (as on Reserve an IP). A list that failed to load
  // says to load it, since there is nothing to pick.
  const needWord = (f) => {
    if (f.kind in PICK_ONE) {
      return pickApi[f.kind]?.error && !pickOptions[f.kind].length ? `load the ${PICK_WORDS[f.kind]}` : `pick ${PICK_ONE[f.kind]}`
    }
    // IPv6 shows the "Size: the number after the slash" box instead of a device count.
    if (f.kind === 'devices') return isV6 ? 'fill in the size (the number after the slash)' : 'enter how many devices need an address'
    return `fill in the ${nounOf(f.label.replace(/\s*\(.*\)$/, ''))}`
  }
  // Forms with a required field mark the others "(optional)", as Reserve an IP does.
  const anyRequired = !!spec?.fields.some((f) => f.required)
  const canDelete = !!editId.trim() && EDIT_DELETE_TYPES.includes(type)
  const isV6 = String(fields.address || '').includes(':')
  const previewNeeds = !spec || isUpdate ? [] : [...new Set(spec.fields
    .filter((f) => f.required && !String(fields[f.key] || '').trim()).map(needWord))]

  // Any input edit invalidates a preview taken before it — Apply must never
  // submit a body the user has not seen.
  // Edits made while Preview is loading count too.
  const editedWhileBusy = useRef(false)
  const previewGeneration = useRef(0)
  function markStale() {
    if (status === 'previewed') setStale(true)
    if (status === 'busy') editedWhileBusy.current = true
  }

  function setField(k, v) {
    setFields((prev) => ({ ...prev, [k]: v }))
    if (k === missingKey) setMissingKey(null)
    markStale()
  }

  function buildBody() {
    const body = {}
    spec.fields.forEach((f) => {
      const raw = fields[f.key]
      if (isUpdate && loaded) {
        if (String(raw ?? '') === String(loaded[f.key] ?? '')) return
        // A field emptied on purpose is sent empty, which clears it.
        if (raw == null || raw === '') { body[f.key] = f.key === 'tags' ? {} : ''; return }
      } else if (raw == null || raw === '') return
      if (f.listOnly) return
      if (f.key === 'tags') body.tags = parseTags(raw)
      else if (f.key === 'addresses') body.addresses = hostAddresses(raw, fields.spaces)
      else if (f.kind === 'block_addr') {
        const cut = String(raw).lastIndexOf('/')
        body.address = String(raw).slice(0, cut)
        body.cidr = Number(String(raw).slice(cut + 1))
      }
      else if (f.kind === 'devices') body[f.key] = Number(raw)
      else body[f.key] = raw
    })
    return body
  }

  // What the last preview checked. When what would be written changes without
  // a hand edit (a link filling the IP space in, say, while another job was
  // shown), the preview is cleared, so Apply needs a fresh one. A hand edit
  // already marks it stale.
  const previewedKey = useRef('')
  // What the last preview sent, for its lines and its technical list.
  const previewSent = useRef({})
  const previewFields = useRef({})
  const writeKey = spec ? JSON.stringify([type, editId.trim(), buildBody()]) : ''
  useEffect(() => {
    if (status !== 'previewed' || stale || writeKey === previewedKey.current) return
    setPreview(null)
    setStatus('idle')
    setResult(null)
  }, [status, stale, writeKey])

  async function doFetch(url, method, body) {
    try {
      const res = await tokenFetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const data = await res.json().catch(() => null)
      return { ok: res.ok, status: res.status, data }
    } catch {
      return { ok: false, status: 0, data: null }
    }
  }

  function send(dry) {
    if (!spec || status === 'busy' || (editId && type === 'address_block')) return
    if (!dry && (ro || status !== 'previewed' || stale || writeKey !== previewedKey.current)) return
    if (mark.check()) return
    if (!isUpdate) {
      const missing = spec.fields.find((f) => f.required && !String(fields[f.key] || '').trim())
      if (missing) {
        setResult(null)
        setMissingKey(missing.key)
        setMissingTick((n) => n + 1)
        return
      }
    }
    setMissingKey(null)
    const body = buildBody()
    const sent = fields
    if (dry) { previewedKey.current = JSON.stringify([type, editId.trim(), body]); previewSent.current = { ...body }; previewFields.current = fields }
    body.dry = dry
    // The account the preview was made for; the server refuses on any other.
    if (!dry) body.account = preview?.account
    const method = isUpdate ? 'PATCH' : 'POST'
    const url = isUpdate ? `${spec.endpoint}/${encodeURIComponent(editId.trim())}` : spec.endpoint

    editedWhileBusy.current = false
    setStatus('busy')
    setWriting(!dry)
    if (!dry) mark.begin()
    setResult(null)

    const generation = ++previewGeneration.current
    doFetch(url, method, body).then(({ ok, status: code, data }) => {
      if (dry && generation !== previewGeneration.current) return
      const j = data || {}
      if (!ok || j.error || j.ok === false || (!dry && !data)) {
        setResult({ ok: false, msg: dry ? j.error || 'request failed' : ended(data, writeFailureText(code, data, 'complete this change')) })
        setPreview(null)
        setStatus('idle')
        return
      }
      if (dry) {
        setPreview(j)
        setStale(editedWhileBusy.current)
        setStatus('previewed')
        // The preview says itself that nothing has changed yet.
        setResult(null)
      } else {
        mark.end(true)
        setPreview(null)
        setStale(false)
        setWriteVia(j._via ?? null)
        setStatus('applied')
        setResult({ ok: true, msg: j.message || `${spec.label} ${isUpdate ? 'updated' : 'created'}.` })
        // Keep the answers until Done; clearing them would reopen an earlier step.
        // The item now holds what was sent, so the next Update sends only
        // what changes after this one.
        if (isUpdate && loaded) setLoaded(sent)
      }
    })
  }

  // A separate confirm box instead of window.confirm — blocking dialogs freeze
  // browser automation. The Delete button only opens and closes the box.
  const [delArmed, setDelArmed] = useState(false)
  const [delSay, setDelSay] = useState('')
  const delConfirmRef = useRef(null)
  // A Delete armed for one item must never fire on another.
  // That includes a check still running: its answer is about the old item.
  const delCheckRef = useRef(0)
  function disarmDelete() {
    delCheckRef.current += 1
    setDelArmed(false)
  }
  function del() {
    if (!spec || !editId.trim() || status === 'busy' || ro) return
    if (delArmed) { disarmDelete(); return }
    const id = editId.trim()
    // Kinds Made with Bloxsmith deletes go through it, so the one "are you
    // sure" says whether Bloxsmith made the item and the delete is recorded.
    if (!madeKind(type)) { setDelSay(''); setDelArmed(true); return }
    setResult(null)
    const run = ++delCheckRef.current
    checkDelete(type, id).then((c) => {
      if (run !== delCheckRef.current) return
      if (!c.ok || c.data?.blocked || c.data?.gone) {
        setResult({ ok: false, action: 'delete', msg: c.data?.blocked || (c.data?.gone ? 'That item is already gone.' : c.data?.error || 'could not check it, so nothing was deleted') })
        return
      }
      delConfirmRef.current = c.data
      setDelSay(whoMade(c.data))
      setDelArmed(true)
    })
  }
  function confirmDel() {
    if (!spec || !editId.trim() || status === 'busy' || ro || mark.check()) return
    mark.begin()
    const id = editId.trim()
    const tracked = madeKind(type)
    setDelArmed(false)
    setStatus('busy')
    setWriting(true)
    setResult(null)
    const sent = tracked
      ? confirmDelete(type, id, delConfirmRef.current)
      : tokenFetch(`${spec.endpoint}/${encodeURIComponent(id)}`, { method: 'DELETE' })
        .then(async (r) => ({ ok: r.ok, status: r.status, data: await r.json().catch(() => null) }))
    sent
      .catch(() => ({ ok: false, status: 0, data: null }))
      .then(({ ok, status: code, data }) => {
        const j = data || {}
        if (!ok || !data || j.error || j.ok === false) {
          setResult({ ok: false, action: 'delete', msg: ended(data, writeFailureText(code, data, 'delete this item')) })
          setStatus('idle')
          return
        }
        mark.end(true)
        setResult({ ok: true, msg: deletedMsg(j, spec.label) })
        setEditId('')
        setLoaded(null)
        setFields({})
        setPreview(null)
        setStale(false)
        setStatus('idle')
      })
  }

  // The preview's lines (WritePreview.jsx, lib/writeLines.js).
  const plan = editorLines({
    type, noun: spec ? nounOf(spec.label) : '', isUpdate, res: status === 'previewed' ? preview : null, body: previewSent.current,
    labels: Object.fromEntries((spec?.fields ?? []).map((f) => [f.kind === 'block_addr' ? 'address' : f.key, f.label])),
    itemName: String(loaded?.fqdn || loaded?.name || (loaded?.address ? `${loaded.address}${loaded.cidr ? `/${loaded.cidr}` : ''}` : '') || (loaded?.start ? `${loaded.start} to ${loaded.end}` : '') || '').replace(/\.$/, ''),
  })

  const itemName = plan.lines[0]?.title.replace(/^Change /, '')
  // Each value as it was when the item was picked, and as it would be after.
  const compared = isUpdate && loaded && status === 'previewed' ? spec.fields.filter((f) => f.key in previewSent.current).map((f) => ({
    label: nounOf(f.label.replace(/\s*\(.*\)$/, '')), now: String(loaded[f.key] ?? '') || 'None', after: String(previewFields.current[f.key] ?? '') || 'None',
  })) : []

  useOnPartOff('automation', () => { if (!writing && (status === 'previewed' || status === 'busy')) reset() })
  const reset = () => { previewGeneration.current++; editedWhileBusy.current = true; setPreview(null); setStale(false); setStatus('idle'); setResult(null); disarmDelete() }
  const restart = () => {
    reset(); setEditId(''); setFields({}); setLoaded(null); setCreating(false); setDeep(null)
    setHashParams('automate', { job: 'edit', step: 1 })
  }
  const gate = useRefGate()
  const findNeeds = editorFindNeeds({ type, editId, creating, fields })
  const deleteOnly = !!editId && type === 'address_block'
  const changeNeeds = deleteOnly ? ['use Delete below; an existing address block cannot be changed here'] : previewNeeds
  return <Wizard id="edit-item" title="Create or edit an item" route="automate" job="edit" tenant={tenant}
    initialStep={params.q || params.id ? 2 : 1} onFinish={restart} onRestart={restart} finishLabel="Edit another item"
    flow={{ status, applying: writing && status === 'busy', told: !!result, stale, account: preview?.account, reset, markStale, readOnly: ro, mcpWrite: true, via: writeVia,
      previewGate: type === 'tags' ? gate : null,
      hideChangeRef: delArmed, stuck: mark.stuck, doubt: mark.stuck ? DOUBT : null, forget: mark.forget,
      onPreview: () => { if (!findNeeds.length && !changeNeeds.length) send(true) },
      onApply: () => send(false),
      error: result && !result.ok && result.action !== 'delete' ? result.msg : null,
      renderPreview: (apply) => status === 'previewed' && preview
        ? (plan.lines.length ? <WritePreview lines={plan.lines} tech={plan.tech} checkedRes={preview} about={plan.about} apply={apply}>
            {compared.length > 0 && <BeforeAfter facts={[['Item', itemName]]} rows={compared} same="Everything else about it stays the same." />}
          </WritePreview>
          : <p role="status">Nothing would change.</p>) : null,
    }} applyLabel={changesLabel(tickedCount(plan.lines))}
    footer={<>
      {result && (result.ok || result.action === 'delete') && status !== 'applied' && <p role={result.ok ? 'status' : 'alert'}>{result.msg}</p>}
          {canDelete && (
            <div className="flex pt-1 border-t border-border">
              <button
                onClick={del}
                disabled={status === 'busy' || ro || mark.stuck}
                aria-expanded={delArmed}
                className="mt-3 px-3 py-1.5 rounded-control text-copy border ml-auto disabled:opacity-50"
                style={{ borderColor: COLORS.crit, color: COLORS.crit, background: 'transparent' }}
              >
                {`Delete ${spec.label}`}
              </button>
            </div>
          )}
          {canDelete && ro && <p className="text-note text-warn">{ro}, so Delete is off.</p>}
          {canDelete && delArmed && (
            <ConfirmStep warn takeFocus yesLabel="Permanently delete" yesDisabled={status === 'busy' || ro} onYes={confirmDel} onCancel={disarmDelete}>
              {delSay || `This permanently deletes this ${spec.label}.`}
            </ConfirmStep>
          )}
    </>}
    steps={[
      { title: 'What kind of thing', short: 'Type', body: <>
      <div className="flex flex-wrap gap-1.5 mb-4">
        {EDITOR_TYPES.map((t) => (
          <button
            key={t.key}
            aria-pressed={type === t.key}
            onClick={() => { disarmDelete(); setType(t.key); setEditId(''); setLoaded(null); setDeep(null); setCreating(false) }}
            // Not mid-request: the answer would land on the new type's form.
            disabled={status === 'busy'}
            className={`px-2.5 py-1.5 rounded-control border text-copy disabled:opacity-50 pick${type === t.key ? ' pick-on' : ''}`}
            style={type === t.key
              ? { borderColor: COLORS.accent, background: 'var(--color-pick-bg)', color: 'var(--color-txt)' }
              : { borderColor: 'var(--color-border)', background: 'var(--color-field)', color: 'var(--color-field-txt)' }}
          >
            {t.label}
          </button>
        ))}
      </div>

      </> },
      { title: 'Find it by name', short: 'Item', needs: findNeeds, body: <>
          {EDIT_DELETE_TYPES.includes(type) && (
            <FindExisting
              key={type}
              type={type}
              resetKey={creating}
              label={spec.label}
              picked={editId}
              busy={status === 'busy'}
              initialQ={deep?.type === type ? deep.q : ''}
              pickId={deep?.type === type ? deep.id : ''}
              onPick={(item) => {
                disarmDelete(); setCreating(false)
                setPreview(null); setStale(false); setStatus('idle'); setResult(null); setMissingKey(null)
                // Delete-only types (address blocks) just need the ID; filling
                // the form would only set up an accidental second Create.
                if (!EDIT_UPDATE_TYPES.includes(type)) { setEditId(item.id); setLoaded(null); return }
                const f = Object.fromEntries(Object.entries(item.fields).map(([k, v]) => [k, v == null ? '' : String(v)]))
                setEditId(item.id)
                setFields(f)
                setLoaded(f)
              }}
              onClear={() => {
                disarmDelete()
                setEditId(''); setFields({}); setLoaded(null)
                setPreview(null); setStale(false); setStatus('idle'); setResult(null); setMissingKey(null)
              }}
            />
          )}

        {type === 'tags' ? <>
          {spec.fields.filter((f) => ['ip_space', 'address'].includes(f.key)).map((f) =>
            <PickField key={f.key} f={f} value={fields[f.key] || ''} api={pickApi[f.kind]} options={pickOptions[f.kind]}
              disabled={f.key === 'address' && tagListOff}
              onChange={(v) => { setField(f.key, v); if (f.key === 'ip_space') setFields((prev) => ({ ...prev, site: '', address: '' })) }} />)}
        </> : <>
          {editId && <p>Item selected. Press Next to see its details.</p>}
          {creating ? <p>You are making a new {nounOf(spec.label)}.</p> :
            <button type="button" className="text-link underline self-start" onClick={() => {
              reset(); if (editId) setFields({}); setEditId(''); setLoaded(null); setCreating(true)
            }}>Make a new one</button>}
        </>}
      </> },
      { title: 'Change it', short: 'Change', needs: changeNeeds, body: <section data-editor-form="" ref={formRef} className="flex flex-col gap-3">
        {deleteOnly ? <p>Address blocks can only be deleted here. Delete below asks you to confirm.</p> : <>
          {type === 'dhcp_range' && rangeNet && <p className="text-note text-muted">For network {rangeNet}.</p>}
          {rangeSpaceMissed && (
            <p role="status" className="text-note" style={{ color: COLORS.warn }}>
              The IP space of {rangeNet || 'this network'} could not be filled in. Pick it from the list.
            </p>
          )}
          {spec.fields.filter((f) => type !== 'tags' || !['ip_space', 'address'].includes(f.key)).map((f) => (f.kind in PICK_WORDS ? (
            <PickField key={`${type}-${f.key}`} f={f} value={fields[f.key] || ''}
              onChange={(v) => {
                setField(f.key, v)
                // A block from the old space is not in the new one.
                if (f.key === 'block_space') setFields((prev) => ({ ...prev, block_id: '' }))
                if (type === 'tags' && f.key === 'ip_space') setFields((prev) => ({ ...prev, site: '', address: '' }))
              }}
              api={pickApi[f.kind]} options={pickOptions[f.kind]} optional={anyRequired && !f.required}
              error={missingKey === f.key ? MISSING : ''}
              // While a new space's blocks load, or after that load fails, the
              // list may still hold the old space's blocks, so it cannot be picked from.
              placeholder={(f.kind === 'block' && !isUpdate && !blockSpace) || ((f.kind === 'site' || f.kind === 'block_addr') && !tagSpaceId)
                ? 'Pick an IP space first' : undefined}
              disabled={(isUpdate && (UPDATE_FIXED[type] || []).includes(f.key)) ||
                (f.kind === 'block' && !isUpdate && (!blockSpace || blocksApi.loading || !!blocksApi.error)) ||
                ((f.kind === 'site' || f.kind === 'block_addr') && tagListOff)}
              title={isUpdate && (UPDATE_FIXED[type] || []).includes(f.key) ? "Can't be changed on an existing one" : undefined} />
          ) : f.kind === 'devices' && !isUpdate && !isV6 ? (
            // A device count is only for making a new IPv4 network. It is a
            // form row of its own (data-field), so it lines up with the others.
            <DevicesInput key={`${type}-${f.key}`} data-field-key={f.key} label={f.label} prefix={fields[f.key] ?? ''}
              onPrefix={(p) => setField(f.key, p)} error={missingKey === f.key ? MISSING : ''} />
          ) : f.kind === 'devices' ? (
            // A size that names an existing one, or an IPv6 size, is typed
            // exactly. Its label sits above the box, in line with the boxes.
            <div key={`${type}-${f.key}`} data-field-key={f.key}>
              <PrefixInput label={`Size: the number after the slash${anyRequired && !f.required ? ' (optional)' : ''}`}
                prefix={fields[f.key] ?? ''} family={isV6 ? 6 : 4}
                onPrefix={(p) => setField(f.key, p)} error={missingKey === f.key ? MISSING : ''}
                disabled={isUpdate && (UPDATE_FIXED[type] || []).includes(f.key)}
                title={isUpdate && (UPDATE_FIXED[type] || []).includes(f.key) ? "Can't be changed on an existing one" : undefined} />
            </div>
          ) : (
            <label key={f.key} data-field="" data-field-key={f.key} className="text-note text-muted flex flex-col gap-1">
              <span>{f.label}{anyRequired && !f.required ? ' (optional)' : ''}</span>
              <TextInput {...(f.key === 'comment' ? null : MACHINE_TEXT)}
                className={`${inputCls} disabled:opacity-60`}
                disabled={isUpdate && (UPDATE_FIXED[type] || []).includes(f.key)}
                title={isUpdate && (UPDATE_FIXED[type] || []).includes(f.key) ? "Can't be changed on an existing one" : undefined}
                type={f.kind === 'number' ? 'number' : 'text'}
                value={fields[f.key] || ''}
                placeholder={f.placeholder || ''}
                onChange={(e) => setField(f.key, e.target.value)}
                aria-invalid={missingKey === f.key || undefined}
                aria-describedby={missingKey === f.key ? `ed-missing-${f.key}` : undefined}
              />
              {/* Inside the label, so it is read with the field's name. */}
              {f.hint && <span className="text-note text-dim">{f.hint}</span>}
              {missingKey === f.key && <FieldError id={`ed-missing-${f.key}`}>{MISSING}</FieldError>}
            </label>
          )))}

        </>}
      </section> },
      { title: 'Check', short: 'Preview', write: true, body: <p>Read the change below. Nothing changes in Infoblox until you apply it.</p> },
      { title: 'Done', short: 'Result', body: <p role="status">{result?.msg}</p> },
    ]} />
}
