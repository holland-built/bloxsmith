import { useEffect, useState } from 'react'

function parseHashParams() {
  const hash = window.location.hash || ''
  const qIdx = hash.indexOf('?')
  if (qIdx === -1) return {}
  const params = new URLSearchParams(hash.slice(qIdx + 1))
  const out = {}
  for (const [k, v] of params.entries()) out[k] = v
  return out
}

export function useHashParams() {
  const [params, setParams] = useState(parseHashParams)

  useEffect(() => {
    function onHashChange() {
      setParams(parseHashParams())
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  return params
}

export function setHashParams(tabId, params) {
  const usp = new URLSearchParams()
  for (const [k, v] of Object.entries(params || {})) {
    if (v === null || v === undefined || v === '') continue
    usp.set(k, v)
  }
  const qs = usp.toString()
  window.location.hash = qs ? `${tabId}?${qs}` : tabId
}

// Following the current link again doesn't fire hashchange. Give the page
// a fresh request so it can reopen the destination after a tab switch.
export function usePageRequest() {
  const params = useHashParams()
  const [repeat, setRepeat] = useState(0)
  useEffect(() => {
    function follow(e) {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
      const link = e.target.closest?.('a[href^="#"]')
      if (link && link.hash === location.hash) setRepeat(n => n + 1)
    }
    document.addEventListener('click', follow, true)
    return () => document.removeEventListener('click', follow, true)
  }, [])
  return [params, repeat]
}
