import { lazy, Suspense, createContext, isValidElement, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, Children } from 'react'
import { NavIcon } from './JobNav.jsx'
import { createPortal } from 'react-dom'
import { useFontsLoaded } from '../lib/fonts.js'
import { isNoPermission, noPermissionText, retryFailedFeeds, useFeedRecovery, useViaScope, ViaScope } from '../lib/api.js'
import ViaLine from './ViaLine.jsx'
import { tokenFetch } from '../lib/authFetch.js'
import { useChangeRef } from '../lib/writeTarget.js'
import ChangeRefField from './ChangeRefField.jsx'
import { mergeVia, NOT_INFOBLOX, WRITE_BEFORE, WRITE_WHY, writeAfter, writeBefore } from '../lib/via.js'
import { useThemeColors } from '../lib/theme.jsx'
import { fmtShortDay, fmtValue } from '../lib/chartFormat.js'
import { chartLink } from '../lib/chartLink.js'
import { useGroups } from '../lib/groups.js'
import { shouldHidePanel, showAnyway } from '../lib/services.js'
import { declaredSpan, fillRows } from '../lib/gridFit.js'
import { utilBand } from '../lib/utilBands.js'
import { SEV_WORD } from '../lib/severity.js'
import { loadFailureLabel, LOAD_NEXT_STEP } from '../lib/loadFailure.js'
import Button from './ax/Button.jsx'
import LoadBoundary from './LoadBoundary.jsx'
export { default as Skeleton } from './ax/Skeleton.jsx'

// Every About's words (lib/panelHelp.js) and where each panel's numbers come
// from (dashboard/panel_sources.go). Loaded the first time any About opens, not
// with the page: all 90 entries in the entry chunk put #automate over
// tests/bundle-budget.spec.ts's budget.
let panelAbout = null
let panelAboutLoad = null
let panelAboutFailed = false
const ABOUT_FAILED = { help: { what: 'This help did not load. Reload the page to try again.' } }
function usePanelAbout(panelId, helpKey, open) {
  // A count, not a flag: a retry that succeeds must render again.
  const [, setLoads] = useState(0)
  useEffect(() => {
    if (!open || panelAbout) return
    panelAboutFailed = false
    panelAboutLoad ??= Promise.all([import('../lib/panelHelp.js'), import('../lib/panelSources.json')]).then(([h, s]) => {
      panelAbout = { help: h.PANEL_HELP, builtLine: h.builtLine, sources: new Map(s.default.map((p) => [p.id, p])) }
    }, () => { panelAboutLoad = null; panelAboutFailed = true })
    let live = true
    panelAboutLoad.then(() => live && setLoads((n) => n + 1))
    return () => { live = false }
  }, [open])
  if (!open) return {}
  if (!panelAbout) return panelAboutFailed ? ABOUT_FAILED : {}
  const help = panelAbout.help[helpKey ?? panelId]
  if (!help) reportMissingHelp(panelId)
  const source = panelAbout.sources.get(panelId) ?? null
  return { help, source, built: panelAbout.builtLine(source) }
}

// Static COLORS as CSS var() strings: fine for inline HTML styles (auto-flip with
// theme), NOT for Recharts SVG props/gradients — chart code uses useChartTheme()
// which resolves real hex per theme.
export const COLORS = {
  series1: 'var(--color-series-1)',
  series2: 'var(--color-series-2)',
  series3: 'var(--color-series-3)',
  series4: 'var(--color-series-4)',
  series5: 'var(--color-series-5)',
  series6: 'var(--color-series-6)',
  series7: 'var(--color-series-7)',
  series8: 'var(--color-series-8)',
  // accent is the thin mark (a picked edge, a drop line); accentFill is the button.
  accent: 'var(--color-accent-mark)', accentFill: 'var(--color-accent)', link: 'var(--color-link)', series: 'var(--color-series)', purple: 'var(--color-purple)', warn: 'var(--color-warn)',
  crit: 'var(--color-crit)', ok: 'var(--color-ok)', other: 'var(--color-chart-other)', otherText: 'var(--color-other-text)',
  // Foregrounds for the three FILLED buttons. These are not decoration: white
  // measured 3.79:1 on dark crit, 1.74:1 on dark ok and 3.30:1 on light ok, all
  // below WCAG AA's 4.5:1, and all three were shipping as `color: '#fff'`.
  // index.css carries the full table and the reasoning.
  onCrit: 'var(--color-on-crit)',
}

// THE ONE FOCUS RING, AND WHY IT IS A RING RATHER THAN AN OUTLINE.
//
// This class string was copy-pasted into 17 filter inputs and selects across
// eleven tabs, and every copy carried `outline-none` with nothing put back.
// Measured before this change: `grep -rn outline-none ui/src --include=*.jsx`
// returned 28 lines, 25 with no focus replacement on the same line, 17 of them
// form controls. Tabbing to the Assets search box, the Audit date filters or
// either Network select produced no visible change anywhere on the page.
//
// `ring-2 ring-inset` and not `outline`: a ring is a box-shadow, so it occupies
// no layout box. DataTable measures its column widths with a canvas and adds a
// hard-coded CELL_PAD (DataTable.jsx), and Card publishes its own width from
// getComputedStyle (publish() below). An outline would be geometry-neutral too,
// but ring-inset also paints INSIDE the border box, so a control sitting flush
// against a card edge cannot bleed its focus state over the neighbour.
//
// FIELD_CLS carries no width. Callers append their own (`w-[220px]`, `w-full`),
// which is how the 17 sites already differed from one another.
export const FOCUS_RING = 'focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset'
// A box marked aria-invalid gets a red outline, so the mark a screen reader
// hears and the one a person sees are the same mark. A disabled box has dimmer
// words, the quiet fill and a "not allowed" pointer, but no fade: fading it
// took its outline below the 3:1 that tests/contrast.spec.ts holds every field
// to. The fill is what tells it apart in light theme, where dim words are close
// to body text (GUI audit round 2, R2-E12).
export const FIELD_CLS = `px-2.5 py-1.5 rounded-control border border-field-border bg-field text-field-txt text-copy outline-none focus-visible:border-accent aria-[invalid=true]:border-crit disabled:text-dim disabled:bg-fill-quiet disabled:cursor-not-allowed ${FOCUS_RING}`

// The line under a box that says what is wrong with it. The box points at it
// with aria-describedby={id} and aria-invalid, so the reason is read out when
// the cursor lands in the box. One place, so every form says it the same way.
export { default as FieldError } from './ax/FieldError.jsx'

export function useChartTheme() {
  const colors = useThemeColors()
  return {
    COLORS: {
      accent: colors.accent,
      series: colors.series,
      series1: colors.series1,
      series2: colors.series2,
      series3: colors.series3,
      series4: colors.series4,
      series5: colors.series5,
      series6: colors.series6,
      series7: colors.series7,
      series8: colors.series8,
      purple: colors.purple,
      warn: 'var(--color-warn)',
      crit: 'var(--color-crit)',
      ok: 'var(--color-ok)',
      other: 'var(--color-chart-other)',
      sevHigh: 'var(--color-sev-high)',
    },
  }
}

