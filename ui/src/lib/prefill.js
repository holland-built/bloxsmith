// What a job was opened with from a name's menu (lib/itemActions.js), read
// from the hash: #automate?job=ip&space=…&subnet=…&network=….
// Filling a job in never runs its Preview.
import { useApi } from './api.js'
import { cidrText, findRange, findSpace } from './places.js'

export { cidrText, findRange, findSpace }

// A name in a table usually knows its network's id but not its IP space, and
// the jobs list networks one space at a time. The item lookup the network's
// own page uses fills the space in. `pending` is true while it is asked, so a
// job does not pick a space of its own meanwhile. `error` says the lookup could
// not be made, which is not the same as finding nothing; `retry` asks again.
// `many` is true when the address is in more than one IP space.
export function useNetworkPrefill({ space, subnet, network } = {}) {
  const need = !space && !!(subnet || network)
  const url = need
    ? `/api/item/network?${subnet ? `id=${encodeURIComponent(subnet)}` : `q=${encodeURIComponent(network)}`}`
    : null
  const api = useApi(url)
  const rows = api.data?.availability === 'ok' && Array.isArray(api.data.rows) ? api.data.rows : []
  const row = rows.length === 1 ? rows[0] : null
  const unread = api.data?.availability === 'error' && (api.data.reason || 'Infoblox did not answer.')
  return {
    space: space || row?.space || '',
    subnet: subnet || row?.id || '',
    pending: need && !api.error && !api.data,
    error: need ? api.error || unread || null : null,
    retry: api.refetch,
    many: rows.length > 1,
  }
}
