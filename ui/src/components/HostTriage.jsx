import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Card, FeedUnavailable, FOCUS_RING, plainReason, Skeleton, useGridLayout } from './ui.jsx'
import Button from './ax/Button.jsx'
import EvidenceList, { StatusTag } from './EvidenceList.jsx'
import { DetailList } from './ItemPage.jsx'
import ItemLink from './ItemLink.jsx'
import Tip from './Tip.jsx'
import HostConfigViewer from './HostConfigViewer.jsx'
import { isNoPermission, NO_PERMISSION } from '../lib/api.js'
import { hostTone, hostWhy, hostWord, mergeHostTriage, troubleshootHost } from '../lib/hostTriage.js'
import { COULD_NOT_READ } from '../lib/plainWords.js'
import { readTime } from '../lib/staleRead.js'
import { mergeVia } from '../lib/via.js'
import './HostTriage.css'

// The first panel on Servers and services: every host, the ones with trouble
// first and why, beside the details of the one that is open. It sends nothing:
// the page gives it the reads it already makes, and Settings reads one host's
// settings when pressed. Nothing here changes a host.

const WAITING = 'Waiting to be set up'
const FILTERS = [
  ['All', () => true],
  ['Needs a look', (h) => h.reasons.length > 0],
  ['Not online', (h) => h.reasons.includes('Not online')],
  ['Service not running', (h) => h.reasons.some((r) => r.startsWith('A service on it is not running:'))],
  ['Review', (h) => h.reasons.includes('Degraded')],
  ['Busy', (h) => h.reasons.some((r) => /^(CPU|Memory) /.test(r))],
  ['Not reported', (h) => h.reasons.some((r) => r.includes('not reported'))],
  [WAITING, (h) => h.reasons.includes(WAITING)],
]
const named = (why) => (FILTERS.some(([label]) => label === why) ? why : null)

const number = (n) => n.toLocaleString('en-US')
const blank = (v) => (v && v !== '-' ? v : null)
const isLoading = (feed) => feed?.loading && !feed.data
const isToday = (at) => at.toDateString() === new Date().toDateString()
const whenRead = (at) => `${isToday(at) ? 'today, ' : ''}${readTime(at)}`
const capital = (s) => s[0].toUpperCase() + s.slice(1)

const triageOk = (d) => ['ok', 'partial'].includes(d?.status) && Array.isArray(d.rows)
const servicesOk = (d) => Array.isArray(d) && d.length > 0 && d.every((b) => ['ok', 'partial'].includes(b.availability))
const metricsOk = (d) => d?.availability === 'ok' && Array.isArray(d.metrics)

// One read, holding on to its last good answer: a refresh that fails must not
// empty the list someone is reading, or take away the reason a host is in it.
// `stale` then says those readings are from before. useApi holds on through a
// request that failed; this does it for an answer that says its own read failed.
// A feed emptied without a failure is another Infoblox account's: nothing is kept.
function useLastGood(feed, good) {
  const [kept, setKept] = useState(null)
  const data = feed?.data ?? null
  const failed = !!feed?.error || (data !== null && !good(data))
  const at = feed?.readAtRef?.current ?? null
  if (!failed && data !== null && (kept?.data !== data || kept.at?.getTime() !== at?.getTime())) setKept({ data, at })
  if (!failed && data === null && kept) setKept(null)
  const held = failed ? kept : null
  return { data: failed ? held?.data ?? null : data, at: held ? held.at : at, stale: !!held, lost: failed && !held, error: null }
}

