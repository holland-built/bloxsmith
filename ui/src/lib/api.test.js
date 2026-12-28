// Run with: npm test  (node --test, no test framework dependency)
import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import {
  serverReason,
  COLD_TIMEOUT_MS,
  WARM_TIMEOUT_MS,
  abortAfter,
  budgetMs,
  isTransientError,
  retryDelayMs,
  sameJson,
  __resetAdoptionForTests,
  noteAccount,
  noteTenant,
  pageFeeds,
  sendingChange,
  refreshFeeds,
  isNoPermission,
  retryFailedFeeds,
  shareResult,
  useApi,
} from './api.js'
import { historySince, mainPageOpened, pageAccount, readyAccount } from './pageAhead.js'
import { setGroups } from './groups.js'
import { sinceIso } from './changes.js'
import { setRefresh } from './refresh.js'

// The slowest cold /api/data measured against the live tenant.
//
// This was 25_800 — the worst of three samples (17.1 / 23.0 / 25.8s) taken
// before v3.45.0 split the one 5,000-row subnet read into ten concurrent
// 500-row ones. Re-measured 2026-08-02 on a freshly restarted binary, 13 kept
// samples: 3.53 3.60 3.62 3.74 3.77 3.77 3.78 3.82 4.00 4.08 4.13 4.15 7.49s,
// median 3.78. The old 17-26s timings do not reproduce at all, so the constant
// was stale evidence, not a requirement the budget had to keep meeting.
//
// 7_490 is the WORST kept sample, not the median, because that is what the
// budget has to survive. It was taken on a loaded machine (concurrent builds),
// so it is pessimistic if anything.
const MEASURED_WORST_COLD_MS = 7490

// The slowest warm read measured in the same run (/api/data 0.011-0.036s,
// /api/incidents 0.008-0.018s). Rounded up to a whole millisecond.
const MEASURED_WORST_WARM_MS = 36

test('a cold request is still alive at the slowest measured cold load', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { signal } = abortAfter(budgetMs(false))
  let aborted = false
  signal.addEventListener('abort', () => {
    aborted = true
  })

  t.mock.timers.tick(MEASURED_WORST_COLD_MS)

  assert.equal(
    aborted,
    false,
    `cold budget aborted at ${MEASURED_WORST_COLD_MS}ms, which a real first load takes`,
  )
  assert.equal(signal.aborted, false)
})

test('a cold request is aborted once the cold budget elapses', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { signal } = abortAfter(budgetMs(false))

  t.mock.timers.tick(COLD_TIMEOUT_MS - 1)
  assert.equal(signal.aborted, false, 'aborted one tick early')

  t.mock.timers.tick(1)
  assert.equal(signal.aborted, true, 'a hung feed would never be cut off')
})

test('a warm request keeps the original 12s hang guard', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { signal } = abortAfter(budgetMs(true))

  t.mock.timers.tick(WARM_TIMEOUT_MS - 1)
  assert.equal(signal.aborted, false)

  t.mock.timers.tick(1)
  assert.equal(signal.aborted, true)
  assert.equal(WARM_TIMEOUT_MS, 12000, 'the hung-feed guard was 12s and stays 12s')
})

test('cancel stops a finished request from being aborted later', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { signal, cancel } = abortAfter(budgetMs(false))
  cancel()

  t.mock.timers.tick(COLD_TIMEOUT_MS * 2)
  assert.equal(signal.aborted, false)
})

test('both budgets clear their measured worst case, and cold is never the tighter one', () => {
  assert.ok(
    COLD_TIMEOUT_MS > MEASURED_WORST_COLD_MS,
    'cold budget must exceed the slowest measured cold load',
  )
  assert.ok(
    WARM_TIMEOUT_MS > MEASURED_WORST_WARM_MS * 100,
    'warm budget must stay far above a real warm read, so a slow one reads as a hang',
  )
  // Cold is by construction the slower path, so its budget can never be the
  // tighter of the two. This is the invariant that used to be expressed as
  // "warm < the worst cold sample" — true only while the cold path was slow
  // enough for that comparison to mean anything. Now that the worst cold load
  // (7.5s) is under the warm guard (12s), the documented rule of worst + one
  // observed spread yields 11.6s, which would put cold BELOW warm. It is
  // therefore floored at the warm guard, and this assertion pins that floor.
  assert.ok(
    COLD_TIMEOUT_MS >= WARM_TIMEOUT_MS,
    'a cold budget tighter than the warm one is meaningless',
  )
  assert.equal(budgetMs(false), COLD_TIMEOUT_MS)
  assert.equal(budgetMs(true), WARM_TIMEOUT_MS)
})

// ---------------------------------------------------------------------------
// Retry policy — the two pure decisions, tested without React or a network.
// ---------------------------------------------------------------------------

/** The shape api.js's load() throws for a non-ok response. */
function httpError(status) {
  return Object.assign(new Error(`${status} whatever`), { status })
}

/** The real rejection value fetch produces when our own budget aborts it. */
function abortError() {
  const ac = new AbortController()
  ac.abort()
  return ac.signal.reason
}

test('the 12s budget firing is transient — that IS the failure we are recovering from', () => {
  const err = abortError()
  assert.equal(err.name, 'AbortError', 'the fixture stopped being a real abort reason')
  assert.equal(isTransientError(err), true)
})

test('a network-level fetch failure is transient', () => {
  // undici rejects with exactly this when the connection never lands.
  assert.equal(isTransientError(new TypeError('fetch failed')), true)
})

test('5xx and 429 are transient; every other 4xx is permanent', () => {
  for (const s of [500, 502, 503, 504, 429]) {
    assert.equal(isTransientError(httpError(s)), true, `${s} should be retried`)
  }
  for (const s of [400, 401, 403, 404, 409, 422]) {
    assert.equal(
      isTransientError(httpError(s)),
      false,
      `${s} will answer the same way forever — retrying it is pure noise`,
    )
  }
})

test('an error carrying no status and no known name is not retried', () => {
  assert.equal(isTransientError(new SyntaxError('Unexpected token < in JSON')), false)
  assert.equal(isTransientError(new Error('something')), false)
  assert.equal(isTransientError(null), false)
  assert.equal(isTransientError(undefined), false)
})

test('retry delays are 2s then 8s, spread by full jitter', () => {
  // rng is injected so the bounds are asserted, not sampled.
  assert.equal(retryDelayMs(1, () => 0), 1000, 'floor of attempt 1 is base x0.5')
  assert.equal(retryDelayMs(1, () => 1), 3000, 'ceiling of attempt 1 is base x1.5')
  assert.equal(retryDelayMs(2, () => 0), 4000)
  assert.equal(retryDelayMs(2, () => 1), 12000)
  assert.equal(retryDelayMs(1, () => 0.5), 2000, 'the midpoint is the un-jittered base')
  assert.equal(retryDelayMs(2, () => 0.5), 8000)
})

test('real jitter stays inside the stated windows', () => {
  for (let i = 0; i < 500; i++) {
    const first = retryDelayMs(1)
    assert.ok(first >= 1000 && first <= 3000, `attempt 1 gave ${first}ms`)
    const second = retryDelayMs(2)
    assert.ok(second >= 4000 && second <= 12000, `attempt 2 gave ${second}ms`)
  }
})

test('there is no third retry — the terminal state is what the manual button needs', () => {
  assert.equal(retryDelayMs(3), null)
  assert.equal(retryDelayMs(4), null)
  assert.equal(retryDelayMs(99), null)
  assert.equal(retryDelayMs(0), null, 'attempts are counted from 1')
})

test('the second wait exceeds the worst measured cold load', () => {
  // Grounded in the sample set at the top of this file: a server that just
  // failed to answer inside 12s is not healthy 500ms later, so the final
  // attempt waits longer than one whole worst-case load (7.49s).
  assert.ok(
    retryDelayMs(2, () => 0.5) > MEASURED_WORST_COLD_MS,
    'the last attempt fires before the server could even have finished a slow load',
  )
})

// ---------------------------------------------------------------------------
// Retry wiring inside useApi
//
// `npm test` is bare `node --test`: no DOM, no renderer, no testing-library,
// and adding one is out of scope here. So these drive the REAL hook by swapping
// React's own hook dispatcher for a ~50-line one below. That gives genuine
// mount / re-render / unmount semantics — which is the whole point, because the
// behaviour under test IS the effect cleanup.
// ---------------------------------------------------------------------------

const reactInternals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE

function sameDeps(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
  return a.every((value, i) => Object.is(value, b[i]))
}

/** Mount a hook, get back its latest return value plus rerender/unmount. */
function mountHook(renderHook) {
  const slots = []
  const pendingEffects = []
  let cursor = 0
  let mounted = true
  let flushing = false
  let result

  const dispatcher = {
    useState(initial) {
      const slot = (slots[cursor] ??= {
        value: typeof initial === 'function' ? initial() : initial,
      })
      cursor++
      return [
        slot.value,
        (next) => {
          const value = typeof next === 'function' ? next(slot.value) : next
          if (!mounted || Object.is(value, slot.value)) return // React's bail-out
          slot.value = value
          render()
        },
      ]
    },
    useRef(initial) {
      const slot = (slots[cursor] ??= { current: initial })
      cursor++
      return slot
    },
    useCallback(fn, deps) {
      const slot = (slots[cursor] ??= {})
      cursor++
      if (!sameDeps(slot.deps, deps)) {
        slot.deps = deps
        slot.fn = fn
      }
      return slot.fn
    },
    useEffect(fn, deps) {
      const slot = (slots[cursor] ??= { ran: false })
      cursor++
      if (slot.ran && sameDeps(slot.deps, deps)) return
      slot.ran = true
      slot.deps = deps
      slot.next = fn
      pendingEffects.push(slot)
    },
    // No provider above the hook here, so every context reads its default
    // (useApi asks for the panel it is in, for the line under the panel).
    useContext(context) {
      return context._currentValue
    },
    useSyncExternalStore(subscribe, getSnapshot) {
      const slot = (slots[cursor] ??= { ran: false })
      cursor++
      if (!slot.ran) {
        slot.ran = true
        slot.cleanup = subscribe(() => render())
      }
      return getSnapshot()
    },
  }

  function render() {
    cursor = 0
    const previous = reactInternals.H
    reactInternals.H = dispatcher
    try {
      result = renderHook()
    } finally {
      reactInternals.H = previous
    }
    flushEffects()
  }

  function flushEffects() {
    if (flushing) return // a setState inside an effect re-enters; the loop below catches it
    flushing = true
    try {
      while (pendingEffects.length) {
        const slot = pendingEffects.shift()
        if (typeof slot.cleanup === 'function') slot.cleanup()
        slot.cleanup = slot.next()
      }
    } finally {
      flushing = false
    }
  }

  render()

  return {
    get current() {
      return result
    },
    rerender: render,
    unmount() {
      mounted = false
      for (const slot of slots) {
        if (typeof slot.cleanup === 'function') slot.cleanup()
        slot.cleanup = null
      }
    },
  }
}

