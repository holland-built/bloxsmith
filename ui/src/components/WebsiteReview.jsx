import { useCallback, useEffect, useRef, useState } from 'react'
import Button from './ax/Button.jsx'
import WizardAccess from './WizardAccess.jsx'
import { checkSite, clearBlock, sendBlock, settleBlock, useBlock } from '../lib/websiteBlock.js'
import { useReadOnly } from '../lib/writeTarget.js'
import { useRefGate } from '../lib/refGate.js'
import { writeAfter } from '../lib/via.js'
import './WebsiteReview.css'

const WAY = 'Goes through the Infoblox MCP when this account allows it, otherwise through the Infoblox API.'
const TITLE = { block: 'Block this website', unblock: 'Unblock this website' }
const NEXT = { block: 'unblock', unblock: 'block' }
const stillCovered = (above, site) => `${above} is on this list too, so ${site} stays covered.`

// One website's change: check the list, review it, confirm, result. Search shows
// it in the website card, Security in a side panel. It reads the list each time
// it is asked, so a review never rests on what an earlier one saw. An older
// result stays until that check has answered, and Cancel goes back to it.
export default function WebsiteReview({ site, start = 'block', onClose, onCheck, focusFirst = false, inline = false }) {
  const account = useReadOnly()
  const last = useBlock(site)
  // The search card opens on its last result; a Security row's button asks again.
  const [asking, setAsking] = useState(() => !last || (!inline && last.state !== 'sending'))
  const entry = last && (!asking || last.state === 'sending') ? last : null
  const [action, setAction] = useState(entry?.action ?? start)
  const [reading, setReading] = useState({ state: 'checking' })
  const asked = useRef(0)
  const box = useRef(null)
  // Only the newest check counts, and none that was asked before the account moved.
  const check = useCallback(async (next) => {
    const mine = ++asked.current
    if (next) setAction(next)
    setAsking(true)
    setReading({ state: 'checking' })
    const r = await checkSite(site)
    if (mine !== asked.current) return
    settleBlock(site, r)
    setReading(r)
  }, [site])
  const stop = useCallback(() => { asked.current++ }, []) // the answer on its way counts no more
  const drop = (why) => { asked.current++; setReading({ state: 'again', why }) }
  const first = useRef(asking)
  useEffect(() => { if (first.current) check(); return stop }, [check, stop])

  useEffect(() => {
    const moved = () => drop('The account was switched.')
    window.addEventListener('bx:tenant-changed', moved)
    return () => window.removeEventListener('bx:tenant-changed', moved)
  }, [])
  // A review belongs to the account and the permission it was made with.
  const was = useRef(null)
  const ready = reading.state === 'ready'
  useEffect(() => {
    if (account.read !== 'known') return
    const before = was.current
    const held = account.readOnly || account.partOff
    was.current = { id: account.id, readOnly: held }
    if (!ready) return
    if (account.id && reading.account !== account.id) {
      drop('The account was switched.')
      window.dispatchEvent(new Event('bx:write-target'))
    } else if (before?.readOnly && !held) drop('Changes are allowed now.')
  }, [account.read, account.id, account.readOnly, account.partOff, ready, reading.account])

  // The pressed button is gone in the next part: keep the keyboard in the box,
  // but never take it from somewhere else on the page.
  const part = entry ? `sent-${entry.state}` : reading.state
  const opened = useRef(focusFirst)
  useEffect(() => {
    if (opened.current || document.activeElement === document.body) box.current?.focus({ preventScroll: !opened.current })
    opened.current = false
  }, [part])

  // In the side panel the result stays on the event's own row.
  const close = () => { if (inline) clearBlock(site); onClose() }
  const cancel = () => {
    if (!inline || !last) return onClose()
    stop()
    setAsking(false)
  }
  const again = (next) => { onCheck?.(); check(next) }
  const send = () => { setAsking(false); sendBlock({ site, action, reading, accountName: account.name }) }
  const onKeyDown = (e) => {
    if (!inline || entry || e.key !== 'Escape' || e.defaultPrevented) return
    e.stopPropagation()
    cancel()
  }
  return (
    <div ref={box} tabIndex={-1} className="site-box" role="group" data-website-review={part} onKeyDown={onKeyDown}
      aria-label={TITLE[entry?.action ?? action]}>
      {entry
        ? <Result {...{ site, entry, account, check: again, close }} />
        : <Review {...{ site, action, reading, account, check, setAction, close, cancel, send }} />}
    </div>
  )
}

