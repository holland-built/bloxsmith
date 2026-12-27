import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import Button from './ax/Button.jsx'
import { formatTime, formatWhen } from '../lib/dates.js'
import { useReadOnly } from '../lib/writeTarget.js'
import { isWebsite, siteOf, useBlock } from '../lib/websiteBlock.js'
import './WebsiteCheck.css'

const WebsiteReview = lazy(() => import('./WebsiteReview.jsx'))

// The website card on a search result. It asks Infoblox nothing until Block this
// website is pressed, then shows the list and its policies before anything is
// sent. `off` says why blocking is not offered on this result. `minor` is for a
// name inside the network: the page has already named it, so the card is only
// the offer, and not the main button. `prior` ({ at, policy }) is a request
// Infoblox already blocked, from Security's details: the card says so first,
// and Block is then a plain button, not the main one (UX round 5).
export default function WebsiteCheck({ q, off, minor = false, prior = null }) {
  const site = siteOf(q)
  return isWebsite(q) ? <WebsiteCard key={site.toLowerCase()} site={site} off={off} minor={minor} prior={prior} /> : null
}

// "Request blocked by CommercialPolicy at 7:46 PM." The day is named unless it was today.
export function priorLine({ at, policy }) {
  const when = new Date(at)
  const time = when.toDateString() === new Date().toDateString() ? formatTime(when) : formatWhen(when)
  return `Request blocked${policy ? ` by ${policy}` : ''} at ${time}.`
}

function WebsiteCard({ site, off: older, minor, prior }) {
  const [open, setOpen] = useState(false)
  const entry = useBlock(site)
  const { name, partOff, off: why } = useReadOnly()
  const off = older || (partOff ? `${why}, so a website cannot be blocked from here.` : '')
  const card = useRef(null)
  const closed = useRef(false)
  // An older result on screen is no ground for a change; one already sent still shows.
  const shown = entry?.state === 'sending' || (!off && (open || !!entry))
  useEffect(() => { if (off) setOpen(false) }, [off])
  useEffect(() => {
    if (shown || !closed.current) return
    closed.current = false
    card.current?.querySelector('[data-site-open]')?.focus()
  }, [shown])
  return (
    <section ref={card} className="site-card" data-website-check="" aria-label={`Website ${site}`}>
      {!minor && <><span className="site-tag">Website</span>
      <h2>{site}</h2></>}
      {shown ? (
        <Suspense fallback={<p role="status" className="site-start">Loading the check…</p>}>
          <WebsiteReview site={site} focusFirst={open} inline onCheck={() => setOpen(true)} onClose={() => { closed.current = true; setOpen(false) }} />
        </Suspense>
      ) : (
        <div className="site-start">
          {prior && <p className="site-prior" data-site-prior="">{priorLine(prior)}</p>}
          {name && name !== 'This tenant' && <p className="site-account">{name}</p>}
          <Button variant={minor || prior ? 'secondary' : 'primary'} disabled={!!off} onClick={() => setOpen(true)} label="Block this website" data-site-open="" />
          <p>{off || 'You see the list and the policies that use it first. Nothing changes until you confirm.'}</p>
        </div>
      )}
    </section>
  )
}
