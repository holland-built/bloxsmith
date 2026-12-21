import { Component, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { IB_LOGO } from '../lib/ibLogo.js'
import { litPage, pagesIn, partOf, PARTS } from '../lib/parts.js'
import { checkSamples, samples } from '../lib/samples.js'
import { Fact, Fold, Icon, Tag } from './parts.jsx'
import { STOPS } from './stops.js'
import { clock, move, reopen, restore, skipAway, usedTime } from './tour.js'

const SAVED = 'bloxsmith.present'
const SEEN = 'bloxsmith.present.seen'
const NOTES = 'bloxsmith.present.notes'
const THEME = 'bloxsmith.present.theme'
const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven']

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

function ThemeButton({ dark, onFlip }) {
  const label = dark ? 'Light mode' : 'Dark mode'
  return <button type="button" className="frame-icon" title={label} aria-label={label} onClick={onFlip}><Icon name={dark ? 'sun' : 'moon'} /></button>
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

/** One tab of the app's frame. It is a link to a place in this demo. A page the
 *  demo has no stop for is only its name, so nothing here leads nowhere. */
function Tab({ id, label, lit, onOpen }) {
  if (!onOpen) return <a title="Not part of this demo">{label}</a>
  return <a href={`#${id}`} aria-current={lit ? 'page' : undefined} onClick={(e) => { e.preventDefault(); onOpen() }}>{label}</a>
}

/** The four parts across the top, as the app has them. */
function Parts({ part, ready, onGo, onDemos }) {
  const open = (p) => {
    if (p.id === 'demos') return onDemos
    const stop = STOPS.findIndex((s) => partOf(s.page) === p)
    return ready && stop >= 0 ? () => onGo(stop) : null
  }
  return <nav aria-label="Parts" className="frame-parts">{PARTS.map((p) => <Tab key={p.id} id={p.id} label={p.label} lit={p === part} onOpen={open(p)} />)}</nav>
}

/** The pages of that part, beside the title. Grid health is off, as it is in a new app. */
function Pages({ part, page, ready, onGo }) {
  const pages = pagesIn(part, (id) => id !== 'health-report')
  if (pages.length < 2) return null
  const lit = litPage(page)
  const open = (id) => {
    const stop = STOPS.findIndex((s) => s.page === id)
    return ready && stop >= 0 ? () => onGo(stop) : null
  }
  return <nav aria-label={`${part.label} pages`} className="frame-sub">{pages.map((p) => <Tab key={p.id} id={p.id} label={p.label} lit={p.id === lit} onOpen={open(p.id)} />)}</nav>
}

function Trouble({ title, problems }) {
  return (
    <div className="pv-box" role="alert">
      <h2>{title}</h2>
      <p>No real network will be used.</p>
      <ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul>
      <button type="button" className="pv-btn pv-outline" onClick={() => window.location.reload()}>Check again</button>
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
  const ready = checks.every((c) => c.ok)
  const minutes = Math.ceil((STOPS.at(-1)?.to ?? 0) / 60)
  const ended = tour.screen === 'ended'
  const resumes = tour.begun && !ended
  const problems = checks.flatMap((c) => c.problems.map((p) => `${c.title}: ${p}`))
  return (
    <>
      <div className="pv-start">
        <div>
          <h2>{ended ? (tour.complete ? 'Presentation complete' : 'Presentation ended') : `A ${minutes}-minute customer demo`}</h2>
          <p>{WORDS[STOPS.length]} stops · Sample data only · No changes to your network</p>
          {ended && <p>Ended at stop {tour.stop + 1} of {STOPS.length} · {clock(tour.used)} used</p>}
        </div>
        <div className="pv-tools">
          {resumes && <button type="button" className="pv-btn pv-primary" disabled={!ready} onClick={() => act('resume')}><Icon name="play" />Resume · Stop {tour.stop + 1}</button>}
          <button type="button" className={`pv-btn ${resumes ? 'pv-outline' : 'pv-primary'}`} disabled={!ready} onClick={() => act('start')}>
            {!resumes && <Icon name="play" />}{resumes ? 'Start again' : ended ? 'Replay' : 'Start'}
          </button>
        </div>
      </div>
      {!ready && <Trouble title="Some samples are broken, so Start is off" problems={problems} />}
      {CHECKING && ready && (
        <div className="pv-folds"><Fold title="Sample checks" open>{checks.map((c) => <Fact key={c.id} label={c.title}><Tag>Ready</Tag></Fact>)}</Fold></div>
      )}
      <table className="calm pv-stops" aria-label="The stops">
        <thead><tr><th scope="col">Stop</th><th scope="col">Part</th><th scope="col">What it shows</th><th scope="col">{ready ? 'Time' : 'Samples'}</th><th><span className="pv-said">Open</span></th></tr></thead>
        <tbody>
          {STOPS.map((s, i) => (
            <tr key={s.id}>
              <th scope="row">{i + 1}. {s.title}</th><td>{partOf(s.page).label}</td><td>{s.sample}</td>
              <td>{ready ? planned(s) : checks.find((c) => c.id === s.id).ok ? 'Ready' : 'Not ready'}</td>
              <td className="calm-act"><button type="button" disabled={!ready} onClick={() => act('go', { stop: i })}>Open<span className="pv-said">: {s.title}</span></button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}

/** At the end of the start page's title line: are the samples good, and the way back. */
function ReadyAnswer({ checks }) {
  const good = checks.filter((c) => c.ok).length
  return <><Tag tone={good === checks.length ? 'ok' : 'crit'}>{good} of {checks.length} samples ready</Tag><span className="ov-beside">Dallas · {samples.dateLong}</span><a className="pv-text" href="/#demos">Back to Demos</a></>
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
          <button type="button" className="pv-btn" onClick={() => act('back')}>Back</button>
          <button type="button" className="pv-btn" onClick={() => act('pause')}>{tour.paused ? 'Resume' : 'Pause'}</button>
          <button type="button" className="pv-btn" onClick={() => act('leave')}>Leave</button>
          <button type="button" className="pv-btn" onClick={() => act('end', { ok })}>End</button>
          <button type="button" className="pv-btn pv-primary pv-next" onClick={() => act('next', { ok })}>{tour.stop === STOPS.length - 1 ? 'Finish' : 'Next'}</button>
        </div>
      </div>
      <details open={notes} onToggle={onToggle}><summary><Icon name="next" />What to say</summary><p>“{stop.say}”</p></details>
      <div className="pv-progress" aria-hidden="true">{STOPS.map((s, i) => <i key={s.id} className={i <= tour.stop ? 'pv-reached' : ''} />)}</div>
    </section>
  )
}

export default function Present() {
  const [tour, setTour] = useState(() => reopen(restore(read('sessionStorage', SAVED), STOPS),
    performance.getEntriesByType('navigation')[0]?.type ?? 'reload', Number(read('sessionStorage', SEEN)), Date.now(), STOPS))
  const [dark, flip] = useDark()
  const checks = useMemo(() => checkSamples(STOPS.map((s) => s.id)), [])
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

  // The header and the bar stay in view, so what scrolls into view or sticks
  // below them needs the height of both. The header's own is --frame-top.
  useLayoutEffect(() => {
    const root = document.documentElement
    const measure = () => root.style.setProperty('--pv-bar', `${bar.current?.offsetHeight ?? 0}px`)
    const sizes = new ResizeObserver(measure)
    if (bar.current) sizes.observe(bar.current)
    measure()
    return () => sizes.disconnect()
  }, [presenting])

  const page = presenting ? stop.page : 'demos'
  const part = partOf(page)
  const onGo = (i) => act('go', { stop: i })
  return (
    <div className="frame-root">
      <div className="frame-col">
        <header className="frame-top">
          <div className="frame-brand"><span className="frame-logo"><img src={IB_LOGO} alt="" /></span><span>Bloxsmith</span></div>
          <Parts part={part} ready={ready} onGo={onGo} onDemos={() => { if (presenting) act('leave') }} />
          <div className="frame-tools">
            <span className="ov-need">Samples</span>
            <ThemeButton dark={dark} onFlip={flip} />
          </div>
        </header>
        {presenting && <PresenterBar tour={tour} ok={check.ok} act={act} label={label} bar={bar} />}
        <main className="frame-main">
          <div className="pv-page">
            <p role="status" className="pv-said">{presenting ? `Stop ${tour.stop + 1} of ${STOPS.length}, ${stop.title}` : ''}</p>
            <div className="page-head">
              <h1 className="page-title" tabIndex={-1} ref={title}>{heading}</h1>
              <Pages part={part} page={page} ready={ready} onGo={onGo} />
              <div className="page-end">{!presenting ? <ReadyAnswer checks={checks} /> : check.ok && stop.End && <stop.End data={samples} />}</div>
            </div>
            <p className="pv-paper">Sample data only. These are made-up figures, not readings from a real network.</p>
            {!presenting && <Readiness tour={tour} checks={checks} act={act} />}
            {presenting && !check.ok && <Trouble title="This sample could not be checked" problems={check.problems} />}
            {presenting && check.ok && (
              <StopGuard key={stop.id} onFail={() => act('fail')}>
                <stop.Body data={samples} view={{ pick: tour.pick, open: tour.open, onPick: (row) => act('pick', { row }), onClose: () => act('close') }} />
              </StopGuard>
            )}
          </div>
        </main>
        <footer className="frame-foot">
          <span className="frame-updated">{samples.dateShort} · Updated {samples.checkedAt}</span>
          <div className="frame-foot-end"><span>Made-up data. Nothing is read from or sent to Infoblox</span><span className="frame-permission"><Icon name="lock" />Look only</span></div>
        </footer>
      </div>
    </div>
  )
}
