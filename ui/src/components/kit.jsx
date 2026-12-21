import TextInput from './ax/TextInput.jsx'
// Shared pieces of the page chrome: the row of headline number tiles and the
// breadcrumb bar.
//
// Colours come only from tokens in index.css, so both themes and the contrast
// tests cover them. Red means critical, amber means warning and green means
// healthy, the same meaning the charts already use.
import { useEffect, useId, useRef, useState } from 'react'
import SubTabs from './SubTabs.jsx'
import { FieldError, FIELD_CLS, FOCUS_RING } from './ui.jsx'
import { jumpToPanel } from '../lib/jumpToPanel.js'
import { MACHINE_TEXT } from '../lib/machineText.js'
import { prefixForDevices, sizeLine, usableCount } from '../lib/sizes.js'

const TONE = {
  crit: { dot: 'var(--color-crit)' },
  warn: { dot: 'var(--color-warn)' },
  ok: { dot: 'var(--color-ok)' },
  neutral: { dot: 'var(--color-other)' },
}

// The headline numbers across the top of a page, one tile each. A tile jumps
// to the panel about it (scrolls it into view and moves focus there), or, when
// the detail lives on another tab, is a link to that tab. A value that is null
// was not measured and shows a dash, never a zero.
//
// One design for every row of headline numbers (the owner's pick 4,
// 2026-11-24): Security's, one card split by thin lines (.kpi-strip in
// index.css). A tile that reports a problem says so with the number itself in
// red or amber, on a faint wash of the same colour. The label carries the
// meaning in words ("Hosts offline"), so the colour is never the only signal,
// and a tile whose value is unknown takes no tone at all: a dash is not good
// news. "ok" keeps its data-tone but stays plain, so good news never competes
// with a red tile.
const TILE = `kpi-tile no-underline cursor-pointer`

// Columns by how many tiles there are, so every row of tiles is a full row at
// every width: six go 2, 3, then 6 across; four go 2 then 4; two share the row.
// Written out in full because Tailwind only emits classes it can read as whole
// strings.
//
// Two had no entry until 2026-10-04 and fell through to the default below, so
// Assets, the one page with two tiles, drew them in a four- and then a
// six-column row and left the rest of it empty.
const TILE_COLS = {
  1: 'grid-cols-1',
  2: 'grid-cols-2',
  3: 'grid-cols-3',
  4: 'grid-cols-2 md:grid-cols-4',
  5: 'grid-cols-2 md:grid-cols-5',
  6: 'grid-cols-2 md:grid-cols-3 xl:grid-cols-6',
}
const TILE_COLS_DEFAULT = 'grid-cols-2 md:grid-cols-4 xl:grid-cols-6'

// An item may also carry `tip`, an explanation that is the tile's hover text
// and its description (not part of its name), and `tile`, a data-tile key for
// tests and links, and `jumpTo`, a panel a link tile jumps to once the link
// has changed the page (DNS's zones tile filters the list, then shows it).
export function HeadlineStrip({ items, label }) {
  const id = useId()
  return (
    <ul aria-label={label} className={`kpi-strip grid mb-[var(--sp-grid-gap)] ${TILE_COLS[items.length] || TILE_COLS_DEFAULT}`}>
      {items.map((it, i) => {
        const tone = it.value != null && TONE[it.tone] && it.tone !== 'neutral' ? it.tone : null
        const cls = `${TILE} ${FOCUS_RING}`
        const tipId = it.tip ? `${id}-${i}` : undefined
        const common = { 'data-tone': tone || undefined, 'data-tile': it.tile, title: it.tip || undefined, 'aria-describedby': tipId, className: cls }
        const body = (
          <>
            <span className="kpi-label">{it.label}</span>
            <span className={`kpi-num tabular-nums${it.value == null ? ' kpi-none' : ''}`}>
              {tone === 'crit' || tone === 'warn' ? <svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" className="inline-block align-baseline"><path d="M10 2 19 18H1Z" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M10 7v5m0 3v1" stroke="currentColor" strokeWidth="2" /></svg> : null}
              {it.value == null ? (it.loading ? 'Loading…' : '—') : it.value}
              {it.unit ? <small> {it.unit}</small> : null}
            </span>
            {it.note ? <span className="kpi-note">{it.note}</span> : null}
          </>
        )
        return (
          // Five tiles in two columns leave the last one alone in its row, so
          // it takes the whole row until the strip goes to five columns.
          <li key={it.label} className={`min-w-0${items.length === 5 && i === 4 ? ' col-span-2 md:col-span-1' : ''}`}>
            {it.href ? (
              <a href={it.href} {...common} onClick={it.jumpTo ? () => setTimeout(() => jumpToPanel(it.jumpTo), 0) : undefined}>{body}</a>
            ) : (
              <button type="button" {...common} onClick={() => jumpToPanel(it.panelId)}>{body}</button>
            )}
            {tipId && <span id={tipId} className="sr-only">{it.tip}</span>}
          </li>
        )
      })}
    </ul>
  )
}

