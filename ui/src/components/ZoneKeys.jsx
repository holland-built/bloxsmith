import { useEffect, useRef, useState } from 'react'
import { COLD_TIMEOUT_MS, useReadVia } from '../lib/api.js'
import { getRefreshMs, subscribeRefresh } from '../lib/refresh.js'
import { hasKeyStates, keyLines } from '../lib/zoneSigning.js'

// All three zone views share one queue. The visible rows ARE the queue:
// scrolling away drops pending work, but never forgets an answer or a failure.
const rows = new Map()
const visible = new Set()
const answers = new Map()
let observer, timer, refreshTimer
let active = 0
let locked = false

// One clock for the whole list, at the dashboard cache lifetime (cache.TTL)
// or the user's slower interval. Off leaves only Refresh now.
function scheduleRefresh() {
  clearTimeout(refreshTimer)
  const every = getRefreshMs()
  if (every && answers.size) refreshTimer = setTimeout(reset, Math.max(300_000, every))
}

function settle() {
  clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    pump()
  }, 200)
}

function pump() {
  if (timer || locked || document.hidden) return
  for (const el of visible) {
    if (active >= 2) break
    const row = rows.get(el)
    if (!row || answers.has(row.url)) continue
    const rect = el.getBoundingClientRect()
    if (!rect.height || rect.bottom <= 0 || rect.top >= window.innerHeight) continue
    const request = new AbortController()
    const deadline = setTimeout(() => request.abort(), COLD_TIMEOUT_MS)
    answers.set(row.url, request)
    if (answers.size === 1) scheduleRefresh()
    active++
    read(row.url, request).finally(() => {
      active--
      clearTimeout(deadline)
      pump()
    })
  }
}

async function read(url, request) {
  let feed
  try {
    const res = await fetch(url, { cache: 'no-store', signal: request.signal })
    const data = res.ok ? await res.json() : await res.json().catch(() => null)
    if (answers.get(url) !== request) return
    if (res.status === 503 && (data?.locked || data?.error === 'vault locked')) {
      window.dispatchEvent(new Event('bx:vault-locked'))
      return
    }
    feed = res.ok ? { data } : { error: res }
  } catch (error) {
    feed = { error }
  }
  if (answers.get(url) !== request) return
  answers.set(url, feed)
  for (const row of rows.values()) if (row.url === url) row.show(feed)
}

function reset(event) {
  clearTimeout(refreshTimer)
  for (const answer of answers.values()) answer.abort?.()
  answers.clear()
  // Keep lines during a refresh, never across accounts or a vault lock.
  // A late lock reply may leave the page mounted. Keep observing so that
  // Refresh now can resume it even when no unlock screen was needed.
  locked = event?.type === 'bx:vault-locked'
  if (locked || event?.type === 'bx:tenant-changed') {
    for (const row of rows.values()) row.show(locked ? { error: true } : null)
  }
  settle()
}

if (typeof window !== 'undefined') {
  subscribeRefresh(scheduleRefresh)
  window.addEventListener('bx:refreshed', reset)
  window.addEventListener('bx:tenant-changed', reset)
  window.addEventListener('bx:vault-locked', reset)
}

function watch(el, url, show) {
  if (!observer) {
    locked = false
    observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting && rows.has(entry.target)) visible.add(entry.target)
        else visible.delete(entry.target)
      }
      settle()
    })
    window.addEventListener('scroll', settle, true)
    document.addEventListener('visibilitychange', settle)
  }
  rows.set(el, { url, show })
  observer.observe(el)
  const answer = answers.get(url)
  if (answer && !answer.signal) show(answer)
  return () => {
    rows.delete(el)
    visible.delete(el)
    observer.unobserve(el)
    if (!rows.size) {
      observer.disconnect()
      observer = null
      window.removeEventListener('scroll', settle, true)
      document.removeEventListener('visibilitychange', settle)
      clearTimeout(timer)
      timer = null
    }
  }
}

export default function ZoneKeys({ zone }) {
  const ref = useRef(null)
  const [answer, setAnswer] = useState(null)
  const inline = hasKeyStates(zone)
  const url = !inline && zone.id ? '/api/item/zone-keys?id=' + encodeURIComponent(zone.id) : null
  useEffect(() => {
    if (url) return watch(ref.current, url, feed => setAnswer(feed && { url, feed }))
  }, [url])
  const feed = inline ? { data: { availability: 'ok', rows: zone.dnssec_keys } }
    : url && answer?.url === url ? answer.feed : { loading: !!url }
  useReadVia(feed.loading ? null : url, feed.data?._via)
  return <span ref={ref} className="block text-copy text-muted">
    {keyLines(zone, feed).map(line => <span className="block" key={line}>{line}</span>)}
  </span>
}
