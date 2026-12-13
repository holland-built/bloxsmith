import { Fragment, useState } from 'react'
import { useApi } from '../lib/api.js'
import { copyText, itemActions } from '../lib/itemActions.js'
import { pageState } from '../lib/itemPaging.js'
import { ITEM_WORDS, itemHref } from '../lib/itemHref.js'
import { DASH } from '../lib/measured.js'
import { formatTime, formatWhen } from '../lib/dates.js'
import { fullWord, networkUse } from '../lib/networkUse.js'
import Chart from './Chart.jsx'
import EvidenceList, { StatusTag } from './EvidenceList.jsx'
import ItemLink from './ItemLink.jsx'
import { Empty, FeedUnavailable, Skeleton } from './ui.jsx'

// One network, IP space, DNS zone or site: its details and what you can do
// next. Reached from a name in any table (ItemLink) as #dossier?kind=…; an
// address keeps the search ledger in DossierPage.
//
// The item is read from GET /api/item/{kind}, which answers 200 with an
// availability verdict (go/internal/server/item.go). Without an id, more than
// one match is a real answer — the same network in two IP spaces — so the
// page lists them and lets the person pick, rather than picking for them.

function pct(u) {
  const { pct: used } = networkUse(u)
  return used === null ? null : `${used}% used`
}

function tagsText(t) {
  if (!t || typeof t !== 'object') return null
  const s = Object.entries(t).map(([k, v]) => `${k}=${v}`).sort().join(', ')
  return s || null
}

const cidrOf = (r) => (r.address ? (r.cidr != null ? `${r.address}/${r.cidr}` : r.address) : null)

// The label a row goes by in the chooser and the heading.
function rowName(kind, r) {
  if (kind === 'network') return cidrOf(r)
  if (kind === 'space') return r.name
  if (kind === 'zone') return r.fqdn
  return null
}

// Where a row sits, said in words: "in Corp", "in default".
function rowScope(kind, r) {
  if (kind === 'network') return r.space_name || r.space || null
  if (kind === 'zone') return r.view_name || r.view || null
  return null
}

function details(kind, r) {
  if (kind === 'space') {
    return [
      ['Name', r.name],
      ['Used', pct(r.utilization)],
      ['Comment', r.comment],
      ['Tags', tagsText(r.tags)],
    ]
  }
  return [
    ['Zone', r.fqdn],
    ['DNS view', r.view_name || r.view],
    ['Type', r.primary_type],
    ['Turned on', r.disabled === true ? 'No' : r.disabled === false ? 'Yes' : null],
    ['Comment', r.comment],
    ['Tags', tagsText(r.tags)],
  ]
}

// The same list the right-click menu offers (lib/itemActions.js), less Open:
// this is the page Open goes to. `children` is a link shown after the first.
function Actions({ kind, q, id, space, children }) {
  const [copied, setCopied] = useState('')
  const actions = itemActions({ kind, q, id, space }).filter((a) => a.key !== 'open')
  if (!actions.length) return null
  return (
    <div data-item-actions className="item-actions">
      {actions.map((a, i) => (
        <Fragment key={a.key}>
          {a.href ? (
            <a
              href={a.href}
              className={i === 0
                ? 'px-3 py-1.5 rounded-control bg-accent text-on-accent text-copy font-medium no-underline'
                : 'text-copy text-link underline underline-offset-2'}
            >
              {a.label}
            </a>
          ) : (
            <button
              type="button"
              className="text-copy text-link underline underline-offset-2"
              onClick={() => copyText(a.copy).then((ok) => setCopied(ok ? 'Copied' : 'Could not copy'))}
            >
              {copied || a.label}
            </button>
          )}
          {i === 0 && children}
        </Fragment>
      ))}
      <span role="status" className="sr-only">{copied === 'Copied' ? `Copied ${q}` : copied}</span>
    </div>
  )
}

function DetailList({ rows }) {
  return (
    <dl data-item-details className="item-facts text-copy">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v ?? <span className="text-dim font-normal">{DASH}</span>}</dd>
        </div>
      ))}
    </dl>
  )
}

