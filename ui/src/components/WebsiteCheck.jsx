import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import Button from './ax/Button.jsx'
import { useReadOnly } from '../lib/writeTarget.js'
import { isWebsite, siteOf, useBlock } from '../lib/websiteBlock.js'
import './WebsiteCheck.css'

const WebsiteReview = lazy(() => import('./WebsiteReview.jsx'))

// The website card on a search result. It asks Infoblox nothing until Block this
// website is pressed, then shows the list and its policies before anything is
// sent. `off` says why blocking is not offered on this result. `minor` is for a
// name inside the network: the page has already named it, so the card is only
// the offer, and not the main button.
export default function WebsiteCheck({ q, off, minor = false }) {
  const site = siteOf(q)
  return isWebsite(q) ? <WebsiteCard key={site.toLowerCase()} site={site} off={off} minor={minor} /> : null
}

function WebsiteCard({ site, off: older, minor }) {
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
          {name && name !== 'This tenant' && <p className="site-account">{name}</p>}
          <Button variant={minor ? 'secondary' : 'primary'} disabled={!!off} onClick={() => setOpen(true)} label="Block this website" data-site-open="" />
          <p>{off || 'You see the list and the policies that use it first. Nothing changes until you confirm.'}</p>
        </div>
      )}
    </section>
  )
}