// ---------- ChartTip ----------
//
// The one thing every chart on this dashboard says when you point at it.
//
// What stood here before was `TT`, a style bag on useChartTheme: it made
// recharts' default tooltip match the theme and left the WORDS to recharts. What
// recharts writes by default is the series' `dataKey` and the raw number behind
// it, which is how eleven charts came to greet a network operator with
// `value : 346.1144444444444` and `requests : 312011` under
// `2026-08-01T00:00:00.000`. Every one of those is accurate about the code and
// useless about the network.
//
// TT is deleted rather than deprecated, and that is the point: while it existed,
// "every chart shares one tooltip" was a convention any new chart could opt out
// of by spreading {...TT}. With it gone, a `<Tooltip>` either uses this component
// or writes raw dataKeys that tests/chart-tooltips.spec.ts fails on.
//
// So the copy decision moves here, once, instead of being made eleven times:
//
//   name    a plain-English label for a SINGLE series, written as the unit it is
//           measured in — "queries per second", "events", "subnets". Reads as
//           "346.1 queries per second", the way a person says it out loud.
//   names   a { dataKey: label } map for a chart with more than one series,
//           where each label is a CATEGORY rather than a unit — "Blocked",
//           "Allowed". Reads as "Blocked  438,914", label first, because that is
//           how a person says a category. Each row carries the series' own
//           colour so the tooltip and the bars agree without a legend.
//
// valueFormat / labelFormat are the escape hatches for the two charts that
// genuinely need their own sentence (Top Consumers already says
// "204 used (80%)", which is better than anything a generic rule would write).
// The defaults are the honest ones: at most one decimal, and dates spelled the
// way people spell them.
//
// Passed to recharts as `content`, so it replaces the default renderer rather
// than decorating it: <Tooltip content={<ChartTip name="queries per second" />} />.
// It draws inside recharts' own tooltip wrapper, which lives in the chart body —
// it adds nothing to a Card header, so none of the header-measurement machinery
// further down this file can see it.
export function ChartTip({
  active, payload, label,
  name, names, valueFormat = fmtValue, labelFormat = fmtShortDay,
}) {
  const colors = useThemeColors()
  if (!active || !payload || payload.length === 0) return null

  // A series that is currently hidden, or one whose value never arrived, has
  // nothing to say — printing "—" for it would invent a row the chart isn't drawing.
  const rows = payload.filter((p) => p && p.value !== null && p.value !== undefined && p.hide !== true)
  if (rows.length === 0) return null

  const head = labelFormat(label, payload)

  return (
    <div
      style={{
        background: 'var(--color-chart-tooltip)',
        border: '1px solid var(--color-chart-tooltip-border)',
        boxShadow: 'var(--shadow-chart-tooltip)',
        // var() strings, not values read out through getComputedStyle: these
        // are CSS declarations on a real element, so the browser resolves them
        // at paint. Reading the tokens in JS would mean reading them before the
        // stylesheet has applied on a cold load and baking in an empty string.
        borderRadius: 'var(--radius-surface)',
        fontSize: 'var(--text-note)',
        padding: '6px 9px',
        lineHeight: 1.45,
        // The tooltip follows the cursor across the plot area; letting it take
        // the pointer would steal clicks from the bars and slices underneath,
        // several of which are the drill-down into the tab below.
        pointerEvents: 'none',
      }}
    >
      {head ? <div style={{ color: 'var(--color-chart-tooltip-muted)', marginBottom: 2 }}>{head}</div> : null}
      {rows.map((p, i) => {
        const seriesLabel = names ? (names[p.dataKey] ?? names[p.name] ?? null) : null
        const value = valueFormat(p.value, p)
        return (
          <div key={`${p.dataKey ?? p.name ?? i}`} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {seriesLabel ? (
              <>
                <i
                  aria-hidden="true"
                  style={{
                    width: 10, height: 10, borderRadius: 'var(--radius-mark)', display: 'inline-block', flex: 'none',
                    background: p.color || p.fill || p.stroke || colors.muted,
                  }}
                />
                <span style={{ color: 'var(--color-chart-tooltip-muted)' }}>{seriesLabel}</span>
                <span style={{ color: 'var(--color-chart-tooltip-text)', fontWeight: 600, marginLeft: 'auto', paddingLeft: 10 }}>{value}</span>
              </>
            ) : (
              <span style={{ color: 'var(--color-chart-tooltip-text)' }}>{name ? `${value} ${name}` : value}</span>
            )}
          </div>
        )
      })}
    </div>
  )
}

// ---------- shared bits ----------
//
// CONTENT-DRIVEN PANEL WIDTH.
//
// Every Card used to declare its grid width by hand (`span={3}`), and that
// number had nothing to do with how much width the panel's content needed.
// Measured across all eight table tabs at 1024/1280/1600/1920 before this
// change, that produced both failure modes at once, on the same screen:
//
//   Overview "Top Subnets by Utilization"  span 6, needs 389px  -> 1445px dead
//   Daily    "DNS Zone Issues"             span 6, needs 392px  -> 1442px dead
//   Infra    "Host Inventory"              span 6, needs 583px  -> 1251px dead
//   Incidents "SOC Queue"                  span 2, needs 708px  -> 365px given
//   Infra    "On-Prem Hosts"               span 2, needs 678px  -> 365px given
//
// It also made the layout non-monotonic: `span={4}` maps to 4-of-4 tracks below
// xl and 4-of-6 above it, so widening the window from 1024 to 1280 made the
// Audit Log panel NARROWER (976px -> 817px) and started clipping it.
//
// So the fix is here, not in DataTable — that component measures its columns
// correctly and is only ever told the wrong width to fit them into.
//
// HOW IT WORKS. A panel whose body can measure itself (DataTable) reports the
// pixel width its columns actually need. Card adds its own padding/border plus
// what its header needs, and registers that with the enclosing CardGrid, which
// starts it from the fewest whole tracks that cover it.
//
// Panels that never report (charts, KPI stacks, forms) start from their
// declared span and are never made narrower than it.
//
// Since 2026-10-04 either kind can then be handed the tracks its row has left
// over, so that every row ends flush. applyLayout, below, has why.
//
// NO FEEDBACK LOOP. The reported number is the content's NATURAL width, which
// does not depend on how much width the panel was given — so widening a panel
// cannot change what it asks for. Track width comes from the grid, which is
// sized by the viewport, not by its children.
//
// The declared `span` stays as the pre-measurement fallback: before the first
// measurement lands, the layout is exactly what it was before this change.

const GridFitContext = createContext(null)
export const useGridLayout = () => useContext(GridFitContext)

// applyLayout writes an explicit grid-column span onto each direct child of the
// grid. It runs against the DOM rather than React children on purpose: a couple
// of callers wrap their <Card> in a plain <div> that carries the span class, so
// the grid ITEM is not always the Card element (Network.jsx's DHCP Leases card
// is the live example). Walking the grid's own children is the only way to
// address the real grid items in every case.
//
// THE TRACK COUNT COMES FROM THE SAME BREAKPOINT THE CSS USES, never from
// getComputedStyle().gridTemplateColumns, and this is the third and last
// attempt at the class of bug documented at headNeed below: a DOM width that is
// itself a function of the width being decided.
//
// WHAT THE SERIALISATION ACTUALLY SAYS. gridTemplateColumns lists the IMPLICIT
// columns alongside the declared ones, and an implicit column is exactly what a
// card carrying an inline `span 6` written for the xl grid creates once the
// window narrows to two tracks. Measured on this tree at b41767a by loading at
// 1920 and narrowing to 390:
//
//   #security   "0px 0px 110.3px 110.3px 73.4px"   5 "tracks", widest span 5
//   #network    "0px 0px 153px 153px"              4 "tracks", widest span 4
//   #incidents  "23.6px 23.6px 129.4px 129.4px"    4 "tracks", widest span 4
//
// The declared minmax(0,1fr) tracks are crushed toward 0 to pay for implicit
// columns that take real width. So BOTH inputs the old code read were poisoned
// at once: tracks.length rose AND tracks[0] fell, which made the "how many
// track-plus-gap units fit across clientWidth" defence — written against an
// implicit column assumed to be 0px — compute a larger count, not a smaller
// one. The clamp stopped clamping, the span 6 survived at 390px, and that is
// what kept the implicit columns alive. Self-sustaining, and it never
// recovered: re-measured a second later it was byte-identical.
//
// The 41px card people report is the VICTIM, not the offender. It never
// measures itself, so publish() bails and applyLayout skips it — it is simply
// what is left of one 1fr track once its neighbours have eaten the grid.
//
// WHY THIS TERMINATES. `--grid-tracks` is declared on [data-card-grid] in
// index.css with media queries at the same thresholds as the element's own
// Tailwind classes. Every input below is strictly upstream of the output:
//
//   - a custom property inherits DOWN, so no child can change it;
//   - the media queries key off the viewport, which no element affects;
//   - clientWidth is a block-level div's padding box, set by its ancestor and
//     never widened by an overflowing child.
//
// One pass, no cycle, nothing to converge to or diverge from. That is what
// makes this different from attempts 1 and 2, both of which closed a loop.
//
// The arithmetic is the grid's own: N tracks share whatever is left of
// clientWidth after the N-1 gaps between them, which is the definition of
// repeat(N, minmax(0,1fr)). No parse, so nothing a card does can be read back
// as geometry.
//
// A grid whose custom property has not resolved — no stylesheet, a detached
// node or bare test element — cannot be measured yet.
function readGeometry(grid) {
  const gs = getComputedStyle(grid)
  const trackCount = parseInt(gs.getPropertyValue('--grid-tracks'), 10)
  if (!Number.isInteger(trackCount) || trackCount < 1) return null
  const gap = parseFloat(gs.columnGap) || 0
  const track = (grid.clientWidth - (trackCount - 1) * gap) / trackCount
  if (!(track > 0)) return null
  return { track, gap, trackCount }
}

// THE LAST WIDTH A TABLE MEASURED, KEPT FOR WHEN IT CANNOT MEASURE. A table
// sizes its own panel from its columns, but a read that failed or is still
// loading has no table, and the panel fell back to its declared span. Where the
// table needs more than that span, every panel after it moved when a read
// failed (GUI audit w5b; CI on Linux, where text is a little wider, #524). The
// need is pixels, not tracks, so it converts at whatever width the grid is now.
// Per browser; with nothing saved the declared span still applies.
const NEED_KEY = 'panel-needs'
let savedNeeds = null
function readNeeds() {
  if (savedNeeds) return savedNeeds
  try { savedNeeds = JSON.parse(localStorage.getItem(NEED_KEY) || '{}') || {} } catch { savedNeeds = {} }
  return savedNeeds
}
function rememberNeed(id, need) {
  const needs = readNeeds()
  if (needs[id] === need) return
  needs[id] = need
  try { localStorage.setItem(NEED_KEY, JSON.stringify(needs)) } catch { /* no storage: this load only */ }
}
const panelIdOf = (el) => el.getAttribute('data-panel-id') || el.querySelector('[data-panel-id]')?.getAttribute('data-panel-id') || null