/** Let every queued promise callback run. Timers stay under the test's control. */
async function settle() {
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setImmediate(resolve))
}

const jsonOk = (body) => () =>
  Promise.resolve(new Response(JSON.stringify(body), { status: 200 }))
const jsonStatus = (code, body) => () =>
  Promise.resolve(new Response(JSON.stringify(body ?? { error: 'no' }), { status: code }))

/**
 * Freeze the clock, the jitter and the network. rng 0 puts every retry at the
 * bottom of its window (1000ms then 4000ms), so the ticks below are exact.
 */
function harness(t, plan) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  t.mock.method(Math, 'random', () => 0)
  const calls = []
  const realFetch = globalThis.fetch
  const realWindow = globalThis.window
  const vaultEvents = []
  globalThis.fetch = (url) => {
    calls.push(url)
    const step = plan[Math.min(calls.length - 1, plan.length - 1)]
    return step(url)
  }
  globalThis.window = { dispatchEvent: (e) => vaultEvents.push(e.type) }
  t.after(() => {
    globalThis.fetch = realFetch
    globalThis.window = realWindow
  })
  return { calls, vaultEvents }
}

test('a transient failure retries itself and the panel gets its data, with no reload', async (t) => {
  const { calls } = harness(t, [jsonStatus(500), jsonOk({ rows: 7 })])
  const hook = mountHook(() => useApi('/api/data'))
  await settle()

  assert.equal(calls.length, 1)
  assert.ok(hook.current.error, 'the first failure must still surface immediately')
  assert.equal(hook.current.retrying, true, 'and must say it is trying again')
  assert.equal(hook.current.loading, false, 'loading stays false — no call site sees a new state')

  t.mock.timers.tick(1000) // attempt 1 wait, rng pinned to the floor
  await settle()

  assert.equal(calls.length, 2)
  assert.deepEqual(hook.current.data, { rows: 7 })
  assert.equal(hook.current.error, null)
  assert.equal(hook.current.retrying, false)
  hook.unmount()
})

test('a 404 is never retried — it will answer the same way forever', async (t) => {
  const { calls } = harness(t, [jsonStatus(404)])
  const hook = mountHook(() => useApi('/api/gone'))
  await settle()
  t.mock.timers.tick(60_000)
  await settle()

  assert.equal(calls.length, 1, 'a permanent answer must cost exactly one request')
  assert.equal(hook.current.retrying, false)
  assert.ok(hook.current.error)
  hook.unmount()
})

test('a permanently dead feed stops at three requests, then sits in a terminal state', async (t) => {
  const { calls } = harness(t, [jsonStatus(500)])
  const hook = mountHook(() => useApi('/api/dead'))
  await settle()
  t.mock.timers.tick(1000)
  await settle()
  assert.equal(calls.length, 2)
  t.mock.timers.tick(4000)
  await settle()
  assert.equal(calls.length, 3)

  t.mock.timers.tick(600_000)
  await settle()
  assert.equal(calls.length, 3, 'three attempts total is the cap, not a starting point')
  assert.equal(hook.current.retrying, false, 'terminal state — this is where the button belongs')
  assert.ok(hook.current.error)
  hook.unmount()
})

test('a polling feed gets no backoff retry — the poll IS its retry', async (t) => {
  const { calls } = harness(t, [jsonStatus(500)])
  const hook = mountHook(() => useApi('/api/hub', { poll: 30_000 }))
  await settle()

  t.mock.timers.tick(20_000) // past both backoff windows, short of the interval
  await settle()
  assert.equal(calls.length, 1, 'a backoff timer alongside the poll could double-fire')
  assert.equal(hook.current.retrying, false)

  t.mock.timers.tick(10_000)
  await settle()
  assert.equal(calls.length, 2, 'the interval still recovers it on its own')
  hook.unmount()
})

test('a vault-locked 503 costs exactly one request and never reaches the retry path', async (t) => {
  const { calls, vaultEvents } = harness(t, [jsonStatus(503, { locked: true })])
  const hook = mountHook(() => useApi('/api/data'))
  await settle()
  t.mock.timers.tick(600_000)
  await settle()

  assert.equal(calls.length, 1, 'the locked vault must never be hammered')
  assert.deepEqual(vaultEvents, ['bx:vault-locked'])
  assert.equal(hook.current.error, null, 'locked is handled, not an error')
  assert.equal(hook.current.retrying, false)
  hook.unmount()
})

test('a success refills the attempt budget', async (t) => {
  const { calls } = harness(t, [jsonStatus(500), jsonOk({ ok: 1 }), jsonStatus(500)])
  const hook = mountHook(() => useApi('/api/data'))
  await settle()
  t.mock.timers.tick(1000) // retry -> success
  await settle()
  assert.equal(calls.length, 2)

  hook.current.refetch() // fails again
  await settle()
  assert.equal(hook.current.retrying, true)
  t.mock.timers.tick(1000)
  await settle()
  assert.equal(calls.length, 4, 'the post-success failure got attempt 1, not attempt 3')
  hook.unmount()
})

test('retryFailedFeeds loads a failed feed again, including one that had given up', async (t) => {
  const { calls } = harness(t, [
    jsonStatus(500),
    jsonStatus(500),
    jsonStatus(500),
    jsonOk({ back: true }),
  ])
  const hook = mountHook(() => useApi('/api/dead'))
  await settle()
  t.mock.timers.tick(1000)
  await settle()
  t.mock.timers.tick(4000)
  await settle()
  assert.equal(calls.length, 3, 'budget spent')

  retryFailedFeeds()
  t.mock.timers.tick(500) // the 0-500ms spread
  await settle()

  assert.equal(calls.length, 4)
  assert.deepEqual(hook.current.data, { back: true })
  hook.unmount()
})

test('unmounting cancels a scheduled retry — no request lands after the panel is gone', async (t) => {
  const { calls } = harness(t, [jsonStatus(500)])
  const hook = mountHook(() => useApi('/api/data'))
  await settle()
  assert.equal(calls.length, 1)
  assert.equal(hook.current.retrying, true, 'a retry must actually be pending, or this proves nothing')

  hook.unmount()
  t.mock.timers.tick(600_000)
  await settle()

  assert.equal(calls.length, 1, 'a retry fired for a component that no longer exists')
})

test('changing the url cancels the retry queued for the old one', async (t) => {
  const { calls } = harness(t, [jsonStatus(500)])
  let url = '/api/first'
  const hook = mountHook(() => useApi(url))
  await settle()
  assert.deepEqual(calls, ['/api/first'])
  assert.equal(hook.current.retrying, true)

  url = '/api/second'
  hook.rerender()
  await settle()
  assert.deepEqual(calls, ['/api/first', '/api/second'])

  t.mock.timers.tick(600_000)
  await settle()
  assert.deepEqual(
    calls.filter((u) => u === '/api/first'),
    ['/api/first'],
    'a retry for the url this hook already left',
  )
  hook.unmount()
})

// ---------------------------------------------------------------------------
// adoptIfFresherThan — taking a result somebody else just fetched
//
// THE DEFECT. /api/data was fetched twice on every Overview load, ~294KB each:
// the header's ConnStatus at t=39ms and the Overview tab at t=331ms, measured on
// the live tenant 2026-08-27. Two components, same url, 261ms apart.
//
// These drive the real hook through the same dispatcher the retry tests above
// use, because what is under test is again effect lifetime: which requests go
// out, what is retained between them, and what is dropped on unmount.
// ---------------------------------------------------------------------------

// Small enough that a test can step past it with the mocked clock rather than
// sleeping, and the ratio to the request timings below is the same one the real
// 2000ms window has to the real 261ms gap.
const WINDOW = 200
// api.js's JOIN_GRACE_MS: how long a second asker waits for a first that is still answering.
const JOIN_GRACE_MS = 150

test.beforeEach(() => __resetAdoptionForTests())

test('the second caller of a url adopts the first result instead of fetching it again', async (t) => {
  const { calls } = harness(t, [jsonOk({ rows: 7 })])
  const first = mountHook(() => useApi('/api/data', { adoptIfFresherThan: WINDOW }))
  await settle()
  assert.deepEqual(calls, ['/api/data'], 'the first caller fetches normally')

  const second = mountHook(() => useApi('/api/data', { adoptIfFresherThan: WINDOW }))
  await settle()
  assert.deepEqual(calls, ['/api/data'], 'the second caller made no request of its own')
  assert.deepEqual(second.current.data, { rows: 7 }, 'and it still got the data')
  assert.equal(second.current.loading, false)
  assert.equal(second.current.error, null)

  first.unmount()
  second.unmount()
})

test('an adopted payload is a copy, so two panels cannot mutate each other', async (t) => {
  harness(t, [jsonOk({ rows: [1, 2, 3] })])
  const first = mountHook(() => useApi('/api/data', { adoptIfFresherThan: WINDOW }))
  await settle()
  const second = mountHook(() => useApi('/api/data', { adoptIfFresherThan: WINDOW }))
  await settle()

  assert.notEqual(second.current.data, first.current.data, 'not the same object')
  assert.deepEqual(second.current.data, first.current.data, 'but the same value')
  second.current.data.rows.push(4)
  assert.deepEqual(first.current.data.rows, [1, 2, 3], 'the first caller is untouched')

  first.unmount()
  second.unmount()
})

test('past the window, the second caller fetches for itself', async (t) => {
  const { calls } = harness(t, [jsonOk({ rows: 7 }), jsonOk({ rows: 8 })])
  // performance.now is stubbed rather than mocked through t.mock.timers, because
  // harness() has already enabled those and enabling twice throws. Only the
  // clock the window is measured against needs to move — and that clock is the
  // monotonic one, not Date; see the note beside freshOk() for why.
  let now = 1_000_000
  t.mock.method(performance, 'now', () => now)
  const first = mountHook(() => useApi('/api/data', { adoptIfFresherThan: WINDOW }))
  await settle()

  now += WINDOW + 1
  const second = mountHook(() => useApi('/api/data', { adoptIfFresherThan: WINDOW }))
  await settle()
  assert.deepEqual(calls, ['/api/data', '/api/data'], 'the stale result was not adopted')
  assert.deepEqual(second.current.data, { rows: 8 })

  first.unmount()
  second.unmount()
})