// How many addresses one network has left, and the picture of it. With no
// counts to draw from it says so, and shows neither a picture nor a zero.
function AddressesLeft({ name, use }) {
  if (!use.known) {
    return (
      <p data-addresses="unknown" className="item-unknown">
        <b>How many addresses are left: not known.</b> {use.why}
      </p>
    )
  }
  return (
    <div data-addresses="known">
      <p className="item-left"><strong>{use.free.toLocaleString('en-US')}</strong> {use.free === 1 ? 'address left' : 'addresses left'}</p>
      <div className="item-picture">
        <Chart type="addressUse" label={`Addresses in ${name}`} data={[{ name, value: use.used, total: use.total, state: use.state }]} />
      </div>
    </div>
  )
}

// What is known about one network. `rest` adds the facts its own page has room for.
function networkFacts(r, checked, rest) {
  const use = networkUse(r.utilization)
  return [
    ...(rest ? [['Name', r.name]] : []),
    ['Network use', use.pct === null ? null : `${use.pct}% full`],
    ['IP space', r.space ? <ItemLink key="space" kind="space" value={r.space_name || r.space} id={r.space}>{r.space_name || r.space}</ItemLink> : null],
    ...(rest ? [['Comment', r.comment], ['Tags', tagsText(r.tags)]] : []),
    ['Last checked', checked],
  ]
}

const SITE_SORTS = [
  { key: 'use', label: 'Network use', asc: 'emptiest first', desc: 'fullest first', first: 'desc' },
  { key: 'network', label: 'Network', asc: 'lowest first', desc: 'highest first' },
  { key: 'free', label: 'Free addresses', asc: 'fewest first', desc: 'most first' },
]

// `spaces`: the site's networks sit in more than one IP space, so each row says which.
function siteRow(r, spaces) {
  const use = networkUse(r.utilization)
  return {
    id: r.id,
    title: cidrOf(r) || r.id,
    note: [r.name, spaces && r.space_name].filter(Boolean).join(' · '),
    number: use.known ? `${use.free.toLocaleString('en-US')} free` : use.pct === null ? 'Not known' : `${use.pct}% full`,
    status: fullWord(use.state),
    extra: use.known ? `${use.pct}% full` : null,
    group: r.space_name,
    sort: { use: use.pct, network: cidrOf(r), free: use.free },
    raw: r,
  }
}

