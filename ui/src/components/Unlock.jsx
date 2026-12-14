// Asks for the passphrase of a locked vault (VaultGate.jsx). Its own file, so a
// visit that needs no passphrase does not download it.
import { useRef, useState } from 'react'
import TextInput from './ax/TextInput.jsx'
import GateScreen, { btnCls } from './GateScreen.jsx'
import { FieldError, FIELD_CLS } from './ui.jsx'
import { vpost } from '../lib/authFetch.js'

const inCls =
  `${FIELD_CLS} w-full`

export default function Unlock({ onDone }) {
  const [p, setP] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmReset, setConfirmReset] = useState(false)
  const [resetErr, setResetErr] = useState('')

  const passRef = useRef(null)
  const go = async () => {
    if (!p) {
      setErr('Enter your passphrase.')
      passRef.current?.focus()
      return
    }
    setErr('')
    setBusy(true)
    const { ok, data } = await vpost('/api/vault/unlock', { passphrase: p })
    setBusy(false)
    if (ok && data.ok) onDone()
    else setErr(data.error || 'Unlock failed.')
  }

  return (
    <GateScreen>
      <div className="text-copy font-semibold mb-5">Bloxsmith</div>
      <h1 className="text-copy font-semibold mb-2">Unlock vault</h1>
      <p className="text-note leading-relaxed text-muted mb-4">Enter your passphrase to decrypt your saved account keys.</p>
      <label className="block text-note text-dim mb-1" htmlFor="vu-pass">Passphrase</label>
      <TextInput
        id="vu-pass"
        ref={passRef}
        className={inCls}
        type="password"
        autoComplete="current-password"
        value={p}
        onChange={(e) => { setP(e.target.value); if (err) setErr('') }}
        onKeyDown={(e) => e.key === 'Enter' && go()}
        aria-invalid={err ? true : undefined}
        aria-describedby={err ? 'vu-err' : undefined}
        autoFocus
      />
      {err && <div className="mt-2"><FieldError id="vu-err" alert>{err}</FieldError></div>}
      <button className={btnCls} onClick={go} disabled={busy}>
        {busy ? 'Unlocking…' : 'Unlock'}
      </button>
      <div className="text-center mt-3.5">
        <button
          className="bg-transparent border-none text-dim text-note underline underline-offset-2"
          onClick={() => setConfirmReset(true)}
        >
          Forgot passphrase? Reset vault
        </button>
      </div>
      {confirmReset && (
        <div className="mt-3 p-2.5 border border-crit/40 rounded-control bg-crit/10" role="dialog" aria-label="Confirm vault reset">
          <div className="text-note font-semibold mb-1">Reset vault?</div>
          <div className="text-note text-muted leading-relaxed mb-2">
            Permanently deletes the vault and all stored keys. No recovery. You will set a new passphrase.
          </div>
          {resetErr && <div role="alert" className="text-note text-crit mb-2">{resetErr}</div>}
          <div className="flex gap-2">
            <button
              className="px-2.5 py-1 rounded-control border border-crit text-crit text-note"
              onClick={async () => {
                setResetErr('')
                const { ok, data } = await vpost('/api/vault/reset', {})
                if (!ok || data.ok === false) {
                  setResetErr(data.error || 'Could not reset the vault.')
                  return
                }
                setConfirmReset(false)
                onDone()
              }}
            >
              Reset vault
            </button>
            <button className="px-2.5 py-1 rounded-control border border-border text-field-txt text-note" autoFocus onClick={() => { setConfirmReset(false); setResetErr('') }}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </GateScreen>
  )
}