function applyLayout(grid, items) {
  const geo = readGeometry(grid)
  if (!geo) return
  const { track, gap, trackCount } = geo

  // Width of a span-s item: s tracks plus the (s-1) gaps it swallows.
  const widthOf = (s) => s * track + (s - 1) * gap
  const spanFor = (px) => {
    let s = 1
    while (s < trackCount && widthOf(s) < px) s++
    return s
  }

  // A measuring panel starts from the fewest tracks that cover its content. A
  // panel that does not measure starts from the span its own classes declare.
  // Then every row's leftover tracks are handed out, so each row ends flush
  // with the grid's right edge (fillRows, lib/gridFit.js, has the rule for who
  // gets them).
  //
  // ROWS END FLUSH BECAUSE THE OWNER CHOSE IT, 2026-10-04, AGAINST A MEASUREMENT
  // THAT SAID OTHERWISE. Squaring off the rows was built first here and taken
  // out again: across the eight table tabs at 1024/1280/1600/1920 the totals
  // came out
  //
  //                       dead px INSIDE panels   ragged row edges   total
  //   hand-declared spans          37,447              20,168        57,615
  //   squared-off rows             25,598              21,029        46,627
  //   never stretch                16,069              30,432        46,501
  //
  // The same total either way. It only decides whether the dead space sits at
  // the edge of a row or back inside a panel, and "never stretch" was kept
  // because inside a panel was the complaint at the time. On 2026-10-03 the
  // owner chose a wall of bordered panels as the look, and on a wall the ragged
  // edge is what shows: measured on the live estate at 1580px wide, 20 rows
  // ended short across six tabs. The owner was shown three live variants (leave
  // it, grow only the chart beside a table, stretch tables too) and picked the
  // last. The cost is the one in the table: a table alone in its row spreads
  // its columns across the whole row.
  const els = Array.from(grid.children)
  const plan = els.map((el) => {
    const entry = items.get(el)
    const id = panelIdOf(el)
    let need = entry?.need ?? null
    if (need != null && id) rememberNeed(id, need)
    // A panel with fit={false} keeps its own width, also where this browser
    // remembers a narrower one from before.
    else if (need == null && id && el.dataset.fit !== 'off') need = readNeeds()[id] ?? null
    const measuredSpan = need != null ? spanFor(need) : null
    return { span: measuredSpan ?? declaredSpan(el.className, trackCount), need }
  })
  const filled = fillRows(plan, trackCount, widthOf)

  els.forEach((el, i) => {
    // How many tracks this item was handed beyond its own, published so a test
    // can tell "wider than its content because its row had room" from "wider
    // than its content because the span stopped following it"
    // (tests/table-sizing.spec.ts, invariant 3). It has no styling role.
    const grown = filled[i] - plan[i].span
    if (grown > 0) el.dataset.grown = String(grown)
    else if (el.dataset.grown) delete el.dataset.grown

    // CLEARED, NOT SKIPPED. `continue` alone meant an element that had ONCE
    // been given a span kept it for ever: the measurement that produced it can
    // go away (a panel whose table unmounts, a card evicted from the fit map)
    // while the inline `span 6 / span 6` written for the xl grid stays on the
    // element, asking a two-track grid for six columns. Writing '' hands the
    // element back to its responsive SPAN_CLASS, which is what "leave it alone"
    // was always supposed to mean. Guarded on the current value so an element
    // that never carried one — most grid children — is not written to at all.
    if (plan[i].need == null && grown === 0) {
      if (el.style.gridColumn) el.style.gridColumn = ''
      return
    }
    const next = `span ${filled[i]} / span ${filled[i]}`
    if (el.style.gridColumn !== next) el.style.gridColumn = next
  })
}

// The line under each panel says what that panel's own feeds said. A grid item
// gets them three ways, and its Card puts them together:
//   - `via` on the grid item, for a panel fed from part of a page-wide read
//     (/api/data): pickVia(data.via, [its Infoblox lists]) in lib/via.js;
//   - every useApi result handed to it as a prop (`dnssec={dnssec}`);
//   - every useApi read inside it, before or inside its Card (the scope).
const GivenVia = createContext(null)
const isFeed = (v) => !!v && typeof v === 'object' && 'via' in v && 'loading' in v && 'data' in v
function GridItemVia({ children }) {
  const [scope] = useState(() => ({ urls: new Map(), version: 0 }))
  const props = children.props || {}
  const given = { explicit: props.via, feeds: Object.values(props).filter(isFeed).map((f) => f.via) }
  return (
    <GivenVia.Provider value={given}>
      <ViaScope.Provider value={scope}>{children}</ViaScope.Provider>
    </GivenVia.Provider>
  )
}

export function CardGrid({ className = '', children }) {
  const ref = useRef(null)
  const itemsRef = useRef(new Map())
  const rafRef = useRef(null)
  const schedule = useCallback(() => {
    if (rafRef.current) return
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null
      if (ref.current) applyLayout(ref.current, itemsRef.current)
    })
  }, [])

  const ctx = useMemo(
    () => ({
      gridRef: ref,
      set(itemEl, entry) {
        const prev = itemsRef.current.get(itemEl)
        if (prev && prev.need === entry.need && prev.declared === entry.declared) return
        itemsRef.current.set(itemEl, entry)
        schedule()
      },
      remove(itemEl) {
        if (itemsRef.current.delete(itemEl)) schedule()
      },
    }),
    [schedule],
  )

  // The grid's own width changes at every breakpoint and on a window resize;
  // the track width that pixels are converted against changes with it.
  useEffect(() => {
    const grid = ref.current
    if (!grid || typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(schedule)
    ro.observe(grid)
    return () => ro.disconnect()
  }, [schedule])

  // Panels can join or leave a row without changing the grid's height.
  // Schedule before paint, since ResizeObserver would be a frame late.
  useLayoutEffect(schedule)

  // Only a successfully read chart can replace a built-in panel. Older
  // charts carry the same field, even when the old layout hid both panels.
  const replaced = new Set()
  Children.forEach(children, child => {
    const id = child?.props?.chart?.replaces
    if (id) replaced.add(id)
  })
  return (
    <GridFitContext.Provider value={ctx}>
      <div ref={ref} data-card-grid="" className={`grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-[var(--sp-grid-gap)] ${className}`}>
        {Children.map(children, child => {
          if (!isValidElement(child)) return child
          if (!child.props.chart && replaced.has(child.props.panelId)) return null
          return <GridItemVia key={child.key}>{child}</GridItemVia>
        })}
      </div>
    </GridFitContext.Provider>
  )
}

const SPAN_CLASS = {
  1: 'col-span-1',
  2: 'col-span-2 md:col-span-2 xl:col-span-2',
  3: 'col-span-2 md:col-span-2 xl:col-span-3',
  4: 'col-span-2 md:col-span-4 xl:col-span-4',
  5: 'col-span-2 md:col-span-4 xl:col-span-5',
  6: 'col-span-2 md:col-span-4 xl:col-span-6',
}

// PanelFitContext is how a self-measuring body (DataTable) tells its Card how
// much width its content actually needs. A body that does not measure simply
// never calls it, and the Card keeps its declared span.
const PanelFitContext = createContext(null)

export function usePanelFit() {
  return useContext(PanelFitContext)
}

// `fit` opts a panel OUT of the content-driven width above, keeping its
// declared span. The content-fit system is right for a dashboard panel, whose
// job is to be as small as its contents allow; it is wrong for a full-page
// primary table, whose job is to be as wide as the page. Measured on #assets at
// 1920: the Assets table reported the natural width of its five columns and the
// grid handed it 4 of 6 tracks (1244px) against the declared span={6} (1872px),
// leaving 628px of the page empty beside the widest table in the app.
// This is a per-card opt-out and not a change to applyLayout on purpose
// — every other measuring panel must keep starting from what its content needs.
// (Since 2026-10-04 applyLayout also hands a row's leftover tracks out, which
// would give this table its full row anyway; the opt-out still keeps it out of
// the measuring path altogether.)

// ---- the runtime half of the help guarantee ----
//
// panelHelp.test.js reads the JSX and catches every LITERAL panelId. What it
// cannot see is a computed one — `panelId={`dns-zone-${view}`}` produces an id
// no static scan can enumerate, and a Card built by a file outside tabs/ and
// components/ is not scanned at all. Those only exist at run time, so this is
// the check that runs there.
//
// Both the dev server and the e2e harness
// serve a PRODUCTION Vite build, so a DEV-only warning would fire in no
// environment anybody runs. tests/tabs-smoke.spec.ts fails any tab that logs a
// console error, which is what turns this line into a test.
//
// Once per id, because a Card re-renders on every fit measurement and a
// per-render error would bury the tab's real output in thousands of copies.
const reportedHelpGaps = new Set()

function reportMissingHelp(panelId, title) {
  const key = panelId || `\0no-panel-id:${typeof title === 'string' ? title : '(computed title)'}`
  if (reportedHelpGaps.has(key)) return
  reportedHelpGaps.add(key)
  if (!panelId) {
    console.error(
      `[panel-help] a Card rendered with no panelId (title: ${
        typeof title === 'string' ? `"${title}"` : 'not a plain string'
      }). Without an id it has no help.`,
    )
    return
  }
  console.error(
    `[panel-help] panelId "${panelId}" has no entry in PANEL_HELP, so this panel's About ` +
      'button opens empty. Add an entry to ui/src/lib/panelHelp.js.',
  )
}