// The ordering guard. Responses do not settle in the order they were sent, and
// without a sequence number an older payload landing late would overwrite a
// newer one — after which the next caller adopts stale data believing it fresh.
test('a slow first response that lands after a fast second one is not adopted', async (t) => {
  let releaseSlow
  const slow = new Promise((r) => (releaseSlow = r))
  const { calls } = harness(t, [
    () => slow.then(() => new Response(JSON.stringify({ rows: 'stale' }), { status: 200 })),
    jsonOk({ rows: 'fresh' }),
  ])

  const a = mountHook(() => useApi('/api/data', { adoptIfFresherThan: WINDOW }))
  await settle()
  const b = mountHook(() => useApi('/api/data', { adoptIfFresherThan: 0 })) // never adopts; always fetches
  await settle()
  assert.deepEqual(calls, ['/api/data', '/api/data'])
  assert.deepEqual(b.current.data, { rows: 'fresh' })

  releaseSlow()
  await settle()

  const c = mountHook(() => useApi('/api/data', { adoptIfFresherThan: WINDOW }))
  await settle()
  assert.deepEqual(
    c.current.data,
    { rows: 'fresh' },
    'the late-landing older request did not overwrite the newer result',
  )

  a.unmount()
  b.unmount()
  c.unmount()
})

// Failures are never published, so every caller fetches one for itself and the
// retry, failuresRef and feeds-registry paths stay exactly as they were.
test('a failure is never adopted — the next caller asks for itself', async (t) => {
  const { calls } = harness(t, [jsonStatus(500), jsonOk({ rows: 7 })])
  const first = mountHook(() => useApi('/api/data', { poll: 30_000, adoptIfFresherThan: WINDOW }))
  await settle()
  assert.equal(first.current.error?.status, 500)

  const second = mountHook(() => useApi('/api/data', { poll: 30_000, adoptIfFresherThan: WINDOW }))
  await settle()
  assert.deepEqual(calls, ['/api/data', '/api/data'], 'the error was not shared')
  assert.deepEqual(second.current.data, { rows: 7 })

  first.unmount()
  second.unmount()
})

// A locked vault raises `bx:vault-locked` once per 503 received. Adopting a
// locked outcome would have suppressed the second caller's request AND its
// event, quietly halving the count. Locked results are not published, so the
// count is whatever it was before this option existed.
test('a locked vault still raises one event per caller, exactly as before', async (t) => {
  const { calls, vaultEvents } = harness(t, [jsonStatus(503, { locked: true })])
  const first = mountHook(() => useApi('/api/data', { poll: 30_000, adoptIfFresherThan: WINDOW }))
  await settle()
  const second = mountHook(() => useApi('/api/data', { poll: 30_000, adoptIfFresherThan: WINDOW }))
  await settle()

  assert.deepEqual(calls, ['/api/data', '/api/data'], 'the locked response was not shared')
  assert.deepEqual(vaultEvents, ['bx:vault-locked', 'bx:vault-locked'])

  first.unmount()
  second.unmount()
})

// The retention bound. Nothing is kept for a url no adopter is watching, which
// is what keeps the ~60 call sites that never opt in — several of which build
// their url out of user input, a filter box or a selected id — from seeding an
// unbounded map with one parsed payload per distinct string.
test('nothing is retained for a url that no adopter is watching', async (t) => {
  const { calls } = harness(t, [jsonOk({ rows: 7 }), jsonOk({ rows: 8 })])
  const plain = mountHook(() => useApi('/api/data'))
  await settle()

  const adopter = mountHook(() => useApi('/api/data', { adoptIfFresherThan: WINDOW }))
  await settle()
  assert.deepEqual(calls, ['/api/data', '/api/data'], 'nothing was there to adopt')
  assert.deepEqual(adopter.current.data, { rows: 8 })

  plain.unmount()
  adopter.unmount()
})

// ...but sharing is by URL, not by caller, and that IS the intent: once some
// component has opted this url in, a plain caller's response is the same bytes
// and is worth adopting. Pinned explicitly, because the test above reads at a
// glance as though plain callers were excluded, and they are not.
test('once a url is watched, even a plain caller\'s result can be adopted', async (t) => {
  const { calls } = harness(t, [jsonOk({ rows: 'from-adopter' }), jsonOk({ rows: 'from-plain' })])
  const adopter = mountHook(() => useApi('/api/data', { adoptIfFresherThan: WINDOW }))
  await settle()

  // A second, non-opting caller of the same url fetches for itself and its
  // result becomes the current one.
  const plain = mountHook(() => useApi('/api/data'))
  await settle()
  assert.deepEqual(calls, ['/api/data', '/api/data'])

  const later = mountHook(() => useApi('/api/data', { adoptIfFresherThan: WINDOW }))
  await settle()
  assert.deepEqual(calls, ['/api/data', '/api/data'], 'the plain caller\'s result was adoptable')
  assert.deepEqual(later.current.data, { rows: 'from-plain' })

  adopter.unmount()
  plain.unmount()
  later.unmount()
})

// F1's guard, stated as behaviour: a cached success is not adopted once a NEWER
// request has been started for the same url, even while it is inside the window.
// Recent is not the same as current.
test('a cached success is not adopted once a newer request has started', async (t) => {
  let releasePending
  const pending = new Promise((r) => (releasePending = r))
  const { calls } = harness(t, [
    jsonOk({ rows: 'first' }),
    () => pending.then(() => new Response(JSON.stringify({ rows: 'second' }), { status: 200 })),
    jsonOk({ rows: 'third' }),
  ])

  const a = mountHook(() => useApi('/api/data', { adoptIfFresherThan: WINDOW }))
  await settle()
  assert.deepEqual(a.current.data, { rows: 'first' })

  // Starts request #2 and leaves it in flight. adoptIfFresherThan 0 never adopts.
  const b = mountHook(() => useApi('/api/data', { adoptIfFresherThan: 0 }))
  await settle()
  assert.deepEqual(calls.length, 2)

  // The 'first' entry is still well inside the window, but it is no longer the
  // newest request started, so it must not be handed out. #2 is still in the
  // air, so `c` waits its grace for it first (see the join tests below) and
  // then, finding nothing it may adopt, asks for itself.
  const c = mountHook(() => useApi('/api/data', { adoptIfFresherThan: WINDOW }))
  await settle()
  assert.equal(calls.length, 2, 'waiting for the request still in the air')
  t.mock.timers.tick(JOIN_GRACE_MS)
  await settle()
  assert.equal(calls.length, 3, 'the superseded entry was not adopted')

  releasePending()
  await settle()
  a.unmount()
  b.unmount()
  c.unmount()
})

// THE JOIN. Two askers mount a few milliseconds apart; the second used to find
// the first still in the air, nothing published yet, and send its own copy of the
// largest request in the app. It now waits a bounded moment for the first.
test('a second asker waits for a first that is still answering, and takes its answer', async (t) => {
  let release
  const pending = new Promise((r) => (release = r))
  const { calls } = harness(t, [
    () => pending.then(() => new Response(JSON.stringify({ rows: 'shared' }), { status: 200 })),
    jsonOk({ rows: 'second-copy' }),
  ])

  const first = mountHook(() => useApi('/api/data', { adoptIfFresherThan: WINDOW }))
  await settle()
  assert.deepEqual(calls, ['/api/data'])

  const second = mountHook(() => useApi('/api/data', { adoptIfFresherThan: WINDOW }))
  await settle()
  assert.deepEqual(calls, ['/api/data'], 'the second asker did not send a copy while the first was in the air')

  release()
  await settle()
  assert.deepEqual(calls, ['/api/data'], 'and it still has not, now that the first has answered')
  assert.deepEqual(first.current.data, { rows: 'shared' })
  assert.deepEqual(second.current.data, { rows: 'shared' }, 'it took the first answer')

  first.unmount()
  second.unmount()
})

test('the wait is bounded: past the grace the second asker sends its own request', async (t) => {
  const never = new Promise(() => {})
  const { calls } = harness(t, [() => never, jsonOk({ rows: 'own' })])

  const first = mountHook(() => useApi('/api/data', { adoptIfFresherThan: WINDOW }))
  await settle()
  const second = mountHook(() => useApi('/api/data', { adoptIfFresherThan: WINDOW }))
  await settle()
  assert.equal(calls.length, 1, 'still waiting')

  t.mock.timers.tick(JOIN_GRACE_MS - 1)
  await settle()
  assert.equal(calls.length, 1, 'one millisecond short of the grace')

  t.mock.timers.tick(1)
  await settle()
  assert.equal(calls.length, 2, 'the grace ran out, so it asked for itself — a cold read costs it no more than this')
  assert.deepEqual(second.current.data, { rows: 'own' })

  first.unmount()
  second.unmount()
})

test('if the first asker fails, the second asks for itself', async (t) => {
  let release
  const pending = new Promise((r) => (release = r))
  const { calls } = harness(t, [() => pending.then(() => new Response('nope', { status: 500 })), jsonOk({ rows: 'own' })])

  const first = mountHook(() => useApi('/api/data', { poll: 30_000, adoptIfFresherThan: WINDOW }))
  await settle()
  const second = mountHook(() => useApi('/api/data', { poll: 30_000, adoptIfFresherThan: WINDOW }))
  await settle()
  assert.equal(calls.length, 1)

  release()
  await settle()
  assert.equal(calls.length, 2, 'a failure is never adopted, so the second sent its own')
  assert.deepEqual(second.current.data, { rows: 'own' })
  assert.equal(first.current.error?.status, 500)

  first.unmount()
  second.unmount()
})

test('a refetch that lands during the wait does not start a second request', async (t) => {
  const never = new Promise(() => {})
  const { calls } = harness(t, [() => never, jsonOk({ rows: 'own' }), jsonOk({ rows: 'extra' })])

  const first = mountHook(() => useApi('/api/data', { adoptIfFresherThan: WINDOW }))
  await settle()
  const second = mountHook(() => useApi('/api/data', { adoptIfFresherThan: WINDOW }))
  await settle()
  second.current.refetch() // a poll or a retry firing mid-wait looks exactly like this
  await settle()
  assert.equal(calls.length, 1, 'still just the first request')

  t.mock.timers.tick(JOIN_GRACE_MS)
  await settle()
  assert.equal(calls.length, 2, 'one request when the grace ran out, not two')

  first.unmount()
  second.unmount()
})

