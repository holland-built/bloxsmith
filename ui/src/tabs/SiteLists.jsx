import TextInput from '../components/ax/TextInput.jsx'
import Button from '../components/ax/Button.jsx'
import '../components/ax/choices.css'
import AboutPage from '../components/AboutPage.jsx'
// Site lists: put a list of websites into a security policy (owner,
// 2026-11-12). The sites come from the top sites, a CSV file or pasted text.
// Top sites compares Infoblox's InfoRank list of the most popular domains with
// this network's own busiest sites over the last 7 days, and the owner picks
// which go in (owner, 2026-11-13: "lets offer both and compare"). Sites on the
// never-add list are left out, here and again on the server. They go into a custom list, new or one
// you have, and the list goes into a policy with whichever action you pick, at
// the place in the policy's order you pick. The server previews first and
// applies only what it previewed; see go/internal/dashboard/lists.go.
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { failureText, useApi } from '../lib/api.js'
import { writeFailureText } from '../lib/writeFailure.js'
import { useReadOnly } from '../lib/writeTarget.js'
import { useWriteFlow } from '../lib/writeFlow.js'
import { dropWaiting, readDraft, saveDraft, whenFree } from '../lib/wizardState.js'
import { useHeld, useHold } from '../lib/useHold.js'
import { MAX_SITES, compareTop, neverAdd, parseCsv, parsePasted, partialRun } from '../lib/siteList.js'
import { authFetch } from '../lib/authFetch.js'
import { ColumnHeading, PageTitle, ReadOnlyNote } from '../components/kit.jsx'
import { COLORS, FetchError, FIELD_CLS, PreviewApply } from '../components/ui.jsx'
import { MACHINE_TEXT } from '../lib/machineText.js'
import FilterSelect from '../components/FilterSelect.jsx'
import MadeRecent from '../components/MadeRecent.jsx'
import DeleteCheck from '../components/DeleteCheck.jsx'
import WritePreview from '../components/WritePreview.jsx'
import { changesLabel, tickedCount } from '../lib/writeLines.js'
import Wizard from '../components/Wizard.jsx'
import { setHashParams } from '../lib/hash.js'
import { siteListNeeds } from '../lib/moreWizardRules.js'
import Select from '../components/ax/Select.jsx'
import ScrollBox from '../components/ScrollBox.jsx'

// The six actions a policy takes for a list, in the order people reach for
// them, each with what it means for someone visiting one of the sites.
const ACTIONS = [
  { id: 'action_block', label: 'Block', says: 'People cannot reach these websites. Each attempt is logged.' },
  { id: 'action_allow', label: 'Allow', says: 'These websites are always allowed, even if a threat list lower down would block them.' },
  { id: 'action_log', label: 'Log only', says: 'Nothing is blocked. Each visit is logged so you can see who goes there.' },
  { id: 'action_redirect', label: 'Redirect', says: 'People are sent to a block page instead. Each attempt is logged.' },
  { id: 'action_block_nolog', label: 'Block without logging', says: 'People cannot reach these websites, and nothing is logged.' },
  { id: 'action_redirect_nolog', label: 'Redirect without logging', says: 'People are sent to a block page, and nothing is logged.' },
]
const actionLabel = (id) => ACTIONS.find((a) => a.id === id)?.label || id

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

function Choice({ name, value, checked, onChange, children }) {
  return (
    <label className="flex items-center gap-2 text-copy">
      <input type="radio" className="ax-choice" name={name} value={value} checked={checked} onChange={() => onChange(value)} />
      {children}
    </label>
  )
}

// What a rule is, in words: "custom list vip, Allow".
const ruleWords = (r) => `${r.data}${r.type === 'custom_list' ? '' : ` (${String(r.type).replace(/_/g, ' ')})`}, ${actionLabel(r.action)}${r.redirect_name ? ` to ${r.redirect_name}` : ''}`