// panelName gives the About button a readable name on cards without a title.
// helpKey: the PANEL_HELP entry to show when it isn't the panelId, for panels
// whose id is made at runtime (a saved chart is saved-<id>, its help is
// "saved-chart"). aboutExtra: a control that belongs in the About, shown when
// it is open (a saved chart's Remove).
export function Card({ title, panelName, note, right, span = 2, panelId, helpKey, aboutExtra, fit: fitEnabled = true, className = '', innerRef, via, children }) {
  const spanClass = SPAN_CLASS[span] || SPAN_CLASS[6]
  const ref = useRef(null)
  const headRef = useRef(null)
  const titleRef = useRef(null)
  const noteRef = useRef(null)
  const rightRef = useRef(null)
  const headButtonsRef = useRef(null)
  const headCanvasRef = useRef(null)
  const bodyNeedRef = useRef(null)
  const grid = useContext(GridFitContext)
  // Re-render when a web font finishes loading, so the header measurement in
  // publish() (run by the layout effect on every render) uses the real font.
  useFontsLoaded()
  const { reports } = useGroups()

  // The line under the panel saying which way its data came. A panel fed from
  // a page-wide read passes `via` (pickVia picks its own lists); otherwise it
  // is what the feeds read inside this panel said, and nothing for a panel
  // whose data is not Infoblox's.
  const [viaScope, ownVias] = useViaScope()
  const given = useContext(GivenVia)
  const shownVia = via !== undefined ? via
    : given?.explicit !== undefined ? given.explicit
      : NOT_INFOBLOX.has(panelId) ? null
        : mergeVia([...(given?.feeds ?? []), ...ownVias])

  // The grid item is this Card, unless a caller wrapped it in a div that
  // carries the span class — then it is that wrapper. Resolved from the DOM so
  // both shapes work without every call site having to change.
  const gridItem = useCallback(() => {
    const el = ref.current
    const gridEl = grid?.gridRef?.current
    if (!el || !gridEl) return null
    let node = el
    while (node && node.parentElement !== gridEl) node = node.parentElement
    return node
  }, [grid])

  // A floor under the panel's width: the title on one line, plus whatever
  // controls sit in `right` (a filter box, a search field, a count).
  //
  // The title is measured with a canvas, not from the DOM. Two earlier attempts
  // both failed for the same underlying reason — a DOM width that is itself a
  // function of the width being decided:
  //
  //   1. Summing head.children caught the `flex-1` spacer, whose scrollWidth is
  //      its stretched RENDERED width. Panel grows -> spacer grows -> panel
  //      grows. Every measured panel ratcheted to a full-width span.
  //   2. Forcing the title to `truncate` made scrollWidth width-independent and
  //      fixed the loop, but nowrap then broke wrapping titles: "Asset
  //      Discovery" rendered as "Asset Di…" where it used to wrap onto two
  //      lines.
  //
  // Measuring the text itself is independent of any width, so the title can go
  // back to wrapping. `right` is shrink-0, so its width is intrinsic and safe
  // to read directly. The `note` is deliberately NOT in the floor: it is
  // secondary text that reads fine wrapped, and including it would widen every
  // panel that carries one.
  const headNeed = useCallback(() => {
    const head = headRef.current
    const titleEl = titleRef.current
    if (!head || !titleEl) return 0
    if (!headCanvasRef.current) headCanvasRef.current = document.createElement('canvas').getContext('2d')
    const ctx = headCanvasRef.current
    ctx.font = getComputedStyle(titleEl).font
    let sum = Math.ceil(ctx.measureText(titleEl.textContent || '').width)
    const gap = parseFloat(getComputedStyle(head).columnGap) || 0
    for (const part of [rightRef.current, headButtonsRef.current]) {
      if (part) sum += gap + part.scrollWidth
    }
    return sum
  }, [])

  const publish = useCallback(() => {
    // Two independent doors into applyLayout, so an opted-out card closes both:
    // the body's fit.report (blocked by handing PanelFitContext null below) and
    // this header-need path, which the layout effect calls on every render.
    if (!fitEnabled) return
    const el = ref.current
    const item = gridItem()
    if (!el || !item || !grid) return
    const bodyNeed = bodyNeedRef.current
    if (bodyNeed == null) return
    const cs = getComputedStyle(el)
    const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0)
    // Everything between the grid item's outer edge and this card's content box:
    // the card's own border and padding, plus any wrapper chrome.
    const chrome = item.getBoundingClientRect().width - (el.clientWidth - padX)
    grid.set(item, { declared: span, need: Math.ceil(Math.max(bodyNeed, headNeed()) + chrome) })
  }, [fitEnabled, grid, gridItem, headNeed, span])

  // null, not a no-op reporter: usePanelFit() returning null is the shape
  // DataTable already tests for (`if (fit) fit.report(...)`), so an opted-out
  // card costs the body nothing to measure and nothing to send.
  const fit = useMemo(
    () =>
      fitEnabled
        ? {
            report(px) {
              if (bodyNeedRef.current === px) return
              bodyNeedRef.current = px
              publish()
            },
          }
        : null,
    [fitEnabled, publish],
  )

  // Keep About on the title line. Reserve its measured width so even a
  // wrapping heading or a second row of controls cannot cover it.
  const placeButtons = () => {
    const head = headRef.current
    if (!head) return
    const btns = headButtonsRef.current
    const pad = btns ? `${btns.offsetWidth + (parseFloat(getComputedStyle(head).columnGap) || 0)}px` : ''
    const minH = btns ? `${btns.offsetHeight}px` : ''
    if (head.style.paddingInlineEnd !== pad) head.style.paddingInlineEnd = pad
    // On a phone `right` has a line of its own under the buttons, so it may
    // use the strip kept clear for them (the right span's max-md classes).
    if (head.style.getPropertyValue('--hb') !== pad) head.style.setProperty('--hb', pad || '0px')
    if (head.style.minHeight !== minH) head.style.minHeight = minH
    // Centred on the first line, not stuck to the row's top edge: a search
    // box on that line makes it taller than the buttons.
    if (btns) {
      const first = Array.from(head.children).filter((el) => el !== btns && el.offsetHeight > 0)
      const top0 = Math.min(...first.map((el) => el.offsetTop))
      const line = first.filter((el) => el.offsetTop === top0)
      const lineH = line.length ? Math.max(...line.map((el) => el.offsetHeight)) : btns.offsetHeight
      const y0 = Number.isFinite(top0) ? top0 : 0
      const topPx = Math.max(0, y0 + (lineH - btns.offsetHeight) / 2)
      const top = `${topPx}px`
      if (btns.style.top !== top) btns.style.top = top
      // ...and the phone's `right` line starts below them: 44px touch buttons
      // are taller than a one-line title.
      const rowGap = parseFloat(getComputedStyle(head).rowGap) || 0
      const clear = `${Math.max(0, topPx + btns.offsetHeight - (y0 + lineH) - rowGap)}px`
      if (head.style.getPropertyValue('--hbt') !== clear) head.style.setProperty('--hbt', clear)
    }
  }
  useLayoutEffect(placeButtons)
  const hasTitle = !!title
  // The grid can widen a panel, or a late font reflow its header, with no new
  // render: the header's own size changing is what says to place them again.
  useEffect(() => {
    const head = headRef.current
    if (!head || typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(placeButtons)
    ro.observe(head)
    return () => ro.disconnect()
  }, [hasTitle])

  const evictRef = useRef(null)
  useLayoutEffect(() => {
    publish()
    evictRef.current = grid ? { grid, item: gridItem() } : null
  })
  useEffect(
    () => () => {
      const evict = evictRef.current
      if (evict?.item) evict.grid.remove(evict.item)
    },
    [],
  )

  const setRef = (node) => {
    ref.current = node
    if (typeof innerRef === 'function') innerRef(node)
    else if (innerRef) innerRef.current = node
  }

  const titleId = panelId ? `panel-title-${panelId}` : undefined
  // ---- the "About" panel-help disclosure ----
  //
  // THE CONTROL DRAWS AN ⓘ GLYPH. It said the word "About" for one release; the
  // reversal is the user's — "the i cirle is better than about". ONLY the
  // visible glyph changed back: it is the same <button> in the same slot, it
  // still carries data-panel-help-toggle, aria-expanded and aria-controls, and
  // its ACCESSIBLE NAME is still the words "About: <panel>" (the sr-only span
  // below), so a screen reader and voice control hear a name, never a symbol.
  // All three doors below are untouched.
  //
  // THREE DOORS, ONE RULE. Hover it with a mouse, or move the keyboard focus
  // onto it, and the help appears while that lasts. Click it (or press Enter or
  // Space) and the help is PINNED: it stays after the pointer leaves and after
  // the focus leaves, so a long entry can be read without holding the mouse
  // still. In one line: leaving closes it only if it was never clicked.
  // Clicking a pinned panel closes it and cancels the hover/focus preview you
  // are still inside — otherwise "click again to close" would be a lie, because
  // the pointer resting on the control (and the focus a click leaves behind)
  // would re-open it the instant it shut. Move away and come back and the
  // preview works again, because that is a fresh pointerenter/focus.
  //
  // Not a `title=` tooltip and not a floating layer. The disclosure stays a
  // block in normal flow under the header — the shape already proven here — for
  // the reason written above TabIntro at the bottom of this file: hover does not
  // exist on touch, so anything that ONLY hovers is unreadable on exactly the
  // devices a dashboard gets glanced at from. Hover is an addition to the click,
  // never a replacement for it. A native <button> keeps Enter, Space, focus and
  // the expanded/collapsed announcement free.
  //
  // WHERE THE BUTTON GOES IS NOT A FREE CHOICE. It renders INSIDE the header's
  // buttons span, for the reason spelled out there:
  // headNeed measures the width floor as title + gap + right + gap + buttons,
  // so a header control rendered as a SIBLING of that span is width the
  // measurement cannot see, and the header overflows the card by exactly that
  // control's width. Inside it, it is counted for free. Its own width is
  // intrinsic — shrink-0, one glyph — so unlike the flex-1 spacer of failed
  // attempt #1 it cannot grow with the panel and cannot re-enter the loop. It
  // does raise every measured panel's width floor by its own width, which is
  // the one real cost and what tests/table-sizing.spec.ts is re-run for.
  //
  // THE GLYPH COSTS LESS THAN THE WORD DID, MEASURED. While it drew "About" the
  // button was 45px; back as ⓘ it measures 24.83px in Chromium, identical at
  // 1920, 1280, 1024, 768 and 390. Re-running panel-help.spec.ts's sweep over
  // #security, #assets, #network and #dns at those five widths found ZERO
  // headings, buttons or open disclosures spilling past their card — including
  // assets-filter-bar and network-dhcp-leases at 390, which the word-era spec
  // had to exclude. That exclusion list is deleted, not carried forward, and
  // the spec now holds all four tabs at all five widths to zero.
  //
  // The BODY is a block BELOW the header and is invisible to both measurers:
  // headNeed reads only the title canvas, rightRef and the buttons span, bodyNeed is whatever
  // DataTable reported about its own table. The fit system is width-only, so
  // the height this adds costs nothing.
  //
  // The CONTAINER is rendered even while collapsed, with `hidden`, so
  // aria-controls always resolves. A reference to an element that does not
  // exist is the shape hiddenPanelGroup's row below already rejects.
  //
  // Its CONTENTS are not. A closed disclosure holds no text, because text in
  // the DOM that nobody can read is not free: with 83 entries, every tab was
  // carrying a few thousand words of `display:none` prose, and anything that
  // matches on document text rather than on what is painted matches it. That
  // is not hypothetical — it broke eight existing Playwright specs at once
  // (audit-verdict, dossier-page, exposure-availability, hidden-panels,
  // per-tab-slices), each of which locates a panel by a phrase that the help
  // copy happens to reuse: `text=DNS Zones` began matching dns-zone-kpis'
  // invisible "How many DNS zones you hold…" before it reached the real <h2>.
  // The app was correct and the panels rendered; the page simply contained
  // words it was not showing. Find-in-page, copy-all, translation tools and
  // text scrapers all read the same way a test locator does, so keeping the
  // copy out of the document until it is asked for is the honest shape, and
  // it kept all eight specs' assertions untouched.
  //
  // ADDING HOVER DID NOT RELAX THIS, and it is the one way this feature could
  // have brought the regression back. The obvious way to build a hover reveal —
  // render the text always and flip a CSS class — would put all 83 entries back
  // in the document on every tab, which is exactly the state that broke those
  // eight specs. So hover changes only WHEN `helpOpen` is true; it changes
  // nothing about what is mounted while it is false. panel-help.spec.ts asserts
  // that document.body.textContent does not contain a closed panel's sentence,
  // which fails the moment anyone renders it unconditionally.
  // In an effect, not in the render body: React renders a component twice under
  // StrictMode and again on every fit pass, and an error thrown from render
  // ordering is harder to read than one attached to a mount.
  // A panelId with no entry is panelHelp.test.js's to catch: the entries are
  // not loaded until an About opens.
  useEffect(() => {
    if (!panelId) reportMissingHelp(panelId, title)
  }, [panelId, title])
  // THREE PIECES OF STATE, ONE DERIVED ANSWER, because the three doors are not
  // the same kind of open. `pinned` is a decision the operator made and only
  // another click takes it back; `peek` and `focus` are previews that last
  // exactly as long as the pointer or the focus does. They are separate rather
  // than one counter so that a mouse leaving while the button still holds the
  // keyboard focus does NOT close it — each door closes only its own preview.
  const [helpPinned, setHelpPinned] = useState(false)
  const [helpPeek, setHelpPeek] = useState(false)
  const [helpFocus, setHelpFocus] = useState(false)
  const helpOpen = helpPinned || helpPeek || helpFocus
  const { help, source, built } = usePanelAbout(panelId, helpKey, helpOpen)
  const helpId = panelId ? `panel-help-${panelId}` : undefined
  const aboutWordId = panelId ? `panel-about-${panelId}` : undefined

  // Closing wins over both previews — see the rule in the block comment above.
  // A click leaves the focus ON this button and usually leaves the pointer on
  // it too, so unpinning without clearing them would shut the panel and reopen
  // it in the same frame.
  const toggleHelp = useCallback(() => {
    if (helpPinned) {
      setHelpPinned(false)
      setHelpPeek(false)
      setHelpFocus(false)
      return
    }
    setHelpPinned(true)
  }, [helpPinned])

  const infoBtn = panelId ? (
    <button
      type="button"
      data-panel-help-toggle=""
      // Labelled by REFERENCE for the same reason as the handle above: a title
      // can be a React node, and interpolating one into a template literal
      // gives the accessible name "About [object Object]". It also carries the
      // whole accessible name now that the visible content is a glyph again —
      // the sr-only "About:" span is the only text in the name, so nothing
      // reads out "circled latin small letter i".
      {...(title ? { 'aria-labelledby': `${aboutWordId} ${titleId}` } : { 'aria-label': `About ${panelName || panelId}` })}
      aria-expanded={helpOpen}
      aria-controls={helpId}
      onClick={toggleHelp}
      // pointerenter, guarded on pointerType, rather than mouseenter: a tap on a
      // touchscreen synthesises mouse events, so mouseenter would "hover" a
      // panel open on the same tap that clicks it and then leave it stuck open
      // with no pointer to move away.
      onPointerEnter={(e) => { if (e.pointerType === 'mouse') setHelpPeek(true) }}
      onPointerLeave={() => setHelpPeek(false)}
      // Focus, not focus-visible: a keyboard user must not have to press
      // anything to read the help, and this is also what makes the preview come
      // back after a close — blur clears it, the next focus sets it again.
      onFocus={() => setHelpFocus(true)}
      onBlur={() => setHelpFocus(false)}
      className={`shrink-0 cursor-pointer rounded-control border border-transparent px-1.5 py-0.5 text-note leading-none inline-flex items-center justify-center min-w-6 min-h-6 ${
        // Hover does not fight the pinned state: pinned keeps the quiet fill,
        // a preview gets the same treatment, and the closed state keeps
        // the CSS :hover fallback for anything the JS previews miss.
        helpPinned
          ? 'bg-fill-quiet text-field-txt'
          : helpOpen
            ? 'bg-fill-quiet text-field-txt'
            : 'bg-transparent text-dim hover:text-field-txt hover:bg-fill-row-hover'
      }`}
    >
      {title && <span id={aboutWordId} className="sr-only">About:</span>}
      ⓘ
    </button>
  ) : null

  const helpBody = panelId ? (
    <div
      id={helpId}
      data-panel-help=""
      // Hidden until the words have loaded too, so an empty box never flashes.
      hidden={!help}
      // FULL PANEL WIDTH, AND THE TRADE THAT BUYS. This used to carry
      // max-w-[80ch], the standard readability measure — past roughly 80
      // characters the eye loses its place jumping back to the start of the
      // next line. On a narrow panel that cap did nothing, because the panel
      // was already the narrower of the two; on a wide one it left an obvious
      // band of empty grey to the right of the text, which is what was
      // reported. Full width was asked for and is what is here, so on a
      // six-column panel these lines now run long — that is the cost, and it is
      // paid for a help block of two or three sentences that is read once, not
      // for body copy that is read for minutes.
      //
      // TabIntro (further down this file) keeps its 80ch cap: it is a permanent
      // line of page furniture under the tab heading, not a block the operator
      // opened on purpose, and nothing was reported about it.
      className="mb-2 rounded-control border border-line-2 bg-fill-quiet px-2.5 py-2 text-note leading-relaxed text-muted"
    >
      {help && (
        <>
          <p>{help.what}</p>
          {help.look && <p className="mt-1">{help.look}</p>}
          {built && <p className="mt-1" data-panel-built="">{built}</p>}
          {/* A panel Build a chart can draw opens there on its picks; one it
              draws exactly can also be replaced by a chart made from them. */}
          {source?.picks && reports && (
            <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
              <a href={chartLink(source.picks)} className="text-link underline">Open in Build a chart</a>
              {source.builder === 'exact' && (
                <a href={chartLink(source.picks, { replace: panelId })} className="text-link underline">Replace this panel</a>
              )}
            </p>
          )}
          {aboutExtra && <div className="mt-2">{aboutExtra}</div>}
        </>
      )}
    </div>
  ) : null

  return (
    <div
      ref={setRef}
      data-panel-id={panelId}
      data-fit={fitEnabled ? undefined : 'off'}
      className={`relative bg-card border border-card-border rounded-surface p-[var(--sp-card-pad)] ${spanClass} ${className}`}
    >
      {title && (
        // min-w-0 on the text items and shrink-0 on `right`: without them these
        // are flex items at their default min-width:auto, so at a narrow card
        // they refuse to shrink and the whole header row paints OUTSIDE the
        // card, over the panel beside it. Measured before this fix: 13 of 288
        // card headers overflowed at 360-480px viewports, the worst spilling
        // 252px past the card's edge ("Top Subnets by Utilization"), which is
        // what rendered a neighbouring title as "- p Capacity Risks" with "To"
        // covered up. break-words rather than truncate, so a two-word title
        // still wraps onto a second line instead of being ellipsised. No
        // overflow-hidden on the row itself — `right` holds popovers that must
        // be free to paint outside.
        //
        // flex-wrap on the row, then max-w-full + flex-wrap + min-w-0 inputs on
        // `right`, in that order, because each caught a different slice of the
        // same defect. Overflowing headers at 360-1024px went 13 -> 10 -> 6 -> 0
        // of 288 as they went in: the row wrap moves `right` onto its own line,
        // and the rest let the controls it holds (a 220px search box, a select)
        // wrap and shrink once even a whole line is not enough for them. `right`
        // stays shrink-0 relative to the title — squeezing a live control to
        // keep a heading on one line is the wrong way round.
        <div ref={headRef} className="relative flex flex-wrap items-center gap-2 mb-2 min-w-0">
          <h2 id={titleId} ref={titleRef} className="text-copy font-semibold min-w-0 break-words">{title}</h2>
          {note && <span ref={noteRef} className="text-note text-dim min-w-0 break-words">{note}</span>}
          {/* Not on a phone: `right` has its own line there, and a spacer that wraps
              onto that line beside it takes width from the search box. */}
          <span className="flex-1 max-md:hidden" />
          {/* On a phone `right` takes its own line, so a wide control cannot
              carry the help button away from the title. Its basis
              adds back the --hb it borrows with the negative end margin:
              basis-full alone left room for it beside a short title such as
              "Triage", under the ⓘ button (GUI audit C5). */}
          {right && (
            <span ref={rightRef} className="shrink-0 max-w-full max-md:order-last max-md:basis-[calc(100%+var(--hb,0px))] max-md:grow max-md:max-w-none max-md:-me-(--hb) max-md:mt-(--hbt,0px) flex flex-wrap items-center justify-end gap-2 [&_input]:min-w-0 [&_select]:min-w-0">
              {right}
            </span>
          )}
          {infoBtn && (
            // Pinned top right; see the layout effect at the top of Card.
            <span ref={headButtonsRef} className="absolute top-0 end-0 flex items-center gap-2">
              {infoBtn}
            </span>
          )}
        </div>
      )}
      {!title && infoBtn && (
        <span className="absolute top-2 right-3 z-10 flex items-center gap-1.5">
          {infoBtn}
        </span>
      )}
      {helpBody}
      <ViaScope.Provider value={viaScope}>
        <PanelFitContext.Provider value={fit}>{children}</PanelFitContext.Provider>
      </ViaScope.Provider>
      <ViaLine via={shownVia} />
    </div>
  )
}

