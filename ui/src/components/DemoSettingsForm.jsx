import TextInput from './ax/TextInput.jsx'
import { useEffect, useState } from 'react'
import { COLORS, FIELD_CLS, FieldError } from './ui.jsx'
import { tokenFetch } from '../lib/authFetch.js'
import { MACHINE_TEXT } from '../lib/machineText.js'
import { API_KEY_BOX } from '../lib/secretBox.js'
import { WRITE_UNKNOWN, writeFailureText } from '../lib/writeFailure.js'
import Wizard from './Wizard.jsx'
import { DEMO_STEPS, demoErrors, demoNeeds, demoPreviewNeed } from '../lib/moreWizardRules.js'

// The demo server's settings: one form, used on the Demo server page and in
// the setup checklist. `st` is /api/demo/status; onSaved refreshes it.

const inputCls = `${FIELD_CLS} w-full`
const btnCls = 'px-3 py-2 rounded-control text-copy font-medium disabled:opacity-40 disabled:cursor-not-allowed'
const primary = { background: COLORS.accentFill, color: COLORS.onAccent }

// Plain labels (GUI audit E8); the technical value the person types stays
// visible as the "e.g." hint (E10).
const FIELDS = [
  ['pve', 'Proxmox login (user@address)', 'e.g. jsmith@10.0.0.2'],
  ['pveName', 'Proxmox computer name (answered in the demo zone)', 'e.g. pve1'],
  ['pveIp', 'Proxmox computer address', 'e.g. 10.0.0.2'],
  ['pool', 'Proxmox storage for the disk', 'e.g. local-zfs'],
  ['bridge', 'Proxmox network the demo server joins', 'e.g. vmbr9'],
  ['subnet', 'Demo network', 'e.g. 10.99.0.0/24'],
  ['gateway', 'Demo network gateway', 'e.g. 10.99.0.1'],
  ['image', 'Infoblox server image file on this computer', 'e.g. /path/to/NIOS-X_OnPrem.qcow2'],
  ['owner', 'Start of each demo server name', 'e.g. jsmith'],
]

// The server stores the disk size as "64G"; the box asks for a number of GB.
const SIZES = [
  ['ram', 'RAM (MB)', 'e.g. 4096'],
  ['cores', 'Cores', 'e.g. 3'],
  ['disk', 'Disk (GB)', 'e.g. 64'],
]
const shownSize = (k, v) => (k === 'disk' ? String(v ?? '').replace(/G$/i, '') : (v ?? ''))
const savedDisk = (v) => (/^\s*\d+\s*$/.test(String(v ?? '')) ? `${String(v).trim()}G` : v)

