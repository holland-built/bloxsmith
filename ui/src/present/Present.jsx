import { Component, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { checkSamples, samples } from '../lib/samples.js'
import { Fact, Fold, Icon, Tag } from './parts.jsx'
import { STOPS } from './stops.js'
import { clock, move, reopen, restore, skipAway, usedTime } from './tour.js'

const SAVED = 'bloxsmith.present'
const SEEN = 'bloxsmith.present.seen'
const NOTES = 'bloxsmith.present.notes'
const THEME = 'bloxsmith.present.theme'
const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven']
const MENU = [
  { id: 'overview', title: 'Overview', hint: 'Find urgent problems' },
  { id: 'investigate', title: 'Investigate', hint: 'Check names and IPs' },
  { id: 'change', title: 'Make a change', hint: 'Preview a job first' },
]

// Storage can be switched off in a browser; the page then works without memory.
const read = (store, key) => { try { return window[store].getItem(key) } catch { return null } }
const write = (store, key, value) => { try { window[store].setItem(key, value) } catch { /* no memory */ } }
const planned = ({ from, to }) => `${clock(from * 1000)}–${clock(to * 1000)}`

/** Light or dark for this tab. It starts as the live app has it (the script in
 *  present.html has already set that) and is kept apart from the app's setting,
 *  so a demo never changes how the live app looks. */
function useDark() {
  const [dark, setDark] = useState(() => (read('sessionStorage', THEME) ?? document.documentElement.getAttribute('data-theme')) === 'dark')
  useLayoutEffect(() => { document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light') }, [dark])
  const flip = () => {
    write('sessionStorage', THEME, dark ? 'light' : 'dark')
    setDark(!dark)
  }
  return [dark, flip]
}

function ThemeButton({ dark, onFlip, className }) {
  const label = dark ? 'Light mode' : 'Dark mode'
  return <button type="button" className={`pv-icon ${className}`} title={label} aria-label={label} onClick={onFlip}><Icon name={dark ? 'sun' : 'moon'} /></button>
}

function Clock({ tour }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (tour.since === null) return undefined
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [tour.since])
  return <span data-testid="time-used">{clock(usedTime(tour, now))} used</span>
}

/** The menu shows only places that exist here: stops, and this demo's start page. */
function Menu({ ready, onGo, onDemos }) {
  const places = ready ? MENU.map((m) => ({ ...m, stop: STOPS.findIndex((s) => s.nav === m.id) })).filter((m) => m.stop >= 0) : []
  return (
    <>
      <div className="pv-brand"><Icon name="logo" />Bloxsmith</div>
      <nav aria-label="Main menu">
        {places.map((m) => (
          <button key={m.id} type="button" onClick={() => onGo(m.stop)}><Icon name={m.id} /><span>{m.title}<small>{m.hint}</small></span></button>
        ))}
        <button type="button" className="pv-here" aria-current="page" onClick={onDemos}><Icon name="demos" /><span>Demos<small>Practise with samples</small></span></button>
      </nav>
    </>
  )
}

function MenuSheet({ onClose, ...menu }) {
  const sheet = useRef(null)
  useEffect(() => { sheet.current.showModal() }, [])
  // Close first, so the browser gives focus back to the Menu button.
  const then = (act) => (...args) => { sheet.current.close(); act(...args) }
  return (
    <dialog className="pv-sheet" aria-label="Menu" ref={sheet} onClose={onClose} onClick={(e) => { if (e.target === sheet.current) sheet.current.close() }}>
      <div>
        <button type="button" className="pv-icon" aria-label="Close menu" onClick={() => sheet.current.close()}><Icon name="close" /></button>
        <Menu {...menu} onGo={then(menu.onGo)} onDemos={then(menu.onDemos)} />
      </div>
    </dialog>
  )
}

function Trouble({ title, problems }) {
  return (
    <div className="pv-box" role="alert">
      <h2>{title}</h2>
      <p>No real network will be used.</p>
      <ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul>
      <button type="button" className="pv-outline" onClick={() => window.location.reload()}>Check again</button>
    </div>
  )
}

/** A stop that fails to draw says so in its place; the presenter bar stays. */
class StopGuard extends Component {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch() { this.props.onFail() }
  render() {
    return this.state.failed
      ? <Trouble title="This sample could not be shown" problems={['Go to another stop, or end the presentation.']} />
      : this.props.children
  }
}

// The address the Demos page's "Check readiness" opens.
const CHECKING = window.location.hash === '#readiness'

function Readiness({ tour, checks, act }) {
  const good = checks.filter((c) => c.ok).length
  const ready = good === checks.length
  const minutes = Math.ceil((STOPS.at(-1)?.to ?? 0) / 60)
  const ended = tour.screen === 'ended'
  const resumes = tour.begun && !ended
  const problems = checks.flatMap((c) => c.problems.map((p) => `${c.title}: ${p}`))
  return (
    <div className="pv-ready">
      <h2>{ended ? (tour.complete ? 'Presentation complete' : 'Presentation ended') : `A ${minutes}-minute customer demo`}</h2>
      <p>{WORDS[STOPS.length]} stops · Sample data only · No changes to your network</p>
      {ended && <p>Ended at stop {tour.stop + 1} of {STOPS.length} · {clock(tour.used)} used</p>}
      <div className="pv-box"><Tag tone={ready ? 'ok' : 'crit'}>{good} of {checks.length} samples ready</Tag> Dallas · {samples.dateLong}</div>
      {!ready && <Trouble title="Some samples are broken, so Start is off" problems={problems} />}
      <div className="pv-tools">
        {resumes && <button type="button" className="pv-primary" disabled={!ready} onClick={() => act('resume')}><Icon name="play" />Resume · Stop {tour.stop + 1}</button>}
        <button type="button" className={resumes ? 'pv-outline' : 'pv-primary'} disabled={!ready} onClick={() => act('start')}>
          {!resumes && <Icon name="play" />}{resumes ? 'Start again' : ended ? 'Replay' : 'Start'}
        </button>
        {ended && <a className="pv-outline" href="/#demos">Back to Demos</a>}
      </div>
      {CHECKING && ready && (
        <div className="pv-below"><Fold title="Sample checks" open>{checks.map((c) => <Fact key={c.id} label={c.title}><Tag>Ready</Tag></Fact>)}</Fold></div>
      )}
      <div className="pv-below">
        {STOPS.map((s, i) => (
          <button key={s.id} type="button" className="pv-row" disabled={!ready} onClick={() => act('go', { stop: i })}>
            <span className="pv-fill">{i + 1}. {s.title}</span>
            <small>{ready ? planned(s) : checks.find((c) => c.id === s.id).ok ? 'Ready' : 'Not ready'}</small>
          </button>
        ))}
      </div>
    </div>
  )
}

function PresenterBar({ tour, ok, act, label, bar }) {
  const [notes, setNotes] = useState(() => read('sessionStorage', NOTES) !== 'hidden')
  const stop = STOPS[tour.stop]
  const onToggle = (e) => {
    const { open } = e.currentTarget
    // The browser also reports the first drawing. Only a person's choice is kept.
    if (open === notes) return
    setNotes(open)
    write('sessionStorage', NOTES, open ? 'shown' : 'hidden')
  }
  return (
    <section className="pv-bar" aria-label="Presenter controls" ref={bar}>
      <div className="pv-controls">
        <b tabIndex={-1} ref={label}>Stop {tour.stop + 1} of {STOPS.length} · {planned(stop)}</b>
        <Clock tour={tour} />
        <div>
          <button type="button" onClick={() => act('back')}>Back</button>
          <button type="button" onClick={() => act('pause')}>{tour.paused ? 'Resume' : 'Pause'}</button>
          <button type="button" onClick={() => act('leave')}>Leave</button>
          <button type="button" onClick={() => act('end', { ok })}>End</button>
          <button type="button" className="pv-next" onClick={() => act('next', { ok })}>{tour.stop === STOPS.length - 1 ? 'Finish' : 'Next'}</button>
        </div>
      </div>
      <details open={notes} onToggle={onToggle}><summary>What to say</summary><p>“{stop.say}”</p></details>
      <div className="pv-progress" aria-hidden="true">{STOPS.map((s, i) => <i key={s.id} className={i <= tour.stop ? 'pv-reached' : ''} />)}</div>
    </section>
  )
}

export default function Present() {
  const [tour, setTour] = useState(() => reopen(restore(read('sessionStorage', SAVED), STOPS),
    performance.getEntriesByType('navigation')[0]?.type ?? 'reload', Number(read('sessionStorage', SEEN)), Date.now(), STOPS))
  const [menu, setMenu] = useState(false)
  const [dark, flip] = useDark()
  const checks = useMemo(() => checkSamples(STOPS.map((s) => s.id)), [])
  const header = useRef(null)
  const bar = useRef(null)
  const label = useRef(null)
  const title = useRef(null)
  const shown = useRef(`${tour.screen} ${tour.stop}`)

  const act = (type, more) => {
    const action = { type, now: Date.now(), ...more }
    setTour((t) => move(t, action, STOPS))
  }
  useEffect(() => { write('sessionStorage', SAVED, JSON.stringify(tour)) }, [tour])
  // Time spent back in the app is not presenting time. A browser may keep this
  // page ready and show it again without loading it: that is `persisted`.
  useEffect(() => {
    const left = () => write('sessionStorage', SEEN, String(Date.now()))
    const shown = (e) => { if (e.persisted) setTour((t) => skipAway(t, Number(read('sessionStorage', SEEN)), Date.now())) }
    window.addEventListener('pagehide', left)
    window.addEventListener('pageshow', shown)
    return () => { window.removeEventListener('pagehide', left); window.removeEventListener('pageshow', shown) }
  }, [])

  const presenting = tour.screen === 'stop'
  const stop = STOPS[tour.stop]
  const ready = checks.every((c) => c.ok)
  const check = checks.find((c) => c.id === stop?.id)
  const heading = presenting ? stop.title : 'Present a demo'

  // A new screen starts at the top. Focus moves only when the button that was
  // pressed is gone: Next keeps it, so a presenter can press Enter again.
  useEffect(() => {
    const now = `${tour.screen} ${tour.stop}`
    if (shown.current === now) return
    const sameScreen = shown.current.split(' ')[0] === tour.screen
    shown.current = now
    window.scrollTo(0, 0)
    if (!sameScreen) (presenting ? label : title).current.focus({ preventScroll: true })
  }, [tour.screen, tour.stop, presenting])
  useEffect(() => { document.title = `${heading} · Bloxsmith` }, [heading])

  // The header and the bar stay in view, so anything that scrolls into view or
  // sticks below them needs their real heights.
  useLayoutEffect(() => {
    const root = document.documentElement
    const measure = () => {
      root.style.setProperty('--pv-header', `${header.current?.offsetHeight ?? 0}px`)
      root.style.setProperty('--pv-presenter', `${bar.current?.offsetHeight ?? 0}px`)
    }
    const sizes = new ResizeObserver(measure)
    for (const el of [header.current, bar.current]) if (el) sizes.observe(el)
    measure()
    return () => sizes.disconnect()
  }, [presenting])

  const menuProps = { ready, onGo: (i) => act('go', { stop: i }), onDemos: () => { if (presenting) act('leave') } }
  return (
    <div className={presenting ? 'pv-presenting' : undefined}>
      <aside><Menu {...menuProps} /></aside>
      {menu && <MenuSheet {...menuProps} onClose={() => setMenu(false)} />}
      <header ref={header}>
        {/* The theme button is drawn twice and shown once: in this top row on a
            small screen, after the other links on a wide one. That keeps the
            Tab order the same as the order on screen. */}
        <div className="pv-top">
          <span className="pv-mark"><Icon name="logo" /></span>
          <button type="button" className="pv-icon" aria-label="Menu" title="Menu" onClick={() => setMenu(true)}><Icon name="menu" /></button>
          <ThemeButton dark={dark} onFlip={flip} className="pv-theme" />
        </div>
        <div className="pv-context">
          <a href="/"><Icon name="network" />My real network</a>
          <span className="pv-chosen"><Icon name="demos" />Demos and practice</span>
          <span className="pv-tag pv-warn"><Icon name="lock" />Samples · Look only</span>
          <span className="pv-date">{samples.dateShort}<span className="pv-wide"> · {samples.checkedAt}</span></span>
        </div>
        <ThemeButton dark={dark} onFlip={flip} className="pv-theme-wide" />
      </header>
      <main>
        {presenting && <PresenterBar tour={tour} ok={check.ok} act={act} label={label} bar={bar} />}
        <p role="status" className="pv-said">{presenting ? `Stop ${tour.stop + 1} of ${STOPS.length}, ${stop.title}` : ''}</p>
        <h1 tabIndex={-1} ref={title}>{heading}</h1>
        <p className="pv-paper">Sample data only. These are made-up figures, not readings from a real network.</p>
        {!presenting && <Readiness tour={tour} checks={checks} act={act} />}
        {presenting && !check.ok && <Trouble title="This sample could not be checked" problems={check.problems} />}
        {presenting && check.ok && (
          <StopGuard key={stop.id} onFail={() => act('fail')}>
            <stop.Body data={samples} view={{ pick: tour.pick, open: tour.open, onPick: (row) => act('pick', { row }), onClose: () => act('close') }} />
          </StopGuard>
        )}
      </main>
    </div>
  )
}