// ---------- panels for services this tenant does not own ----------
//
// Takes a contiguous run of grid children and either hands them back exactly as
// they were, or replaces the whole run with one compact row. Nothing about a
// shown panel changes: it stays a DIRECT child of the CardGrid and keeps its
// own span and content-fit measurement. That is why this works at the Card
// boundary and never reaches inside a panel's own state machine — the two tabs
// it is applied to are the biggest in the repo, and their conditional
// rendering is untouched.
//
// Called inline from the tab, so the run reads as part of the JSX:
//
//   {hiddenPanelGroup({ ...SERVICE_GROUPS.dns, state: owned, children: [
//     <QpsHero key="dns-query-rate" panelId="dns-query-rate" qps={qps} />,
//   ] })}
//
// The collapsed row is still a grid child, but it never registers with the
// grid's fit map, so applyLayout skips it and it keeps the full-width span
// class below.
//
// The group's session key is derived from the service list, so two separate
// runs that need the same service (DNS Query Rate and DNS Services sit either
// side of a panel that is NOT hidden) share one "show anyway": revealing one
// reveals both, which is what an operator who asked to see the DNS panels
// meant.
export function hiddenPanelGroup({ services, label, state, children }) {
  const panels = Children.toArray(children)
  const groupKey = [...services].sort().join('+')
  const hidden = shouldHidePanel(state, services) && !state.revealed.has(groupKey) && panels.length > 0
  if (!hidden) return panels
  return [<HiddenPanelsRow key={`hidden-panels-${groupKey}`} groupKey={groupKey} label={label} n={panels.length} />]
}

