import { chartAppearance } from './chartLink.js'
import { tokenFetch } from './authFetch.js'
import { layoutViewName, loadLayout, saveLayout } from './layout.js'
import { PAGE_NAMES } from './pageNames.js'
import { WRITE_UNKNOWN, writeFailureText } from './writeFailure.js'

// Charts saved from Build a chart onto a page (savedCharts.test.js).
//
// Each one is a saved view named __chart_<id> holding only the picks, so the
// page redraws it from whichever tenant is active. The server checks the
// picks against the builder's allow-list (dashboard/saved_chart.go) and
// refuses anything else, the same list the menus are built from. The store is
// shared across tenants, the same as layouts.

export const SAVED_CHART_PAGES = ['overview', 'dns', 'security', 'network', 'infra'].map((id) => ({ id, name: PAGE_NAMES[id] }))

const PREFIX = '__chart_'
const ID_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789'

/**
 * A random id. Never a slug of the title: the store shortens and cleans
 * names, so two titles could otherwise land in one file.
 */
export function newChartId() {
  const bytes = crypto.getRandomValues(new Uint8Array(12))
  return Array.from(bytes, (b) => ID_CHARS[b % ID_CHARS.length]).join('')
}

export const chartViewName = (id) => `${PREFIX}${id}`

/** The POST body for one saved chart. */
export function buildChartBlob({ id, title, tab, picks, replaces, show = picks.show, colour = picks.colour }) {
  const { show: _show, colour: _colour, ...dataPicks } = picks
  const chart = { v: 1, title: title.trim(), tab, picks: dataPicks, ...chartAppearance({ show, colour }) }
  if (replaces) chart.replaces = replaces
  return { name: chartViewName(id), chart }
}

/** A stored view as {id, title, tab, picks, savedAt}, or null if it is not a usable chart. */
export function parseSavedChart(record) {
  const c = record?.chart
  if (typeof record?.name !== 'string' || !record.name.startsWith(PREFIX)) return null
  if (c?.v !== 1 || typeof c.title !== 'string' || typeof c.tab !== 'string' || typeof c.picks !== 'object' || !c.picks) {
    return null
  }
  const out = { id: record.name.slice(PREFIX.length), title: c.title, tab: c.tab, picks: c.picks, savedAt: record.saved_at }
  Object.assign(out, chartAppearance(c))
  if (typeof c.replaces === 'string') out.replaces = c.replaces
  return out
}

/**
 * The charts saved onto one page, oldest first so a new one joins at the
 * end. Any failure gives an empty list: a page with no saved charts is what
 * it was before this feature, and nothing on it should break.
 */
export async function loadSavedCharts(tab, fetchImpl = tokenFetch) {
  try {
    const listRes = await fetchImpl('/api/views')
    if (!listRes.ok) return []
    const listed = ((await listRes.json())?.views ?? []).filter((v) => v?.name?.startsWith(PREFIX))
    const read = await Promise.all(
      // Each read on its own: one broken record must not hide the rest.
      listed.map(async (v) => {
        try {
          const res = await fetchImpl(`/api/views/${encodeURIComponent(v.name)}`)
          return res.ok ? parseSavedChart(await res.json()) : null
        } catch {
          return null
        }
      }),
    )
    return read
      .filter((c) => c && c.tab === tab)
      .sort((a, b) => String(a.savedAt).localeCompare(String(b.savedAt)))
  } catch {
    return []
  }
}

/** One saved chart by id, or null when it is gone. Throws when it could not be read, which is not the same. */
export async function loadSavedChart(id, fetchImpl = tokenFetch) {
  const res = await fetchImpl(`/api/views/${encodeURIComponent(chartViewName(id))}`)
  if (res.status === 404) return null
  const chart = res.ok ? parseSavedChart(await res.json()) : null
  if (!chart) throw new Error('This saved chart could not be read.')
  return chart
}

/** Saves one chart; throws with the server's reason when it is refused. */
export async function saveChart(chart, fetchImpl = tokenFetch) {
  const blob = buildChartBlob(chart)
  const res = await fetchImpl('/api/views', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(blob),
  }).catch(() => { throw new Error(WRITE_UNKNOWN) })
  if (!res.ok) {
    throw new Error(writeFailureText(res.status, await res.json().catch(() => null), 'save the chart'))
  }
}

/** Takes one saved chart off its page. */
export async function removeChart(id, fetchImpl = tokenFetch) {
  const res = await fetchImpl(`/api/views/${encodeURIComponent(chartViewName(id))}`, { method: 'DELETE' })
    .catch(() => { throw new Error(WRITE_UNKNOWN) })
  if (!res.ok) throw new Error(writeFailureText(res.status, await res.json().catch(() => null), 'remove the chart'))
}

// Hides one panel in a page's saved layout, keeping the rest of it. It is the
// same hidden list "Take off the page" writes, so the original also shows
// under "Off this page" in Arrange panels, and "Restore original" (on the
// page, through its grid) is the same as putting it back.
async function hidePanel(tab, panelId, fetchImpl) {
  // loadLayout says null both for a page never arranged and for one it could not
  // read. Saving over the second would lose the arrangement, so the read is
  // watched: only a list without the name, or a 404 for it, means never arranged.
  const name = layoutViewName(tab)
  let never = false
  const watched = async (url) => {
    const res = await fetchImpl(url)
    if (url !== '/api/views') { never = res.status === 404; return res }
    return { ok: res.ok, status: res.status, json: async () => {
      const list = await res.json()
      never = Array.isArray(list?.views) && !list.views.some((v) => v?.name === name)
      return list
    } }
  }
  const saved = await loadLayout(tab, watched)
  if (!saved && !never) throw new Error('Bloxsmith could not read how the page is arranged.')
  const layout = saved ?? { order: [], spans: {}, hidden: [] }
  const rest = layout.hidden.filter((id) => id !== panelId)
  await saveLayout(tab, { ...layout, hidden: [...rest, panelId] }, fetchImpl)
    .catch(() => { throw new Error('Bloxsmith could not save the page\'s arrangement.') })
}

/**
 * Puts a chart in place of a built-in panel: saves the chart (its `replaces`
 * names the panel) and hides the original. Saved first, so a failure part
 * way leaves both on the page rather than neither, and says so. Trying again
 * with the same id finishes the job.
 */
export async function replacePanel(chart, fetchImpl = tokenFetch) {
  await saveChart(chart, fetchImpl)
  await hidePanel(chart.tab, chart.replaces, fetchImpl).catch((e) => {
    throw new Error(`The new chart is saved, but the original panel may still be there too. ${e.message} Press Replace to try again.`)
  })
}