const addressParams = () => Object.fromEntries(new URLSearchParams(window.location.hash.split('?')[1] ?? ''))
const infraHash = (params) => `#infra?${new URLSearchParams(Object.entries(params).filter(([, v]) => v))}`.replace(/\?$/, '')
// Takes the open host out of the address and out of this step in the history,
// for a list that starts again at its top.
function forgetHost() {
  if (!/^#infra(\?|$)/.test(window.location.hash)) return
  window.history.replaceState({ ...window.history.state, evidence: null, evidenceOpen: false, evidenceRow: null }, '', infraHash({ ...addressParams(), host: '' }))
}
// An address about something further down the page. The open host stays out of
// it, or coming back to it would pull the page to two places.
const elsewhere = (hp) => !!(hp.status || hp.service || hp.focus)

const SERVER = (
  <svg className="ht-lead" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 4h18v7H3zM3 13h18v7H3zM7 7.5h.01M7 16.5h.01M11 7.5h6M11 16.5h6" />
  </svg>
)

function hostRow(h, repeated) {
  const why = hostWhy(h)
  return {
    id: h.id || h.name || h.ip,
    title: h.name || h.ip || 'No name',
    note: [blank(h.location), blank(h.ip)].filter(Boolean).join(' · ') || (repeated ? h.id : null),
    where: why,
    status: { word: hostWord(h.status), tone: hostTone(h) },
    extra: <StatusTag status={{ word: hostWord(h.status), tone: hostTone(h) }} />,
    lead: SERVER,
    find: [h.location, h.version, ...h.reasons],
    raw: h,
  }
}

function HostDetail({ host, feeds, siteNote, checked, loadOpen, setLoadOpen, onSettings }) {
  const model = troubleshootHost(host, feeds)
  const dnsLoading = isLoading(feeds.dns)
  const reading = ({ text }, loading) => (loading ? 'Checking…' : text === 'not checked' ? <span className="text-muted font-normal">Not checked</span> : text)
  return (
    <div className="ht-detail">
      {siteNote && <p className="ht-note" role="note">{siteNote}</p>}
      <DetailList rows={[
        ['Location', blank(model.about.location) ?? <span className="text-muted font-normal">Not reported</span>],
        ['IP address', blank(host.ip) && <ItemLink kind="address" value={host.ip} />],
        ['NAT IP', blank(model.about.nat_ip)],
        ['Version', blank(model.about.version)],
        ['Last checked', checked],
      ]} />
      <section aria-label="Services on this host">
        <h3>Services on this host</h3>
        {model.services.state === 'error' ? <p className="text-muted">Not checked. Could not read services for this host.</p> : (
          <>
            {model.services.rows.length > 0 && (
              <ul className="ht-services">{model.services.rows.map((s, i) => (
                <li key={`${s.name}-${i}`}><span>{s.name}</span><StatusTag status={s.state === 'unknown' ? { word: 'Status not reported', tone: 'neutral' } : { word: 'Not running', tone: 'crit' }} /></li>
              ))}</ul>
            )}
            <p className="text-muted">{model.services.text}</p>
          </>
        )}
      </section>
      <details className="ht-fold" open={loadOpen} onToggle={(e) => setLoadOpen(e.currentTarget.open)}>
        <summary>Load and settings</summary>
        <section aria-label="Load">
          {model.load.state === 'error' && !dnsLoading ? <p className="text-muted">Not checked. Could not read load for this host: no recent report.</p> : <DetailList rows={[
            ['CPU', reading(model.load.cpu)],
            ['Memory', reading(model.load.memory)],
            ['DNS answer time', reading(model.load.answer_time, dnsLoading)],
            ['DNS timeouts', reading(model.load.timeouts, dnsLoading)],
          ]} />}
        </section>
        <section aria-label="Settings" className="ht-settings">
          {model.settings
            ? <><Button onClick={() => onSettings(model.settings.host)} label="View settings for this host" /><p className="text-muted">DNS and DHCP settings, passwords hidden.</p></>
            : <p className="text-muted">Not checked. This host has no settings ID.</p>}
        </section>
      </details>
      <p className="ht-reads text-muted">This only reads. Nothing here changes the host.</p>
    </div>
  )
}

// A read that failed and left nothing to hold on to: what is missing, why, and
// a way to ask only that read again, unless the key is not allowed to.
function Lost({ what, feed, reason }) {
  const refused = isNoPermission(feed.error) || isNoPermission(reason)
  return (
    <p className="ht-lost" role="status">
      <span><b>{what}.</b>{` ${refused ? NO_PERMISSION : plainReason(feed.error || reason || COULD_NOT_READ)} A problem there would not show here.`}</span>
      {!refused && <Button onClick={feed.refetch} label="Try again" />}
    </p>
  )
}

export default function HostTriage({ panelId, triage, services, metrics, dns, hp = {}, advanced = true }) {
  const t = useLastGood(triage, triageOk)
  const s = useLastGood(services, servicesOk)
  const m = useLastGood(metrics, metricsOk)
  const feeds = { triage: t, services: s, metrics: m, dns }
  const model = mergeHostTriage(feeds)
  const waiting = !t.data && isLoading(triage) || isLoading(services) || isLoading(metrics)

  const [why, setWhy] = useState(() => named(hp.why) ?? 'All')
  // Counts the addresses that named a host or a reason, so the same link
  // pressed again opens its host again.
  const [came, setCame] = useState({ hp, n: 0 })
  if (came.hp !== hp) {
    const names = !elsewhere(hp) && (hp.host || named(hp.why))
    setCame({ hp, n: came.n + (names ? 1 : 0) })
    if (names) setWhy(named(hp.why) ?? 'All')
  }
  const [loadOpen, setLoadOpen] = useState(false)
  const [settings, setSettings] = useState(null)

  const pressed = useRef(false)
  const filterRef = useRef(null)
  const pickWhy = (label) => { if (label === why) return; forgetHost(); pressed.current = true; setWhy(label) }
  // The list starts again for a new reason; the button that was pressed keeps the focus.
  useEffect(() => {
    if (!pressed.current) return
    pressed.current = false
    filterRef.current?.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true })
  }, [why])
  useEffect(() => {
    window.addEventListener('bx:tenant-changed', forgetHost)
    return () => window.removeEventListener('bx:tenant-changed', forgetHost)
  }, [])

  const attention = model.rows.filter((h) => h.reasons.length)
  const total = model.total ?? model.rows.length
  const partial = model.truncated || model.total == null
  const filters = FILTERS.filter(([label]) => label !== WAITING || why === WAITING || model.rows.some((h) => h.reasons.includes(WAITING)))
  const match = FILTERS.find(([label]) => label === why)[1]
  const seen = new Set()
  const repeated = new Set(model.rows.filter((h) => seen.size === seen.add(h.name).size).map((h) => h.name))
  const rows = model.rows.filter(match).map((h) => hostRow(h, repeated.has(h.name)))

  // Also while a filter matches nothing, so a refresh that empties it leaves the open host's side to say so.
  const listed = !waiting && model.rows.length > 0
  const place = `${why}|${came.n}|${listed}`
  const start = useMemo(() => {
    const { host, find = '' } = addressParams()
    const found = host && model.rows.find((h) => [h.id, h.name, h.ip].includes(host))
    return { find, group: '', sort: null, pickedId: found ? found.id || found.name || found.ip : host || null }
    // What the address says when the list is first drawn, not each time it changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place])
  const address = useCallback(({ find, pickedId }) => infraHash({ ...hp, why: why === 'All' ? '' : why, find, host: elsewhere(hp) ? '' : pickedId }), [hp, why])

  // A link to one host shows it also when a saved layout took this panel off the
  // page. The hidden Card stays beside it, for the bring-it-back list.
  const offPage = !!useGridLayout()?.hidden?.includes(panelId) && !!hp.host && !elsewhere(hp)

  const stale = [t.stale && ['The hosts', t.at], s.stale && ['The services', s.at], m.stale && ['CPU and memory', m.at]].filter((x) => x && x[1])
  const sure = !partial && !model.notices.length && !model.unmatched.length && !stale.length
  const calm = attention.length > 0 ? null : sure ? 'No hosts need attention.' : 'None found in the readings checked.'
  const summary = waiting || !t.data ? null : (
    <>
      <span className="net-line" data-host-summary="">
        {calm ? <><b className="ht-calm">{calm}</b> {sure ? (model.rows.length ? 'No problems found in the readings available.' : 'Infoblox listed no hosts.') : model.unmatched.length && !partial && !model.notices.length && !stale.length ? 'A service that is not running has no host, so this is not a clean bill of health.' : 'Some readings were not checked, so this is not a clean bill of health.'}</>
          : <><b className="ht-calm">{number(attention.length)} of {number(partial ? model.rows.length : total)} {partial ? 'checked ' : ''}hosts {attention.length === 1 ? 'needs' : 'need'} a look</b>{' '}
            <Tip as="button" type="button" data-tip-card="" aria-label="How hosts are ranked" className={`ht-tip-button ${FOCUS_RING}`} tip={<><b>How the list is ordered</b><br />Not online or waiting to be set up first, then a service not running, then Review, then busy, then not reported. Ties go by host name.<br /><br /><b>Busy</b> means CPU at or above {model.thresholds.cpu}% or memory at or above {model.thresholds.memory}%.</>}>i</Tip></>}
      </span>
      {model.truncated && <span className="net-line">Showing the first {number(model.rows.length)} of {model.total == null ? 'an unknown number of' : number(model.total)} hosts; others not checked.</span>}
      {!s.lost && model.notices.includes('Only part of the service list was checked') && <span className="net-line">Only part of the service list was checked.</span>}
      {(why !== 'All' || (advanced && attention.length > 0)) && (
        <span ref={filterRef} className="ht-filters" role="group" aria-label="Filter hosts by reason">
          {filters.map(([label, matches]) => (
            <button key={label} type="button" className={`ht-button ${FOCUS_RING}`} aria-pressed={why === label} onClick={() => pickWhy(label)}>
              {label}<span className="text-muted"> {number(model.rows.filter(matches).length)}</span>
            </button>
          ))}
        </span>
      )}
    </>
  )
  const notices = (
    <>
      {stale.length > 0 && <p className="ht-lost" role="status" data-ev-stale="">Couldn&apos;t refresh. {stale.map(([what, at]) => `${what} are from ${whenRead(at)}.`).join(' ')}</p>}
      {!waiting && t.data && s.lost && <Lost what="Services not checked" feed={services} reason={services?.data?.[0]?.reason} />}
      {!waiting && t.data && m.lost && <Lost what="Load not checked" feed={metrics} reason={metrics?.data?.reason} />}
      {!waiting && model.unmatched.map((line) => <p key={line} className="ht-lost" role="status"><b>{line}</b></p>)}
      {!waiting && model.location_notes.map((note) => <p key={note} className="ht-note ht-over" role="note">{note}</p>)}
    </>
  )

  const title = 'Hosts to look at first'
  const body = (
    <>
      {!listed ? (
        <div className="ev" data-solo="" data-host-triage="">
          <section className="ev-list">
            <div className="ev-head"><div className="ev-title"><h2>{title}</h2></div>{summary && <div className="ev-summary">{summary}</div>}</div>
            {notices}
            <div className="ev-pad">
              {waiting ? <div role="status"><p className="font-semibold">Checking hosts...</p>{[1, 2, 3, 4, 5].map((n) => <div className="ht-skeleton" key={n}><Skeleton h={36} /></div>)}</div>
                : !t.data ? <div role="alert"><FeedUnavailable label={`Couldn't load ${title}`} reason={triage.error || triage.data?.reason || "Couldn't read hosts from Infoblox."} onRetry={triage.refetch} /></div>
                  : null}
            </div>
          </section>
        </div>
      ) : (
        <EvidenceList
          key={place}
          stateKey={`infra-hosts:${why}`}
          label={title}
          summary={summary}
          notices={notices}
          rows={rows}
          emptyText="No hosts match this filter."
          total={why === 'All' && model.total > model.rows.length ? model.total : null}
          more={why !== 'All' && partial}
          start={start}
          address={address}
          alwaysFind
          findLabel="Find a host or IP"
          hold
          goneText="No longer in this list. Pick another host."
          renderDetail={(row) => (
            <HostDetail key={row.id} host={row.raw} feeds={feeds} siteNote={model.site_notes[row.raw.location]}
              checked={t.at ? capital(whenRead(t.at)) : null} loadOpen={loadOpen} setLoadOpen={setLoadOpen} onSettings={setSettings} />
          )}
        />
      )}
    </>
  )
  return (
    <>
      {offPage && <section aria-label={title} data-host-landing="" className="net-list host-triage ht-landing col-span-full bg-card border border-card-border rounded-surface p-[var(--sp-card-pad)]">{body}</section>}
      {/* No title of its own: the list's name is the heading, and panelName is what Arrange panels calls it. */}
      <Card panelId={panelId} span={6} panelName="Hosts to look at first" className="net-list host-triage" via={mergeVia([triage.via, services.via, metrics.via])}>{body}</Card>
      {settings && <HostConfigViewer host={settings} onClose={() => setSettings(null)} />}
    </>
  )
}
