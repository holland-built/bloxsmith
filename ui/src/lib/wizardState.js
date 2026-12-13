// An explicit list keeps secrets out of both saved drafts and addresses.
const SAFE = new Set(['space', 'spaceName', 'subnet', 'block', 'zone', 'template', 'site', 'customer', 'region', 'server', 'cidr', 'cloud', 'name', 'count', 'type', 'value', 'ttl', 'label', 'setupStep', 'mac', 'device', 'dnsOn', 'dnsZone', 'completed'])
export function cleanAnswers(answers = {}) {
  return Object.fromEntries(Object.entries(answers).filter(([k, v]) => SAFE.has(k) && ['string', 'number', 'boolean'].includes(typeof v)))
}
export const draftKey = (id, account) => `bloxsmith:wizard:${encodeURIComponent(account)}:${id}`
export function readDraft(storage, id, account) {
  if (!account) return {}
  try { return cleanAnswers(JSON.parse(storage.getItem(draftKey(id, account)) || '{}')) } catch { return {} }
}
export function saveDraft(storage, id, account, answers) {
  if (!account) return
  try { storage.setItem(draftKey(id, account), JSON.stringify(cleanAnswers(answers))) } catch { /* Private browsing may refuse storage. */ }
}
// Account data can arrive before the tenant-change event. Drop the old forms
// before rendering a new account, so their answers cannot enter its drafts.
export function scopeWizardAccount(state, account) {
  if (!account || state.account === account) return state
  if (!state.account) return { ...state, account }
  return { ...state, account, slots: {
    [state.job]: { n: (state.slots[state.job]?.n ?? 0) + 1, given: {}, answers: {} },
  } }
}
export function stepItems(total, step) {
  return Array.from({ length: total }, (_, i) => ({ number: i + 1, current: i + 1 === step, clickable: i + 1 < step }))
}
// The short name beside a step's number. The question keeps its full heading.
const STEP_NAMES = {
  'What do you want to do': 'Job', 'Check what will be made': 'Preview', Built: 'Result',
  'What kind of thing': 'Type', 'Find it by name': 'Item', 'Change it': 'Change', Check: 'Preview', Done: 'Result',
  'Where the sites come from': 'Websites', 'Which list': 'List', 'Which policy': 'Policy',
  'Your Proxmox host': 'Host', 'The demo network': 'Network', 'Image, sign-up code and size': 'Server',
  'Choose a passphrase': 'Passphrase', 'Paste your Infoblox key': 'Infoblox key', 'Look only, or allow changes': 'Permission',
}
export const stepName = (title) => (Object.hasOwn(STEP_NAMES, title ?? '') ? STEP_NAMES[title] : title)
// Which one control stands at the right of the footer. 'apply' is drawn by the
// preview itself; 'none' leaves the place empty (nothing to apply).
export function wizardAction({ step, total, isWrite, flow, finish }) {
  if (isWrite && flow && flow.status !== 'applied') {
    if (flow.status === 'busy') return 'busy'
    if (flow.status === 'idle' || flow.stale) return 'preview'
    return flow.readOnly ? 'off' : 'apply'
  }
  if (step < total) return isWrite ? 'none' : 'next'
  return finish ? 'finish' : 'none'
}
// Changes were off when this review was made and are allowed now.
export function needsFreshPreview(wasReadOnly, flow) {
  return !!wasReadOnly && !!flow && !flow.readOnly && ['previewed', 'busy'].includes(flow.status)
}
export function resumeStep(requested, needs, max = needs.length, completed = false) {
  const n = Number(requested)
  if (completed) return n === needs.length ? needs.length : 1
  const wanted = Number.isInteger(n) && n > 0 ? Math.min(n, max, needs.length) : 1
  const missing = needs.findIndex((n) => n.filter(Boolean).length)
  return missing < 0 ? wanted : Math.min(wanted, missing + 1)
}
export function opensJobStep(requested, started = true) {
  const n = Number(requested)
  return started && Number.isInteger(n) && n > 1
}
// A chooser lists the later steps without loading their bodies. A write's
// result is available only after this visit has successfully made something.
export function wizardStep(requested, steps, max = steps.length, status, completed = false) {
  const empty = steps.findIndex((s) => s.body == null || s.body === false)
  const write = steps.findIndex((s) => s.write)
  const available = Math.min(max, empty < 0 ? steps.length : Math.max(1, empty), write < 0 || status === 'applied' ? steps.length : write + 1)
  return resumeStep(requested, steps.map((s) => s.needs || []), available, completed && available === steps.length)
}
export function goBack(step, clearPreview) { clearPreview?.(); return Math.max(1, step - 1) }
export const setupSteps = ['Choose a passphrase', 'Paste your Infoblox key', 'Look only, or allow changes', 'AI answers', 'Done']
export function setupRequired(status) { return !status.ready }
export function plainJobError(error) {
  const text = typeof error === 'string' ? error : error?.message || ''
  if (/HTTP\s*5\d\d|request failed|network error|failed to fetch/i.test(text)) return 'Bloxsmith could not reach the service. Check your connection. Try again.'
  return text
}
export function blockAction(domain, preview) {
  return preview?.domain === domain && ['block', 'unblock'].includes(preview.action) ? { action: preview.action, domain } : null
}
