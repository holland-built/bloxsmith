// Which connection and account a demo job would change, for the pages that
// prepare a demo account. `t` is what useReadOnly (writeTarget.js) returned.

// An account the server could not name counts as unread, so Apply stays off.
export const sure = (t) => (t?.read === 'known' && !t.id ? { ...t, read: 'failed', blocked: true, off: 'Bloxsmith cannot tell which account this is' } : t)

// The server's account id is "<connection>/<account>"; "-" is the key's own.
export function accountWords(t) {
  const account = String(t?.id || '').split('/').slice(1).join('/')
  return { connection: t?.name || 'Unnamed connection', account: !account || account === '-' ? 'The one its key belongs to' : account }
}

// Why a change must wait, or ''. previewed is the account the preview named;
// undefined means the reply named none, so there is nothing to compare.
export function accountStop(t, previewed) {
  const now = sure(t)
  if (!now || now.read === 'checking') return 'Checking which account this is.'
  if (now.read === 'failed') return 'Bloxsmith cannot tell which account this is, so nothing can be changed.'
  if (previewed !== undefined && previewed !== now.id) return 'The account changed after this preview. Press Preview again.'
  return ''
}

// The same for a button with no look-only words of its own beside it.
export function changeStop(t, previewed) {
  return accountStop(t, previewed) || (t.blocked ? `${t.off}.` : '')
}

// "4 GB memory, 3 cores, 64 GB disk", or '' when any part was not given.
export function serverSize(s) {
  const ram = Number(s?.ram), cores = Number(s?.cores), disk = parseInt(s?.disk, 10)
  if (!(ram > 0 && cores > 0 && disk > 0)) return ''
  const gb = Math.round((ram / 1024) * 10) / 10
  return `${gb} GB memory, ${cores} ${cores === 1 ? 'core' : 'cores'}, ${disk} GB disk`
}
export const serverCost = (s) => `Size: ${serverSize(s) || 'not known'}. It takes about 15 minutes and runs on your own Proxmox computer until you remove it. Bloxsmith does not know what that costs you.`
