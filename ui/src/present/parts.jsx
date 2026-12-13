import { useEffect, useRef, useState } from 'react'
import { rowAt } from './tour.js'
import { freeAddresses, number, usedPercent } from '../lib/samples.js'

// Display pieces only: no data reading and nothing that sends anything. The
// app's own kit.jsx and ui.jsx cannot be used here, because they bring the live
// request code with them.

const PATHS = {
  sun: 'M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0M12 2v2M2 12h2M12 20v2M20 12h2M5 5l1 1M18 18l1 1M5 19l1-1M18 6l1-1',
  moon: 'M21 14a9 9 0 1 1-11-11A9 9 0 0 0 21 14Z',
  logo: 'M12 2 22 7 12 12 2 7Z M2 12l10 5 10-5 M2 17l10 5 10-5',
  overview: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  investigate: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
  change: 'M5 12h14M12 5v14',
  demos: 'M3 4h18v13H3zM12 17v4M8 21h8M10 8l5 3-5 3z',
  next: 'M9 6l6 6-6 6',
  back: 'M15 6l-6 6 6 6',
  network: 'M9 3h6v5H9zM12 8v4M5 16v-4h14v4M2 16h6v5H2zM16 16h6v5h-6z',
  dns: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M3 12h18M12 3q-8 9 0 18 8-9 0-18',
  security: 'M12 2l8 3v7q0 6-8 10-8-4-8-10V5zM9 11l2 2 4-4',
  servers: 'M3 4h18v6H3zM3 14h18v6H3zM6 7h1M6 17h1',
  play: 'M6 4l13 8-13 8Z',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3',
  menu: 'M3 6h18M3 12h18M3 18h18',
  close: 'M6 6l12 12M18 6 6 18',
}

export const Icon = ({ name }) => (
  <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d={PATHS[name]} />
  </svg>
)
export const Tag = ({ tone = 'ok', children }) => <span className={`pv-tag pv-${tone}`}>{children}</span>
export const Fact = ({ label, children }) => <div className="pv-fact"><span>{label}</span><b>{children}</b></div>
export const Meter = ({ value }) => <div className="pv-meter"><i style={{ width: `${value}%` }} /></div>
export const Fold = ({ title, open, children }) => <details className="pv-fold" open={open}><summary>{title}</summary><div>{children}</div></details>

/** A list on the left and the picked row's detail on the right. On a phone the
 *  detail is its own page, with Back to list. */
export function Split({ heading, rows, pick: wanted, open, onPick, onClose, foot, children }) {
  const pick = rowAt(rows, wanted)
  const list = useRef(null)
  const back = useRef(null)
  const moved = useRef(false)
  const buttons = () => [...list.current.querySelectorAll('.pv-row')]

  // Focus follows the phone's change of page. On a wide screen nothing is
  // hidden, so it stays on the row.
  useEffect(() => {
    if (!moved.current) return
    moved.current = false
    if (open) back.current.focus()
    else buttons()[pick]?.focus()
  }, [open, pick])

  const close = () => { moved.current = true; onClose() }
  const onKeyDown = (e) => {
    const all = buttons()
    const from = all.indexOf(document.activeElement)
    const to = { ArrowDown: from + 1, ArrowUp: from - 1, Home: 0, End: all.length - 1 }[e.key]
    if (from < 0 || to === undefined) return
    e.preventDefault()
    all[Math.min(all.length - 1, Math.max(0, to))].focus()
  }

  return (
    <section className={`pv-split${open ? ' pv-open' : ''}`} onKeyDown={(e) => { if (e.key === 'Escape' && open) close() }}>
      <div className="pv-list" ref={list} onKeyDown={onKeyDown}>
        {heading}
        {rows.map((r, i) => (
          <button
            key={r.id} type="button" className="pv-row" aria-pressed={i === pick}
            onClick={() => { moved.current = !!back.current && getComputedStyle(back.current.parentElement).display === 'none'; onPick(i) }}
          >
            {r.icon && <span className={`pv-sign pv-${r.tone ?? 'plain'}`}><Icon name={r.icon} /></span>}
            <span className="pv-fill">
              <b>{r.title}</b>
              <small className="pv-wide">{r.hint}</small>
              <small className="pv-phone">{r.phoneHint}</small>
            </span>
            <span className="pv-count">{r.value}</span>
            <Icon name="next" />
          </button>
        ))}
        {foot && <p className="pv-foot">{foot}</p>}
      </div>
      <div className="pv-detail" aria-live="polite">
        <button type="button" className="pv-text pv-phone" ref={back} onClick={close}><Icon name="back" />Back to list</button>
        {children}
      </div>
    </section>
  )
}

/** One network: how many addresses are left, and a square for each address. */
export function Capacity({ network: n, space, checked }) {
  const percent = usedPercent(n)
  const tone = percent >= 90 ? 'crit' : percent >= 70 ? 'warn' : 'ok'
  return (
    <>
      <div className="pv-city">
        <div><h2>{n.address}</h2><span>{n.site}</span></div>
        <Tag tone={tone}>{{ crit: 'Nearly full', warn: 'Watch closely', ok: 'Room available' }[tone]}</Tag>
      </div>
      <p className="pv-left"><span className="pv-big">{freeAddresses(n)}</span> addresses left</p>
      <div className={`pv-matrix${tone === 'ok' ? ' pv-roomy' : ''}`} aria-hidden="true">
        {Array.from({ length: n.size }, (_, i) => <i key={i} className={i < n.used ? '' : 'pv-free'} />)}
      </div>
      <div className={`pv-legend${tone === 'ok' ? ' pv-roomy' : ''}`}>
        <span><i />{n.used} of {n.size} used</span><span><i />{freeAddresses(n)} free</span>
      </div>
      <Fact label="Network use">{percent}% full</Fact>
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
