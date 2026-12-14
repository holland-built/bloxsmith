// An explicit list keeps secrets out of both saved drafts and addresses.
const SAFE = new Set(['space', 'spaceName', 'subnet', 'block', 'zone', 'template', 'site', 'customer', 'region', 'addServer', 'cidr', 'cloud', 'name', 'count', 'type', 'value', 'ttl', 'label', 'setupStep', 'mac', 'device', 'dnsOn', 'dnsZone', 'completed', 'sent', 'sentWhat', 'sentList', 'sentAt',
  // Block or allow websites (SiteLists.jsx).
  'pasted', 'listMode', 'listName', 'listId', 'policyId', 'action', 'redirect', 'position'])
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
// A finished job's answers are not the next one's.
export function dropFinished(storage, job, account) {
  if (readDraft(storage, `job-${job}`, account).completed) saveDraft(storage, `job-${job}`, account, {})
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
// The short name beside a step's number; the question keeps its full heading.
// The five-step jobs share these three. Any other page passes `short`.
const STEP_NAMES = { 'What do you want to do': 'Job', 'Check what will be made': 'Preview', Built: 'Result' }
export const stepName = ({ title, short }) => short || (Object.hasOwn(STEP_NAMES, title ?? '') ? STEP_NAMES[title] : title)
// Which one control stands at the right of the footer. 'apply' is drawn by the
// preview itself; 'none' leaves the place empty (nothing to apply).
// `read` is how far the account beside Apply is known: until it is, there is
// nothing to apply to ('unread' offers to ask again).
export function wizardAction({ step, total, isWrite, flow, finish, read }) {
  // An earlier change may have been made (sentMark.js), so no step leads to another one.
  if (flow?.stuck && !['busy', 'applied'].includes(flow.status)) return 'stuck'
  if (isWrite && flow && flow.status !== 'applied') {
    if (flow.status === 'busy') return 'busy'
    if (flow.status === 'idle' || flow.stale) return 'preview'
    if (read === 'checking') return 'busy'
    if (read === 'failed') return 'unread'
    return flow.readOnly ? 'off' : 'apply'
  }
  if (step < total) return isWrite ? 'none' : 'next'
  return finish ? 'finish' : 'none'
}
// Whether a review belongs to another account or an older permission: the
// account changed, or changes were off when it was made and are allowed now.
// A change on its way (applying) is no review, so it is left to finish.
export function needsFreshPreview(was, now, status, applying = false) {
  return !!was && !applying && ['previewed', 'busy'].includes(status) && (was.id !== now.id || (was.readOnly && !now.readOnly))
}
// A page that starts afresh for another account waits while a change is on its
// way or its result is on screen. whenFree runs fn once nothing is held, unless
// it is taken back first (the page was left).
const holds = new Set(), waiting = new Set()
export const pageHeld = () => holds.size > 0
export function holdPage() {
  const mine = {}
  holds.add(mine)
  return () => {
    holds.delete(mine)
    queueMicrotask(() => { if (!pageHeld()) for (const fn of [...waiting]) { waiting.delete(fn); fn() } })
  }
}
export function whenFree(fn) {
  if (pageHeld()) waiting.add(fn)
  else fn()
}
export const dropWaiting = (fn) => waiting.delete(fn)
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
export function moreOptionsHref(job) {
  return ['network', 'branch', 'demo'].includes(job) ? `#automate?job=${job}&more=1` : ''
}

// Wait for vault status before falling back to the runs account. Otherwise a
// faster runs reply can mount a draft that the vault reply immediately replaces.
export function quickJobAccount(vault, runs) {
  return vault ? vault.active || runs?.tenant || '' : ''
}
