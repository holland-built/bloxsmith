import { useEffect, useRef, useState } from 'react'
import { rowAt } from './tour.js'
import { freeAddresses, number, usedPercent } from '../lib/samples.js'

// Display pieces only: no data reading and nothing that sends anything. The
// app's own kit.jsx and ui.jsx cannot be used here, because they bring the live
// request code with them. Their class names can, so what is drawn here looks the same.

const PATHS = {
  sun: 'M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0M12 2v2M2 12h2M12 20v2M20 12h2M5 5l1 1M18 18l1 1M5 19l1-1M18 6l1-1',
  moon: 'M21 14a9 9 0 1 1-11-11A9 9 0 0 0 21 14Z',
  next: 'M9 6l6 6-6 6',
  back: 'M15 6l-6 6 6 6',
  servers: 'M3 4h18v6H3zM3 14h18v6H3zM6 7h1M6 17h1',
  play: 'M6 4l13 8-13 8Z',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3',
}

export const Icon = ({ name, className }) => (
  <svg aria-hidden="true" className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d={PATHS[name]} />
  </svg>
)
/** The app's own sign for "needs a look": a shape as well as the amber. */
export const Mark = () => <svg className="ov-mark" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2 15 14H1z" fill="currentColor" /></svg>
export const Tag = ({ tone = 'ok', children }) => <span className="ev-tag" data-tone={tone}>{children}</span>
export const Fact = ({ label, children }) => <div className="pv-fact"><span>{label}</span><b>{children}</b></div>
export const Meter = ({ value }) => <div className="pv-meter"><i style={{ width: `${value}%` }} /></div>
export const Fold = ({ title, open, children }) => <details className="pv-fold" open={open}><summary><Icon name="next" />{title}</summary><div>{children}</div></details>

/** The top of a list: its name, how many rows, and the lines under it. */
export const ListHead = ({ title, count, children }) => (
  <div className="ev-head"><div className="ev-title"><h2>{title}</h2><span className="ev-count">{count}</span></div>{children}</div>
)
/** The top of a detail: what it is, one line under it, and its state. */
export const DetailHead = ({ title, note, children }) => (
  <div className="ev-detail-head"><div><h2 className="ev-detail-title">{title}</h2>{note && <p className="ev-summary">{note}</p>}</div>{children}</div>
)

/** A list on the left and the picked row's detail on the right, drawn by the
 *  app's own components/EvidenceList.css. In a window zoomed in so far that only one fits, the
 *  detail is its own page, with Back to list. */
export function Split({ heading, rows, pick: wanted, open, onPick, onClose, children }) {
  const pick = rowAt(rows, wanted)
  const list = useRef(null)
  const back = useRef(null)
  const moved = useRef(false)
  const buttons = () => [...list.current.querySelectorAll('.ev-row')]

  // Focus follows that change of page. On a wide screen nothing is hidden, so it
  // stays on the row.
  useEffect(() => {
    if (!moved.current) return
    moved.current = false
    if (open) back.current.focus()
    else buttons()[pick]?.focus()
  }, [open, pick])

  const close = () => {
    if (!open) { buttons()[pick]?.focus(); return }
    moved.current = true
    onClose()
  }
  const onKeyDown = (e) => {
    const all = buttons()
    const from = all.indexOf(document.activeElement)
    const to = { ArrowDown: from + 1, ArrowUp: from - 1, Home: 0, End: all.length - 1 }[e.key]
    if (from < 0 || to === undefined) return
    e.preventDefault()
    all[Math.min(all.length - 1, Math.max(0, to))].focus()
  }

  return (
    <section className="ev" data-open={open || undefined} onKeyDown={(e) => { if (e.key === 'Escape' && open) close() }}>
      <div className="ev-list" ref={list} onKeyDown={onKeyDown}>
        {heading}
        <ul className="ev-rows">
          {rows.map((r, i) => (
            <li key={r.id}>
              <button
                type="button" className="ev-row" aria-current={i === pick || undefined}
                onClick={() => { moved.current = getComputedStyle(back.current.parentElement).display === 'none'; onPick(i) }}
              >
                {r.icon && <Icon name={r.icon} className="pv-lead" />}
                <span className="ev-row-name">
                  <b className="ev-name">{r.title}</b>
                  <small className="ev-note">{r.hint}</small>
                  <small className="ev-state">{r.state}</small>
                </span>
                {r.tag && <span className="ev-extra">{r.tag}</span>}
                {r.number && <strong className="ev-number">{r.number}</strong>}
                <Icon name="next" className="ev-go" />
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className="ev-detail" aria-live="polite">
        <button type="button" className="ev-back" ref={back} onClick={close}><Icon name="back" />Back to list</button>
        {children}
      </div>
    </section>
  )
}

const toneOf = (n) => { const percent = usedPercent(n); return percent >= 90 ? 'crit' : percent >= 70 ? 'warn' : 'ok' }

/** A square for each address of a network. */
export function Addresses({ network: n }) {
  const roomy = toneOf(n) === 'ok' ? ' pv-roomy' : ''
  return (
    <>
      <div className={`pv-matrix${roomy}`} aria-hidden="true">
        {Array.from({ length: n.size }, (_, i) => <i key={i} className={i < n.used ? '' : 'pv-free'} />)}
      </div>
      <div className={`pv-legend${roomy}`}>
        <span><i />{n.used} of {n.size} used</span><span><i />{freeAddresses(n)} free</span>
      </div>
    </>
  )
}

/** One network: how many addresses are left, and a square for each address. */
export function Capacity({ network: n, space, checked }) {
  const tone = toneOf(n)
  return (
    <>
      <DetailHead title={n.address} note={n.site}><Tag tone={tone}>{{ crit: 'Nearly full', warn: 'Watch closely', ok: 'Room available' }[tone]}</Tag></DetailHead>
      <p className="item-left"><strong>{freeAddresses(n)}</strong> addresses left</p>
      <Addresses network={n} />
      <Fact label="Network use">{usedPercent(n)}% full</Fact>
      <Fact label="IP space">{space}</Fact>
      <Fact label="Last checked">{checked}</Fact>
    </>
  )
}

/** One column a day. Pointing at a day, tapping it or moving to it with the
 *  arrow keys says its count in the line below. `tab` is the day the keyboard is
 *  on, kept apart from `at`, the day being read out, so the pointer never moves it. */
export function DayChart({ label, days, values }) {
  const [at, setAt] = useState(0)
  const [tab, setTab] = useState(0)
  const columns = useRef(null)
  const most = Math.max(...values)
  const onKeyDown = (e) => {
    const to = { ArrowRight: tab + 1, ArrowLeft: tab - 1, Home: 0, End: days.length - 1 }[e.key]
    if (to === undefined) return
    e.preventDefault()
    columns.current.children[Math.min(days.length - 1, Math.max(0, to))].focus()
  }
  return (
    <>
      <div className="pv-chart" role="group" aria-label={label} ref={columns} onKeyDown={onKeyDown}>
        {days.map((day, i) => (
          <button
            key={day} type="button" tabIndex={i === tab ? 0 : -1} aria-label={`${day} · ${number(values[i])}`}
            className={i === at ? 'pv-at' : undefined} onFocus={() => { setAt(i); setTab(i) }} onPointerEnter={() => setAt(i)} onClick={() => setAt(i)}
          ><i style={{ height: `${(values[i] * 90) / most}%` }} /></button>
        ))}
      </div>
      <div className="pv-ends"><small>{days[0]}</small><output>{days[at]} · {number(values[at])}</output><small>{days.at(-1)}</small></div>
    </>
  )
}