test('refetch handed straight to an event handler still waits', async (t) => {
  const never = new Promise(() => {})
  const { calls } = harness(t, [() => never, jsonOk({ rows: 'own' })])

  const first = mountHook(() => useApi('/api/data', { adoptIfFresherThan: WINDOW }))
  await settle()
  const second = mountHook(() => useApi('/api/data', { adoptIfFresherThan: WINDOW }))
  await settle()

  // onClick={refetch} passes the event as the first argument.
  second.current.refetch({ type: 'click' })
  await settle()
  assert.equal(calls.length, 1, 'the event object did not count as "already waited"')

  first.unmount()
  second.unmount()
})

test('a url nobody opted in to is never waited for', async (t) => {
  const never = new Promise(() => {})
  const { calls } = harness(t, [() => never, jsonOk({ rows: 'own' })])

  const plainA = mountHook(() => useApi('/api/other'))
  await settle()
  const plainB = mountHook(() => useApi('/api/other'))
  await settle()
  assert.equal(calls.length, 2, 'two plain callers each asked at once, as before')

  plainA.unmount()
  plainB.unmount()
})

// F2's guard: the hook that DID the fetching must not be able to edit what the
// next adopter receives. The clone-on-adopt test covers the other direction.
test('the fetching hook cannot mutate what a later adopter receives', async (t) => {
  harness(t, [jsonOk({ rows: [1, 2, 3] })])
  const fetcher = mountHook(() => useApi('/api/data', { adoptIfFresherThan: WINDOW }))
  await settle()

  fetcher.current.data.rows.push('scribbled')

  const adopter = mountHook(() => useApi('/api/data', { adoptIfFresherThan: WINDOW }))
  await settle()
  assert.deepEqual(adopter.current.data.rows, [1, 2, 3], 'the adopter got the response, not the edit')

  fetcher.unmount()
  adopter.unmount()
})

// The accepted cost, pinned so it is a decision rather than a surprise: a vault
// that locks inside the window is not noticed by the caller that adopts. See the
// block above adoptIfFresherThan in api.js for why that is survivable —
// /api/vault/status polls separately and is never adopted.
test('a vault that locks inside the window is missed by the adopting caller', async (t) => {
  const { calls, vaultEvents } = harness(t, [jsonOk({ rows: 7 }), jsonStatus(503, { locked: true })])
  const first = mountHook(() => useApi('/api/data', { poll: 30_000, adoptIfFresherThan: WINDOW }))
  await settle()
  assert.deepEqual(vaultEvents, [], 'nothing locked yet')

  const second = mountHook(() => useApi('/api/data', { poll: 30_000, adoptIfFresherThan: WINDOW }))
  await settle()
  assert.deepEqual(calls, ['/api/data'], 'it adopted rather than discovering the lock')
  assert.deepEqual(vaultEvents, [], 'and so raised no event — this is the accepted cost')
  assert.deepEqual(second.current.data, { rows: 7 })

  first.unmount()
  second.unmount()
})

// A tenant's data must not outlive the components that asked for it.
test('the stored result is dropped when the last watcher unmounts', async (t) => {
  const { calls } = harness(t, [jsonOk({ rows: 7 }), jsonOk({ rows: 8 })])
  const first = mountHook(() => useApi('/api/data', { adoptIfFresherThan: WINDOW }))
  await settle()
  first.unmount()

  const later = mountHook(() => useApi('/api/data', { adoptIfFresherThan: WINDOW }))
  await settle()
  assert.deepEqual(calls, ['/api/data', '/api/data'], 'the payload did not survive the unmount')
  assert.deepEqual(later.current.data, { rows: 8 })
  later.unmount()
})

// ...but it DOES survive while a second watcher is still mounted, or every
// tab switch away from Overview would throw away the header's copy.
test('the stored result survives one watcher leaving while another stays', async (t) => {
  const { calls } = harness(t, [jsonOk({ rows: 7 })])
  const a = mountHook(() => useApi('/api/data', { adoptIfFresherThan: WINDOW }))
  await settle()
  const b = mountHook(() => useApi('/api/data', { adoptIfFresherThan: WINDOW }))
  await settle()
  a.unmount()

  const c = mountHook(() => useApi('/api/data', { adoptIfFresherThan: WINDOW }))
  await settle()
  assert.deepEqual(calls, ['/api/data'], 'still exactly one request in total')
  assert.deepEqual(c.current.data, { rows: 7 })
  b.unmount()
  c.unmount()
})

// ---------------------------------------------------------------------------
// A url change. An answer belongs to the url effect run it was requested in,
// and the hook says "loading" from the very render the url changes in.
// Provision's Block picker showed one space's blocks under another before this.
// ---------------------------------------------------------------------------

function deferredFetch(t) {
  const pending = new Map()
  const realFetch = globalThis.fetch
  const realWindow = globalThis.window
  globalThis.fetch = (url) => new Promise((resolve) => pending.set(url, resolve))
  globalThis.window = { dispatchEvent: () => {} }
  t.after(() => {
    globalThis.fetch = realFetch
    globalThis.window = realWindow
  })
  return (url, body) => pending.get(url)(new Response(JSON.stringify(body), { status: 200 }))
}

test('the first render after a url change already reports loading, and hands out none of the old url\'s data', async (t) => {
  __resetAdoptionForTests()
  const answer = deferredFetch(t)
  let url = '/api/ipam/blocks?space=a'
  const seen = []
  const hook = mountHook(() => {
    const r = useApi(url)
    seen.push({ url, loading: r.loading, data: r.data })
    return r
  })
  answer('/api/ipam/blocks?space=a', { blocks: ['a1'] })
  await settle()
  assert.equal(hook.current.loading, false)

  url = '/api/ipam/blocks?space=b'
  const from = seen.length
  hook.rerender()
  // The first entry for b was recorded before any effect ran.
  const firstForB = seen.slice(from).find((s) => s.url.endsWith('space=b'))
  assert.equal(firstForB.loading, true, 'b rendered as not loading')
  assert.equal(firstForB.data, null, 'b rendered holding a\'s data')
  hook.unmount()
})

test('a late answer for the previous url is dropped, and the new url\'s answer is kept', async (t) => {
  __resetAdoptionForTests()
  const answer = deferredFetch(t)
  let url = '/api/ipam/blocks?space=a'
  const hook = mountHook(() => useApi(url))
  url = '/api/ipam/blocks?space=b'
  hook.rerender()

  answer('/api/ipam/blocks?space=a', { blocks: ['a1'] }) // lands after the switch
  await settle()
  assert.equal(hook.current.data, null, 'space a\'s answer was applied to space b')
  assert.equal(hook.current.loading, true)

  answer('/api/ipam/blocks?space=b', { blocks: ['b1'] })
  await settle()
  assert.deepEqual(hook.current.data, { blocks: ['b1'] })
  assert.equal(hook.current.loading, false)
  hook.unmount()
})

test('an old refetch called after the url changed sends nothing for the old url', async (t) => {
  __resetAdoptionForTests()
  const requested = []
  const realFetch = globalThis.fetch
  const realWindow = globalThis.window
  globalThis.fetch = (u) => { requested.push(u); return new Promise(() => {}) }
  globalThis.window = { dispatchEvent: () => {} }
  t.after(() => { globalThis.fetch = realFetch; globalThis.window = realWindow })

  let url = '/api/ipam/records?zone=a'
  const hook = mountHook(() => useApi(url))
  const oldRefetch = hook.current.refetch // kept by, say, an async click handler
  url = '/api/ipam/records?zone=b'
  hook.rerender()
  const before = requested.length
  oldRefetch()
  assert.equal(requested.length, before, `the old refetch fetched ${requested.at(-1)} after the url changed`)
  hook.unmount()
})

test('when the new url fails, the old url\'s data does not come back under it', async (t) => {
  __resetAdoptionForTests()
  const realFetch = globalThis.fetch
  const realWindow = globalThis.window
  globalThis.fetch = (u) => Promise.resolve(u.endsWith('space=a')
    ? new Response(JSON.stringify({ blocks: ['a1'] }), { status: 200 })
    : new Response(JSON.stringify({ error: 'no' }), { status: 404 }))
  globalThis.window = { dispatchEvent: () => {} }
  t.after(() => { globalThis.fetch = realFetch; globalThis.window = realWindow })

  let url = '/api/ipam/blocks?space=a'
  const hook = mountHook(() => useApi(url))
  await settle()
  assert.deepEqual(hook.current.data, { blocks: ['a1'] })

  url = '/api/ipam/blocks?space=b'
  hook.rerender()
  await settle()
  assert.ok(hook.current.error, 'b\'s failure must show')
  assert.equal(hook.current.loading, false)
  assert.equal(hook.current.data, null, 'a\'s blocks came back under b after b failed')
  hook.unmount()
})

test('a failed poll of the same url still keeps its last data', async (t) => {
  __resetAdoptionForTests()
  const { calls } = harness(t, [jsonOk({ rows: 3 }), jsonStatus(500)])
  const hook = mountHook(() => useApi('/api/data', { poll: 30000 }))
  await settle()
  t.mock.timers.tick(30000)
  await settle()
  assert.equal(calls.length, 2)
  assert.ok(hook.current.error)
  assert.deepEqual(hook.current.data, { rows: 3 })
  hook.unmount()
})

test('after a url change, the previous url\'s failure and retry are not shown under the new url', async (t) => {
  __resetAdoptionForTests()
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  t.mock.method(Math, 'random', () => 0)
  const realFetch = globalThis.fetch
  const realWindow = globalThis.window
  globalThis.fetch = (u) => u.endsWith('space=a')
    ? Promise.resolve(new Response(JSON.stringify({ error: 'no' }), { status: 500 }))
    : new Promise(() => {}) // b never answers during the test
  globalThis.window = { dispatchEvent: () => {} }
  t.after(() => { globalThis.fetch = realFetch; globalThis.window = realWindow })

  let url = '/api/ipam/blocks?space=a'
  const hook = mountHook(() => useApi(url))
  await settle()
  assert.ok(hook.current.error)
  assert.equal(hook.current.retrying, true)

  url = '/api/ipam/blocks?space=b'
  hook.rerender()
  await settle()
  assert.equal(hook.current.error, null, 'a\'s failure shown under b')
  assert.equal(hook.current.retrying, false, 'a\'s retry shown under b')
  assert.equal(hook.current.loading, true)
  hook.unmount()
})

