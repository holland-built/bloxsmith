import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useApi } from '../lib/api.js'
import DemoSettingsForm from './DemoSettingsForm.jsx'
import { useGroups } from '../lib/groups.js'
import { dialogKeyDown } from '../lib/focusTrap.js'
import { FOCUS_RING } from './ui.jsx'
import Button from './ax/Button.jsx'
import './wizard.css'
import './setup-checklist.css'
const WizardAccess = lazy(() => import('./WizardAccess.jsx'))
const AiProviderForm = lazy(() => import('./AiProviderForm.jsx'))

// "Finish setting up": the optional setup after the first Infoblox key. It
// opens from Settings > Connections > Setup checklist. Nothing here is required,
// and every form is the same one its usual page uses, so a setting has one home.
// It looks like the step-by-step jobs, but any item opens at any time, and it
// keeps no step in the address, because another page is open underneath.

const linkBtn = 'text-note font-medium text-link underline underline-offset-2'

// What is known of one saved setting. A read that failed, also the one after a
// save, is not "Not set up yet".
const readState = (api, done) => (api.error ? 'failed' : !api.data ? 'checking' : done ? 'set' : 'not-set')
const WORDS = { checking: 'Checking…', failed: 'Could not check', 'not-set': 'Not set up yet' }

export default function SetupChecklist({ onClose, onOpenBrand, brandOpen }) {
  const panelRef = useRef(null)
  const headingRef = useRef(null)
  const [openId, setOpenId] = useState('access')
  const vault = useApi('/api/vault/status')
  const { demos: demoOn, automation } = useGroups()
  const demo = useApi(demoOn ? '/api/demo/status' : null)
  const brand = useApi('/api/brand')
  const templates = useApi(automation ? '/api/templates' : null)

  useEffect(() => { panelRef.current?.focus() }, [])
  // The logo dialog is App's; read the brand again once it closes.
  const brandWasOpen = useRef(brandOpen)
  useEffect(() => {
    if (brandWasOpen.current && !brandOpen) brand.refetch()
    brandWasOpen.current = brandOpen
  }, [brandOpen, brand])

  const inContainer = !!vault.data?.inContainer
  const demoReady = !!demo.data?.settings?.hasJoinToken && (demo.data?.problems || []).length === 0
  const brandName = brand.data?.name || brand.data?.domain || ''

  const items = [
    { id: 'access', title: 'Look only, or allow changes', why: 'Choose whether this account can make changes.',
      api: vault, done: !!vault.data?.ready, doneText: 'Your connection works; review its permission here',
      body: () => <Suspense fallback={<p>Checking…</p>}><WizardAccess named /></Suspense> },
    { id: 'ai', title: 'AI answers', why: 'Ask questions in plain words. Everything else works without it.',
      api: vault, done: !!vault.data?.llm?.hasKey, doneText: 'AI connection saved',
      body: () => <Suspense fallback={<p>Loading…</p>}><AiProviderForm llm={vault.data?.llm} inContainer={inContainer} idPrefix="setup-ai" onSaved={vault.refetch} /></Suspense> },
    demoOn && { id: 'demo', title: 'Demo server', why: 'Prepare a DNS server for customer demos.',
      api: demo, done: demoReady, doneText: 'Saved and ready',
      body: () => (!vault.data ? <p>{vault.error ? 'Could not check how Bloxsmith is installed.' : 'Checking…'}</p> : inContainer ? (
        <p data-setup-docker="">
          The demo server needs the desktop version of Bloxsmith. This copy runs in Docker, which cannot reach
          Proxmox or run OpenTofu. The README&rsquo;s Demo server section shows how to install the desktop version.
        </p>
      ) : <DemoSettingsForm st={demo.data} onSaved={demo.refetch} />) },
    { id: 'brand', title: 'Logo and company name', why: 'Shown at the top of every page and on reports.',
      api: brand, done: !!brandName, doneText: brandName,
      body: () => <div><Button onClick={onOpenBrand} label="Open logo and company name" /></div> },
    automation && { id: 'templates', title: 'Site templates', why: 'Choose a saved plan for a branch office.',
      api: templates, done: Array.isArray(templates.data) && templates.data.some((t) => t.type === 'site' && t.valid), doneText: 'Site templates are ready',
      body: () => <a className={linkBtn} href="#automate?job=branch" onClick={onClose}>Open Build a site</a> },
  ].filter(Boolean)
  // A part can be switched off while its item is open.
  const at = Math.max(0, items.findIndex((i) => i.id === openId))
  const item = items[at]
  const last = at === items.length - 1
  const state = readState(item.api, item.done)
  const show = (n) => { setOpenId(items[n].id); requestAnimationFrame(() => headingRef.current?.focus()) }

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-[var(--color-scrim)] px-4" onKeyDown={(e) => dialogKeyDown(e, panelRef.current, onClose)}>
      <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby="setup-title" tabIndex={-1} data-setup-checklist="" className="setup-box wizard">
        <div className="setup-head">
          <div>
            <h2 id="setup-title">Finish setting up</h2>
            <p>Bloxsmith works already. Everything here is optional, and you can open it again from Settings, under Connections.</p>
          </div>
          <button type="button" className={`setup-close ${FOCUS_RING}`} onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="wizard-split">
          <div className="wizard-side">
            <ul className="wizard-bar" aria-label="Setup items">
              {items.map((i, n) => {
                const is = readState(i.api, i.done)
                return (
                  <li key={i.id} data-setup-item={i.id} aria-current={n === at ? 'step' : undefined}>
                    <button type="button" className={FOCUS_RING} onClick={() => show(n)}>
                      <span className="wizard-num" aria-hidden="true">{n + 1}</span>
                      <span className="wizard-step-name"><span className="setup-name">{i.title}</span>{' '}
                        <span className="setup-state" data-setup-state={is}>{is === 'set' ? `✓ ${i.doneText}` : WORDS[is]}</span></span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
          <div className="wizard-main">
            <section className="wizard-question" data-setup-open={item.id} aria-labelledby="setup-item-title">
              <div className="wizard-body">
                <h3 id="setup-item-title" ref={headingRef} tabIndex={-1} className="setup-title">{item.title}</h3>
                <p>{item.why}</p>
                {state === 'failed' && <p role="alert">Could not check this. <button type="button" className={linkBtn} onClick={() => item.api.refetch()}>Try again</button></p>}
                {/* Keyed, so one item's typing never shows in the next. */}
                <div key={item.id}>{item.body()}</div>
              </div>
            </section>
            <div className="wizard-nav">
              <button type="button" className={`wizard-back ${FOCUS_RING}`} disabled={at === 0} onClick={() => show(at - 1)}>Back</button>
              <div className="wizard-next">
                {!last && <button type="button" className={`wizard-back ${FOCUS_RING}`} onClick={onClose}>Finish</button>}
                {last ? <button type="button" className={`wizard-primary ${FOCUS_RING}`} onClick={onClose}>Finish</button>
                  : <button type="button" className={`wizard-primary ${FOCUS_RING}`} onClick={() => show(at + 1)}>{state === 'set' ? 'Next' : 'Do this later'}</button>}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