function Review({ site, action, reading, account, check, setAction, close, cancel: back, send }) {
  const gate = useRefGate()
  const title = <h3>{TITLE[action]}</h3>
  const cancel = <Button onClick={back} label="Cancel" />
  if (reading.state === 'checking') return <>{title}<p role="status" className="site-quiet">Checking the list and the policies that use it…</p><div className="site-buttons">{cancel}</div></>
  if (reading.state === 'again') return <>{title}<p role="status">{reading.why} Preview again before you change anything.</p>
    <div className="site-buttons"><Button variant="primary" onClick={() => check()} label="Preview again" />{cancel}</div></>
  if (reading.state === 'unset') return <>{title}<p className="site-note">No list of blocked websites is set up for this Bloxsmith, so it can’t be done here. You can pick or make a list yourself.</p>
    <div className="site-buttons">{!account.partOff && <a className="text-link underline" href="#lists">Block or allow websites</a>}{cancel}</div></>
  if (reading.state === 'failed') return <>{title}<p role="alert" className="site-note" data-tone="crit">The list could not be read, so nothing can be changed yet. {reading.why}</p>
    <div className="site-buttons"><Button variant="primary" onClick={() => check()} label="Check again" />{cancel}</div></>

  const block = action === 'block'
  const { name, policies, listed, neverAdd, coveredBy } = reading
  const nothingToDo = listed === block
  const facts = [['Website', site], ['List', name],
    ...(policies?.length ? [[policies.length === 1 ? 'Policy that uses this list' : 'Policies that use this list', policies.join(', ')]] : []),
    ['Account', account.name && account.name !== 'This tenant' ? account.name : reading.account]]
  const known = account.read === 'known'
  return <>
    {title}
    {nothingToDo
      ? <p role="status" className="site-note" data-tone="ok">{block ? `${site} is already on ${name}, so there is nothing to add.` : `${site} is not on ${name}, so there is nothing to remove.`}</p>
      : <p role="status">{block ? <>This adds <strong>{site}</strong> to the list <strong>{name}</strong>.</> : <>This takes <strong>{site}</strong> off the list <strong>{name}</strong>.</>} Nothing has changed yet.</p>}
    <dl className="site-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
    {policies === null && <p className="site-note">Which policies: not known</p>}
    {policies?.length === 0 && <p className="site-note">No policy uses this list, so being on it does not block anything yet.</p>}
    {policies?.length > 0 && <p className="site-quiet">Each policy’s own rule for this list decides what happens to the website.</p>}
    {!nothingToDo && block && <p className="site-quiet">This also covers every name under it.</p>}
    {!nothingToDo && !block && !coveredBy && <p className="site-quiet">Names under it come off too, unless they have their own entry on the list.</p>}
    {coveredBy && <p className="site-note">{block ? `${coveredBy} is already on this list, and it covers ${site} too.` : stillCovered(coveredBy, site)}</p>}
    {listed === null && <p className="site-note">Bloxsmith could not tell whether {site} is already on this list.</p>}
    {block && neverAdd && <p className="site-note">{site} matches your list of websites never to add. Make sure you want it blocked.</p>}
    {block && neverAdd === null && <p className="site-quiet">Your list of websites never to add could not be read, so it was not checked.</p>}
    {nothingToDo ? (
      <div className="site-buttons"><Button onClick={() => setAction(NEXT[action])} label={TITLE[NEXT[action]]} /><Button onClick={close} label="Close" /></div>
    ) : <>
      {known && account.readOnly && <WizardAccess again />}
      {!account.readOnly && gate.box}
      {account.partOff && <p role="status" className="site-note">{account.off}. Turn it on under Parts and settings to change the list.</p>}
      {account.read === 'failed' && <p role="alert">Could not check whether this account allows changes.</p>}
      <div className="site-buttons">
        {account.read === 'failed' ? <Button variant="primary" onClick={account.reload} label="Check again" />
          : <Button variant="primary" disabled={account.blocked || gate.blocked}
            label={account.readOnly ? 'Preview only, changes are off' : block ? 'Add it to the list' : 'Take it off the list'}
            // The second half of a double-click on the button before this one is no confirmation.
            onClick={(e) => { if (!(e?.detail > 1)) send() }} />}
        {cancel}
      </div>
      {!account.readOnly && gate.blocked && <p className="site-quiet">Add a change reference to {action}.</p>}
      <p className="site-quiet">{WAY}</p>
    </>}
  </>
}

function Result({ site, entry, account, check, close }) {
  const { state, action, list, text, at } = entry
  const block = action === 'block'
  const title = <h3>{TITLE[action]}</h3>
  if (state === 'sending') return <>{title}<p role="status">{block ? `Adding ${site} to ${list}…` : `Taking ${site} off ${list}…`}</p></>
  // Made on an account that is no longer the one in use: it can be read, not acted on.
  const elsewhere = account.read === 'known' && !!account.id && account.id !== entry.account
  const where = elsewhere ? ` This was on ${entry.accountName || entry.account}, not on the account in use now.` : ''
  const when = new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  const closeBtn = <Button onClick={close} label="Close" />
  const history = account.partOff ? null : <a className="text-link underline" href="#audit">See it in History</a>
  if (state === 'done') return <>{title}
    <p role="status" className="site-note" data-tone="ok">{block ? `${site} is on ${list} now.` : `${site} is off ${list} now.`} Checked {when}.{where}</p>
    {!block && entry.coveredBy && <p className="site-note">{stillCovered(entry.coveredBy, site)}</p>}
    {writeAfter(entry.via) && <p className="site-quiet">{writeAfter(entry.via)}</p>}
    <div className="site-buttons">{!elsewhere && <Button onClick={() => check(NEXT[action])} label={TITLE[NEXT[action]]} />}{closeBtn}{history}</div></>
  if (state === 'unsure') return <>{title}
    <p role="alert" className="site-note">{text} Infoblox may have {block ? 'added' : 'removed'} it. Check the list.{where}</p>
    <div className="site-buttons">{!elsewhere && <Button variant="primary" onClick={() => check(action)} label="Check the list" />}{closeBtn}{history}</div></>
  return <>{title}
    <p role="alert" className="site-note" data-tone="crit">{text}{where}</p>
    <div className="site-buttons">{!elsewhere && <Button variant="primary" onClick={() => check(action)} label="Preview again" />}{closeBtn}</div></>
}