test('going A, B, then back to A shows none of the first A answer until the new A request answers', async (t) => {
  __resetAdoptionForTests()
  const answer = deferredFetch(t)
  let url = '/api/ipam/blocks?space=a'
  const hook = mountHook(() => useApi(url))
  answer('/api/ipam/blocks?space=a', { blocks: ['a-first'] })
  await settle()
  assert.deepEqual(hook.current.data, { blocks: ['a-first'] })

  url = '/api/ipam/blocks?space=b'
  hook.rerender()
  url = '/api/ipam/blocks?space=a'
  hook.rerender()
  await settle()
  assert.equal(hook.current.data, null, 'the first A answer came back before the new A request answered')
  assert.equal(hook.current.loading, true)

  answer('/api/ipam/blocks?space=a', { blocks: ['a-second'] })
  await settle()
  assert.deepEqual(hook.current.data, { blocks: ['a-second'] })
  hook.unmount()
})

test('a locked answer cancels a retry queued earlier, so retrying false is true', async (t) => {
  __resetAdoptionForTests()
  const locked = () => Promise.resolve(new Response(JSON.stringify({ locked: true }), { status: 503 }))
  const { calls } = harness(t, [jsonStatus(500), locked, jsonOk({ rows: 1 })])
  const hook = mountHook(() => useApi('/api/data'))
  await settle()
  assert.equal(hook.current.retrying, true) // a retry is queued for 1000ms
  hook.current.refetch() // answered: vault locked
  await settle()
  assert.equal(hook.current.retrying, false)
  t.mock.timers.tick(5000)
  await settle()
  assert.equal(calls.length, 2, 'the cancelled retry still sent a request')
  hook.unmount()
})

test('sameJson: an identical poll answer is the same, a changed one is not', () => {
  assert.equal(sameJson({ a: [1, 2, { b: 'x' }] }, { a: [1, 2, { b: 'x' }] }), true)
  assert.equal(sameJson({ a: [1, 2] }, { a: [1, 3] }), false)
  assert.equal(sameJson([], []), true)
  assert.equal(sameJson(null, {}), false)
  const cyc = {}
  cyc.self = cyc
  assert.equal(sameJson(cyc, { self: 1 }), false, 'a payload that will not serialise is different, never an error')
})

// ---------------------------------------------------------------------------
// Coming back to the browser tab. Every polled feed used to fetch at once on
// every return, however brief the trip away; one that answered within the last
// half of its interval now waits for its own next poll.
// ---------------------------------------------------------------------------

function fakeDocument(t) {
  const listeners = new Set()
  const realDocument = globalThis.document
  const doc = {
    hidden: false,
    addEventListener: (type, fn) => { if (type === 'visibilitychange') listeners.add(fn) },
    removeEventListener: (type, fn) => { if (type === 'visibilitychange') listeners.delete(fn) },
  }
  globalThis.document = doc
  t.after(() => { globalThis.document = realDocument })
  return {
    away() { doc.hidden = true; for (const fn of [...listeners]) fn() },
    back() { doc.hidden = false; for (const fn of [...listeners]) fn() },
  }
}

test('returning soon after a poll answered does not fetch again', async (t) => {
  const { calls } = harness(t, [jsonOk({ rows: 1 })])
  let now = 1_000_000
  t.mock.method(performance, 'now', () => now)
  const tab = fakeDocument(t)
  const hook = mountHook(() => useApi('/api/csp/dns-qps', { poll: 30_000 }))
  await settle()
  assert.equal(calls.length, 1)

  tab.away()
  now += 5_000 // a five-second alt-tab
  tab.back()
  await settle()
  assert.equal(calls.length, 1, 'an answer 5s old is fresher than the 30s poll promises')
  hook.unmount()
})

test('returning after more than half the interval fetches at once, as before', async (t) => {
  const { calls } = harness(t, [jsonOk({ rows: 1 })])
  let now = 1_000_000
  t.mock.method(performance, 'now', () => now)
  const tab = fakeDocument(t)
  const hook = mountHook(() => useApi('/api/csp/dns-qps', { poll: 30_000 }))
  await settle()

  tab.away()
  now += 15_000
  tab.back()
  await settle()
  assert.equal(calls.length, 2, 'half the interval or more: refresh on return')
  hook.unmount()
})

test('a feed whose last request failed asks again on return, however recent', async (t) => {
  const { calls } = harness(t, [jsonOk({ rows: 1 }), jsonStatus(500), jsonOk({ rows: 2 })])
  let now = 1_000_000
  t.mock.method(performance, 'now', () => now)
  const tab = fakeDocument(t)
  const hook = mountHook(() => useApi('/api/csp/dns-qps', { poll: 30_000 }))
  await settle()
  hook.current.refetch()
  await settle()
  assert.ok(hook.current.error, 'the second request failed')

  tab.away()
  now += 1_000
  tab.back()
  await settle()
  assert.equal(calls.length, 3)
  assert.deepEqual(hook.current.data, { rows: 2 })
  hook.unmount()
})

// ---------------------------------------------------------------------------
// shareResult: VaultGate reads /api/vault/status with a plain fetch to decide
// whether to draw the app; the header's poll, mounting a moment later, takes
// that answer instead of asking again.
// ---------------------------------------------------------------------------

test('a result shared from a plain fetch is adopted by a hook that mounts just after', async (t) => {
  const { calls } = harness(t, [jsonOk({ ready: false })])
  shareResult('/api/vault/status', { ready: true, active: 't1' })
  const hook = mountHook(() => useApi('/api/vault/status', { poll: 30_000, adoptIfFresherThan: WINDOW }))
  await settle()
  assert.deepEqual(calls, [], 'no second read at boot')
  assert.deepEqual(hook.current.data, { ready: true, active: 't1' })
  hook.unmount()
})

test('a shared result is not adopted by a hook that did not opt in, nor once it is old', async (t) => {
  const { calls } = harness(t, [jsonOk({ ready: true })])
  let now = 1_000_000
  t.mock.method(performance, 'now', () => now)
  shareResult('/api/vault/status', { ready: true })
  const plain = mountHook(() => useApi('/api/vault/status'))
  await settle()
  assert.equal(calls.length, 1, 'a call site without the option always fetches')

  shareResult('/api/vault/status', { ready: true })
  now += WINDOW + 1
  const late = mountHook(() => useApi('/api/vault/status', { adoptIfFresherThan: WINDOW }))
  await settle()
  assert.equal(calls.length, 2, 'past the window the hook asks for itself')
  plain.unmount()
  late.unmount()
})

// ---------------------------------------------------------------------------
// The refresh choice and Refresh now.
// ---------------------------------------------------------------------------

test.beforeEach(() => setRefresh('30s'))
test.after(() => setRefresh('30s'))

/** Advance the poll clock one interval at a time, letting each answer land. */
async function pollFor(t, ms, step = 30_000) {
  for (let at = step; at <= ms; at += step) {
    t.mock.timers.tick(step)
    await settle()
  }
}

/** A fetch whose answers the test releases by hand, in any order. */
function heldFetch(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const realFetch = globalThis.fetch
  const realWindow = globalThis.window
  const calls = []
  globalThis.window = { dispatchEvent() {} }
  globalThis.fetch = (url) => new Promise((resolve, reject) => {
    calls.push({
      url,
      answer: (body) => resolve(new Response(JSON.stringify(body), { status: 200 })),
      fail: () => reject(new TypeError('network')),
      locked: () => resolve(new Response(JSON.stringify({ locked: true }), { status: 503 })),
    })
  })
  t.after(() => {
    globalThis.fetch = realFetch
    globalThis.window = realWindow
  })
  return calls
}

const feedCalls = (calls, url) => calls.filter((c) => (c.url ?? c) === url)

/** Run a Refresh now whose cache clear answers at once. */
async function pressRefresh(t, opts) {
  const done = refreshFeeds(opts)
  await settle()
  t.mock.timers.tick(500)
  await settle()
  await done
  await settle()
}

test('at 30 sec a feed polls exactly as often as it always did', async (t) => {
  const { calls } = harness(t, [jsonOk({ n: 1 })])
  const hook = mountHook(() => useApi('/api/feed', { poll: 30_000 }))
  await settle()
  await pollFor(t, 90_000)
  assert.equal(calls.length, 4, 'the mount plus one request per 30s')
  hook.unmount()
})

test('a slower choice stretches a faster feed to the choice', async (t) => {
  setRefresh('5m')
  const { calls } = harness(t, [jsonOk({ n: 1 })])
  const hook = mountHook(() => useApi('/api/feed', { poll: 30_000 }))
  await settle()
  await pollFor(t, 270_000)
  assert.equal(calls.length, 1, 'nothing before five minutes')
  await pollFor(t, 30_000)
  assert.equal(calls.length, 2, 'one request at five minutes')
  hook.unmount()
})

test('a feed slower than the choice keeps its own interval', async (t) => {
  setRefresh('1m')
  const { calls } = harness(t, [jsonOk({ n: 1 })])
  const hook = mountHook(() => useApi('/api/feed', { poll: 300_000 }))
  await settle()
  await pollFor(t, 240_000, 60_000)
  assert.equal(calls.length, 1)
  await pollFor(t, 60_000, 60_000)
  assert.equal(calls.length, 2)
  hook.unmount()
})

test('changing the choice reloads nothing, and the next tick obeys it', async (t) => {
  setRefresh('off')
  const { calls } = harness(t, [jsonOk({ n: 1 })])
  const hook = mountHook(() => useApi('/api/feed', { poll: 30_000 }))
  await settle()
  await pollFor(t, 60_000)
  assert.equal(calls.length, 1)

  setRefresh('30s')
  await settle()
  assert.equal(calls.length, 1, 'the change itself sends no request')
  await pollFor(t, 30_000)
  assert.equal(calls.length, 2, 'the existing timer picks it up')
  hook.unmount()
})

test('Off stops the timer but a newly opened feed still loads once', async (t) => {
  setRefresh('off')
  const { calls } = harness(t, [jsonOk({ n: 1 })])
  const hook = mountHook(() => useApi('/api/feed', { poll: 30_000 }))
  await settle()
  assert.deepEqual(hook.current.data, { n: 1 })
  await pollFor(t, 600_000)
  assert.equal(calls.length, 1)
  hook.unmount()
})

test('Off also stops the reload on returning to the browser tab', async (t) => {
  setRefresh('off')
  const { calls } = harness(t, [jsonOk({ n: 1 })])
  let now = 1_000_000
  t.mock.method(performance, 'now', () => now)
  const tab = fakeDocument(t)
  const hook = mountHook(() => useApi('/api/feed', { poll: 30_000 }))
  await settle()
  tab.away()
  now += 3_600_000
  tab.back()
  await settle()
  assert.equal(calls.length, 1)
  hook.unmount()
})