// The collapsed row, kept as its own component for one reason: it needs a hook,
// and hiddenPanelGroup above is a plain function that cannot legally hold one.
// Everything a test can see — the testid, the sentence, the button's name, its
// aria-expanded, where focus lands — is what it was when this markup lived in
// the wrapper component.
function HiddenPanelsRow({ groupKey, label, n }) {
  // WHERE FOCUS GOES WHEN THE RUN IS REVEALED. The button that had focus is
  // unmounted by its own click — the whole row is replaced by the panels it was
  // standing in for — so without this, focus falls to <body> and a keyboard or
  // screen-reader user is dropped back at the top of the document with no way
  // to tell whether anything appeared.
  //
  // ON UNMOUNT, VIA useEffect, AND THE CHOICE OF EFFECT IS LOAD-BEARING. When
  // this markup lived in the wrapper component, the component survived the
  // reveal (it re-rendered as a fragment) and a useLayoutEffect could do the
  // work. This row does not survive it. A useLayoutEffect cleanup runs during
  // the mutation phase, where React processes deletions BEFORE placements — the
  // revealed panels would not be in the document yet. A passive cleanup runs
  // after the whole commit, so the panels are there to be focused.
  //
  // The slot is remembered as "whatever follows this row's previous sibling",
  // not as a child index: `showAnyway` reveals every group sharing this key at
  // once (DNS Query Rate and DNS Services sit either side of a panel that is
  // NOT hidden), so an earlier group expanding from one row into several
  // panels shifts every index after it. A sibling reference survives that.
  const rowRef = useRef(null)
  const focusSlotRef = useRef(null)
  useEffect(
    () => () => {
      const slot = focusSlotRef.current
      focusSlotRef.current = null
      if (!slot) return
      const el = slot.prev ? slot.prev.nextElementSibling : slot.parent.firstElementChild
      if (!el) return
      // tabindex -1, so it is focusable by script and stays out of the tab order.
      if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1')
      el.focus()
    },
    [],
  )

  const reveal = () => {
    const row = rowRef.current
    const parent = row?.parentElement
    if (parent) focusSlotRef.current = { parent, prev: row.previousElementSibling }
    showAnyway(groupKey)
  }

  return (
    <div
      ref={rowRef}
      data-testid="hidden-panels"
      className="col-span-2 md:col-span-4 xl:col-span-6 flex flex-wrap items-center gap-2 rounded-surface border border-dashed border-card-border px-3 py-2 text-note text-muted"
    >
      <span>
        {n} panel{n === 1 ? '' : 's'} hidden — no {label} service detected on this account
      </span>
      <button
        type="button"
        onClick={reveal}
        // "show anyway" on its own is the same name on every group on the page
        // and says nothing about what would appear — a screen reader reads the
        // identical button two or three times down one tab. The accessible
        // name STARTS with the visible words, so WCAG 2.5.3 Label in Name
        // still holds and a voice-control user can still say "show anyway".
        aria-label={`Show anyway: ${n} hidden ${label} panel${n === 1 ? '' : 's'}`}
        // A collapsed disclosure, which is what this is. No aria-controls: the
        // panels it reveals are UNMOUNTED while it is on screen, and once they
        // exist this button is gone, so any id here would be a dangling
        // reference. The focus move above is what stands in for it.
        aria-expanded={false}
        className="rounded-control border border-border bg-card px-2 py-0.5 text-note text-muted cursor-pointer hover:text-field-txt"
      >
        show anyway
      </button>
    </div>
  )
}

// One-line "what this tab does" line under a tab title, with a way into the
// matching section of docs/TABS.md. Always-visible text rather than a hover
// tooltip: the nav collapses tabs into a ⋯ menu at narrow widths and hover
// does not exist on touch, so a tooltip is the one place this can't be read.
//
// "Docs" USED TO LEAVE THE APP. It was an <a> to the file on GitHub, which
// meant the answer to "what is this tab" was a new browser tab, a page load,
// and a scroll to an anchor — and it was unreadable on a machine that cannot
// reach github.com, which is a normal condition for the networks this tool is
// pointed at. It is now a button that opens the same words in a panel beside
// the page they describe. The document itself still lives on GitHub and is
// still the single source: the panel renders `docs/TABS.md` imported at build
// time, so there is no second copy to drift.
const DocsPanel = lazy(() => import('./DocsPanel.jsx'))

