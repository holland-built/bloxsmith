import { fmtShortDay } from './chartFormat.js'

// The Build a chart tab's logic, kept out of the .jsx so `node --test` can run
// it (chartBuilder.test.js).
//
// Everything here reads `opts`, the server's /api/chart/options payload. The
// plain names and the list of allowed combinations live in Go
// (dashboard/chart_builder.go); this file never keeps its own copy, so the
// menus cannot offer a pick the server would refuse.

// Menu order, which is also the order picks depend on each other: a choice is
// offered only if some allowed combination has it alongside every pick above.
const LEVELS = ['count', 'split', 'window', 'over', 'top']
const LISTS = { count: 'counts', split: 'splits', window: 'windows', over: 'overs' }

export const DEFAULT_PICKS = { count: 'dns', split: 'device', window: '7d', over: 'none', top: 10 }

function allowedAt(opts, picks, i) {
  const level = LEVELS[i]
  const out = []
  for (const c of opts.combos) {
    if (LEVELS.slice(0, i).every((l) => String(c[l]) === String(picks[l])) && !out.includes(c[level])) {
      out.push(c[level])
    }
  }
  return out
}

/** The choices each menu can show for these picks. Top is [0] when no top N applies. */
export function choicesFor(opts, picks) {
  return Object.fromEntries(LEVELS.map((l, i) => [l, allowedAt(opts, picks, i)]))
}

/**
 * The picks with any that stopped fitting moved to the first choice that does.
 * The "Only show" filter is kept while its field still fits, else dropped.
 */
export function settlePicks(opts, picks) {
  const out = {}
  LEVELS.forEach((l, i) => {
    const allowed = allowedAt(opts, out, i)
    out[l] = allowed.find((v) => String(v) === String(picks[l])) ?? allowed[0]
  })
  if (picks.only && (picks.is === 'is' || picks.is === 'not') && filterFields(opts, out).includes(picks.only)) {
    out.only = picks.only
    out.is = picks.is
    out.value = picks.value ?? ''
  }
  Object.assign(out, chartAppearance(picks))
  if (out.show && !showOptions(out).some(o => o.kind === out.show && o.fits)) delete out.show
  return out
}

/** The fields "Only show" can filter on: the count's own splits, not the split itself. */
export function filterFields(opts, picks) {
  const out = []
  for (const c of opts.combos) {
    if (c.count === picks.count && c.split !== 'none' && c.split !== picks.split && !out.includes(c.split)) out.push(c.split)
  }
  return out
}

const FILTER_OPS = { is: 'equals', not: 'notEquals' }
const BUCKET_OPS = { is: 'contains', not: 'notContains' }

/** A value of a split's field as the menu shows it ("Blocked" for Block). */
export function valueLabel(opts, split, value, cube) {
  return String(valueName(opts, choice(opts, 'split', split).fields[0], value, cube))
}

/** True when the split counts each value on its own (several per asset). */
export function isBucketSplit(opts, split) {
  return choice(opts, 'split', split)?.buckets?.length > 0
}

/** The filter in words ("What happened is Blocked"), or null when there is none to apply. */
function filterText(opts, picks, cube) {
  if (!picks.only || !picks.value) return null
  const f = choice(opts, 'split', picks.only)
  const field = f.fields[0]
  const bucket = f.buckets?.length > 0
  if (cube) {
    const op = (bucket ? BUCKET_OPS : FILTER_OPS)[picks.is]
    return `${field} ${op} ${bucket ? `"${picks.value}"` : picks.value}`
  }
  const verb = bucket ? (picks.is === 'is' ? 'includes' : 'does not include') : picks.is === 'is' ? 'is' : 'is not'
  return `${f.name} ${verb} ${valueName(opts, field, picks.value, false)}`
}

/**
 * The picks after one menu changes, settled. Choosing no split starts over
 * time again (a line), the chart it drew before one total was allowed; one
 * total is still there to pick.
 */
export function pickOne(opts, picks, level, value) {
  const next = { ...picks, [level]: value }
  if (level === 'split' && value === 'none') delete next.over
  return settlePicks(opts, next)
}

/** One total draws a number, over time a line (stacked bars when split), record types a donut, the rest bars. */
export function chartKind(picks) {
  if (picks.over !== 'none') return picks.split === 'none' ? 'line' : 'stacked'
  if (picks.split === 'none') return 'number'
  // Few slices that make up a whole: record types, cloud vs on-premises.
  return picks.split === 'qtype' || picks.split === 'where' ? 'donut' : 'bars'
}

const SHOW_NAMES = { bar: 'Bar', sideways: 'Sideways bar', line: 'Line', area: 'Area', donut: 'Doughnut', table: 'Table' }

