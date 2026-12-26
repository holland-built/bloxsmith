// The numbers behind the Value page. The panels and the printed report read
// this one model, so a number can't differ between them. It only reshapes what
// the APIs said: a number that could not be read stays a word, never a 0.
import { valueSecurity } from '../../lib/valueSecurity.js'
import { platformRows } from '../../lib/valuePlatform.js'
import { addAssetWork, countWork, savedSum } from '../../lib/valueWork.js'

export const NO_EARLIER = 'No prior 30-day period available for comparison'
// PortunusAggThreat_ch action Block: threat feeds and policy or content rules together.
export const BLOCKED_COUNTS = 'Includes known threats and lookups blocked by your policy and content rules.'

const LABELS = {
  blocked: 'DNS lookups blocked',
  zero_day: 'Brand-new malicious domains detected',
  sus_to_mal: 'Suspicious sites later confirmed malicious',
  queries: 'DNS queries answered',
  cache_hit: 'Answered from cache',
  roaming: 'Roaming devices protected',
  uptime: 'DNS server uptime',
  dhcp_assigned: 'DHCP addresses assigned',
}

// Said once at the top of a panel (missedNote), not under every figure that
// failed: nine copies of it read as nine problems (screen audit A9).
export const NOT_RESPONDING = 'Infoblox did not respond. This page retries every 5 minutes.'

const MISSING = {
  loading: ['Loading…', null],
  error: ['Not checked', null],
  empty: ['No readings', 'Infoblox has no readings for this period.'],
  unavailable: ['Not available', 'This data is not available for this account.'],
}

function stat(key, x) {
  const base = { key, label: LABELS[key], state: x.state, line: x.line ?? null, hosts: x.hosts ?? [] }
  if (x.state === 'ok') return { ...base, text: x.text, note: x.note ?? null }
  const [text, why] = MISSING[x.state] ?? MISSING.error
  // The platform API sends its own reason for an unavailable number.
  const reason = x.state === 'unavailable' && key in PLATFORM_KEYS
    ? x.text.replace(/^Not available:\s*/, '')
    : why
  return { ...base, text, note: reason }
}

/**
 * Whether a figure is drawn at all. Uptime and DHCP addresses can't be read on
 * any account today, so each is left out while it says 'unavailable'. A zero,
 * a failed read or an empty one is a result and still shows, and roaming can be
 * missing for one account only, so it always shows.
 */
export function isShown(s) {
  return !(s.state === 'unavailable' && (s.key === 'uptime' || s.key === 'dhcp_assigned'))
}

/**
 * The panel's one failure sentence, when every figure in it failed to read.
 * One failure among numbers that were read is named beside its own figure
 * (figureMissed): a panel-wide line over good numbers made them look wrong.
 */
export function missedNote(stats) {
  // Any answer counts, an empty or unavailable one too: only failures are not.
  const read = stats.some((s) => s && s.state !== 'error')
  return !read && stats.some((s) => s?.state === 'error') ? NOT_RESPONDING : null
}

/** True when figure `s` failed and the panel does not already say so for all of `stats`. */
export function figureMissed(stats, s) {
  return s?.state === 'error' && !missedNote(stats)
}

/**
 * True when every figure in the report failed, so a printed report would be
 * nothing but "Not checked". Read from the model, not the replies: Infoblox
 * failing comes back as HTTP 200 with an error status inside
 * (go/internal/dashboard/value_security.go), which the model already calls
 * failed.
 */
export function nothingToPrint(m) {
  const figures = [m.blocked, m.zero_day, m.sus_to_mal, m.queries, m.cache_hit, m.roaming, m.uptime, m.dhcp_assigned, m.work, m.daily]
  // A figure the server marks 'unavailable' is not a result either, so only a
  // real read ('ok', or 'none' for a counted zero) leaves something to print.
  return !figures.some((s) => s?.state === 'ok' || s?.state === 'none')
}

/** The figures whose read failed, by name: what a report has to say it lacks. */
export function notRead(m) {
  const figures = [m.blocked, m.zero_day, m.sus_to_mal, m.queries, m.cache_hit, m.roaming, m.uptime, m.dhcp_assigned]
  return [
    ...figures.filter((s) => s?.state === 'error').map((s) => s.label),
    ...(m.daily?.state === 'error' ? ['Lookups blocked each day'] : []),
    // With no period there is nothing to count the jobs in.
    ...(m.work?.state === 'error' || m.workCount?.noPeriod ? [m.work.label] : []),
    ...(m.workCount?.assetNote ? ['Some device changes'] : []),
  ]
}

/** The reads whose figures this report shows. The account's own read is none of them, and jobs shown as not counted are not either. */
export function figureFeeds({ security, platform, daily, runs, audit }, m) {
  const shown = (...figures) => figures.some((s) => ['ok', 'none', 'empty'].includes(s?.state))
  const jobs = shown(m.work)
  return [
    shown(m.blocked, m.zero_day, m.sus_to_mal) && security,
    shown(m.queries, m.cache_hit, m.roaming, m.uptime, m.dhcp_assigned) && platform,
    shown(m.daily) && daily,
    jobs && runs,
    jobs && Array.isArray(audit?.data?.entries) && audit,
  ].filter(Boolean)
}

/** When the oldest of these reads arrived. A reply that says its own read failed brought nothing back. */
export function readingsFrom(feeds) {
  const times = feeds.filter((f) => f.data && f.data.status !== 'error').map((f) => f.readAtRef?.current).filter(Boolean)
  return times.length ? new Date(Math.min(...times.map(Number))) : null
}

