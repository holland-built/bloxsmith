// IP space choices for the older pages (Provision, Self-Service), in the same
// order the Automate page suggests them: yours first, then the most room, each
// with its reason. When the ranked list cannot be had, it is the plain list,
// so these pages work exactly as before.
import { useMemo } from 'react'
import { SHARE_PICKER, useApi } from './api.js'

// `read`: the plain list, from a page that has already asked for it.
export function useSpaceOptions(read) {
  const ranked = useApi('/api/desk/spaces')
  const own = useApi(read ? null : '/api/ipam/spaces', SHARE_PICKER)
  const plain = read || own
  const list = ranked.data?.spaces?.length ? ranked.data.spaces : null
  const options = useMemo(() => (list
    ? list.map((s) => ({ value: s.id, label: s.name || s.id, note: s.reason, name: s.name, yours: s.yours }))
    : (plain.data?.spaces ?? []).map((s) => ({ value: s.id, label: s.name || s.id, name: s.name }))), [list, plain.data])
  return { options, loading: plain.loading && !list, error: list ? null : plain.error, top: list?.[0]?.yours ? list[0].id : '' }
}

// sizeWords now lives in sizes.js with the other size helpers.
export { sizeWords } from './sizes.js'