/** Optional appearance fields only; old charts keep their automatic look. */
export function chartAppearance({ show, colour } = {}) {
  const out = {}
  if (typeof show === 'string' && Object.hasOwn(SHOW_NAMES, show)) out.show = show
  if (Number.isInteger(colour) && colour >= 1 && colour <= 8) out.colour = colour
  return out
}

/** Unavailable choices stay visible and keyboard reachable with a reason. */
export function showOptions(picks) {
  const timed = picks.over !== 'none'
  const split = picks.split !== 'none'
  return Object.entries(SHOW_NAMES).map(([kind, name]) => {
    let reason = ''
    if ((kind === 'line' || kind === 'area') && !timed) reason = 'pick an Over time step first.'
    if (kind === 'donut') {
      if (timed) reason = 'pick No, one total in Over time first.'
      else if (!split) reason = 'pick a Split by choice first.'
    }
    if ((kind === 'bar' || kind === 'sideways') && !split && !timed) reason = 'pick a Split by or Over time step first.'
    return { kind, name, fits: !reason, reason: reason ? `${name}: ${reason}` : '' }
  })
}

/** An explicit fitting choice, otherwise exactly the existing automatic kind. */
export function displayKind(picks) {
  return showOptions(picks).find(o => o.kind === picks.show && o.fits)?.kind ?? chartKind(picks)
}

function choice(opts, level, id) {
  return opts[LISTS[level]].find((c) => c.id === id)
}

function countOf(opts, picks) {
  return choice(opts, 'count', picks.count)
}

/** A menu entry's label: the plain name, or the cube name with the switch on. */
export function choiceName(opts, level, id, cube) {
  if (level === 'top') return cube ? `limit ${id}` : `Top ${id}`
  const c = choice(opts, level, id)
  if (!cube) return c.name
  if (level === 'count') return c.measure
  if (level === 'split') return c.fields?.join(', ') || 'none'
  return c.value || 'none'
}

/** A field's label. "Cube.timestamp.day" reads as the timestamp's plain name. */
export function fieldName(opts, field, cube) {
  if (cube) return field
  if (opts.names[field]) return opts.names[field]
  const dot = field.lastIndexOf('.')
  return (dot > 0 && opts.names[field.slice(0, dot)]) || field
}

// Matched without regard to case: the tenant sends "Block", and older notes
// and Security.jsx spell it "block". A blank matches a "" key ("Not graded"),
// and a value with no name takes the field's otherValues pattern if it has one
// ("Answer code 5"), so nothing is dropped or left as a bare number.
function valueName(opts, field, value, cube) {
  if (cube) return value
  const names = opts.values?.[field] ?? {}
  const key = Object.keys(names).find((k) => k.toLowerCase() === String(value).toLowerCase())
  if (key !== undefined) return names[key]
  const other = opts.otherValues?.[field]
  return other ? other.replace('%s', String(value)) : value
}

/** One sentence saying what the chart shows, and what it only shows. */
export function sentence(opts, picks, cube) {
  const base = baseSentence(opts, picks, cube)
  const only = filterText(opts, picks, cube)
  if (!only) return base
  return cube ? `${base}, ${only}` : `${base}, only where ${only}`
}

function baseSentence(opts, picks, cube) {
  const count = countOf(opts, picks)
  const split = choice(opts, 'split', picks.split)
  const window = choice(opts, 'window', picks.window)
  const over = choice(opts, 'over', picks.over)
  if (cube) {
    const by = [...(split.fields ?? [])]
    if (over.value) by.push(`${count.time}.${over.value}`)
    const top = picks.top > 0 ? `, limit ${picks.top}` : ''
    return `${count.measure}${by.length ? ` by ${by.join(', ')}` : ''}, ${window.value || 'now'}${top}`
  }
  const when = window.name.toLowerCase()
  // The catalog gives each top N split its plural ("policies", not
  // "policys"). What happened has none: it says its values instead
  // ("blocked vs allowed"), since "Top 5 what happeneds" reads oddly.
  if (picks.top > 0 && split.plural) {
    return `Top ${picks.top} ${split.plural} by ${count.name}, ${when}`
  }
  if (split.buckets?.length) return `${count.name} by ${split.name.toLowerCase()}, ${when}`
  const named = !split.plural && split.fields?.length === 1 ? opts.values?.[split.fields[0]] : null
  let head = count.name
  if (over.value) head += ` ${over.name.toLowerCase()}`
  if (named) {
    // Blocked first, the order the stacked chart draws them in. The server's
    // map arrives in key order, which would put Allow first.
    const words = Object.entries(named)
      .sort(([a], [b]) => (b.toLowerCase() === 'block') - (a.toLowerCase() === 'block'))
      .map(([, v]) => v.toLowerCase())
    head += `, ${words.join(' vs ')}`
  }
  return `${head}, ${when}`
}

