import Button from '../components/ax/Button.jsx'
import TextInput from '../components/ax/TextInput.jsx'
import AboutPage from '../components/AboutPage.jsx'
import { useEffect, useRef, useState, useId } from 'react'
import { SHARE_PICKER, useApi } from '../lib/api.js'
import { Empty, FeedUnavailable, FIELD_CLS, Skeleton } from '../components/ui.jsx'
import { ColumnHeading, FormColumns, PageTitle } from '../components/kit.jsx'
import ChartView from '../components/ChartView.jsx'
import { ChartLoading } from '../components/Chart.jsx'
import { AnyHow, AnyPickers, AnyResult } from './ChartAnyData.jsx'
import { anySentence } from '../lib/chartAnyData.js'
import { useAnyChart } from '../lib/useAnyChart.js'
import { useTheme } from '../lib/theme.jsx'
import Switch from '../components/Switch.jsx'
import { setCubeNames, useCubeNames } from '../lib/cubeNames.js'
import { SAVED_CHART_PAGES, loadSavedChart, newChartId, replacePanel, saveChart } from '../lib/savedCharts.js'
import { useHashParams } from '../lib/hash.js'
import { useHeld, useHold } from '../lib/useHold.js'
import { pageHeld } from '../lib/wizardState.js'
import PANEL_SOURCES from '../lib/panelSources.json'
import {
  DEFAULT_PICKS, chartUrl, choiceName, choicesFor, describePicks, picksFromParams, sampleTable, sentence, settlePicks, toCsv, pickOne, filterFields, valueLabel, isBucketSplit,
  chartData, rawByName, chartKind, chartTypeFor, displayKind, showOptions, shownAs,
} from '../lib/chartBuilder.js'
import { portalLink } from '../lib/portalLink.js'
import Select from '../components/ax/Select.jsx'

// Build a chart: plain menus in, one Cube.js query out, a chart of what the
// tenant sent back. No model is involved, so every number came from Infoblox.
// The menus, the names and the allowed combinations all come from
// /api/chart/options (dashboard/chart_builder.go); the logic is
// lib/chartBuilder.js.

const MENUS = [
  { level: 'count', label: 'What to count' },
  { level: 'split', label: 'Split by' },
  { level: 'window', label: 'When' },
  { level: 'over', label: 'Over time' },
  { level: 'top', label: 'How many' },
]

// A ready-made chart. Picking one sets every menu; the menu itself always
// reads "Choose a question" again, since the picks can then be changed.
function QuestionMenu({ opts, onPicks }) {
  if (!opts.questions?.length) return null
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor="chart-question" className="text-note text-muted">Start from a question</label>
      <Select
        id="chart-question"
        value=""
        onChange={(e) => {
          const q = opts.questions.find((x) => x.name === e.target.value)
          if (q) onPicks(settlePicks(opts, q.picks))
        }}
        className={`${FIELD_CLS} w-full`}
      >
        <option value="">Choose a question…</option>
        {opts.questions.map((q) => (
          <option key={q.name} value={q.name}>{q.name}</option>
        ))}
      </Select>
    </div>
  )
}

