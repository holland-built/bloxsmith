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
export function stepItems(total, step) {
  return Array.from({ length: total }, (_, i) => ({ number: i + 1, current: i + 1 === step, clickable: i + 1 < step }))
}
export function resumeStep(requested, needs, max = needs.length, completed = false) {
  const n = Number(requested)
  if (completed) return n === needs.length ? needs.length : 1
  const wanted = Number.isInteger(n) && n > 0 ? Math.min(n, max, needs.length) : 1
  const missing = needs.findIndex((n) => n.filter(Boolean).length)
  return missing < 0 ? wanted : Math.min(wanted, missing + 1)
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