const PLATFORM_KEYS = { queries: 1, cache_hit: 1, roaming: 1, uptime: 1, dhcp_assigned: 1 }

function workStat(runs, w) {
  const base = { key: 'work', label: 'Bloxsmith jobs completed' }
  if (runs?.loading && !runs?.data) return { ...base, state: 'loading', text: 'Loading…', note: null }
  if (!w) return { ...base, state: 'error', text: 'Not checked', note: "Bloxsmith's job history could not be read." }
  if (w.noPeriod) return { ...base, state: 'unavailable', text: 'Not available', note: 'Job figures are not available for this report.' }
  const left = [
    w.older > 0 ? `Excludes ${w.older.toLocaleString('en-US')} older ${w.older === 1 ? 'job' : 'jobs'} with no account on record.` : null,
    w.other > 0 ? `Excludes ${w.other.toLocaleString('en-US')} ${w.other === 1 ? 'job' : 'jobs'} completed on another account.` : null,
  ].filter(Boolean).join(' ')
  if (w.jobs === 0) return { ...base, state: 'none', text: 'No jobs recorded', note: ['No Bloxsmith jobs are recorded for this account in this period.', w.assetNote, left].filter(Boolean).join(' ') }
  const items = [`${w.objects.toLocaleString('en-US')} ${w.objects === 1 ? 'object' : 'objects'} created`, ...w.byAssetAction.map(([label, , n]) => `${label.toLowerCase()}: ${n.toLocaleString('en-US')}`)].join('; ')
  const hours = `an estimated ${w.hours.toLocaleString('en-US')} ${w.hours === 1 ? 'hour' : 'hours'} saved (${savedSum(w.jobs)})`
  return { ...base, state: 'ok', text: w.jobs.toLocaleString('en-US'), note: [`${items}, ${hours}.`, w.assetNote, left].filter(Boolean).join(' ') }
}

const fmtDay = (d, opts) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC', ...opts })

/** "Oct 22 to Nov 20, 2026", or null when the API sent no window. */
export function rangeLabel(range) {
  if (!Array.isArray(range) || range.length !== 2) return null
  return `${fmtDay(range[0])} to ${fmtDay(range[1], { year: 'numeric' })}`
}

/** The day-by-day series with its busiest day. */
export function dailyModel(feed) {
  if (feed?.loading && !feed?.data) return { state: 'loading' }
  if (!feed?.data || feed.data.status === 'error') return { state: 'error' }
  if (feed.data.status !== 'ok' || !Array.isArray(feed.data.days)) return { state: 'empty' }
  const days = feed.data.days.map((d) => ({ day: d.day, value: d.value, label: fmtDay(d.day) }))
  const held = days.filter((d) => d.value != null)
  if (!held.length) return { state: 'empty' }
  const peak = held.reduce((a, d) => (d.value > a.value ? d : a))
  const missing = days.length - held.length
  const gapNote = missing > 0 ? `No data for ${missing} ${missing === 1 ? 'day' : 'days'}. Dashed bars are not values.` : null
  return { state: 'ok', days, peak, peakIndex: days.indexOf(peak), missing, gapNote }
}

/** The active account's own name for the report header. Never an id or the "Tenant 2" placeholder. */
export function accountName(vault) {
  const v = vault?.data
  const t = v?.tenants?.find?.((x) => x.id === v.active)
  const label = typeof t?.label === 'string' ? t.label.trim() : ''
  return label && label !== t.id && !/^Tenant \d+$/.test(label) ? label : null
}

/** One plain sentence built only from numbers that were read. */
export function answerSentence(m) {
  const parts = []
  if (m.blocked.state === 'ok') parts.push(`blocked ${m.blocked.text} DNS lookups`)
  if (m.zero_day.state === 'ok') parts.push(`detected ${m.zero_day.text} brand-new malicious ${m.zero_day.text === '1' ? 'domain' : 'domains'}`)
  if (m.queries.state === 'ok') parts.push(`answered ${m.queries.text} DNS queries`)
  if (!parts.length) return 'Infoblox data could not be read for this period.'
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]
  return `Infoblox ${list}.`
}

export function buildModel({ security, platform, runs, daily, vault, audit }) {
  const sec = Object.fromEntries(valueSecurity(security).map((x) => [x.key, x]))
  const plat = Object.fromEntries(platformRows(platform).map((x) => [x.key, x]))
  const range = security?.data?.metrics?.blocked?.window_range
  const completed = countWork(runs?.data, range)
  const counted = addAssetWork(completed, audit === undefined ? undefined : audit?.data ?? null, runs?.data?.tenant, range)
  const m = {
    blocked: stat('blocked', sec.blocked),
    zero_day: stat('zero_day', sec.zero_day),
    sus_to_mal: stat('sus_to_mal', sec.sus_to_mal),
    queries: stat('queries', plat.queries),
    cache_hit: stat('cache_hit', plat.cache_hit),
    roaming: stat('roaming', plat.roaming),
    uptime: stat('uptime', plat.uptime),
    dhcp_assigned: stat('dhcp_assigned', plat.dhcp_assigned),
    work: workStat(runs, counted),
    workCount: counted,
    daily: dailyModel(daily),
    range: rangeLabel(range),
    account: accountName(vault),
  }
  // The blocked note already holds its trend or coverage; with neither, say so.
  if (m.blocked.state === 'ok' && !m.blocked.note) m.blocked.note = NO_EARLIER
  return m
}