export default function DemoSettingsForm({ st, onSaved, onChange, wizard, flow, checkBody, buildBody, tenant }) {
  const [form, setForm] = useState(null)
  const [token, setToken] = useState('')
  const [saveMsg, setSaveMsg] = useState(null)
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [allSettings, setAllSettings] = useState(false)
  const errors = demoErrors(form || {}, token)

  useEffect(() => {
    if (st?.settings && form === null) setForm({ ...st.settings, owner: st.settings.owner || 'demo' })
  }, [st, form])

  function set(k, v) { setForm((f) => ({ ...f, [k]: v })); setDirty(true); setSaveMsg(null); onChange?.() }

  async function save() {
    if (Object.keys(errors).length || !form) return false
    setSaving(true); setSaveMsg(null)
    try {
      const r = await tokenFetch('/api/vault/demo', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, disk: savedDisk(form.disk), joinToken: token }),
      })
      const data = await r.json().catch(() => null)
      const j = data ?? {}
      if (!r.ok || !data || j.ok === false) {
        setSaveMsg({ bad: true, text: j.error === 'locked' ? 'Unlock the vault first.' : writeFailureText(r.status, data, 'save the demo settings') })
        return false
      }
      else {
        setForm((f) => ({ ...f, hasJoinToken: !!token || f.hasJoinToken }))
        setToken('')
        setDirty(!!j.problems?.length)
        setSaveMsg(j.problems?.length ? { bad: true, text: `Saved. Still to fix: ${j.problems.join('; ')}` } : { text: 'Saved.' })
        onSaved?.()
        return !j.problems?.length
      }
    } catch { setSaveMsg({ bad: true, text: WRITE_UNKNOWN }); return false }
    finally { setSaving(false) }
  }

  const field = (k) => {
    const [key, label, ph] = [...FIELDS, ...SIZES].find(([name]) => name === k) || ['joinToken', 'Server sign-up code from the Infoblox Portal', '']
    const error = errors[key]
    const props = {
      id: `demo-${key}`, className: inputCls, value: key === 'joinToken' ? token : shownSize(key, form?.[key]),
      placeholder: key === 'joinToken' ? (form?.hasJoinToken ? 'Stored. Leave blank to keep it.' : 'Paste the code the Portal calls a “join token”') : ph,
      disabled: saving || flow?.status === 'busy',
      'aria-invalid': !!error || undefined, 'aria-describedby': error ? `demo-error-${key}` : undefined,
      onChange: (e) => { if (key === 'joinToken') { setToken(e.target.value); setDirty(true); setSaveMsg(null); onChange?.() } else set(key, e.target.value) },
    }
    return <div key={key} className="text-note text-muted flex flex-col gap-1">
      <label htmlFor={`demo-${key}`}>{label}</label>
      {key === 'joinToken' ? <TextInput type="password" {...props} {...API_KEY_BOX} /> : <TextInput {...props} {...MACHINE_TEXT} />}
      {error && <FieldError id={`demo-error-${key}`}>{error}</FieldError>}
    </div>
  }
  const message = saveMsg && <p className="text-note" style={{ color: saveMsg.bad ? COLORS.crit : COLORS.ok }} role={saveMsg.bad ? 'alert' : 'status'}>{saveMsg.text}</p>
  const all = <div className="flex flex-col gap-3">
    {FIELDS.map(([k]) => field(k))}
    {field('joinToken')}
    <div className="grid grid-cols-3 gap-2">{SIZES.map(([k]) => field(k))}</div>
    <button className={btnCls} style={primary} disabled={saving || !form || Object.keys(errors).length > 0} onClick={save}>{saving ? 'Saving…' : 'Save settings'}</button>
    {message}
  </div>
  if (!wizard) return all
  if (allSettings) return <section className="wizard" aria-label="All demo settings">
    <button type="button" className="text-link underline mb-4" onClick={() => setAllSettings(false)}>Back to steps</button>
    {all}
  </section>
  // Unsaved answers hold the check back. Not while they are being saved: a limit
  // that moves as Next moves would open the check, and preview, twice.
  return <Wizard id="demo-server" title="Set up the demo server" route="demo" flow={flow} tenant={tenant} applyLabel="Build it" maxStep={dirty && !saving ? 3 : 5}
    footer={<>
      {demoPreviewNeed(errors) && <div className="flex flex-wrap items-center gap-2 mb-3">
        <button type="button" className="wizard-primary" disabled aria-describedby="demo-early-preview-needs">Preview</button>
        <p id="demo-early-preview-needs" className="text-note text-muted">To preview, {demoPreviewNeed(errors)}.</p>
      </div>}
      <button type="button" className="text-link underline" disabled={saving || flow?.status === 'busy'} onClick={() => { onChange?.(); setAllSettings(true) }}>Show all settings</button></>}
    steps={[
      ...DEMO_STEPS.map((step, index) => ({
        title: step.title, short: step.short,
        needs: demoNeeds(errors, index).length ? [`finish step ${index + 1}: ${step.title}`] : [],
        body: <>{step.keys.map(field)}{index === 0 && <p>Uses this computer’s saved key to sign in. No Proxmox password is saved in your browser.</p>}{index === 2 && message}</>,
        ...(index === 2 ? { onNext: save } : {}),
      })),
      { title: 'Check what will be made', write: true, body: checkBody },
      { title: 'Built', body: buildBody },
    ]} />
}