export default function ItemPage({ kind, q, space, view, id }) {
  const qs = new URLSearchParams()
  if (q) qs.set('q', q)
  if (space) qs.set('space', space)
  if (view) qs.set('view', view)
  if (id) qs.set('id', id)
  const url = q || id ? `/api/item/${kind}?${qs.toString()}` : null
  const api = useApi(url)
  // The last real answer, and when it came. A later read that fails keeps it
  // on screen, with its age.
  const [good, setGood] = useState({ body: null, at: null })
  if (['ok', 'empty'].includes(api.data?.availability) && api.data !== good.body) setGood({ body: api.data, at: new Date() })
  const refused = (!!api.error && !api.loading) || (!!api.data && api.data.availability !== 'ok' && api.data.availability !== 'empty')
  const body = refused && good.body ? good.body : api.data
  const failed = (!!api.error && !body) || (!!body && body.availability !== 'ok' && body.availability !== 'empty')
  const why = (api.data?.availability !== 'ok' && api.data?.reason) || String(api.error?.message || api.error || '')
  const checked = good.at ? (good.at.toDateString() === new Date().toDateString() ? `Today, ${formatTime(good.at)}` : formatWhen(good.at)) : null
  const stale = refused && good.body ? `Couldn't refresh. These numbers are from ${checked.replace('Today', 'today')}.` : null
  // Pages after the first, added by Load more. The page is remounted for
  // each item (DossierPage keys it), so these never carry over.
  const [more, setMore] = useState({ rows: [], body: null, busy: false, error: null })
  const rows = [...(Array.isArray(body?.rows) ? body.rows : []), ...more.rows]
  const paging = pageState(more.body ?? body, rows.length)
  const loadMore = () => {
    setMore((m) => ({ ...m, busy: true, error: null }))
    fetch(`${url}&offset=${rows.length}`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((next) => {
        if (next?.availability !== 'ok') throw new Error(next?.reason)
        setMore((m) => ({ rows: [...m.rows, ...(next.rows || [])], body: next, busy: false, error: null }))
      })
      .catch((e) => setMore((m) => ({ ...m, busy: false, error: e?.message || 'Infoblox did not answer. Try again in a moment.' })))
  }
  const list = { total: paging.total, more: paging.more, loadingMore: more.busy, moreError: more.error, onLoadMore: loadMore, stale, stateKey: url }
  const word = ITEM_WORDS[kind]
  const scope = space || view
  const only = kind !== 'site' && rows.length === 1 && !paging.more ? rows[0] : null
  const name = (only && rowName(kind, only)) || q || id

  let content
  if (!q && !id) content = <div className="item-card"><Empty>Nothing to show: this link names no {word.toLowerCase()}.</Empty></div>
  else if (api.loading && !body) content = <div className="item-card" role="status" aria-label={`Checking ${name}`}><Skeleton h={160} /></div>
  else if (failed) content = <div className="item-card"><FeedUnavailable label={`Couldn't read this ${word.toLowerCase()}`} reason={why} onRetry={() => api.refetch()} /></div>
  else if (body?.availability === 'empty') content = <div className="item-card"><Empty>{body.reason || `No ${word.toLowerCase()} to look up.`}</Empty></div>
  else if (kind === 'site') {
    content = (
      <div data-item-networks>
        <EvidenceList
          {...list}
          label="Networks at this site"
          rows={rows.map((r) => siteRow(r, rows.some((o) => o.space !== rows[0].space)))}
          sorts={SITE_SORTS}
          firstSort={{ key: 'use', dir: 'desc' }}
          groupLabel="All IP spaces"
          findLabel="Find a network"
          emptyText="No networks carry this site's name."
          renderDetail={({ raw: r, title }) => (
            <>
              <AddressesLeft name={title} use={networkUse(r.utilization)} />
              <DetailList rows={networkFacts(r, checked)} />
              <Actions key={r.id} kind="network" q={title} id={r.id} space={r.space}>
                <ItemLink kind="network" value={title} id={r.id} space={r.space_name || r.space} className="text-copy underline">Open network</ItemLink>
              </Actions>
            </>
          )}
        />
      </div>
    )
  } else if (rows.length === 0) {
    content = <div className="item-card"><Empty>No {word.toLowerCase()} called {q}{scope ? ` in ${scope}` : ''} was found in Infoblox.</Empty></div>
  } else if (!only) {
    content = (
      <div data-item-chooser>
        <EvidenceList
          {...list}
          label="Pick one"
          summary={`There is more than one ${word.toLowerCase()} called ${q}.`}
          findLabel={kind === 'zone' ? 'Find a DNS view' : 'Find an IP space'}
          rows={rows.map((r) => ({
            id: r.id,
            title: rowName(kind, r) || q,
            note: rowScope(kind, r) ? `in ${rowScope(kind, r)}` : null,
            find: [r.name, r.comment],
            href: itemHref({ kind, value: rowName(kind, r) || q, id: r.id, space: kind === 'network' ? r.space_name || r.space : '', view: kind === 'zone' ? r.view_name || r.view : '' }),
          }))}
        />
      </div>
    )
  } else if (kind === 'network') {
    content = (
      <div className="item-card item-panes">
        <div>
          <AddressesLeft name={name} use={networkUse(only.utilization)} />
          <Actions kind={kind} q={name} id={only.id} space={only.space} />
        </div>
        <DetailList rows={networkFacts(only, checked, true)} />
      </div>
    )
  } else {
    content = (
      <div className="item-card">
        <DetailList rows={details(kind, only)} />
        <Actions kind={kind} q={name} id={only.id} />
      </div>
    )
  }

  return (
    <div data-item-page={kind} className="w-full px-6 py-5">
      <div className="item-head">
        <h1 className="page-title">{name}</h1>
        {kind === 'site' && rows.length > 0 && <Actions kind={kind} q={q} />}
        {kind === 'network' && only && <StatusTag status={fullWord(networkUse(only.utilization).state)} />}
        <p>{word}{only && rowScope(kind, only) ? ` in ${rowScope(kind, only)}` : ''}</p>
        {stale && only && <p role="status" data-item-stale="">{stale}</p>}
      </div>
      {content}
    </div>
  )
}