// One plain sentence under the page title. The rest of the page's help is
// behind PageHelp, in the same place on every page.
export function TabIntro({ children }) {
  return <p className="text-copy text-muted mb-4 max-w-[80ch]">{children}</p>
}

// Help at the foot of the side menu: the page's section of docs/TABS.md in the
// side panel.
export function PageHelp({ anchor }) {
  const [open, setOpen] = useState(false)
  // Focus goes back to the control that opened the panel, which the panel
  // cannot do itself — it is unmounted by the time the focus has to land. Same
  // division of labour as App.jsx and HeaderHelp.
  const btnRef = useRef(null)
  const close = () => {
    setOpen(false)
    btnRef.current?.focus()
  }
  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Help for this page"
        title="Help for this page"
        className="frame-icon"
      >
        <NavIcon name="help" size={18} />
      </button>
      {open && createPortal(
        // No fallback element: the panel is the only thing on screen that would
        // change, and a skeleton the size of a full-height sheet flashing in
        // and out is more movement than the wait it covers. The chunk is ~14 KB.
        // On document.body because this button sits in the page bar, whose
        // stacking level is below the side rail and the phone navigation.
        // Help that cannot load says so and leaves the page as it is.
        <LoadBoundary what="Help" onClose={close}>
          <Suspense fallback={null}>
            <DocsPanel anchor={anchor} onClose={close} />
          </Suspense>
        </LoadBoundary>,
        document.body,
      )}
    </>
  )
}

// ---------- write flow ----------
//
// One Preview -> Apply flow for every surface that writes to Infoblox
// (Provision, Self-Service, Editor). Before this, each tab had its own model:
// Editor previewed then revealed Apply, Provision made you untick a checkbox
// and re-run, and Self-Service's two cards used one label ("Dry Run") for two
// different behaviours — one called the server, one only echoed the typed
// values back in a success-styled box.
//
// The rules this encodes:
//   - Preview always runs server-side. A preview that never left the browser
//     validates nothing but still reads as confirmation.
//   - Apply is only reachable from a fresh preview, so what you apply is what
//     you reviewed.
//   - Editing an input after previewing marks the preview stale and hides
//     Apply. Silently applying against changed inputs is the failure mode the
//     whole flow exists to prevent.
//
// This owns the button state machine and the framing only — each tab keeps its
// own fetch/stream logic and renders its own preview body as children, because
// Provision streams SSE while the others are request/response.