/**
 * "How this chart was made" as short labelled lines, one per pick that
 * applies: Counted, Split by, When, Over time, Showing (the top N) and Only
 * counting (a fixed filter the count carries, such as the qps metric).
 */
export function describePicks(opts, picks, cube) {
  const count = countOf(opts, picks)
  const lines = [{ label: 'Counted', text: choiceName(opts, 'count', picks.count, cube) }]
  if (picks.split !== 'none') lines.push({ label: 'Split by', text: choiceName(opts, 'split', picks.split, cube) })
  lines.push({ label: 'When', text: choiceName(opts, 'window', picks.window, cube) })
  if (picks.over !== 'none') lines.push({ label: 'Over time', text: choiceName(opts, 'over', picks.over, cube) })
  if (picks.top > 0) {
    lines.push({ label: 'Showing', text: cube ? `limit ${picks.top}, ${count.measure} desc` : `Top ${picks.top}, highest first` })
  }
  const split = choice(opts, 'split', picks.split)
  if (split.buckets?.length) {
    lines.push({
      label: 'Each bar',
      text: cube
        ? `one query per value, ${split.fields[0]} contains "<value>"`
        : `counted on its own, so an asset with two is in both bars`,
    })
  }
  const only = filterText(opts, picks, cube)
  if (only) lines.push({ label: 'Only showing', text: only })
  for (const f of count.filters ?? []) {
    const values = f.values.map((v) => valueName(opts, f.member, v, cube)).join(cube ? ', ' : ' or ')
    lines.push({
      label: 'Only counting',
      text: cube ? `${f.member} ${f.operator} ${values}` : `rows where ${fieldName(opts, f.member, false)} is ${values}`,
    })
  }
  return lines
}

const LABEL_MAX = 20

/**
 * A bar label short enough to sit under its bar: the start and end, "…"
 * between. One argument only: recharts calls a tick formatter with the index
 * second, which must not be read as a length.
 */
export function shortLabel(s) {
  return cut(s, LABEL_MAX)
}

const WIDE_MAX = 40

/** The same for a sideways bar, whose label has a whole row's width. */
export function wideLabel(s) {
  return cut(s, WIDE_MAX)
}

function cut(s, max) {
  const t = String(s)
  if (t.length <= max) return t
  const tail = Math.floor((max - 1) / 2)
  return `${t.slice(0, max - 1 - tail)}…${t.slice(-tail)}`
}

const num = (v) => Number(v) || 0

function timeLabel(s, granularity) {
  if (granularity === 'hour' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return s.slice(11, 16)
  return fmtShortDay(s)
}

/** True when a bar's name would be cut short under it, so the bars lie sideways instead. */
export function sideways(data) {
  return data.some((d) => String(d.name).length > LABEL_MAX)
}

/**
 * The rows in the shape the chart for these picks takes:
 * line [{label, value}], stacked [{day, blocked, allowed}], bars, donut and number [{name, value}].
 */
export function chartData(opts, picks, rows, cube) {
  const count = countOf(opts, picks)
  const granularity = choice(opts, 'over', picks.over).value
  const kind = chartKind(picks)
  if (kind === 'number') {
    // One row comes back; none means nothing was counted, which is 0.
    const total = rows.reduce((sum, r) => sum + num(r[count.measure]), 0)
    return [{ name: choiceName(opts, 'count', picks.count, cube), value: total }]
  }
  if (kind === 'line' || kind === 'stacked') {
    const tKey = `${count.time}.${granularity}`
    const timeOf = (r) => String(r[tKey] ?? r[count.time] ?? '')
    const sorted = [...rows].sort((a, b) => timeOf(a).localeCompare(timeOf(b)))
    if (kind === 'line') {
      return sorted.map((r) => ({ label: timeLabel(timeOf(r), granularity), value: num(r[count.measure]) }))
    }
    // StackedDayBars draws two series. Blocked is one; every other outcome
    // (allowed, and any the tenant adds) goes in the other, so no hit is lost.
    const [actionField] = choice(opts, 'split', picks.split).fields
    const byTime = new Map()
    for (const r of sorted) {
      const t = timeOf(r)
      if (!byTime.has(t)) byTime.set(t, { day: timeLabel(t, granularity), blocked: 0, allowed: 0 })
      const bucket = byTime.get(t)
      if (String(r[actionField]).toLowerCase() === 'block') bucket.blocked += num(r[count.measure])
      else bucket.allowed += num(r[count.measure])
    }
    return [...byTime.values()]
  }
  const fields = choice(opts, 'split', picks.split).fields
  const named = rows.map((r) => {
    const field = fields.find((f) => r[f] !== undefined && r[f] !== null && r[f] !== '') ?? fields[0]
    return { name: String(valueName(opts, field, r[field] ?? '', cube)), value: num(r[count.measure]), row: r, field }
  })
  // One field: rows that read the same (a blank and a missing severity are
  // both "Not graded") are one bar, not two, re-sorted so the merged total
  // keeps "highest first" true.
  if (fields.length === 1) {
    const merged = new Map()
    for (const { name, value } of named) merged.set(name, (merged.get(name) ?? 0) + value)
    return [...merged].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value)
  }
  // Two devices can share a name; the next field (the address) tells them apart.
  return named.map(({ name, value, row, field }) => {
    const rest = fields.slice(fields.indexOf(field) + 1).map((f) => row[f]).filter(Boolean)
    const twice = named.filter((n) => n.name === name).length > 1
    return { name: twice && rest.length ? `${name} (${rest.join(', ')})` : name, value }
  })
}