test('returning to the tab measures freshness against the chosen interval', async (t) => {
  setRefresh('5m')
  const { calls } = harness(t, [jsonOk({ n: 1 })])
  let now = 1_000_000
  t.mock.method(performance, 'now', () => now)
  const tab = fakeDocument(t)
  const hook = mountHook(() => useApi('/api/feed', { poll: 30_000 }))
  await settle()
  tab.away()
  now += 60_000
  tab.back()
  await settle()
  assert.equal(calls.length, 1, 'a minute old is fresh on a five-minute choice')
  tab.away()
  now += 120_000
  tab.back()
  await settle()
  assert.equal(calls.length, 2, 'past half of five minutes it reloads')
  hook.unmount()
})

test('a live feed keeps polling and reloading on return when refresh is Off', async (t) => {
  setRefresh('off')
  const { calls } = harness(t, [jsonOk({ n: 1 })])
  let now = 1_000_000
  t.mock.method(performance, 'now', () => now)
  const tab = fakeDocument(t)
  const hook = mountHook(() => useApi('/api/vault/status', { poll: 30_000, live: true }))
  await settle()
  await pollFor(t, 60_000)
  assert.equal(calls.length, 3)
  tab.away()
  now += 60_000
  tab.back()
  await settle()
  assert.equal(calls.length, 4)
  hook.unmount()
})

test('a feed under 30 sec ignores the choice', async (t) => {
  setRefresh('off')
  const { calls } = harness(t, [jsonOk({ n: 1 })])
  const hook = mountHook(() => useApi('/api/csp/jobs', { poll: 15_000 }))
  await settle()
  await pollFor(t, 45_000, 15_000)
  assert.equal(calls.length, 4)
  hook.unmount()
})

test('Refresh now clears the server cache first, then sends one request per url', async (t) => {
  const { calls } = harness(t, [jsonOk({ n: 1 })])
  const a = mountHook(() => useApi('/api/data', { poll: 30_000 }))
  const b = mountHook(() => useApi('/api/data', { poll: 60_000 }))
  const c = mountHook(() => useApi('/api/other'))
  await settle()
  calls.length = 0

  await pressRefresh(t)
  assert.equal(calls[0], '/api/cache-bust')
  assert.equal(feedCalls(calls, '/api/data').length, 1)
  assert.equal(feedCalls(calls, '/api/other').length, 1, 'a feed with no timer reloads too')
  for (const hook of [a, b, c]) hook.unmount()
})

test('Refresh now gives every panel on a url the new answer, each its own copy', async (t) => {
  let n = 0
  const { calls } = harness(t, [() => Promise.resolve(new Response(JSON.stringify({ n: ++n }), { status: 200 }))])
  const a = mountHook(() => useApi('/api/data', { poll: 30_000 }))
  const b = mountHook(() => useApi('/api/data', { poll: 60_000 }))
  await settle()
  await pressRefresh(t)
  const last = n
  assert.ok(feedCalls(calls, '/api/data').length >= 2)
  assert.deepEqual(a.current.data, { n: last })
  assert.deepEqual(b.current.data, { n: last })
  assert.notEqual(a.current.data, b.current.data)
  a.unmount()
  b.unmount()
})

test('Refresh now spreads its requests over 0 to 500 ms', async (t) => {
  const { calls } = harness(t, [jsonOk({ n: 1 })])
  t.mock.method(Math, 'random', () => 0.5, { times: Infinity })
  Math.random.mock.mockImplementation(() => 0.5)
  const hook = mountHook(() => useApi('/api/feed'))
  await settle()
  calls.length = 0
  const done = refreshFeeds()
  await settle()
  assert.deepEqual(calls, ['/api/cache-bust'])
  t.mock.timers.tick(249)
  await settle()
  assert.equal(feedCalls(calls, '/api/feed').length, 0)
  t.mock.timers.tick(1)
  await settle()
  assert.equal(feedCalls(calls, '/api/feed').length, 1)
  await done
  hook.unmount()
})

test('Refresh now still reloads when the cache clear fails', async (t) => {
  const { calls } = harness(t, [(url) => (url === '/api/cache-bust'
    ? Promise.reject(new TypeError('network'))
    : Promise.resolve(new Response('{"n":1}', { status: 200 })))])
  const hook = mountHook(() => useApi('/api/feed'))
  await settle()
  calls.length = 0
  await pressRefresh(t)
  assert.equal(feedCalls(calls, '/api/feed').length, 1)
  hook.unmount()
})

test('Refresh now does not adopt an answer from before it, even inside the window', async (t) => {
  let n = 0
  const { calls } = harness(t, [() => Promise.resolve(new Response(JSON.stringify({ n: ++n }), { status: 200 }))])
  const hook = mountHook(() => useApi('/api/data', { poll: 60_000, adoptIfFresherThan: 45_000 }))
  await settle()
  calls.length = 0
  await pressRefresh(t)
  assert.equal(feedCalls(calls, '/api/data').length, 1, 'it asked, rather than taking the old answer')
  assert.deepEqual(hook.current.data, { n: 3 })
  hook.unmount()
})

test('a request from before Refresh now cannot replace the refreshed answer', async (t) => {
  const calls = heldFetch(t)
  const hook = mountHook(() => useApi('/api/feed', { poll: 30_000 }))
  await settle()
  const old = calls[0]

  const done = refreshFeeds()
  await settle()
  calls.find((c) => c.url === '/api/cache-bust').answer({ ok: true })
  await settle()
  t.mock.timers.tick(500)
  await settle()
  const fresh = feedCalls(calls, '/api/feed').at(-1)
  assert.notEqual(fresh, old)
  fresh.answer({ v: 'refreshed' })
  await settle()
  await done
  assert.deepEqual(hook.current.data, { v: 'refreshed' })

  old.answer({ v: 'old' })
  await settle()
  assert.deepEqual(hook.current.data, { v: 'refreshed' }, 'the older answer landed last and was dropped')
  hook.unmount()
})

test('an older failure cannot mark a refreshed feed as failed', async (t) => {
  const calls = heldFetch(t)
  const hook = mountHook(() => useApi('/api/feed', { poll: 30_000 }))
  await settle()
  const old = calls[0]
  const done = refreshFeeds()
  await settle()
  calls.find((c) => c.url === '/api/cache-bust').answer({ ok: true })
  await settle()
  t.mock.timers.tick(500)
  await settle()
  feedCalls(calls, '/api/feed').at(-1).answer({ v: 'refreshed' })
  await settle()
  await done
  old.fail()
  await settle()
  assert.equal(hook.current.error, null)
  hook.unmount()
})

test('after a tenant change, an answer from the old tenant is dropped and feeds reload', async (t) => {
  const calls = heldFetch(t)
  noteTenant('tenant-a')
  const hook = mountHook(() => useApi('/api/feed', { poll: 30_000 }))
  await settle()
  const fromA = calls[0]

  const done = noteTenant('tenant-b')
  await settle()
  t.mock.timers.tick(500)
  await settle()
  assert.equal(feedCalls(calls, '/api/cache-bust').length, 0, 'the server already cleared its cache on the switch')
  const fromB = feedCalls(calls, '/api/feed').at(-1)
  assert.notEqual(fromB, fromA)

  fromA.answer({ tenant: 'a' })
  await settle()
  assert.equal(hook.current.data, null, 'the old tenant never reaches the screen')
  fromB.answer({ tenant: 'b' })
  await settle()
  await done
  assert.deepEqual(hook.current.data, { tenant: 'b' })
  hook.unmount()
})

test('an account change takes away what the old account showed at once, and a failed or late answer never brings it back', async (t) => {
  const calls = heldFetch(t)
  noteTenant('tenant-a')
  const hook = mountHook(() => useApi('/api/feed', { poll: 30_000 }))
  const other = mountHook(() => useApi('/api/feed'))
  await settle()
  calls.forEach((c) => c.answer({ tenant: 'a' }))
  await settle()
  assert.deepEqual(hook.current.data, { tenant: 'a' })
  assert.ok(hook.current.readAtRef.current)
  hook.current.refetch() // still on its way when the account changes
  await settle()
  const late = calls.at(-1)

  const before = calls.length
  const done = noteTenant('tenant-b')
  assert.deepEqual([hook.current.data, hook.current.error, hook.current.loading, hook.current.readAtRef.current], [null, null, true, null], 'the old rows stayed until the new answer')
  await settle()
  t.mock.timers.tick(500)
  await settle()
  assert.equal(calls.length, before + 1, 'one request for the address, however many panels show it')
  calls.at(-1).fail()
  await settle()
  await done
  assert.ok(hook.current.error, 'the failure shows')
  assert.equal(hook.current.data, null, "the old account's rows came back as the new one's")
  late.answer({ tenant: 'a' })
  await settle()
  assert.equal(hook.current.data, null)

  // A later read fills it; a failed one after that, on the same account, keeps it.
  hook.current.refetch()
  await settle()
  calls.at(-1).answer({ tenant: 'b' })
  await settle()
  hook.current.refetch()
  await settle()
  calls.at(-1).fail()
  await settle()
  assert.deepEqual(hook.current.data, { tenant: 'b' })
  assert.ok(hook.current.error)
  hook.unmount()
  other.unmount()
})

test('a switch of account inside one tenant clears and reads again once; a tenant switch is not told twice', async (t) => {
  const calls = heldFetch(t)
  const events = []
  globalThis.window.dispatchEvent = (e) => events.push(e.type)
  noteTenant('t1')
  noteAccount('t1/-')
  const hook = mountHook(() => useApi('/api/feed', { poll: 30_000 }))
  const idle = mountHook(() => useApi(null))
  await settle()
  calls[0].answer({ account: '-' })
  await settle()
  noteAccount('t1/-')
  assert.deepEqual(hook.current.data, { account: '-' })

  noteAccount('t1/two')
  assert.equal(hook.current.data, null)
  noteAccount('t1/two')
  await settle()
  t.mock.timers.tick(500)
  await settle()
  assert.equal(calls.length, 2, 'one read')
  assert.deepEqual(events.filter((e) => e === 'bx:tenant-changed').length, 1)
  calls[1].answer({ account: 'two' })
  await settle()
  assert.deepEqual(hook.current.data, { account: 'two' })

  // Another tenant: noteTenant tells it, and the account that comes with it adds nothing.
  noteTenant('t2')
  noteAccount('t2/-')
  assert.equal(events.filter((e) => e === 'bx:tenant-changed').length, 2)
  hook.unmount()
  idle.unmount()
})