function plural(n, one, many = `${one}s`) {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`
}

// A count in words that opens to the names behind it. A list can hold
// thousands, so only the first part is ever drawn.
const SHOW_NAMES = 100
function Counted({ children, list, warn = false }) {
  return (
    <details className="text-note text-muted" data-counted="">
      <summary className="cursor-pointer [overflow-wrap:anywhere]" style={warn ? { color: COLORS.warn } : undefined}>{children}</summary>
      <p className="mt-1 [overflow-wrap:anywhere]">{list.slice(0, SHOW_NAMES).join(', ')}{list.length > SHOW_NAMES && `, and ${(list.length - SHOW_NAMES).toLocaleString()} more`}</p>
    </details>
  )
}
const firstFive = (list) => `${list.slice(0, 5).join(', ')}${list.length > 5 ? ', …' : ''}`

// Which policies the list reaches, said before anything is changed.
function ListReach({ list, policy }) {
  if (list.also_used_by?.length) {
    return (
      <p role="note" className="rounded-control px-3 py-2" style={{ background: 'var(--pill-warn-bg)', color: 'var(--pill-warn-fg)' }}>
        {list.name} is also used by {list.also_used_by.join(', ')}. The new websites take effect there too.
      </p>
    )
  }
  if (list.new) return <p>No other policy uses {list.name}, because it is new.</p>
  if (!Array.isArray(list.used_by)) {
    return (
      <p role="note" className="rounded-control px-3 py-2" style={{ background: 'var(--pill-warn-bg)', color: 'var(--pill-warn-fg)' }}>
        Which policies: not known. Infoblox did not say which policies use {list.name}, so the new websites may take effect in others too.
      </p>
    )
  }
  return <p>{list.used_by.length ? `Only ${policy.name} uses ${list.name}.` : `No policy uses ${list.name} yet.`}</p>
}

// A run that stopped part way: what went in, what did not, and that the next
// preview holds only the rest.
function PartialView({ run }) {
  const { name, landed, landedCount, rest, restCount, sure, rule, policy } = run
  return (
    <div role="group" aria-label="What was done" className="flex flex-col gap-2 text-copy" data-partial="">
      <h3 className="text-copy font-semibold">What was done</h3>
      {landed?.length ? <Counted list={landed}>Added to {name}: {plural(landedCount, 'website')}</Counted>
        // None seen in a list that could not be read back is not none added.
        : (landed || landedCount > 0) && <p>Added to {name}: {plural(landedCount, 'website')}</p>}
      {restCount > 0 && (rest
        ? <Counted warn list={rest}>{sure ? 'Not added' : 'Not confirmed'}: {plural(restCount, 'website')}</Counted>
        : <p style={{ color: COLORS.warn }}>Not confirmed: {plural(restCount, 'website')}</p>)}
      {rule === 'made' && <p>{policy} uses the list now.</p>}
      {rule === 'not-tried' && <p>The rule was not added to {policy}.</p>}
      {rule === 'not-made' && <p>The rule in {policy} is not confirmed.</p>}
      <p className="text-note text-muted">Preview reads the list again and shows only what is still missing.</p>
    </div>
  )
}

// What the threat check found, with a tick box on each flagged site to add it
// anyway, and one for sites that could not be checked. Ticking means previewing
// again, because Apply adds only what the preview showed.
function ThreatView({ threats, riskyOk, onRisky, uncheckedOk, onUnchecked }) {
  if (!threats) return null
  const { risky = [], unchecked = 0, reason, checked = 0 } = threats
  if (!risky.length && !unchecked) {
    return checked > 0 ? <p className="text-note text-muted">Checked {plural(checked, 'website')} against Infoblox's threat data: none is listed.</p> : null
  }
  const box = { background: 'var(--pill-warn-bg)', color: 'var(--pill-warn-fg)' }
  return (
    <div role="group" aria-label="Threat check" className="flex flex-col gap-2 rounded-surface px-3 py-2" style={box} data-threats="">
      {risky.length > 0 && (
        <>
          <p>{plural(risky.length, 'website')} {risky.length === 1 ? 'is' : 'are'} on Infoblox's threat lists, so {risky.length === 1 ? 'it is' : 'they are'} left out unless you tick it:</p>
          <ScrollBox label="Scrollable risky websites" className="max-h-[320px]">
          <ul className="flex flex-col gap-1">
            {risky.map((r) => (
              <li key={r.domain}>
                <label className="flex items-start gap-2">
                  <input type="checkbox" className="ax-choice" checked={riskyOk.includes(r.domain)} onChange={(e) => onRisky(r.domain, e.target.checked)} />
                  <span><span className="font-medium">{r.domain}</span>: {String(r.class || 'threat').replace(/_/g, ' ')}, threat level {r.level}. Add anyway</span>
                </label>
              </li>
            ))}
          </ul>
          </ScrollBox>
        </>
      )}
      <p>After a change here, preview again.</p>
      {unchecked > 0 && (
        <label className="flex items-start gap-2">
          <input type="checkbox" className="ax-choice" checked={uncheckedOk} onChange={(e) => onUnchecked(e.target.checked)} />
          <span>{plural(unchecked, 'website')} could not be checked ({reason}), so {unchecked === 1 ? 'it is' : 'they are'} left out. Add them without the check</span>
        </label>
      )}
    </div>
  )
}

// The preview, as sentences and the policy's rule order after the change.
// The writes an Add to policy run makes (go/internal/sitelists): the list
// (made, or added to) and the policy's new rule, one line each in the preview
// look (WritePreview.jsx, mockup A 1).
function planLines(plan) {
  const { list, policy } = plan
  const lines = []
  const tech = []
  if (list.new) {
    lines.push({ key: 'list', fixed: true, title: `Make the list ${list.name} with ${plural(list.will_add, 'website')}` })
    tech.push(`Create the custom list ${list.name} with ${plural(list.will_add, 'website')}`)
  } else if (list.will_add) {
    lines.push({ key: 'list', fixed: true, title: `Add ${plural(list.will_add, 'website')} to ${list.name}`,
      sub: list.already_there ? `${plural(list.already_there, 'website')} already there ${list.already_there === 1 ? 'is left as it is' : 'are left as they are'}.` : undefined })
    tech.push(`Add ${plural(list.will_add, 'website')} to the custom list ${list.name}`)
  }
  const after = policy.after || []
  const newAt = policy.adds_rule ? after.findIndex((r) => r.data === list.name) : -1
  if (policy.adds_rule) {
    lines.push({ key: 'rule', fixed: true, title: `Add a rule to ${policy.name}: ${actionLabel(after[newAt]?.action)} for ${list.name}`,
      sub: `Rule ${newAt + 1} of ${after.length}.` })
    tech.push(`Update the security policy ${policy.name} with the new rule at position ${newAt + 1}`)
  }
  return { lines, tech, newAt }
}

function PlanView({ plan, threatProps, left, apply }) {
  const { list, policy, sample } = plan
  const { lines, tech, newAt } = planLines(plan)
  const after = policy.after || []
  const never = plan.never_add_left_out
    ? `${plural(plan.never_add_left_out, 'website')} on the never-add list ${plan.never_add_left_out === 1 ? 'is' : 'are'} left out.`
    : ''
  // A handful of names is said outright; a long list folds.
  const few = sample?.length > 0 && sample.length <= 5
  if (!lines.length) {
    return <><ThreatView threats={plan.threats} {...threatProps} /><p role="status" className="text-copy">{plan.threats?.risky?.length || plan.threats?.unchecked ? `No changes are ready for ${list.name} and ${policy.name}. Review any websites left out above.` : `Every website is already in ${list.name}, and ${policy.name} already uses it (rule ${policy.existing_rule}), so nothing changes.`}</p></>
  }
  return (
    <WritePreview lines={lines} tech={tech} apply={apply}>
      <div className="mb-3 flex flex-col gap-3 text-copy">
        {few && <p className="break-words" data-adding=""><b>{sample.length === 1 ? 'Website' : 'Websites'} to add:</b> {sample.join(', ')}</p>}
        <ListReach list={list} policy={policy} />
        {!policy.adds_rule && <p>{policy.name} already uses {list.name} (rule {policy.existing_rule}), so the policy does not change.</p>}
        {never && (left.length === plan.never_add_left_out ? <Counted list={left}>{never}</Counted> : <p className="text-note text-muted">{never}</p>)}
        {list.already_sites?.length > 0 && <Counted list={list.already_sites}>{list.already_there > list.already_sites.length ? `The first ${list.already_sites.length} of ${plural(list.already_there, 'website')}` : plural(list.already_there, 'website')} already in {list.name}</Counted>}
        <ThreatView threats={plan.threats} {...threatProps} />
        <div>
          <h3 className="text-copy font-semibold mb-1">{policy.name}: rules, checked from the top</h3>
          <ScrollBox label="Scrollable rules" className="max-h-[320px]">
          <ol className="flex flex-col gap-0.5 list-decimal pl-6">
            {after.map((r, i) => (
              <li key={i} style={i === newAt ? { color: 'var(--color-txt)', fontWeight: 600 } : { color: 'var(--color-muted)' }}>
                {ruleWords(r)}{i === newAt && ' (new)'}
              </li>
            ))}
          </ol>
          </ScrollBox>
        </div>
        {sample?.length > 0 && !few && (
          <details>
            <summary className="cursor-pointer">The first {plural(sample.length, 'website')} to be added</summary>
            <p className="mt-1 text-note text-muted break-words">{sample.join(', ')}</p>
          </details>
        )}
      </div>
    </WritePreview>
  )
}

function doneMsg(j) {
  const l = j.list || {}
  const p = j.policy || {}
  const added = j.steps?.list?.added ?? l.will_add ?? 0
  if (j.nothing_to_do) return `Nothing to change: every website is already in ${l.name}, and ${p.name} already uses it.`
  const rule = p.adds_rule ? `, and ${p.name} now uses it (rule ${j.steps?.policy?.position})` : ''
  return `Done. ${l.name} gained ${plural(added, 'website')}${rule}.`
}

// The sites in the list picked under "Add to a list I have", each with Delete
// and its one check (owner, 2026-11-13: remove single sites from a list).
// Lists can hold thousands, so a filter narrows them and 100 are shown at once.
const SHOW_SITES = 100
function ListSites({ listId, ro }) {
  const api = useHeld(useApi(`/api/lists/items?id=${encodeURIComponent(listId)}`), listId)
  const [gone, setGone] = useState([]) // deleted here, for a list that is not read again
  const [q, setQ] = useState('')
  const items = (api.data?.items ?? []).filter((d) => !api.kept || !gone.includes(d))
  const needle = q.trim().toLowerCase()
  const match = needle ? items.filter((d) => d.includes(needle)) : items
  return (
    <section className="mt-8" aria-labelledby="sl-sites-h" data-list-sites="">
      <ColumnHeading id="sl-sites-h">Websites in {api.data?.name ?? 'this list'}</ColumnHeading>
      <p className="text-note text-muted mb-2">
        {api.data ? `${plural(items.length, 'website')}. ` : ''}Delete takes one website out of the list; it asks first.
        {api.data?.policies?.length > 0 && ` The change takes effect in ${api.data.policies.join(', ')}.`}
      </p>
      {(items.length > SHOW_SITES || q) && (
        <Field label="Find a website in this list">
          <TextInput {...MACHINE_TEXT} type="search" className={`${FIELD_CLS} max-w-sm`} value={q} onChange={(e) => setQ(e.target.value)} />
        </Field>
      )}
      <ScrollBox label="Scrollable websites in this list" className="mt-2 max-h-[420px]">
      <ul>
        {match.slice(0, SHOW_SITES).map((d) => (
          <li key={d} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2 border-t border-border text-note">
            <span className="flex-1 min-w-[12rem] break-words">{d}</span>
            <DeleteCheck kind="list_item" id={`${listId}/${d}`} what={d} ro={ro || api.kept} onDone={() => { setGone((xs) => [...xs, d]); api.refetch() }} />
          </li>
        ))}
      </ul>
      </ScrollBox>
      {match.length > SHOW_SITES && <p className="text-note text-muted mt-1">Showing {SHOW_SITES} of {match.length.toLocaleString()}. Type above to find others.</p>}
      {api.data && needle && match.length === 0 && <p className="text-note text-muted mt-1">No website in this list matches.</p>}
      <FetchError error={api.error} stale={items.length > 0} what="the websites in this list" />
    </section>
  )
}

// The daily proposal (owner, 2026-11-13): once a day, while the app is in use,
// the server works out which top sites a list is missing and which sites it
// added earlier have left the top. Nothing changes until the owner approves.
// Overview shows the same proposals under Security.
const USE_WORDS = { inforank: 'the most popular websites', network: "your network's busiest websites", both: 'websites on both lists', either: 'websites on either list' }

// An approved proposal's writes (go/internal/sitelists): sites added to the
// list, and sites dropped from it, one line each (mockup A 1).
function proposalLines(name, reply, pr) {
  const add = reply?.add?.to_add?.length ?? pr.add.length
  const drop = Array.isArray(reply?.drop) ? reply.drop.length : pr.drop.length
  const lines = []
  const tech = []
  if (add) {
    lines.push({ key: 'add', fixed: true, title: `Add ${plural(add, 'website')} to ${name}` })
    tech.push(`Add ${plural(add, 'website')} to the custom list ${name}`)
  }
  if (drop) {
    lines.push({ key: 'drop', fixed: true, title: `Drop ${plural(drop, 'website')} from ${name}`, sub: 'Added by an earlier proposal and no longer in the top.' })
    tech.push(`Remove ${plural(drop, 'website')} from the custom list ${name}`)
  }
  return { lines, tech }
}

function Proposal({ p, ro, kept }) {
  const flow = useWriteFlow('/api/lists/proposal/apply')
  const pr = p.proposal
  const body = () => ({ list_id: p.list_id, at: pr.at, fingerprint: flow.previewReply?.fingerprint })
  const left = (pr.risky?.length ?? 0) + (pr.unchecked ?? 0)
  return (
    <li className="flex flex-col gap-2 px-3 py-3 border-t border-border text-copy" data-proposal={p.list_id}>
      <p className="font-medium">{p.list_name}: {plural(pr.add.length, 'website')} to add, {plural(pr.drop.length, 'website')} to drop</p>
      {pr.error && <p role="alert" className="text-note" style={{ color: COLORS.crit }}>Could not work out today's changes: {pr.error}</p>}
      {pr.add.length > 0 && <Names title="To add" list={pr.add} />}
      {pr.drop.length > 0 && <Names title="To drop, added by an earlier proposal and no longer in the top" list={pr.drop} />}
      {left > 0 && (
        <p className="text-note" style={{ color: COLORS.warn }}>
          {plural(left, 'website')} left out by the threat check
          {pr.risky?.length ? `: ${pr.risky.map((r) => `${r.domain} (${r.class})`).join(', ')}` : ''}
          {pr.unchecked ? `. ${pr.reason || 'Some could not be checked.'}` : ''}. To add one anyway, use the form above.
        </p>
      )}
      {!pr.error && (
        <PreviewApply status={flow.status} stale={flow.stale} error={flow.error}
          message={flow.status === 'previewed' ? null : flow.message}
          onPreview={() => flow.runPreview(body(), 'Approve')}
          onApply={() => flow.runApply(body(), (j) => `Done. ${p.list_name}: ${plural(j.add?.to_add?.length ?? 0, 'website')} added, ${plural(j.drop?.length ?? 0, 'website')} dropped.${j.warning ? ` But ${j.warning}.` : ''}`)}
          applyLabel="Approve" applyDisabled={ro.blocked || kept} disabled={kept} applyNote={`${ro.off}, so Approve is off.`}>
          {(apply) => flow.status === 'previewed' && <WritePreview {...proposalLines(p.list_name, flow.previewReply, pr)} back={false} apply={apply} />}
        </PreviewApply>
      )}
    </li>
  )
}

function DailyProposals({ setup, why, ro }) {
  // An approval on its way keeps its proposal, and its result stays until the next press.
  const props = useHeld(useApi('/api/lists/proposals'))
  const watches = useApi('/api/lists/watches')
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  useHold(busy)
  const ws = Object.values(watches.data?.watches ?? {})
  const waiting = props.data?.proposals ?? []

  async function setWatch(b, done) {
    setBusy(true)
    const r = await authFetch('/api/lists/watch', { method: 'POST', body: JSON.stringify(b) })
    setBusy(false)
    if (!r.ok || !r.data) { setMsg({ err: true, text: writeFailureText(r.status, r.data, 'save the watch setting') }); return }
    setMsg({ err: false, text: done })
    watches.refetch()
    props.refetch()
  }

  return (
    <section className="mt-8" aria-labelledby="sl-daily-h" data-daily="">
      <ColumnHeading id="sl-daily-h">Daily proposals</ColumnHeading>
      <p className="text-note text-muted mb-2">
        Once a day, while Bloxsmith is running, it proposes the top websites a list is missing, and drops the ones it added that have left the top. Nothing changes until you approve.
      </p>
      <div className="flex flex-wrap items-center gap-3 mb-2">
        <Button disabled={!setup || busy}
          onClick={() => setWatch(setup, `Each day, Bloxsmith will propose changes to ${setup.list_name}.`)}
          aria-describedby={setup ? undefined : 'sl-daily-why'}
          label={setup ? `Propose changes to ${setup.list_name} every day` : 'Propose changes every day'} />
        {!setup && <span id="sl-daily-why" className="text-note text-muted">To turn this on, {why}.</span>}
        {msg && <span role={msg.err ? 'alert' : 'status'} className="text-note" style={{ color: msg.err ? COLORS.crit : undefined }}>{msg.text}</span>}
      </div>
      {ws.length > 0 && (
        <ul className="mb-2">
          {ws.map((w) => (
            <li key={w.list_id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 border-t border-border text-note">
              <span className="flex-1 min-w-[12rem]">{w.list_name}: the top {Number(w.top).toLocaleString()} of {USE_WORDS[w.use] ?? w.use}, every day</span>
              <button type="button" disabled={busy} className="underline"
                onClick={() => setWatch({ list_id: w.list_id, on: false }, `Stopped the daily proposal for ${w.list_name}.`)}>
                Stop
              </button>
            </li>
          ))}
        </ul>
      )}
      {waiting.length > 0
        ? <ul>{waiting.map((p) => <Proposal key={`${p.list_id}-${p.proposal.at}`} p={p} ro={ro} kept={props.kept} />)}</ul>
        : ws.length > 0 && !props.loading && !props.error && <p className="text-note text-muted">No changes waiting.</p>}
      <FetchError error={watches.error} what="watched lists" />
      <FetchError error={props.error} what="changes waiting for review" />
    </section>
  )
}

// Which sites the Top sites choice gives, or null until both lists are in.
function topPick(tops, cmp, use) {
  if (!tops) return null
  const ir = tops.inforank.domains ?? []
  const nw = tops.network.domains ?? []
  const pick = {
    inforank: ir,
    network: nw,
    both: cmp?.both ?? [],
    either: cmp ? [...ir, ...cmp.onlyB] : [],
  }[use] ?? []
  return { domains: pick, bad: [], again: [], note: '' }
}

const USE = [
  { id: 'inforank', label: 'The most popular websites (InfoRank)' },
  { id: 'network', label: "Your network's busiest websites" },
  { id: 'both', label: 'Only websites on both lists' },
  { id: 'either', label: 'Websites on either list' },
]

// A few names, then "and N more" in a disclosure with all of them.
function Names({ title, list }) {
  return (
    <details>
      <summary className="cursor-pointer">{title}: {list.length.toLocaleString()}</summary>
      <p className="mt-1 text-note text-muted break-words">{list.length ? list.slice(0, SHOW_NAMES).join(', ') : 'none'}{list.length > SHOW_NAMES && `, and ${(list.length - SHOW_NAMES).toLocaleString()} more`}</p>
    </details>
  )
}

// The two top lists compared, and the choice of which sites go in.
function TopCompare({ tops, cmp, use, onUse }) {
  const { n, inforank, network } = tops
  const day = String(inforank.date || '').slice(0, 10)
  return (
    <div className="flex flex-col gap-2 text-copy" data-top-compare="">
      <p className="text-note text-muted">
        {inforank.error
          ? `Could not get the InfoRank list: ${inforank.error}`
          : `InfoRank: the ${plural(inforank.domains.length, 'most popular website')} on the internet${day ? `, list of ${day}` : ''}.`}
        {' '}
        {network.error
          ? `Could not get your network's busiest websites: ${network.error}`
          : `Your network: the ${plural(network.domains.length, 'website')} looked up most in the last ${network.days} days${network.estimate ? ', an estimate because Infoblox sent only the 10,000 busiest names' : ''}.`}
      </p>
      {cmp && (
        <div className="flex flex-col gap-1">
          <Names title="On both lists" list={cmp.both} />
          <Names title="Only on InfoRank" list={cmp.onlyA} />
          <Names title="Only on your network" list={cmp.onlyB} />
        </div>
      )}
      <Field label={`Which of the top ${n.toLocaleString()} go in`}>
        <Select className={FIELD_CLS} value={use} onChange={(e) => onUse(e.target.value)}>
          <option value="">Pick which go in…</option>
          {USE.filter((u) => (u.id === 'inforank' ? !inforank.error : u.id === 'network' ? !network.error : cmp)).map((u) => (
            <option key={u.id} value={u.id}>{u.label}</option>
          ))}
        </Select>
      </Field>
    </div>
  )
}