/**
 * The first rows as a table: {headers, rows} of strings. A bare "Cube.timestamp"
 * column is dropped when "Cube.timestamp.<slice>" is there too, because Cube
 * sends both and they hold the same value.
 */
export function sampleTable(opts, rows, cube) {
  if (!rows.length) return { headers: [], rows: [] }
  const keys = Object.keys(rows[0])
  const cols = keys.filter((k) => !keys.some((other) => other.startsWith(`${k}.`)))
  return {
    headers: cols.map((c) => fieldName(opts, c, cube)),
    rows: rows.map((r) => cols.map((c) => String(valueName(opts, c, r[c] ?? '', cube)))),
  }
}

// A spreadsheet runs a cell that starts with one of these as a formula.
const FORMULA = /^[=+\-@\t\r]/

function csvCell(v) {
  let t = String(v)
  if (FORMULA.test(t)) t = `'${t}`
  return /[",\r\n]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t
}

/** A sampleTable as CSV text, one line per row, ready to save as a file. */
export function toCsv(table) {
  return [table.headers, ...table.rows].map((r) => r.map(csvCell).join(',') + '\r\n').join('')
}

/**
 * A link that opens Build a chart on these picks, with any extra parameters
 * (saved=<id> to edit a saved chart, replace=<panelId> to replace a panel).
 */
export function chartLink(picks, extra = {}) {
  const q = pickParams(picks)
  for (const [k, v] of Object.entries(chartAppearance(picks))) q.set(k, String(v))
  for (const [k, v] of Object.entries(extra)) if (v) q.set(k, v)
  return `#chart?${q}`
}

/** The picks a #chart?… link carries, or null when it carries none. Not yet settled. */
export function picksFromParams(params) {
  if (!params?.count) return null
  const p = { count: params.count, split: params.split, window: params.window, over: params.over, top: Number(params.top) || 0 }
  if (params.only) Object.assign(p, { only: params.only, is: params.is, value: params.value ?? '' })
  Object.assign(p, chartAppearance({ show: params.show, colour: Number(params.colour) }))
  return p
}

// The picks as query parameters. The filter goes along only once it has a value.
function pickParams(picks) {
  const q = new URLSearchParams({ count: picks.count, split: picks.split, window: picks.window, over: picks.over })
  if (picks.top > 0) q.set('top', String(picks.top))
  if (picks.only && picks.value) {
    q.set('only', picks.only)
    q.set('is', picks.is)
    q.set('value', picks.value)
  }
  return q
}

/** The GET that runs these picks. */
export function chartUrl(picks) {
  return `/api/chart?${pickParams(picks)}`
}

/**
 * Each bar's raw value, by the name the chart shows, for a one-field split.
 * A name two raw values share (a blank and a missing value both read "Not
 * reported") has no single value to send, so it is left out.
 */
export function rawByName(opts, picks, rows, cube) {
  const split = choice(opts, 'split', picks.split)
  const fields = split?.fields ?? []
  if (fields.length !== 1) return new Map()
  const seen = new Map()
  for (const r of rows) {
    const raw = r[fields[0]] ?? ''
    const name = String(valueName(opts, fields[0], raw, cube))
    if (!seen.has(name)) seen.set(name, new Set())
    seen.get(name).add(String(raw))
  }
  const out = new Map()
  for (const [name, raws] of seen) if (raws.size === 1) out.set(name, [...raws][0])
  return out
}