test('a hook with no address is left as it was by an account change', async (t) => {
  const calls = heldFetch(t)
  noteTenant('t1')
  let url = '/api/feed'
  const hook = mountHook(() => useApi(url))
  await settle()
  calls[0].answer({ n: 1 })
  await settle()
  url = null
  hook.rerender()
  const before = hook.current.loading
  noteTenant('t2')
  assert.equal(hook.current.loading, before)
  assert.equal(hook.current.data, null)
  hook.unmount()
})

test('the answer that named the new account is not taken away by it', async (t) => {
  const calls = heldFetch(t)
  noteTenant('tenant-a')
  const hook = mountHook(() => useApi('/api/vault/status', { poll: 30_000 }))
  await settle()
  calls[0].answer({ active: 'tenant-b' })
  await settle()
  noteTenant('tenant-b')
  assert.deepEqual(hook.current.data, { active: 'tenant-b' })
  hook.unmount()
})

test('a page drawn afresh for the new account shares the read that change asked for', async (t) => {
  const calls = heldFetch(t)
  noteTenant('tenant-a')
  const header = mountHook(() => useApi('/api/feed', { poll: 30_000 }))
  const page = mountHook(() => useApi('/api/feed'))
  await settle()
  calls.forEach((c) => c.answer({ tenant: 'a' }))
  await settle()
  const before = feedCalls(calls, '/api/feed').length

  const done = noteTenant('tenant-b')
  page.unmount()
  const next = mountHook(() => useApi('/api/feed'))
  await settle()
  t.mock.timers.tick(500)
  await settle()
  const asked = feedCalls(calls, '/api/feed').slice(before)
  assert.equal(asked.length, 1)
  asked[0].answer({ tenant: 'b' })
  await settle()
  await done
  assert.deepEqual(header.current.data, { tenant: 'b' })
  assert.deepEqual(next.current.data, { tenant: 'b' })
  header.unmount()
  next.unmount()
})

test('a tenant change during Refresh now cancels the old run', async (t) => {
  const calls = heldFetch(t)
  noteTenant('tenant-a')
  const hook = mountHook(() => useApi('/api/feed'))
  await settle()
  calls[0].answer({ tenant: 'a' })
  await settle()

  const pressed = refreshFeeds()
  await settle()
  const bust = calls.find((c) => c.url === '/api/cache-bust')
  const switched = noteTenant('tenant-b')
  await settle()
  bust.answer({ ok: true })
  await settle()
  t.mock.timers.tick(500)
  await settle()
  const asked = feedCalls(calls, '/api/feed')
  assert.equal(asked.length, 2, 'one reload for the new tenant, not one from each run')
  asked[1].answer({ tenant: 'b' })
  await settle()
  await Promise.all([pressed, switched])
  assert.deepEqual(hook.current.data, { tenant: 'b' })
  hook.unmount()
})

test('the first tenant seen is not a change', async (t) => {
  const { calls } = harness(t, [jsonOk({ n: 1 })])
  const hook = mountHook(() => useApi('/api/feed'))
  await settle()
  calls.length = 0
  noteTenant('tenant-a')
  noteTenant('tenant-a')
  await settle()
  t.mock.timers.tick(500)
  await settle()
  assert.equal(calls.length, 0)
  hook.unmount()
})

test('an older 503 locked answer after Refresh now does not say the vault is locked', async (t) => {
  const calls = heldFetch(t)
  const events = []
  // Only the vault event matters here; Refresh now also fires bx:refreshed.
  globalThis.window = { dispatchEvent: (e) => e.type === 'bx:vault-locked' && events.push(e.type) }
  const hook = mountHook(() => useApi('/api/feed', { poll: 30_000 }))
  await settle()
  const old = calls[0]
  const done = refreshFeeds()
  await settle()
  calls.find((c) => c.url === '/api/cache-bust').answer({ ok: true })
  await settle()
  t.mock.timers.tick(500)
  await settle()
  feedCalls(calls, '/api/feed').at(-1).answer({ v: 'refreshed' })
  await settle()
  await done

  old.locked()
  await settle()
  assert.deepEqual(events, [], 'the older answer is not news')
  assert.deepEqual(hook.current.data, { v: 'refreshed' })
  hook.unmount()
})

test('a locked answer from the newest request still says the vault is locked', async (t) => {
  const calls = heldFetch(t)
  const events = []
  globalThis.window = { dispatchEvent: (e) => e.type === 'bx:vault-locked' && events.push(e.type) }
  const hook = mountHook(() => useApi('/api/feed', { poll: 30_000 }))
  await settle()
  calls[0].answer({ v: 1 })
  await settle()
  const done = refreshFeeds()
  await settle()
  calls.find((c) => c.url === '/api/cache-bust').answer({ ok: true })
  await settle()
  t.mock.timers.tick(500)
  await settle()
  feedCalls(calls, '/api/feed').at(-1).locked()
  await settle()
  await done
  assert.deepEqual(events, ['bx:vault-locked'])
  hook.unmount()
})

test('a panel waiting to adopt stands down when Refresh now takes it over', async (t) => {
  const calls = heldFetch(t)
  t.mock.method(Math, 'random', () => 0) // the refresh goes out at once
  const first = mountHook(() => useApi('/api/data', { adoptIfFresherThan: WINDOW }))
  await settle()
  const second = mountHook(() => useApi('/api/data', { adoptIfFresherThan: WINDOW }))
  await settle()
  assert.equal(feedCalls(calls, '/api/data').length, 1, 'the second panel is waiting on the first')

  const done = refreshFeeds()
  await settle()
  calls.find((c) => c.url === '/api/cache-bust').answer({ ok: true })
  await settle()
  t.mock.timers.tick(1) // the refresh is sent, and the panel's hold ends
  await settle()
  assert.equal(feedCalls(calls, '/api/data').length, 2, 'the first load plus the refresh')
  t.mock.timers.tick(JOIN_GRACE_MS) // the wait from before the press runs out
  await settle()
  assert.equal(feedCalls(calls, '/api/data').length, 2, 'the ended wait sent no third request')

  feedCalls(calls, '/api/data')[1].answer({ v: 'refreshed' })
  await settle()
  await done
  assert.deepEqual(first.current.data, { v: 'refreshed' })
  assert.deepEqual(second.current.data, { v: 'refreshed' })
  first.unmount()
  second.unmount()
})

test('isNoPermission spots a 401 or 403, and nothing that merely contains the number', () => {
  assert.equal(isNoPermission({ status: 403 }), true)
  assert.equal(isNoPermission('401 Unauthorized'), true)
  assert.equal(isNoPermission('403 '), true)
  assert.equal(isNoPermission('could not load incidents: 403 Forbidden'), true)
  assert.equal(isNoPermission('Infoblox returned an error (status 403).'), true)
  assert.equal(isNoPermission('Sources failed: Infoblox returned an error (status 401).'), true)
  assert.equal(isNoPermission('Infoblox returned an error (status 500).'), false)
  assert.equal(isNoPermission({ status: 500, message: '500 Internal Server Error' }), false)
  assert.equal(isNoPermission('403 of 500 rows read: timeout'), false)
  assert.equal(isNoPermission('subnet 10.0.0.403 is full'), false)
  assert.equal(isNoPermission(null), false)
})

test('isNoPermission reads the server refusal sentence, and not other text with 403 in it', () => {
  const refused = "Infoblox refused the call (HTTP 403). This key's user probably needs the ib-mcp-server-user group."
  assert.equal(isNoPermission(refused), true)
  assert.equal(isNoPermission(`Sources failed: ${refused}`), true)
  assert.equal(isNoPermission("You don't have permission to see this. Check the key in Settings."), true)
  assert.equal(isNoPermission('Row failed (HTTP 403) while saving a note'), false)
  assert.equal(isNoPermission('Infoblox refused the call (HTTP 500). Try later.'), false)
  assert.equal(isNoPermission('ticket 403 is still open'), false)
})

// A failed load says why in the server's words, not only that it failed.
test('a failed load carries the reason the server gave, and a fallback when it gave none', async (t) => {
  harness(t, [
    jsonStatus(502, { error: 'Infoblox request failed', status: 500, upstream: 'Rate limit exceeded' }),
  ])
  const a = mountHook(() => useApi('/api/ipam/spaces'))
  await settle()
  assert.equal(a.current.error.message, 'Infoblox said: Rate limit exceeded')
  assert.equal(a.current.error.status, 502)
  a.unmount()
})

test('a failed load with only an error field shows that error', async (t) => {
  harness(t, [jsonStatus(404, { error: 'list not found' })])
  const b = mountHook(() => useApi('/api/lists/items?id=x'))
  await settle()
  assert.equal(b.current.error.message, 'List not found')
  b.unmount()
})

test('a failed load with no readable reason falls back to the plain sentence', async (t) => {
  harness(t, [() => Promise.resolve(new Response('<html>oops</html>', { status: 404 }))])
  const c = mountHook(() => useApi('/api/x'))
  await settle()
  assert.equal(c.current.error.message, 'Bloxsmith had a problem reading this.')
  c.unmount()
})

// GUI audit round 2, R2-E2 and R2-C3. "The server had a problem. Try again in a
// moment." did not say which program failed, and told the reader to retry while
// the page was already retrying. A failure with no reason now names who failed
// and says nothing about trying again: the line under it does that.
test('a failed load with no reason says Infoblox failed when Bloxsmith said its upstream did', async (t) => {
  harness(t, [() => Promise.resolve(new Response('', { status: 502 }))])
  const c = mountHook(() => useApi('/api/x'))
  await settle()
  assert.equal(c.current.error.message, 'Infoblox did not answer properly.')
  c.unmount()
})

test('a failed load with no reason says Infoblox was too slow on a gateway timeout', async (t) => {
  harness(t, [() => Promise.resolve(new Response('', { status: 504 }))])
  const c = mountHook(() => useApi('/api/x'))
  await settle()
  assert.equal(c.current.error.message, 'Infoblox did not answer in time.')
  c.unmount()
})

test('a failed load with no reason says Bloxsmith failed on any other status', async (t) => {
  harness(t, [() => Promise.resolve(new Response('', { status: 503 }))])
  const c = mountHook(() => useApi('/api/x'))
  await settle()
  assert.equal(c.current.error.message, 'Bloxsmith had a problem reading this.')
  assert.doesNotMatch(c.current.error.message, /try again/i)
  c.unmount()
})

test('a server reason starts with a capital letter', () => {
  assert.equal(serverReason({ error: 'the list of changes could not be read' }), 'The list of changes could not be read')
})

