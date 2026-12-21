import { useEffect, useRef, useState } from 'react'
import TextInput from './ax/TextInput.jsx'
import { BrandLogoImg } from './BrandLogo.jsx'
import { IB_LOGO } from '../lib/ibLogo.js'
import { FIELD_CLS } from './ui.jsx'
import { MACHINE_TEXT } from '../lib/machineText.js'
import { trapTab } from '../lib/focusTrap.js'
import { tokenFetch } from '../lib/authFetch.js'

function downloadLogo(src) {
  if (src.startsWith('data:')) {
    const a = document.createElement('a')
    a.href = src
    a.download = 'logo.png'
    a.click()
  } else {
    fetch(src)
      .then((r) => r.blob())
      .then((blob) => {
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = 'logo.png'
        document.body.appendChild(a)
        a.click()
        document.body.removeChild(a)
        URL.revokeObjectURL(url)
      })
      .catch(() => window.open(src, '_blank'))
  }
}

function extractDomain(url) {
  const s = url.trim().replace(/^https?:\/?\/?/i, '').replace(/^www\./i, '').split('/')[0].split('?')[0]
  try {
    return new URL('https://' + s).hostname.replace(/^www\./i, '')
  } catch {
    return s
  }
}

const inCls =
  `${FIELD_CLS} w-full`

// The name and logo dialog. Fetched when it is opened (App.jsx): no page needs
// it to draw.
export default function BrandEdit({ onClose, onSaved }) {
  const [domain, setDomain] = useState('')
  const [name, setName] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [currentSrc, setCurrentSrc] = useState('')
  const panelRef = useRef(null)

  // Focus goes back to whatever opened the dialog once it is gone. Read while
  // rendering, because by the time any effect runs autoFocus has already moved
  // focus onto the first input.
  const [opener] = useState(() => (typeof document !== 'undefined' ? document.activeElement : null))
  // Only on a real close: StrictMode (development) runs this cleanup once right
  // after mount and remounts at once, and that blip must not move focus.
  const mountedRef = useRef(false)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      setTimeout(() => { if (!mountedRef.current) opener?.focus?.() }, 0)
    }
  }, [opener])

  // The saved values fill in only what the person has not typed in yet, however
  // late they arrive.
  const typed = useRef({})
  useEffect(() => {
    const fill = (b) => {
      if (!typed.current.domain) setDomain(b?.domain || localStorage.getItem('orgDomain') || '')
      if (!typed.current.name) setName(b?.name || localStorage.getItem('orgName') || '')
    }
    fetch('/api/brand', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then(fill, () => fill(null))
  }, [])

  useEffect(() => {
    const h = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])

  const dm = extractDomain(domain)

  const save = async () => {
    setErr('')
    setBusy(true)
    try {
      const r = await tokenFetch('/api/brand', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain: dm, name }),
      })
      if (!r.ok) {
        setErr('Could not save brand settings.')
        setBusy(false)
        return
      }
      localStorage.setItem('orgDomain', dm)
      localStorage.setItem('orgName', name)
      setBusy(false)
      onSaved?.()
      onClose()
    } catch {
      setErr('Network error — could not save.')
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-[var(--color-scrim)] px-4" onClick={onClose} onKeyDown={(e) => trapTab(e, panelRef.current)}>
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="brand-edit-title"
        className="w-[380px] max-w-full bg-card border border-card-border rounded-surface p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center mb-4">
          <h2 id="brand-edit-title" className="text-copy font-semibold">Logo &amp; company name</h2>
          <span className="flex-1" />
          <button className="text-muted text-copy" onClick={onClose} aria-label="Close">✕</button>
        </div>

        <label htmlFor="brand-edit-domain" className="block text-note text-dim mb-1">Company domain</label>
        <TextInput {...MACHINE_TEXT} id="brand-edit-domain" className={inCls} value={domain} onChange={(e) => { typed.current.domain = true; setDomain(e.target.value) }} placeholder="infoblox.com" autoFocus />

        <label htmlFor="brand-edit-name" className="block text-note text-dim mt-3 mb-1">Display name</label>
        <TextInput
          id="brand-edit-name"
          className={inCls}
          value={name}
          onChange={(e) => { typed.current.name = true; setName(e.target.value) }}
          onKeyDown={(e) => { if (e.key === 'Enter') save() }}
          placeholder="Acme Corp"
        />

        <div className="flex items-center gap-2 mt-3">
          <BrandLogoImg
            domain={dm}
            title="logo preview"
            className="w-7 h-7 rounded-mark object-contain bg-field p-0.5"
            onSrcChange={setCurrentSrc}
          />
          <span className="text-note text-dim">{dm || 'preview'}</span>
          <span className="flex-1" />
          <button
            className="px-2 py-1 rounded-control border border-border text-note text-muted hover:text-txt hover:border-border-hover"
            onClick={() => downloadLogo(currentSrc || IB_LOGO)}
          >
            Download
          </button>
        </div>

        {err && <div role="alert" className="mt-2 text-note text-crit">{err}</div>}

        <div className="flex gap-2 mt-4">
          <button
            className="flex-1 px-2.5 py-1.5 rounded-control bg-accent border border-accent text-on-accent text-copy disabled:opacity-50"
            onClick={save}
            disabled={busy}
          >
            {busy ? 'Saving…' : 'Save brand'}
          </button>
          <button className="px-2.5 py-1.5 rounded-control border border-border text-copy text-field-txt" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  )
}