// Another account is in use (switched in another tab): the lists, policies and
// preview here belong to the old one, so the page starts afresh, as Automate
// does: at once, or when a change on its way has answered and been read.
export default function SiteListsPage() {
  const [visit, setVisit] = useState(0)
  useEffect(() => {
    const fresh = () => { setHashParams('lists', { step: 1 }); setVisit((n) => n + 1) }
    const moved = () => whenFree(fresh)
    window.addEventListener('bx:tenant-changed', moved)
    return () => { window.removeEventListener('bx:tenant-changed', moved); dropWaiting(fresh) }
  }, [])
  return <SiteLists key={visit} />
}

function SiteLists() {
  const ro = useReadOnly()
  const targets = useApi('/api/lists/targets')
  const lists = targets.data?.lists ?? []
  const policies = targets.data?.policies ?? []
  const redirects = targets.data?.redirects ?? []

  const [source, setSource] = useState('paste')
  const [top, setTop] = useState(100)
  const [tops, setTops] = useState(null) // { n, inforank, network }: each { domains, ... } or { error }
  const [use, setUse] = useState('') // which top sites go in: the owner picks, never preset
  const [loaded, setLoaded] = useState(null) // { domains, bad, note }
  const [loadErr, setLoadErr] = useState(null)
  const [loading, setLoading] = useState(false)
  const [pasted, setPasted] = useState('')

  const [listMode, setListMode] = useState('new')
  const [listName, setListName] = useState('')
  const [listId, setListId] = useState('')
  const [policyId, setPolicyId] = useState('')
  const [action, setAction] = useState('action_block')
  const [redirect, setRedirect] = useState('')
  const [position, setPosition] = useState('0')

  const [riskyOk, setRiskyOk] = useState([])
  const [uncheckedOk, setUncheckedOk] = useState(false)

  const flow = useWriteFlow('/api/lists/apply')
  const edit = (set) => (v) => { set(v); flow.markStale() }

  const policy = policies.find((p) => String(p.id) === policyId)
  const rules = policy?.rules ?? []
  const cmp = useMemo(() => (tops?.inforank?.domains && tops?.network?.domains ? compareTop(tops.inforank.domains, tops.network.domains) : null), [tops])
  // Read once per edit: a pasted list can hold thousands of lines.
  const pasteParsed = useMemo(() => (source === 'paste' ? parsePasted(pasted) : null), [source, pasted])
  const ready = source === 'paste' ? pasteParsed : source === 'top' ? topPick(tops, cmp, use) : loaded

  // The never-add list: saved per tenant by the server, which leaves those
  // sites out again whatever is sent.
  const neverApi = useApi('/api/lists/never-add')
  // What a save stored, shown until the next read lands, so a read that fails
  // after a save never puts the old list back in the box.
  const [neverSaved, setNeverSaved] = useState(null) // { over, sites }: over is the read it replaced
  const savedNever = (neverSaved && neverSaved.over === neverApi.data ? neverSaved.sites : neverApi.data?.sites) ?? []
  // Save replaces the whole list, so nothing is editable until it has loaded once.
  const neverReady = Array.isArray(neverApi.data?.sites)
  // { text, tenant }, null until edited. The account is the one the sites were
  // typed for; a save sends it, and the server refuses when it is not in use.
  const [neverEdit, setNeverEdit] = useState(null)
  const [neverMsg, setNeverMsg] = useState(null)
  const [neverBusy, setNeverBusy] = useState(false)
  useHold(neverBusy)
  const readySites = ready?.domains
  const neverKey = savedNever.join('\n')
  const split = useMemo(() => neverAdd(readySites ?? [], neverKey.split('\n')), [readySites, neverKey])
  const domains = split.keep

  async function saveNever() {
    if (!neverReady || !neverEdit) return
    const parsed = parsePasted(neverEdit.text)
    if (parsed.bad.length) { setNeverMsg({ err: true, text: `Not a website: ${parsed.bad.slice(0, 5).join(', ')}` }); return }
    setNeverBusy(true)
    const r = await authFetch('/api/lists/never-add', { method: 'POST', body: JSON.stringify({ sites: parsed.domains, tenant: neverEdit.tenant }) })
    setNeverBusy(false)
    if (!r.ok || !r.data) { setNeverMsg({ err: true, text: writeFailureText(r.status, r.data, 'save the never-add list') }); return }
    setNeverSaved({ over: neverApi.data, sites: r.data.sites })
    setNeverEdit((e) => (e === neverEdit ? null : e)) // typed since: keep it
    setNeverMsg({ err: false, text: `Saved: ${plural(r.data.sites.length, 'website')} never to add.` })
    neverApi.refetch()
    flow.markStale()
  }

  // Each load gets a number; a reply for an older one (the source was changed,
  // or loaded again, while it was on its way) is dropped, so the sites never
  // change under a preview.
  const loadSeq = useRef(0)
  function pickSource(v) { loadSeq.current++; setSource(v); setLoaded(null); setTops(null); setLoadErr(null); setLoading(false); flow.markStale() }

  // Both lists at once. One failing still shows the other.
  function loadTop() {
    const n = Number(top)
    if (!Number.isInteger(n) || n < 1 || n > MAX_SITES) { setLoadErr(`Pick a number from 1 to ${MAX_SITES.toLocaleString()}.`); return }
    const seq = ++loadSeq.current
    setLoading(true)
    setLoadErr(null)
    setTops(null)
    flow.markStale()
    const get = (url) => authFetch(url).then((r) => (r.ok && r.data?.ok !== false ? r.data : { error: r.data?.error || failureText(r.status, 'read the website list') }))
    Promise.all([get(`/api/lists/inforank?top=${n}`), get(`/api/lists/busiest?top=${n}`)]).then(([inforank, network]) => {
      if (seq !== loadSeq.current) return
      setTops({ n, inforank, network })
      setUse('')
      setLoading(false)
    })
  }

  function loadFile(file) {
    const seq = ++loadSeq.current
    setLoadErr(null)
    flow.markStale()
    if (!file) { setLoaded(null); return }
    file.text().then((t) => {
      if (seq !== loadSeq.current) return
      const r = parseCsv(t)
      if (r.domains.length > MAX_SITES) { setLoaded(null); setLoadErr(`That file has ${r.domains.length.toLocaleString()} websites; the most at once is ${MAX_SITES.toLocaleString()}.`); return }
      setLoaded({ ...r, note: `${plural(r.domains.length, 'website')} from ${file.name}.` })
    }, () => setLoadErr('That file could not be read.'))
  }

  const isRedirect = action.startsWith('action_redirect')
  // The answers of a change on its way, or made, are not asked for again.
  const kept = flow.applying || flow.status === 'applied'
  const stepNeeds = kept ? [[], [], []] : siteListNeeds({ source, choose: source === 'top' && !!tops && !use, domains, left: split.left, listMode, listName, listId, policyId, policy, position, policiesFailed: !!targets.error && !policies.length })
  const allNeeds = stepNeeds.flat()
  // Every candidate goes to the server, which leaves out the never-add sites
  // itself and says how many in the preview.
  const body = () => ({
    domains: ready?.domains ?? [],
    list: listMode === 'new' ? { name: listName.trim() } : { id: Number(listId) },
    policy_id: Number(policyId),
    action,
    ...(isRedirect ? { redirect_name: redirect } : {}),
    position: Number(position),
    risky_ok: riskyOk,
    unchecked_ok: uncheckedOk,
    fingerprint: flow.stale ? undefined : flow.previewReply?.fingerprint,
  })
  const threatProps = {
    riskyOk,
    uncheckedOk,
    onRisky: (d, on) => { setRiskyOk((xs) => (on ? [...xs, d] : xs.filter((x) => x !== d))); flow.markStale() },
    onUnchecked: (on) => { setUncheckedOk(on); flow.markStale() },
  }

  // The answers of this account come back after a reload or an old link: what was
  // pasted, the list and the policy. Files, top lists and threat ticks do not.
  const account = ro.id
  const draftOf = useRef('')
  useEffect(() => {
    if (!account || draftOf.current) return
    draftOf.current = account
    if (source !== 'paste' || pasted || listName || listId || policyId) return // already answering
    const d = readDraft(localStorage, 'site-lists', account)
    if (d.pasted) setPasted(d.pasted)
    if (d.listMode === 'existing') setListMode('existing')
    if (d.listName) setListName(d.listName)
    if (d.listId) setListId(d.listId)
    if (d.policyId) setPolicyId(d.policyId)
    if (ACTIONS.some((a) => a.id === d.action)) setAction(d.action)
    if (d.redirect) setRedirect(d.redirect)
    if (d.position) setPosition(d.position)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account])
  const finished = flow.status === 'applied'
  // Only an answer in use: after a file or the top sites, old pasted text would be previewed instead.
  const keptPaste = source === 'paste' ? pasted : ''
  useEffect(() => {
    if (!account || draftOf.current !== account) return
    saveDraft(localStorage, 'site-lists', account, finished ? {} : { pasted: keptPaste, listMode, listName, listId, policyId, action, redirect, position })
  }, [account, finished, keptPaste, listMode, listName, listId, policyId, action, redirect, position])

  // A new list that was made before the run stopped is a list you have now, so
  // the next preview adds only what is missing instead of asking for a free name.
  const run = useMemo(() => partialRun(flow.failed), [flow.failed])
  const madeList = run?.listId ?? null
  useEffect(() => {
    if (madeList === null) return
    setListMode('existing')
    setListId(String(madeList))
    targets.refetch()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [madeList])

  // What a daily proposal for the list picked here would use.
  const dailyList = lists.find((l) => String(l.id) === listId)
  const dailyWhy = [
    source !== 'top' && 'pick Top websites',
    source === 'top' && !tops && 'press Get both lists',
    source === 'top' && tops && !use && 'pick which of the top websites go in',
    (listMode !== 'existing' || !dailyList) && 'pick a list under Add to a list I have (make a new list first)',
    (!policyId || !policy) && (targets.error && !policies.length ? 'wait for the security policies to load' : 'pick a policy'),
  ].filter(Boolean).join(', ')
  const dailySetup = dailyWhy ? null : {
    list_id: dailyList.id, list_name: dailyList.name, use, top: Number(top), policy_id: Number(policyId), action,
    ...(isRedirect ? { redirect_name: redirect } : {}),
  }

  const applyProps = {
    status: flow.status,
    stale: flow.stale,
    disabled: allNeeds.length > 0,
    needs: allNeeds,
    onPreview: () => { if (!allNeeds.length) flow.runPreview(body(), 'Add to policy') },
    onApply: () => { if (!ro.blocked && !allNeeds.length && flow.status === 'previewed' && !flow.stale) flow.runApply(body(), doneMsg) },
    applyDisabled: ro.blocked,
    applyLabel: flow.status === 'previewed' && flow.previewReply ? changesLabel(tickedCount(planLines(flow.previewReply).lines)) : 'Add to policy',
    error: flow.error,
    // The preview says itself that nothing has changed yet.
    message: flow.status === 'previewed' ? null : flow.message,
  }

  return (
    <div className="w-full px-6 py-5">
      <PageTitle className="mb-1">Block or allow websites</PageTitle>
      <AboutPage page="Block or allow websites" />
      <ReadOnlyNote ro={ro} what="Preview works, because it changes nothing. Add to policy is off." />
      <Wizard id="site-lists" title="Add websites to a policy" route="lists" tenant={ro}
        applyLabel={applyProps.applyLabel} flow={{ ...flow, ...applyProps, readOnly: ro.blocked,
          renderPreview: (apply) => flow.previewReply && flow.status === 'previewed'
            ? <PlanView plan={flow.previewReply} threatProps={threatProps} left={split.left} apply={apply} /> : run ? <PartialView run={run} /> : null,
        }}
        onFinish={() => { flow.reset(); setPasted(''); setTops(null); setLoaded(null); setRiskyOk([]); setUncheckedOk(false); setHashParams('lists', { step: 1 }) }} finishLabel="Start another"
        steps={[
          { title: 'Where the websites come from', short: 'Websites', needs: stepNeeds[0], body: <>
          <fieldset aria-label="Where the websites come from" className="flex min-w-0 flex-col gap-2">
            <Choice name="sl-source" value="paste" checked={source === 'paste'} onChange={pickSource}>Paste them in</Choice>
            <Choice name="sl-source" value="csv" checked={source === 'csv'} onChange={pickSource}>A CSV file</Choice>
            <Choice name="sl-source" value="top" checked={source === 'top'} onChange={pickSource}>Top websites: the most popular, and your network's busiest</Choice>
            <div className="pl-6 flex flex-col gap-2">
              {source === 'top' && (
                <>
                  <div className="flex flex-wrap items-end gap-2">
                    <Field label="How many, from the top">
                      <TextInput {...MACHINE_TEXT} className={`${FIELD_CLS} w-32`} type="number" min="1" max={MAX_SITES} value={top}
                        onChange={(e) => { loadSeq.current++; setTop(e.target.value); setTops(null); setLoading(false); flow.markStale() }} />
                    </Field>
                    <Button onClick={loadTop} disabled={loading} className="ax-button-field" label={loading ? 'Getting…' : 'Get both lists'} />
                  </div>
                  {tops && <TopCompare tops={tops} cmp={cmp} use={use} onUse={(v) => { setUse(v); flow.markStale() }} />}
                </>
              )}
              {source === 'csv' && (
                <Field label="CSV file: one website per row, in the first column">
                  <input type="file" accept=".csv,.txt,text/csv,text/plain" className="text-copy" onChange={(e) => loadFile(e.target.files?.[0])} />
                </Field>
              )}
              {source === 'paste' && (
                <Field label="One website per line, or separated by commas">
                  <TextInput multiline {...MACHINE_TEXT} className={FIELD_CLS} rows={6} value={pasted}
                    onChange={(e) => { setPasted(e.target.value); flow.markStale() }} placeholder={'e.g. example.com\nexample.org'} />
                </Field>
              )}
              {loadErr && <p role="alert" className="text-note" style={{ color: COLORS.crit }}>{loadErr}</p>}
              {ready && (ready.note || ready.domains.length > 0) && (
                <p className="text-note text-muted">{ready.note || `${plural(domains.length, 'website')} ready.`}</p>
              )}
              {ready?.bad?.length > 0 && (
                <Counted warn list={ready.bad}>
                  {plural(ready.bad.length, 'line')} {ready.bad.length === 1 ? 'is' : 'are'} not a website and will be left out: {firstFive(ready.bad)}
                </Counted>
              )}
              {ready?.again?.length > 0 && (
                <Counted list={ready.again}>{plural(ready.again.length, 'repeat')} counted once: {firstFive(ready.again)}</Counted>
              )}
            </div>
          </fieldset>

          <div className="flex flex-col gap-2">
            <Field label="Websites never to add, one per line (kept for this account)">
              <TextInput multiline {...MACHINE_TEXT} className={FIELD_CLS} rows={3} value={neverEdit?.text ?? savedNever.join('\n')} disabled={!neverReady}
                onChange={(e) => {
                  const text = e.target.value
                  setNeverEdit((was) => ({ text, tenant: was ? was.tenant : neverApi.data?.tenant }))
                  setNeverMsg(null)
                }}
                placeholder={neverReady ? 'e.g. example.com' : neverApi.loading ? 'Loading…' : ''} />
            </Field>
            <div className="flex items-center gap-3">
              <Button onClick={saveNever} disabled={!neverReady || neverBusy || neverEdit === null}
                label={neverBusy ? 'Saving…' : 'Save never-add list'} />
              {neverMsg && <span role={neverMsg.err ? 'alert' : 'status'} className="text-note" style={{ color: neverMsg.err ? COLORS.crit : undefined }}>{neverMsg.text}</span>}
            </div>
            {split.left.length > 0 && (
              <Counted list={split.left}>
                {plural(split.left.length, 'website')} on the never-add list will be left out: {firstFive(split.left)}
              </Counted>
            )}
            <FetchError error={neverApi.error} what="the never-add list" />
          </div>

          </> },
          { title: 'Which list', short: 'List', needs: stepNeeds[1], body: <>
          <fieldset className="flex min-w-0 flex-col gap-2">
            <legend className="text-note text-muted mb-1">The list they go into</legend>
            <Choice name="sl-list" value="new" checked={listMode === 'new'} onChange={edit(setListMode)}>Make a new list</Choice>
            <Choice name="sl-list" value="existing" checked={listMode === 'existing'} onChange={edit(setListMode)}>Add to a list I have</Choice>
            <div className="pl-6">
              {listMode === 'new' ? (
                <Field label="New list name">
                  <TextInput {...MACHINE_TEXT} className={FIELD_CLS} value={listName} onChange={(e) => edit(setListName)(e.target.value)} placeholder="e.g. top-sites" />
                </Field>
              ) : (
                <Field label="List" group>
                  <FilterSelect label="List" value={listId} onChange={edit(setListId)} placeholder="Select list…"
                    options={lists.map((l) => ({ value: String(l.id), label: `${l.name} (${plural(l.item_count ?? 0, 'website')})` }))} />
                </Field>
              )}
            </div>
          </fieldset>

            <FetchError error={targets.error} stale={lists.length > 0} what="website lists" />
          </> },
          { title: 'Which policy', short: 'Policy', needs: stepNeeds[2], body: <>
          <Field label="Policy" group>
            <FilterSelect label="Policy" value={policyId} placeholder="Select policy…"
              onChange={(v) => { setPolicyId(v); setPosition('0'); flow.markStale() }}
              options={policies.map((p) => ({ value: String(p.id), label: p.name }))} />
            <FetchError error={targets.error} stale={policies.length > 0} what="security policies" />
          </Field>

          <div className="flex flex-col gap-1">
            <Field label="What the policy does with these websites">
              <Select className={FIELD_CLS} value={action} aria-describedby="sl-action-says" onChange={(e) => edit(setAction)(e.target.value)}>
                {ACTIONS.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
              </Select>
            </Field>
            <span id="sl-action-says" className="text-note text-muted">{ACTIONS.find((a) => a.id === action)?.says}</span>
          </div>

          {isRedirect && (
            <Field label="Block page">
              <Select className={FIELD_CLS} value={redirect} onChange={(e) => edit(setRedirect)(e.target.value)}>
                <option value="">Infoblox block page</option>
                {redirects.map((r) => <option key={r} value={r}>{r}</option>)}
              </Select>
            </Field>
          )}

          <Field label="Where the rule goes (rules are checked from the top)">
            <Select className={FIELD_CLS} value={position} disabled={!policy} onChange={(e) => edit(setPosition)(e.target.value)}>
              <option value="0">First, before every other rule</option>
              {rules.map((r, i) => <option key={i} value={String(i + 1)}>After rule {i + 1}: {ruleWords(r)}</option>)}
            </Select>
          </Field>

          </> },
          { title: 'Check', short: 'Preview', write: true, body: <p>Review the websites and the rule below. Nothing changes until you apply it.</p> },
          { title: 'Done', short: 'Result', body: <p role="status">{flow.message}</p> },
        ]} />
      {listMode === 'existing' && listId && <ListSites key={listId} listId={listId} ro={ro.off} />}
      <DailyProposals setup={dailySetup} why={dailyWhy} ro={ro} />
      <MadeRecent id="lists-made-h" sources={['lists']} ro={ro.off} />
    </div>
  )
}