// `part` splits it across a two-column form page (FormColumns): 'start' is the
// Preview button and the stale warning, under the inputs; 'outcome' is Apply,
// the messages and the preview, beside them, so Apply sits under what it
// applies. Render both with the same props. 'all' keeps them together.
//
// `needs` says why Preview is greyed out, as short steps ("pick a subnet"),
// shown beside the button while it is disabled. A greyed-out button with no
// reason left the owner guessing which field was missing (2026-11-13).
export function needsSentence(needs) {
  const n = (needs || []).filter(Boolean)
  if (!n.length) return ''
  const list = n.length === 1 ? n[0] : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`
  return `To preview, ${list}.`
}

// A button that cannot be pressed yet: greyed, not faded, so it reads in both themes.
export const GREYED = { background: 'var(--color-field)', color: 'var(--color-dim)', boxShadow: 'inset 0 0 0 1px var(--color-border)' }

// Which way a single change would go now: GET /api/mcp/write-status
// ({ mcp, why }), asked each time the Apply button appears. null until then.
function useWriteWay(on) {
  const [way, setWay] = useState(null)
  useEffect(() => {
    if (!on) return undefined
    let alive = true
    tokenFetch('/api/mcp/write-status')
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (alive) setWay(j) })
      .catch(() => {})
    return () => { alive = false }
  }, [on])
  return way
}

export function PreviewApply({
  status = 'idle', // 'idle' | 'busy' | 'previewed' | 'applied'
  stale = false,
  disabled = false,
  applyDisabled = false, // extra gate on Apply only (admin role, typed confirm)
  hideChangeRef = false, // another visible confirmation owns the shared field
  applyNote,
  onPreview,
  onApply,
  previewLabel = 'Preview',
  applyLabel = 'Apply',
  busyLabel = 'Working…',
  destructive = false,
  unclear = false, // no clear answer: a warning, not a failure
  error,
  message,
  part = 'all',
  needs,
  via,
  mcpWrite = false, // a single change: the Infoblox MCP first (go/internal/mcp/write.go)
  children,
}) {
  const busy = status === 'busy'
  const showApply = status === 'previewed' && !stale && !busy
  const writeWay = useWriteWay(mcpWrite && showApply)
  const needsId = useId()
  // A tenant that asks for a change reference: the box sits above Apply and
  // Apply waits for a valid one. Pages pass nothing.
  const cr = useChangeRef()
  const refMissing = cr.on && !cr.valid
  const why = disabled && !busy ? needsSentence(needs) : ''

  const previewBtn = (
    <Button
      onClick={onPreview}
      disabled={busy || disabled}
      aria-describedby={why ? needsId : undefined}
      variant={showApply ? 'secondary' : 'primary'}
      label={busy ? busyLabel : previewLabel}
    />
  )
  // Which way the write goes, beside the Apply button before it runs, and
  // which way it went after: the reply's own `_via` when the caller passes it.
  // A single change asks the server first (the MCP, or the API and why); a job
  // that makes many changes always goes by the API (WRITE_WHY). The line is
  // part of the button's bits, so it sits with the button wherever that is
  // drawn (under the outcome, or inside WritePreview's own row), on its own
  // row after the buttons (order-last).
  const beforeText = mcpWrite ? writeBefore(writeWay) : WRITE_BEFORE
  const beforeLine = showApply && beforeText && <ViaLine text={beforeText} className="basis-full order-last !mt-0" />
  // place(lines, button) lets Wizard.jsx put the button elsewhere than its lines.
  const offWhy = applyDisabled && applyNote ? applyNote : refMissing && 'Add a change reference to apply.'
  const bitsFor = (label, place) => {
    if (!showApply) return false
    const field = cr.on && !hideChangeRef && <ChangeRefField value={cr.ref} onChange={cr.change} />
    const note = offWhy && <span id={`${needsId}-off`} className="text-note text-muted">{offWhy}</span>
    const button = (
      <Button
        onClick={onApply}
        disabled={applyDisabled || refMissing}
        aria-describedby={offWhy ? `${needsId}-off` : undefined}
        variant={destructive ? 'destructive' : 'primary'}
        label={label}
      />
    )
    return place ? place(<>{field}{note}{beforeLine}</>, button) : <>{field}{button}{note}{beforeLine}</>
  }
  const applyBits = bitsFor(applyLabel)
  const afterVia = via ?? (mcpWrite ? null : { mcp: 0, api: 1, why: WRITE_WHY })
  const afterLine = status === 'applied' && !error && afterVia && (
    <ViaLine text={writeAfter(afterVia)} className="!mt-0" />
  )
  const whyNote = why && (
    <span id={needsId} className="text-note text-muted">{why}</span>
  )
  // Children as a function get the Apply button to place inside their own
  // preview (WritePreview.jsx), as a function of its words, so the preview can
  // name the count it shows; it is not drawn again under it.
  const applyInside = typeof children === 'function'
  const body = applyInside ? children((label, place) => bitsFor(label ?? applyLabel, place) || null) : children
  const staleNote = status === 'previewed' && stale && (
    <span className="text-note" style={{ color: COLORS.warn }}>
      inputs changed — preview again
    </span>
  )
  const outcome = (
    <>
      {error && (
        <div
          role="alert"
          className="text-copy rounded-control px-3 py-2"
          style={{ background: `var(--pill-${unclear ? 'warn' : 'crit'}-bg)`, color: `var(--pill-${unclear ? 'warn' : 'crit'}-fg)`, border: `1px solid ${unclear ? COLORS.warn : COLORS.crit}` }}
        >
          {error}
        </div>
      )}
      {/* A stale preview's message ("review it, then apply") is no longer true —
          the warning above replaces it rather than sitting next to it. */}
      {!error && message && !stale && (
        <div
          role="status"
          className="text-copy rounded-control px-3 py-2"
          style={{ background: 'var(--pill-ok-bg)', color: 'var(--pill-ok-fg)', border: `1px solid ${COLORS.ok}` }}
        >
          {message}
        </div>
      )}
      {afterLine}

      {/* Dimmed when stale: the body below still shows the OLD payload, and it
          must not read as describing the current inputs. */}
      <div className={stale ? 'opacity-40' : undefined}>{body}</div>
    </>
  )

  if (part === 'start') {
    return <div className="flex items-center gap-2 flex-wrap">{previewBtn}{whyNote}{staleNote}</div>
  }
  if (part === 'outcome') {
    return (
      <div className="flex flex-col gap-3">
        {outcome}
        {applyBits && !applyInside && <div className="flex items-center gap-2 flex-wrap">{applyBits}</div>}
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2 flex-wrap">
        {previewBtn}
        {whyNote}
        {!applyInside && applyBits}
        {staleNote}
      </div>
      {outcome}
    </div>
  )
}

// Renders a previewed payload. Never styled as success — a preview is a
// statement of intent, not a result, and green reads as "it worked".
// With a summary, the plain sentence leads and the raw reply folds under
// Details; without one, the raw reply shows as before.
export function PreviewBox({ data, note = 'preview — nothing applied yet', summary }) {
  if (data == null) return null
  const raw = (
    <pre className="text-note whitespace-pre-wrap max-h-[320px] overflow-auto text-muted">
      {typeof data === 'string' ? data : JSON.stringify(data, null, 2)}
    </pre>
  )
  return (
    <div className="rounded-surface border border-border bg-field p-3">
      <div className="text-note text-dim mb-1.5">{note}</div>
      {summary ? (
        <>
          <p className="text-copy text-txt">{summary}</p>
          <details className="mt-2">
            <summary className="text-note text-muted cursor-pointer">Details</summary>
            {raw}
          </details>
        </>
      ) : raw}
    </div>
  )
}

// Lives here because SelfService.jsx, Provision.jsx and Drift.jsx all have the
// identical problem — a picker whose useApi failed renders byte-identically to a
// tenant that owns nothing — and the answer must be the identical component in
// one shared place, not three that drift away from this wording.
// A DELETE that upstream answered 404 for is still a success, but it is NOT the
// same success as one this system carried out: the object was already gone, so
// nothing here removed anything, and telling the operator "deleted." claims an
// act that never happened. go/internal/edit/resources.go sets already_gone
// explicitly on BOTH arms precisely so the two are distinguishable.
//
// The field's ABSENCE is UNKNOWN, not false — an older server never sent it —
// so it gets its own honest wording rather than being folded into either
// confident answer. Shared by SelfService.jsx and Editor.jsx for the same
// reason FetchError above is: one wording, one place, no drift.
export function deletedMsg(j, label) {
  if (j?.already_gone === true) return `${label} was already gone — nothing was deleted.`
  if (j?.already_gone === false) return `${label} deleted.`
  return `${label} delete accepted — the server did not report whether it still existed.`
}

// Why a load failed, in words the owner can act on. The browser's own words
// for the two failures it reports itself are not that:
// - "Failed to fetch" (Chrome), "Load failed" (Safari) and "NetworkError when
//   attempting to fetch resource." (Firefox) are a TypeError, which means
//   this page could not reach Bloxsmith's own server at all.
// - An abort is api.js giving up after its time budget (abortAfter), which
//   means Infoblox did not answer in time.
// Callers pass the error itself or only its message, sometimes after a
// lead-in ("could not load incidents: Failed to fetch"), so the browser's
// words are matched at the end. Any other reason is the server's own sentence
// (api.js serverReason) and is kept as sent.
const NO_SERVER = /(?:^|:\s*)(?:Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.?)$/
const GAVE_UP = /(?:^|:\s*)(?:signal is aborted without reason|(?:The|This) operation was aborted\.?|Fetch is aborted|The user aborted a request\.?|signal timed out)$/
export function plainReason(error) {
  if (isNoPermission(error)) return noPermissionText(error)
  const text = String(error?.message ?? error ?? '').trim()
  if (error?.name === 'TypeError' || NO_SERVER.test(text)) return 'Bloxsmith itself did not answer. Check that it is still running.'
  if (error?.name === 'AbortError' || error?.name === 'TimeoutError' || GAVE_UP.test(text)) return 'Infoblox did not answer in time.'
  return text
}

// A server reason often has no full stop, and the next sentence follows it.
const sentence = (text) => `${text}${/[.!?]$/.test(text) ? '' : '.'}`

// ONE FAILURE, ONE LOOK, ONE LINE (GUI audit round 2, R2-A4, R2-C3, R2-E2).
// FetchError (a list that failed above what it still shows) and FeedUnavailable
// (a panel with nothing to show) say it the same way, all at body size: what
// failed in red, why in muted text, then either "Trying again…" while the
// page's own retries run or the Try again button once they are spent, never
// both and never "try again" in words while it is already trying.
function RetryPart({ denied, showButton, retrying, onRetry }) {
  if (denied) return null
  if (showButton) {
    return (
      <Button onClick={onRetry} label="Try again" />
    )
  }
  return retrying ? <span className="text-dim">Trying again…</span> : null
}

// What failed is red; why is muted, so one failure has one severity colour.
// While the page's own retries are pending it says so, as FeedUnavailable
// does, and offers Try again only once they are spent. `what` names the list,
// as a person would say it ("IP spaces"), so a page with several failed lists
// says which one each line is about.
export function FetchError({ error, stale, what = 'current data' }) {
  const { failed, retrying } = useFeedRecovery()
  if (!error) return null
  const denied = isNoPermission(error)
  return (
    <div role="alert" className="text-copy mb-2 flex flex-wrap items-center gap-x-2 gap-y-1">
      <span>
        <span className="font-semibold" style={{ color: COLORS.crit }}>{`Could not load ${what}.`}</span>
        <span className="text-muted" data-failure-reason="">{` ${sentence(plainReason(error))}`}{stale && ' The list below may be out of date.'}</span>
      </span>
      <RetryPart denied={denied} showButton={failed && !retrying} retrying={retrying} onRetry={retryFailedFeeds} />
    </div>
  )
}

// The "pick one and press a button" line beside a form. While a list the form
// needs has failed with nothing to show, that cannot be done, so the line says
// which list did not load instead. `missing` names that list, or is falsy.
export function FormHint({ missing, children }) {
  return (
    <p className="text-copy text-muted">
      {missing ? `${missing[0].toUpperCase()}${missing.slice(1)} did not load, so there is nothing to pick yet.` : children}
    </p>
  )
}

// No h-full here or on FeedUnavailable: a Card is a plain block, so a full
// height box under its title row came out taller than the room left, by the
// title's height, and spilled past the panel's bottom edge (19-105px measured
// on Network, Assets and Incidents, 2026-11-25).
//
// Not Astryx's EmptyState: that renders its title as an h1-h6 heading and
// announces text changes, which would add a heading to the page outline at
// each of the ~100 places an empty message shows.
export function Empty({ children = 'Nothing to show' }) {
  return <div className="min-h-[100px] flex items-center justify-center text-muted text-copy">{children}</div>
}

// A dead upstream feed must never read as "you have none" — this is visually
// and lexically distinct from <Empty>: no zero-count language, no "no data".
//
// `onRetry` is for the handful of callers that own their own fetch and are not
// in the useApi registry (VaultGate, TenantManager). Everyone else gets the
// page-wide answer, which is the point: threading a callback through 75 render
// sites is the per-call-site mistake this codebase has already had to undo.
export function FeedUnavailable({ reason, label = 'Information unavailable', onRetry }) {
  label = loadFailureLabel(label)
  const { COLORS } = useChartTheme()
  // failed = something on this page is broken; retrying = something is already
  // loading again. The pair separates "hold on" from "this is as far as it got".
  const { failed, retrying } = useFeedRecovery()
  // A caller that passed onRetry has already decided it is stuck — it has no
  // registry entry to set `failed`, so the global pair cannot answer for it.
  const denied = isNoPermission(reason)
  const showButton = !denied && (onRetry ? true : failed && !retrying)
  // data-feed-unavailable carries the label so a test can name WHICH feed is
  // down without scraping the rendered text. tests/contrast.spec.ts uses it to
  // tell "the page never loaded" apart from "the page loaded and its feeds did
  // not answer" — two states that look identical to an element count.
  // The failure-not-absence-*.spec.ts suite asserts this component's exact
  // copy, so the label is shown as given. The reason goes through plainReason,
  // which rewrites only the browser's own words for a lost server or a
  // timeout. The recovery line and button below may never contain
  // "unavailable" or "no data", which other specs assert absent when a feed is
  // genuinely empty rather than broken.
  return (
    <div
      data-feed-unavailable={label}
      role="status"
      className="min-h-[100px] flex flex-wrap items-center justify-center content-center gap-x-2 gap-y-1 text-center text-copy px-4"
    >
      <span className="font-semibold" style={{ color: COLORS.crit }}>{denied ? 'No permission' : label}</span>
      {reason ? <span className="text-muted" data-failure-reason="">{plainReason(reason)}</span> : null}
      {!denied && <span className="text-muted">{LOAD_NEXT_STEP}</span>}
      <RetryPart denied={denied} showButton={showButton} retrying={retrying} onRetry={onRetry || retryFailedFeeds} />
    </div>
  )
}

// Where amber and red start is lib/utilBands.js, the one place every page
// reads it from. This only turns the band into a word and its colours.
export function utilStatus(util) {
  const band = utilBand(util)
  if (band === 'crit') return { label: SEV_WORD.crit, color: 'var(--color-crit)', bg: 'var(--pill-crit-bg)', fg: 'var(--pill-crit-fg)' }
  if (band === 'warn') return { label: SEV_WORD.warn, color: 'var(--color-warn)', bg: 'var(--pill-warn-bg)', fg: 'var(--pill-warn-fg)' }
  return { label: 'Healthy', color: 'var(--color-ok)', bg: 'var(--pill-ok-bg)', fg: 'var(--pill-ok-fg)' }
}