test('a server message keeps its sentence but never a wrapped local path', () => {
  assert.equal(
    serverReason({ error: 'could not read the list of changes: open /Users/someone/state/runs.json: permission denied' }),
    'Could not read the list of changes',
  )
  assert.equal(serverReason({ upstream: 'Access denied' }), 'Infoblox said: Access denied')
})

test('Refresh now tells self-reading pages to reload once the cache is cleared; a tenant change does not', async (t) => {
  const realFetch = globalThis.fetch
  const realWindow = globalThis.window
  const order = []
  globalThis.fetch = async (url) => { order.push(String(url)); return new Response('{}') }
  globalThis.window = { dispatchEvent: (e) => e.type === 'bx:refreshed' && order.push(e.type) }
  t.after(() => { globalThis.fetch = realFetch; globalThis.window = realWindow })
  await refreshFeeds()
  assert.deepEqual(order, ['/api/cache-bust', 'bx:refreshed'])
  order.length = 0
  await refreshFeeds({ bust: false })
  assert.deepEqual(order, [])
})

for (const outcome of ['unchanged', 'failed']) {
  test(`opt-in refetch waits for the ${outcome} reading while keeping old data`, async (t) => {
    let answer
    const pending = new Promise(resolve => { answer = resolve })
    harness(t, [jsonOk({ rows: 7 }), () => pending])
    const hook = mountHook(() => useApi('/api/licence-retry', { poll: 900000, waitForRefetch: true }))
    t.after(() => hook.unmount())
    await settle()
    const request = hook.current.refetch()
    assert.equal(typeof request?.then, 'function')
    let finished = false
    request.then(() => { finished = true })
    await settle()
    assert.equal(finished, false)
    assert.deepEqual(hook.current.data, { rows: 7 })
    answer(new Response(JSON.stringify(outcome === 'unchanged' ? { rows: 7 } : { error: 'failed' }), { status: outcome === 'unchanged' ? 200 : 500 }))
    await request
    await settle()
    assert.equal(finished, true)
    assert.deepEqual(hook.current.data, { rows: 7 })
    assert.equal(!!hook.current.error, outcome === 'failed')
  })
}

test('ordinary refetch keeps its existing immediate return', async (t) => {
  harness(t, [jsonOk({ rows: 7 })])
  const hook = mountHook(() => useApi('/api/ordinary-refetch'))
  t.after(() => hook.unmount())
  await settle()
  assert.equal(hook.current.refetch(), undefined)
  await settle()
})

// Drive the same idle queue and hooks used by the six main pages.
const zoneUrl = '/api/data?only=zones'
const zoneData = { zones: [{ fqdn: 'example.test' }], _meta: { zones: 'ok' }, _cut: { zones: 1 } }
const openDns = () => mountHook(() => useApi(zoneUrl, { firstRows: true, poll: 30000 }))

function aheadWorld(t, parts = {}) {
  const calls = heldFetch(t)
  const tab = fakeDocument(t)
  const all = { dashboard: true, automation: true, reports: true }
  setGroups({ ...all, ...parts })
  const files = [], idle = []
  globalThis.window = Object.assign(new EventTarget(), { requestIdleCallback: fn => idle.push(fn) })
  const loaders = Object.fromEntries(['dns', 'history', 'network', 'infra', 'security', 'overview'].map(id => [id, async () => { files.push(id) }]))
  const start = (id = 'overview') => {
    const leave = mainPageOpened({ id, loaders, api: pageFeeds })
    t.after(leave)
    pageAccount(t.name + '/-')
  }
  const run = async () => {
    await settle()
    idle.shift()?.()
    await settle()
  }
  t.after(() => { pageAccount(''); setGroups(all) })
  return { tab, files, calls, start, run }
}

test('only an unlocked, ready vault and a matching known account allow load-ahead', () => {
  const status = { active: 'demo', ready: true, unlocked: true, groups: { dashboard: true } }
  const target = { tenant: 'demo/-', known: true }
  assert.equal(readyAccount(status, target), target.tenant)
  for (const patch of [{ unlocked: false }, { ready: false }, { active: '' }, { active: 'other' }, { groups: null }]) {
    assert.equal(readyAccount({ ...status, ...patch }, target), '')
  }
  assert.equal(readyAccount(status, null), '')
  assert.equal(readyAccount(status, { ...target, known: false }), '')
})

for (const reason of ['hidden', 'off', 'sending', 'locked']) {
  test('no files or reads ahead when ' + reason, async t => {
    const w = aheadWorld(t)
    w.start()
    if (reason === 'hidden') w.tab.away()
    if (reason === 'off') setRefresh('off')
    if (reason === 'sending') {
      const done = sendingChange()
      t.after(() => { pageAccount(''); done() })
    }
    if (reason === 'locked') window.dispatchEvent(new Event('bx:vault-locked'))
    await w.run()
    assert.deepEqual([w.files, w.calls], [[], []])
  })
}

test('the first page finishes before idle work, at most two reads, only enabled parts, once', async t => {
  const now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const w = aheadWorld(t, { dashboard: false, reports: false })
  const first = mountHook(() => useApi('/api/vault/status'))
  w.start('network')
  await w.run()
  assert.equal(w.calls.length, 1)
  assert.deepEqual(w.files, [])
  w.calls[0].answer({})
  await w.run()
  assert.deepEqual(w.files, ['history'])
  const start = encodeURIComponent(historySince())
  assert.equal(historySince(), sinceIso(now))
  assert.deepEqual(w.calls.slice(1).map(r => r.url), ['/api/csp-audit?since=' + start, '/api/csp-audit?kind=people&since=' + start])
  for (const r of w.calls.slice(1)) r.answer({ status: 'ok', rows: [] })
  await settle()
  first.unmount()
  pageAccount('')
  w.start()
  await w.run()
  assert.equal(w.calls.length, 3)
})

test('DNS joins a slow read past the usual grace, then reopens with the original times and cutoff', async t => {
  const w = aheadWorld(t, { automation: false, reports: false })
  const clock = Date.now()
  t.mock.method(performance, 'now', () => 123)
  w.start()
  await w.run()
  assert.deepEqual(w.files, ['dns', 'network', 'infra', 'security'])
  assert.deepEqual(w.calls.map(r => r.url), [zoneUrl, '/api/csp/host-triage'])
  const first = openDns()
  t.mock.timers.tick(800)
  await settle()
  assert.equal(w.calls.length, 2)
  w.calls[0].answer(zoneData)
  await settle()
  assert.deepEqual(first.current.data, zoneData)
  const { readAtRef, askedAtRef } = first.current
  assert.ok(+askedAtRef.current >= clock && +readAtRef.current >= +askedAtRef.current)
  first.unmount()
  const second = openDns()
  assert.deepEqual(second.current.data, zoneData)
  assert.equal(+second.current.readAtRef.current, +readAtRef.current)
  assert.equal(+second.current.askedAtRef.current, +askedAtRef.current)
  assert.equal(feedCalls(w.calls, zoneUrl).length, 1)
  second.current.refetch()
  assert.equal(feedCalls(w.calls, zoneUrl).length, 2)
  second.unmount()
})

test('a failed background answer stays silent and leaves both normal retries', async t => {
  const w = aheadWorld(t, { automation: false })
  t.mock.method(Math, 'random', () => 0)
  w.start()
  await w.run()
  const hook = mountHook(() => useApi(zoneUrl, { firstRows: true }))
  const dns = () => feedCalls(w.calls, zoneUrl)
  dns()[0].fail()
  await settle()
  assert.equal(hook.current.error, null)
  assert.equal(hook.current.loading, true)
  assert.equal(dns().length, 2)
  for (const ms of [1000, 4000]) {
    dns().at(-1).fail()
    await settle()
    assert.equal(hook.current.retrying, true)
    t.mock.timers.tick(ms)
    await settle()
  }
  assert.equal(dns().length, 4)
  dns()[3].answer(zoneData)
  await settle()
  assert.deepEqual(hook.current.data, zoneData)
  hook.unmount()
})

for (const move of ['account', 'tenant']) {
  test('a change of ' + move + ' drops finished and late answers', async t => {
    const w = aheadWorld(t, { automation: false })
    noteTenant('demo')
    noteAccount('demo/-')
    w.start()
    await w.run()
    w.calls[0].answer(zoneData)
    await settle()
    if (move === 'account') await noteAccount('demo/next')
    else await noteTenant('other')
    w.calls[1].answer({ status: 'ok', rows: ['old'] })
    await settle()
    const dns = openDns()
    const hosts = mountHook(() => useApi('/api/csp/host-triage', { firstRows: true }))
    assert.deepEqual([dns.current.data, hosts.current.data], [null, null])
    assert.equal(feedCalls(w.calls, zoneUrl).length, 2)
    assert.equal(feedCalls(w.calls, '/api/csp/host-triage').length, 2)
    dns.unmount()
    hosts.unmount()
  })
}

test('returning while DNS is still loading joins the original page request', async t => {
  const w = aheadWorld(t, { automation: false })
  const first = openDns()
  w.start('dns')
  first.unmount()
  const second = openDns()
  t.mock.timers.tick(900)
  await settle()
  assert.equal(w.calls.length, 1)
  w.calls[0].answer(zoneData)
  await settle()
  assert.deepEqual(second.current.data, zoneData)
  second.unmount()
})

test('a missing slice or expired answer never supplies DNS rows', async t => {
  const w = aheadWorld(t, { automation: false })
  let now = 0
  t.mock.method(performance, 'now', () => now)
  w.start()
  await w.run()
  w.calls[0].answer({ zones: [] })
  await settle()
  const first = openDns()
  assert.equal(first.current.loading, true)
  feedCalls(w.calls, zoneUrl)[1].answer(zoneData)
  await settle()
  first.unmount()
  now += 30001
  const second = openDns()
  assert.equal(second.current.data, null)
  assert.equal(feedCalls(w.calls, zoneUrl).length, 3)
  second.unmount()
})

test('a header read between preview and apply or still arriving cannot become the next inventory', async t => {
  const w = aheadWorld(t)
  const previewDone = sendingChange()
  previewDone()
  const header = mountHook(() => useApi('/api/data', { live: true, adoptIfFresherThan: 45000 }))
  w.calls[0].answer({ subnets: ['before'] })
  await settle()
  const applied = sendingChange()
  header.current.refetch()
  applied()
  w.calls[1].answer({ subnets: ['during'] })
  await settle()
  w.start('dns')
  const network = mountHook(() => useApi('/api/data', { firstRows: true }))
  assert.equal(network.current.data, null)
  assert.equal(w.calls.length, 3)
  header.unmount()
  network.unmount()
})