// "Only show": one field of the count's own, is or is not, and a value from
// the ones Infoblox actually has for it.
function OnlyShow({ opts, picks, onFilter, cube }) {
  const fields = filterFields(opts, picks)
  const values = useApi(
    picks.only
      ? `/api/chart/values?${new URLSearchParams({ count: picks.count, only: picks.only, window: picks.window })}`
      : null,
  )
  if (!fields.length) return null
  const bucket = picks.only && isBucketSplit(opts, picks.only)
  const list = values.data?.values ?? []
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor="chart-only-field" className="text-note text-muted">Only show</label>
      <Select
        id="chart-only-field"
        value={picks.only ?? ''}
        onChange={(e) => onFilter(e.target.value ? { only: e.target.value, is: 'is', value: '' } : { only: undefined })}
        className={`${FIELD_CLS} w-full`}
      >
        <option value="">Everything</option>
        {fields.map((f) => (
          <option key={f} value={f}>{choiceName(opts, 'split', f, cube)}</option>
        ))}
      </Select>
      {picks.only && (
        <div className="flex flex-col gap-2 mt-1">
          <Select
            id="chart-only-is"
            aria-label="Is or is not"
            value={picks.is}
            onChange={(e) => onFilter({ is: e.target.value })}
            className={`${FIELD_CLS} w-full`}
          >
            <option value="is">{bucket ? 'includes' : 'is'}</option>
            <option value="not">{bucket ? 'does not include' : 'is not'}</option>
          </Select>
          <Select
            id="chart-only-value"
            aria-label="Value"
            value={picks.value ?? ''}
            disabled={values.loading || !list.length}
            onChange={(e) => onFilter({ value: e.target.value })}
            className={`${FIELD_CLS} w-full`}
          >
            <option value="">
              {values.loading ? 'Loading…' : values.error || values.data?.status === 'error' ? 'Could not load the values' : list.length ? 'Choose…' : 'Nothing to choose'}
            </option>
            {/* A value from a link or a saved chart stays choosable even when it is not in the top 50. */}
            {(picks.value && !list.includes(picks.value) ? [picks.value, ...list] : list).map((v) => (
              <option key={v} value={v}>{valueLabel(opts, picks.only, v, cube)}</option>
            ))}
          </Select>
        </div>
      )}
    </div>
  )
}

function Pickers({ opts, picks, onPick, onPicks, onFilter, onMore, cube }) {
  const choices = choicesFor(opts, picks)
  return (
    <div className="flex flex-col gap-3">
      <QuestionMenu opts={opts} onPicks={onPicks} />
      {MENUS.map(({ level, label }) => {
        // How many has nothing to choose when no top N applies; hidden, not greyed.
        if (level === 'top' && choices.top.every((t) => !t)) return null
        const id = `chart-pick-${level}`
        return (
          <div key={level} className="flex flex-col gap-1">
            <label htmlFor={id} className="text-note text-muted">{label}</label>
            <Select
              id={id}
              value={String(picks[level])}
              onChange={(e) => onPick(level, level === 'top' ? Number(e.target.value) : e.target.value)}
              className={`${FIELD_CLS} w-full`}
            >
              {choices[level].map((v) => (
                <option key={v} value={String(v)}>{choiceName(opts, level, v, cube)}</option>
              ))}
            </Select>
          </div>
        )
      })}
      <OnlyShow opts={opts} picks={picks} onFilter={onFilter} cube={cube} />
      {onMore && (
        <button type="button" onClick={onMore} className="self-start py-1.5 text-copy text-link underline">
          Chart other Infoblox data
        </button>
      )}
    </div>
  )
}

// "Top 10" over four bars looks like six went missing. Say that only four
// had anything to count.
function FewerThanTop({ picks, rows }) {
  if (!(picks.top > 0) || rows.length === 0 || rows.length >= picks.top) return null
  const n = rows.length
  return <p className="text-note text-muted mb-2">Only {n === 1 ? '1 has' : `${n} have`} anything to count, so this shows {n === 1 ? '1' : `all ${n}`}.</p>
}

// Asset bars open the Infoblox Portal on the assets they count. Only here,
// where OpenInInfoblox lists the same links for a keyboard, so a chart saved
// onto a page has no mouse-only control.
function barHrefFor(opts, picks, rows, cube) {
  if (picks.count !== 'assets') return undefined
  const raws = rawByName(opts, picks, rows, cube)
  return (d) => (raws.has(d?.name) ? portalLink(opts, picks, raws.get(d.name)) : null)
}