// Every page's title, one size on every page (owner, 2026-11-24: titles had
// drifted to 26px, 20px and 14px). The size is .page-title in index.css, marked
// important so no page's own stylesheet can move it again; spacing stays the
// page's (className). The other pages of the same part are links beside it.
// `end` goes at the right end of the line: a search box, one button, one status.
export function PageTitle({ children, className = '', id, end }) {
  return <div className={`page-head ${className}`}><h1 id={id} className="page-title">{children}</h1><SubTabs />{end && <div className="page-end">{end}</div>}</div>
}

// The Change tabs' task rail: a list of the panels on the page, beside them,
// each jumping to its panel. It reads the panels off the page itself, so it
// follows Provision's mode switch, a Drift result appearing, and a panel taken
// off with Arrange panels, with nothing to keep in step by hand. The panel in
// view is marked. Below lg there is no room beside the forms, so it is not
// shown and the page is exactly what it was.
// narrow: the page already has a list beside the form (Automate), so this one
// waits for a much wider screen.
export function PageRail({ children, narrow = false }) {
  const ref = useRef(null)
  const [items, setItems] = useState([])
  const [active, setActive] = useState(null)

  useEffect(() => {
    const root = ref.current
    if (!root) return
    const read = () => {
      const next = [...root.querySelectorAll('[data-card-grid] [data-panel-id]')].map((el) => ({
        id: el.getAttribute('data-panel-id'),
        title: el.querySelector('h2')?.textContent.trim() || el.getAttribute('data-panel-id'),
      }))
      setItems((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
    }
    // Only a panel arriving or leaving, or a panel title changing, can change
    // the list. Provision streams every log line into the page, so re-reading
    // on each one would rescan an ever-longer log once per line.
    const isPanel = (n) => n.nodeType === 1 && (n.matches('[data-panel-id], [data-card-grid]') || n.querySelector('[data-panel-id]'))
    const inTitle = (n) => !!(n.nodeType === 1 ? n : n.parentElement)?.closest('[data-panel-id] h2')
    const relevant = (r) => inTitle(r.target) || [...r.addedNodes, ...r.removedNodes].some(isPanel)
    read()
    const mo = new MutationObserver((records) => { if (records.some(relevant)) read() })
    mo.observe(root, { childList: true, subtree: true, characterData: true })
    return () => mo.disconnect()
  }, [])

  useEffect(() => {
    if (!items.length || typeof IntersectionObserver === 'undefined') return
    const seen = new Map()
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) seen.set(e.target.getAttribute('data-panel-id'), e.isIntersecting)
      setActive(items.find((it) => seen.get(it.id))?.id ?? null)
    })
    for (const it of items) {
      const el = document.querySelector(`[data-panel-id="${it.id}"]`)
      if (el) io.observe(el)
    }
    return () => io.disconnect()
  }, [items])

  return (
    <div ref={ref} className={narrow ? '2xl:flex 2xl:items-start 2xl:gap-6' : 'lg:flex lg:items-start lg:gap-6'}>
      <nav aria-label="On this page" className={`hidden sticky top-16 w-[200px] flex-none pt-5 ${narrow ? '2xl:block' : 'lg:block pl-6'}`}>
        <p className="text-copy font-semibold text-txt mb-2">On this page</p>
        <ul>
          {items.map((it) => (
            <li key={it.id}>
              <button
                type="button"
                onClick={() => jumpToPanel(it.id)}
                aria-current={active === it.id ? 'location' : undefined}
                className={`block w-full text-left text-copy py-1 pl-3 border-l ${active === it.id ? 'border-txt text-txt' : 'border-border text-muted hover:text-txt'} ${FOCUS_RING}`}
              >
                {it.title}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

/** One line saying the tenant is read-only and what still works. */
export function ReadOnlyNote({ ro, what }) {
  if (!ro.readOnly && !ro.off) return null
  // Checking, or could not check: the buttons are off, and it is not read-only.
  if (!ro.readOnly) return (
    <p data-read-only-note="" role="status" className="text-note text-warn mb-2">
      {ro.off}. {what}{ro.read === 'failed' && <>{' '}<button type="button" className={`text-link underline ${FOCUS_RING}`} onClick={ro.reload}>Check again</button></>}
    </p>
  )
  return (
    <p data-read-only-note="" role="status" className="text-note text-warn mb-2">
      {ro.name} is look only. {what} An admin can allow changes in Settings.
    </p>
  )
}

// A form page: the inputs on the left, what they produce on the right, so the
// result appears beside the button that made it instead of under a wall of
// panels. Anything wide, such as a history list, goes below both. Below lg the
// two stack, form first.
export function FormColumns({ form, result, below, cols = 'lg:grid-cols-[minmax(0,480px)_minmax(0,1fr)]' }) {
  return (
    <>
      <div className={`grid grid-cols-1 ${cols} gap-6 items-start`}>
        <div className="min-w-0">{form}</div>
        <div className="min-w-0" data-result-column="">{result}</div>
      </div>
      {below && <div className="mt-8">{below}</div>}
    </>
  )
}

// The heading over each column of a form page.
export function ColumnHeading({ id, children }) {
  return <h2 id={id} className="text-copy font-semibold mb-3">{children}</h2>
}

// A network size asked as "how many devices need an address?". It hands the
// form a prefix number (as a string, '' when there is no usable answer), so
// payloads stay the same; the line under the box says what that size gives.
// A count too small for the smallest size offered gets that smallest size; a
// count too big for the largest says so instead of picking a size.
// held: addresses a cloud keeps in every network, counted on top of the devices.
export function DevicesInput({ prefix, onPrefix, minPrefix = 1, maxPrefix = 30, held = 0, label = 'How many devices need an address?', required = false, disabled, title, error = '', ...rest }) {
  const errId = useId()
  const inputId = useId()
  const [typed, setTyped] = useState(null)
  // The size this box last handed the form. When the form empties the size
  // itself (a reset), what was typed goes too, so the box never shows a count
  // the form is not holding.
  const sent = useRef('')
  const current = String(prefix ?? '')
  useEffect(() => {
    if (current === '' && sent.current !== '') {
      sent.current = ''
      setTyped(null)
    }
  }, [current])
  const fit = (d) => {
    const want = Number(d)
    if (String(d).trim() === '' || !Number.isInteger(want) || want < 1) return null
    const p = prefixForDevices(want + held)
    if (p == null || p < minPrefix) return null
    return Math.min(p, maxPrefix)
  }
  // A count typed before the form changed what the size must hold (a cloud's
  // held addresses, its smallest size) is kept, and the size is worked out again.
  useEffect(() => {
    if (typed === null) return
    const p = fit(typed)
    const next = p == null ? '' : String(p)
    if (next !== sent.current) {
      sent.current = next
      onPrefix(next)
    }
  }, [held, maxPrefix]) // eslint-disable-line react-hooks/exhaustive-deps
  // Keep what was typed while it still matches the size the form holds;
  // a size set from outside (a link, a loaded record) shows as its device count.
  const shown = typed !== null && (current === '' || String(fit(typed)) === current)
    ? typed
    : current ? String((usableCount(current) ?? held) - held) : ''
  const d = Number(shown)
  const tooMany = shown !== '' && Number.isInteger(d) && d >= 1 && prefixForDevices(d + held) !== null && fit(d) === null
  const tooBig = shown !== '' && Number.isInteger(d) && d >= 1 && prefixForDevices(d + held) === null
  let note = ''
  if (tooMany || tooBig) {
    note = `That is more than this form can make. The biggest network here holds ${(usableCount(minPrefix) - held).toLocaleString('en-US')} devices (/${minPrefix}).`
  } else if (shown !== '' && !(Number.isInteger(d) && d >= 1)) {
    note = 'Enter a whole number of devices, 1 or more.'
  } else if (current) {
    note = held ? sizeLine(current).replace(/[\d,]+ usable by devices$/, `${(usableCount(current) - held).toLocaleString('en-US')} usable by devices after ${held} held back`) : sizeLine(current)
  }
  // A form row like the others (data-field): in a two-column form the label
  // sits on the left and the box, its note and its error on the right.
  return (
    <div data-field="" className="flex flex-col gap-1 text-note text-muted" {...rest}>
      <label htmlFor={inputId}>{label}{required ? ' *' : ''}</label>
      <TextInput {...MACHINE_TEXT} id={inputId} type="number" min="1" step="1" inputMode="numeric" className={`${FIELD_CLS} w-full disabled:opacity-60`}
        value={shown} disabled={disabled} title={title} data-devices-input=""
        aria-invalid={error ? true : undefined} aria-describedby={error ? errId : undefined}
        onChange={(e) => {
          const v = e.target.value
          setTyped(v)
          const p = fit(v)
          sent.current = p == null ? '' : String(p)
          onPrefix(sent.current)
        }} />
      {note && <p data-size-words="" aria-live="polite" className={`text-note ${tooMany || tooBig ? 'text-warn' : 'text-muted'}`}>{note}</p>}
      {error && <FieldError id={errId}>{error}</FieldError>}
    </div>
  )
}