// The same assets in the Infoblox Portal: the whole chart, and each bar on
// its own (the bars are clickable too; these are the links a keyboard and a
// screen reader can reach). The portal fills the filter in and waits for Apply.
function OpenInInfoblox({ opts, picks, rows, cube }) {
  // The portal opens on whichever Infoblox account the browser last used, and
  // another account's counts look like a broken link (0 laptops where this
  // app counted 1,128, seen 2026-10-27). So the account to pick is named.
  const vault = useApi('/api/vault/status')
  const account = vault.data?.tenants?.find((t) => t.id === vault.data?.active)?.label
  const all = portalLink(opts, picks)
  if (!all) return null
  const raws = rawByName(opts, picks, rows, cube)
  const bars = chartData(opts, picks, rows, cube)
    .map((d) => ({ name: d.name, href: raws.has(d.name) ? portalLink(opts, picks, raws.get(d.name)) : null }))
    .filter((b) => b.href)
  const link = 'text-link underline'
  return (
    <div className="mt-3 text-note text-muted">
      <a href={all} target="_blank" rel="noopener noreferrer" className={`${link} text-copy`}>Open these assets in Infoblox</a>
      {' '}· opens the Infoblox Portal in a new tab. Press Apply there, and check the portal is on {account ? <b className="text-txt">{account}</b> : 'the same account as this app'}, or the counts won't match.
      {bars.length > 0 && (
        <details className="mt-1">
          <summary className="cursor-pointer">Open one {bars.length === 1 ? 'bar' : `of the ${bars.length} bars`} in Infoblox</summary>
          <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
            {bars.map((b) => (
              <li key={b.name}><a href={b.href} target="_blank" rel="noopener noreferrer" className={link}>{b.name}</a></li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

// The picked A1/B1/C1 mockup: controls above the result, never in the Choose column.
function ChartAppearance({ opts, picks, rows, cube, lying, onChange }) {
  const { effective } = useTheme()
  const reasonId = useId()
  const [hovered, setHovered] = useState(null)
  const [focused, setFocused] = useState(null)
  const options = showOptions(picks)
  const reason = options.find(o => o.kind === hovered)?.reason || options.find(o => o.kind === focused)?.reason
  const kind = displayKind(picks)
  const auto = chartKind(picks)
  const selected = shownAs(picks, chartData(opts, picks, rows, cube, Date.now()), lying)
  const names = effective === 'dark'
    ? ['Green', 'Orange', 'Pale blue', 'Teal', 'Peach', 'Indigo', 'Pink', 'Turquoise']
    : ['Green', 'Orange', 'Navy', 'Teal', 'Brown', 'Pink', 'Purple', 'Slate']
  return (
    <div data-chart-appearance="" className="mb-4 flex flex-col gap-2">
      <div className="text-copy font-medium" id={`${reasonId}-label`}>Show as</div>
      <div role="group" aria-labelledby={`${reasonId}-label`} className="self-start flex flex-wrap gap-0.5 rounded-control bg-fill-quiet p-0.5">
        {auto === 'number' && <button type="button" aria-pressed={kind === 'number'} onClick={() => onChange({ show: undefined })} className={`px-2.5 py-1 rounded-mark text-copy ${kind === 'number' ? 'bg-pick-bg text-txt' : 'text-muted'}`}>Number</button>}
        {options.map(o => (
          <button key={o.kind} type="button" aria-pressed={selected === o.kind} aria-disabled={!o.fits}
            aria-describedby={!o.fits ? reasonId : undefined}
            onMouseEnter={() => setHovered(o.kind)} onMouseLeave={() => setHovered(null)}
            onFocus={() => setFocused(o.kind)} onBlur={() => setFocused(null)}
            onClick={() => o.fits && onChange({ show: o.kind })}
            className={`px-2.5 py-1 rounded-mark text-copy ${!o.fits ? 'text-muted opacity-50 cursor-not-allowed' : selected === o.kind ? 'bg-pick-bg text-txt shadow-sm' : 'text-muted'}`}
          >{o.name}</button>
        ))}
      </div>
      <p id={reasonId} className="text-note text-muted" aria-live="polite">{reason}</p>
      <span id={`${reasonId}-colour`} className="text-copy font-medium">Colour</span>
      <div role="group" aria-labelledby={`${reasonId}-colour`} className="flex flex-wrap items-center gap-2">
        {names.map((name, i) => (
          <button key={i} type="button" aria-label={name} aria-pressed={(picks.colour ?? 1) === i + 1}
            onClick={() => onChange({ colour: i + 1 })}
            className="chart-colour h-6 w-6 shrink-0 rounded-mark border border-border"
            style={{ background: `var(--color-series-${i + 1})` }} />
        ))}
      </div>
      <p className="text-note text-muted">A doughnut or split chart starts its colours from the one you pick.</p>
    </div>
  )
}

function ResultPanel({ opts, picks, onAppearance, params, result, cube, any }) {
  const heading = any ? anySentence(opts, any.set, any.picks, cube) : sentence(opts, picks, cube)
  const status = result.data?.status
  const [lying, setLying] = useState()
  const ready = !result.loading && !result.error && (status === 'ok' || status === 'empty')
  return (
    <section aria-labelledby="chart-result-h" data-chart-result="">
      <ColumnHeading id="chart-result-h">{heading}</ColumnHeading>
      {!any && <ChartAppearance opts={opts} picks={picks} rows={result.data?.rows ?? []} cube={cube} lying={lying} onChange={onAppearance} />}
      {any ? <AnyResult any={any} cube={cube} /> : result.loading ? <ChartLoading type={chartTypeFor(picks)} /> : result.error || status === 'error' ? (
        <FeedUnavailable label="This chart could not be drawn" reason={result.data?.reason} />
      ) : status === 'empty' ? (
        <Empty>Infoblox has no activity to count for these choices.</Empty>
      ) : (
        // label="Your" reads as "Your chart" to a screen reader; the panel
        // heading above carries the sentence.
        <>
          <FewerThanTop picks={picks} rows={result.data?.rows ?? []} />
          <ChartView label="Your" opts={opts} picks={picks} rows={result.data?.rows ?? []} barHref={barHrefFor(opts, picks, result.data?.rows ?? [], cube)} onSideways={setLying} />
          <OpenInInfoblox opts={opts} picks={picks} rows={result.data?.rows ?? []} cube={cube} />
        </>
      )}
      {!any && (ready || result.loading || pageHeld()) && (
        // Opened to replace a panel, to change a saved chart, or neither. Kept
        // out of sight while the chart is read again, so a typed name stays.
        <div hidden={!ready && !pageHeld()}>{params.replace ? (
          <ReplaceForm key={JSON.stringify(picks)} panelId={params.replace} picks={picks} />
        ) : params.saved ? (
          <SaveChanges key={JSON.stringify(picks)} id={params.saved} picks={picks} defaultTitle={sentence(opts, picks, false)} />
        ) : (
          <AddToPage key={JSON.stringify(picks)} picks={picks} defaultTitle={sentence(opts, picks, false)} />
        )}</div>
      )}
    </section>
  )
}

// The name a saved chart's panel heading shows. Matches the server's limit
// (dashboard/saved_chart.go savedChartTitleMax).
const TITLE_MAX = 80

/**
 * "Add to a page": a name and a page, then the chart joins that page as an
 * ordinary panel. Keyed on the picks, so changing a pick closes the form and
 * clears an old "Added" line that would no longer be true of this chart.
 */
function AddToPage({ picks, defaultTitle }) {
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState(defaultTitle.slice(0, TITLE_MAX))
  const [tab, setTab] = useState(SAVED_CHART_PAGES[0].id)
  const [state, setState] = useState({ busy: false, error: null, added: null })
  const page = (id) => SAVED_CHART_PAGES.find((p) => p.id === id)
  useHold(state.busy)

  if (!open) {
    return (
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button variant="primary" onClick={() => setOpen(true)} label="Add to a page" />
        {state.added && (
          <span role="status" className="text-note text-muted">
            Added to {page(state.added).name}. <a href={`#${state.added}`} className="text-link underline">Open {page(state.added).name}</a>
          </span>
        )}
      </div>
    )
  }

  const add = async (e) => {
    e.preventDefault()
    setState({ busy: true, error: null, added: null })
    try {
      await saveChart({ id: newChartId(), title, tab, picks })
      setState({ busy: false, error: null, added: tab })
      setOpen(false)
    } catch (err) {
      setState({ busy: false, error: err.message, added: null })
    }
  }
  return (
    <form onSubmit={add} className="mt-3 flex flex-wrap items-end gap-3">
      <div className="flex flex-col gap-1 min-w-[16rem] flex-1">
        <label htmlFor="chart-save-title" className="text-note text-muted">Name on the page</label>
        <TextInput
          id="chart-save-title"
          value={title}
          maxLength={TITLE_MAX}
          required
          onChange={(e) => setTitle(e.target.value)}
          className={FIELD_CLS}
        />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor="chart-save-tab" className="text-note text-muted">Page</label>
        <Select id="chart-save-tab" value={tab} onChange={(e) => setTab(e.target.value)} className={FIELD_CLS}>
          {SAVED_CHART_PAGES.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
      </div>
      <Button type="submit" variant="primary" disabled={state.busy || !title.trim()} className="ax-button-field" label={state.busy ? 'Adding…' : 'Add'} />
      <button type="button" onClick={() => setOpen(false)} className="py-1.5 text-copy text-link underline">
        Cancel
      </button>
      {state.error && <p role="alert" className="basis-full text-note text-crit">{state.error}</p>}
    </form>
  )
}

const pageName = (id) => SAVED_CHART_PAGES.find((p) => p.id === id)?.name ?? id

function Done({ text, tab }) {
  return (
    <span role="status" className="text-note text-muted">
      {text} <a href={`#${tab}`} className="text-link underline">Open {pageName(tab)}</a>
    </span>
  )
}

/**
 * Opened from "Replace this panel": the chart is saved in place of that
 * panel, which is hidden on its page until "Restore original". Only a panel
 * Build a chart draws exactly can be replaced (the server checks the same).
 * Cancel goes back to the page and writes nothing.
 */
function ReplaceForm({ panelId, picks }) {
  const src = PANEL_SOURCES.find((p) => p.id === panelId && p.builder === 'exact')
  const tab = src?.page.toLowerCase()
  const [title, setTitle] = useState(src?.name ?? '')
  // One id for this form, so a retry after a failure overwrites the same
  // chart instead of leaving a second one on the page.
  const [id] = useState(newChartId)
  const [state, setState] = useState({ busy: false, error: null, done: false })
  useHold(state.busy)
  if (!src) return null
  if (state.done) return <div className="mt-3"><Done text={`Replaced on ${pageName(tab)}.`} tab={tab} /></div>
  const replace = async (e) => {
    e.preventDefault()
    setState({ busy: true, error: null, done: false })
    try {
      await replacePanel({ id, title, tab, picks, replaces: panelId })
      setState({ busy: false, error: null, done: true })
    } catch (err) {
      setState({ busy: false, error: err.message, done: false })
    }
  }
  return (
    <form onSubmit={replace} className="mt-3 flex flex-col gap-2">
      <p className="text-copy">Replace {src.name} on {pageName(tab)}</p>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1 min-w-[16rem] flex-1">
          <label htmlFor="chart-replace-title" className="text-note text-muted">Name on the page</label>
          <TextInput id="chart-replace-title" value={title} maxLength={TITLE_MAX} required onChange={(e) => setTitle(e.target.value)} className={FIELD_CLS} />
        </div>
        <Button type="submit" variant="primary" disabled={state.busy || !title.trim()} className="ax-button-field" label={state.busy ? 'Replacing…' : 'Replace'} />
        <button type="button" onClick={() => { window.location.hash = tab }} className="py-1.5 text-copy text-link underline">
          Cancel
        </button>
      </div>
      {state.error && <p role="alert" className="text-note text-crit">{state.error}</p>}
    </form>
  )
}

/**
 * Opened from a saved chart's About: Save writes these picks over it, keeping
 * its name, page and anything it replaces. If it has gone, the chart can
 * still be added as a new one.
 */
function SaveChanges({ id, picks, defaultTitle }) {
  const [chart, setChart] = useState(undefined)
  const [state, setState] = useState({ busy: false, error: null, done: false })
  useHold(state.busy)
  useEffect(() => {
    let live = true
    loadSavedChart(id).then((c) => live && setChart(c))
    return () => { live = false }
  }, [id])
  if (chart === undefined) return null
  if (chart === null) {
    return (
      <>
        <p className="mt-3 text-note text-muted">That saved chart is no longer there.</p>
        <AddToPage picks={picks} defaultTitle={defaultTitle} />
      </>
    )
  }
  const save = async () => {
    setState({ busy: true, error: null, done: false })
    try {
      await saveChart({ ...chart, picks, show: picks.show, colour: picks.colour })
      setState({ busy: false, error: null, done: true })
    } catch (err) {
      setState({ busy: false, error: err.message, done: false })
    }
  }
  return (
    <div className="mt-3 flex flex-wrap items-center gap-3">
      <Button variant="primary" onClick={save} disabled={state.busy} label={state.busy ? 'Saving…' : `Save changes to ${chart.title}`} />
      {state.done && <Done text="Saved." tab={chart.tab} />}
      {state.error && <span role="alert" className="text-note text-crit">{state.error}</span>}
    </div>
  )
}

// Saves the table as a file, the way Overview's Top Consumers export does.
function downloadCsv(table, name) {
  const url = URL.createObjectURL(new Blob([toCsv(table)], { type: 'text/csv' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}

function HowPanel({ opts, picks, result, cube, any }) {
  const query = result.data?.query
  const rows = result.data?.rows ?? []
  const table = sampleTable(opts, rows.slice(0, 5), cube)
  return (
    <section aria-labelledby="chart-how-h" data-chart-how="">
      <ColumnHeading id="chart-how-h">How this chart was made</ColumnHeading>
      {any ? <AnyHow any={any} /> : !query ? (
        result.loading ? <Skeleton h={120} /> : <Empty>No query has run yet.</Empty>
      ) : (
        <div className="flex flex-col gap-4">
          <p className="text-note text-muted">
            Sent to Infoblox's reporting service on your account. No AI was used.
          </p>
          {rows.length > 0 && (
            <button
              type="button"
              onClick={() => downloadCsv(sampleTable(opts, rows, cube), `${picks.count}-${picks.split}-${picks.window}.csv`)}
              className="self-start py-1.5 text-copy text-link underline"
            >
              Download {rows.length === 1 ? 'the 1 row' : `all ${rows.length} rows`} as CSV
            </button>
          )}
          <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-copy">
            {describePicks(opts, picks, cube).map(({ label, text }) => (
              <div key={label} className="contents">
                <dt className="text-muted">{label}</dt>
                <dd className="break-words">{text}</dd>
              </div>
            ))}
          </dl>
          <details>
            <summary className="text-note font-semibold cursor-pointer select-none">The query as sent</summary>
            <pre className="text-note bg-field border border-border rounded-surface p-2 mt-2 overflow-x-auto">
              {JSON.stringify(query, null, 2)}
            </pre>
            {table.rows.length > 0 && (
              <div className="overflow-x-auto mt-4">
                <h3 className="text-note font-semibold mb-1">The first {table.rows.length} rows Infoblox sent back</h3>
                <table className="text-note w-full">
                  <thead>
                    <tr>
                      {table.headers.map((h, i) => (
                        <th key={i} scope="col" className="text-left font-semibold text-muted py-1 pr-4">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {table.rows.map((r, i) => (
                      <tr key={i} className="border-t border-line">
                        {r.map((v, j) => (
                          <td key={j} className="py-1 pr-4 tabular-nums">{v}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </details>
        </div>
      )}
    </section>
  )
}

// params: the #chart?… link it was opened with. Its picks are settled, so a
// link with picks that no longer fit opens on the nearest ones that do.
function Builder({ opts, params }) {
  const cube = useCubeNames()
  const [menus, setMenus] = useState(opts)
  const [picks, setPicks] = useState(() => settlePicks(opts, picksFromParams(params) ?? DEFAULT_PICKS))
  // "Chart other Infoblox data": any data set, in the same three panels. The
  // common picks are kept for coming back.
  const [other, setOther] = useState(false)
  // Not offered while changing a saved chart or replacing a panel: that view
  // cannot be saved, so it would leave no way to finish.
  const onMore = params.saved || params.replace ? null : () => setOther(true)
  const any = useAnyChart(other, opts)
  const result = useApi(other ? null : chartUrl(picks))
  // Other menus came (another account is in use): the choices stay where they fit.
  if (menus !== opts) { setMenus(opts); setPicks((p) => settlePicks(opts, p)) }
  const onPick = (level, value) => setPicks((p) => pickOne(opts, p, level, value))
  const onFilter = (change) => setPicks((p) => settlePicks(opts, { ...p, ...change }))
  return (
    // The picks on the left, the chart they make on the right, and how it was
    // made below both (owner, 2026-11-11). Below lg they stack, picks first.
    <FormColumns
      cols="lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)]"
      form={
        <section aria-labelledby="chart-picks-h" data-chart-picks="">
          <ColumnHeading id="chart-picks-h">Choose</ColumnHeading>
          {other ? (
            <AnyPickers opts={opts} any={any} onBack={() => setOther(false)} cube={cube} />
          ) : (
            <Pickers opts={opts} picks={picks} onPick={onPick} onPicks={setPicks} onFilter={onFilter} onMore={onMore} cube={cube} />
          )}
        </section>
      }
      result={<ResultPanel opts={opts} picks={picks} onAppearance={(change) => setPicks(p => ({ ...p, ...change }))} params={params} result={result} cube={cube} any={other && any} />}
      below={<HowPanel opts={opts} picks={picks} result={result} cube={cube} any={other && any} />}
    />
  )
}

export default function ChartBuilder() {
  // A chart being saved, and how that ended, stays in sight (useHold.js).
  const options = useHeld(useApi('/api/chart/options', SHARE_PICKER))
  const params = useHashParams()
  const cube = useCubeNames()
  const menus = useRef(null)
  const shown = options.kept || (!options.loading && !options.error && !!options.data?.combos)
  if (shown) menus.current = options.data
  return (
    <div className="w-full px-6 py-5">
      <div className="flex flex-wrap items-baseline justify-between gap-3 mb-1">
        <PageTitle>Build a chart</PageTitle>
        <Switch checked={cube} onChange={setCubeNames} label="Show technical names" />
      </div>
      <AboutPage page="Build a chart" />
      {!shown && (options.loading ? <Skeleton h={220} /> : <FeedUnavailable label="The chart menus could not be loaded" />)}
      {menus.current && (
        // Keyed on the link, so following another #chart?… link starts afresh.
        // Out of sight, never gone, while the menus are read again: a half-built
        // chart keeps its choices.
        <div hidden={!shown}><Builder key={JSON.stringify(params)} opts={menus.current} params={params} /></div>
      )}
    </div>
  )
}
