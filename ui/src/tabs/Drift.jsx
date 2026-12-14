import Button from '../components/ax/Button.jsx'
import AboutPage from '../components/AboutPage.jsx'
import ItemLink from '../components/ItemLink.jsx'
import { useEffect, useMemo, useRef, useState } from 'react'
// FetchError is the same shared component SelfService.jsx uses — /api/templates
// answers 500 and /api/ipam/spaces answers 502 on an upstream failure, and both
// collapse into the same empty list a tenant that owns nothing produces.
import { PageTitle } from '../components/kit.jsx'
import Wizard from '../components/Wizard.jsx'
import FilterSelect from '../components/FilterSelect.jsx'
import { COLORS, Empty, FetchError, FormHint, Skeleton } from '../components/ui.jsx'
import { failureText, useApi } from '../lib/api.js'
import { tokenFetch } from '../lib/authFetch.js'
// The classifier reads a sentence written in Go (drift.go's DetectDrift). It
// lives in lib/ so npm test can reach it — inside this file it was a
// cross-language prose contract nothing checked. See driftStatus.test.js.
import { driftItemKind } from '../lib/driftStatus.js'
import { countOf } from '../lib/plainWords.js'

// Colours stay here, with the component that paints them. Keeping them next to
// the classifier is what put the classifier inside a .jsx file and out of reach
// of the tests.
const PILL = {
  extra: { label: 'extra', bg: 'var(--pill-crit-bg)', fg: 'var(--pill-crit-fg)' },
  changed: { label: 'changed', bg: 'var(--pill-warn-bg)', fg: 'var(--pill-warn-fg)' },
  missing: { label: 'missing', bg: 'var(--pill-crit-bg)', fg: 'var(--pill-crit-fg)' },
}

// "5 missing, 2 changed": every finding in the group, shown or folded away.
function groupCount(items) {
  const n = {}
  for (const d of items) { const k = driftItemKind(d); n[k] = (n[k] ?? 0) + 1 }
  return Object.keys(PILL).reverse().filter((k) => n[k]).map((k) => `${n[k]} ${PILL[k].label}`).join(', ')
}

export default function Drift() {
  const templatesApi = useApi('/api/templates')
  const spacesApi = useApi('/api/ipam/spaces')
  const [template, setTemplate] = useState('')
  const [ipSpace, setIpSpace] = useState('')
  const [checking, setChecking] = useState(false)
  const [result, setResult] = useState(null)
  const [err, setErr] = useState(null)
  const [openCats, setOpenCats] = useState(() => new Set())

  const templates = (Array.isArray(templatesApi.data) ? templatesApi.data : []).filter((t) => !t.type || t.type === 'site')
  const spaces = spacesApi.data?.spaces ?? []

  // An answer belongs to the template and IP space it was asked for. Changing
  // either clears it, and a reply still on its way for the old choice is dropped.
  const askSeq = useRef(0)
  const clear = () => {
    askSeq.current++
    setResult(null)
    setErr(null)
    setChecking(false)
  }
  const pick = (set) => (v) => { clear(); set(v) }
  // Another Infoblox account: the answer and the IP space are the old one's.
  // The templates come with the app, so the one picked stays.
  useEffect(() => {
    const moved = () => { clear(); setIpSpace('') }
    window.addEventListener('bx:tenant-changed', moved)
    return () => window.removeEventListener('bx:tenant-changed', moved)
  }, [])

  function check() {
    if (checking || !template) return
    const seq = ++askSeq.current
    setChecking(true)
    setResult(null)
    setErr(null)
    tokenFetch('/api/drift/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ template, ip_space: ipSpace || undefined }),
    })
      .then(async (r) => {
        let body = null
        try { body = await r.json() } catch { body = null }
        if (seq !== askSeq.current) return
        if (!r.ok || body?.error) { setErr(body?.error || failureText(r.status, 'compare to the template')); setChecking(false); return }
        // Only an answer that says what it found may be read as a match.
        const said = body && (body.found === false || (typeof body.drifted === 'boolean' && (!body.drifted || Array.isArray(body.drifts))))
        if (said) setResult(body)
        else setErr('The answer could not be read, so nothing was compared. Compare again.')
        setChecking(false)
      })
      .catch(() => {
        if (seq !== askSeq.current) return
        setErr(failureText(0, 'compare to the template'))
        setChecking(false)
      })
  }

  const groups = useMemo(() => {
    const g = {}
    if (result && Array.isArray(result.drifts)) {
      for (const d of result.drifts) {
        const cat = d.category || 'other'
        ;(g[cat] ||= []).push(d)
      }
    }
    return g
  }, [result])

  const sortedCats = useMemo(() => {
    const sevRank = { error: 0, warning: 1, info: 2 }
    const worst = (items) => Math.min(...items.map((d) => (sevRank[d.severity] != null ? sevRank[d.severity] : 2)))
    return Object.entries(groups).sort((a, b) => worst(a[1]) - worst(b[1]) || b[1].length - a[1].length)
  }, [groups])

  function toggleCat(cat) {
    setOpenCats((s) => { const n = new Set(s); if (n.has(cat)) n.delete(cat); else n.add(cat); return n })
  }

  const form = (
    <div data-drift-form="" className="flex flex-col gap-4">
      <p>Nothing in Infoblox changes.</p>
      <div className="flex flex-col gap-3">
        <div role="group" aria-label="Template" className="text-note text-muted flex flex-col gap-1">
          Template
          {templatesApi.loading ? (
            <Skeleton h={38} />
          ) : (
            <FilterSelect
              label="Template"
              value={template}
              onChange={pick(setTemplate)}
              options={templates.map((t) => {
                // Only the parts a template has: no "name — /" for one with neither.
                const where = [t.region, t.environment].filter(Boolean).join('/')
                return { value: t.name, label: where ? `${t.name} — ${where}` : t.name }
              })}
              placeholder="Pick a template"
            />
          )}
          {/* Each load error sits under the box it is about (audit R2-D1). */}
          <FetchError error={templatesApi.error} stale={templates.length > 0} what="site templates" />
          {!templatesApi.loading && !templatesApi.error && templates.length === 0 && <Empty>No site templates are installed. They come with the app's full release download.</Empty>}
        </div>
        <div role="group" aria-label="IP space (optional)" className="text-note text-muted flex flex-col gap-1">
          IP space (optional)
          <FilterSelect
            label="IP space (optional)"
            value={ipSpace}
            onChange={pick(setIpSpace)}
            options={spaces.map((sp) => ({ value: sp.name, label: sp.name }))}
            placeholder="The template's own IP space"
          />
          <FetchError error={spacesApi.error} stale={spaces.length > 0} what="IP spaces" />
          {!spacesApi.loading && !spacesApi.error && spaces.length === 0 && <Empty>No IP spaces yet.</Empty>}
        </div>
      </div>
      <div data-drift-result="">
        <FormHint missing={templatesApi.error && templates.length === 0 && 'site templates'}>Pick a template and press Compare. The differences are listed next.</FormHint>
      </div>
    </div>
  )

  const findings = result && (
    result.found === false ? (
        <Empty>No site in Infoblox matches this template.</Empty>
      ) : (
        <>
          <div className="flex items-center gap-3 mb-3 flex-wrap">
            <span className="font-mono text-note">{result.site ? <ItemLink kind="site" value={result.site} /> : template}</span>
            <span
              className="inline-block rounded-full px-2.5 py-0.5 text-note font-medium"
              style={
                result.drifted
                  ? { background: 'var(--pill-crit-bg)', color: 'var(--pill-crit-fg)' }
                  : { background: 'var(--pill-ok-bg)', color: 'var(--pill-ok-fg)' }
              }
            >
              {result.drifted
                ? `✕ ${result.drifts?.length || 0} ${result.drifts?.length === 1 ? 'difference' : 'differences'}`
                : '✓ Matches the template'}
            </span>
            {result.subnet_count != null && (
              <span className="text-note text-muted">{countOf(result.subnet_count, 'network')}</span>
            )}
          </div>
          {result.summary && (
            <div className="text-note text-dim mb-3">
              {typeof result.summary === 'string'
                ? result.summary
                : `${result.summary.total ?? 0} total · ${result.summary.errors ?? 0} error${result.summary.errors === 1 ? '' : 's'} · ${result.summary.warnings ?? 0} warning${result.summary.warnings === 1 ? '' : 's'}`}
            </div>
          )}
          {sortedCats.length === 0 ? (
            <Empty>No differences.</Empty>
          ) : (
            <div className="flex flex-col gap-5">
              {sortedCats.map(([cat, items]) => {
                const open = openCats.has(cat)
                const shown = open ? items : items.slice(0, 6)
                return (
                  <div key={cat}>
                    <h3 className="text-copy font-semibold mb-1.5">
                      <span>{cat === 'subnets' ? 'Networks' : cat.charAt(0).toUpperCase() + cat.slice(1)}</span>{' '}
                      <span className="font-normal text-muted" data-drift-count="">{groupCount(items)}</span>
                    </h3>
                    <div className="flex flex-col gap-1.5">
                      {shown.map((d, i) => {
                        const st = PILL[driftItemKind(d)]
                        return (
                          <div key={i} className="flex items-start gap-2 text-copy">
                            <span
                              className="inline-block rounded-full px-2 py-0.5 text-note font-medium shrink-0 mt-0.5"
                              style={{ background: st.bg, color: st.fg }}
                            >
                              {st.label}
                            </span>
                            <span className="text-muted">{d.message}</span>
                          </div>
                        )
                      })}
                    </div>
                    {items.length > 6 && (
                      <button
                        type="button"
                        aria-expanded={open}
                        onClick={() => toggleCat(cat)}
                        className="text-note text-dim mt-1.5 underline underline-offset-2"
                      >
                        {open ? 'Show less' : `+${items.length - 6} more`}
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </>
      )
  )

  const answer = (
    <div data-drift-result="">
      {/* First, so a long list of differences never hides it. */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p>{template}, compared with {ipSpace ? <>the IP space <strong>{ipSpace}</strong></> : "the template's own IP space"}.</p>
        <Button disabled={checking} onClick={check} label="Compare again" />
      </div>
      {err ? (
        <div role="alert" className="text-copy" style={{ color: COLORS.crit }}>{err}</div>
      ) : checking ? (
        <p role="status">Comparing…</p>
      ) : (
        <div role="status">{findings}</div>
      )}
    </div>
  )

  return (
    <div className="w-full px-6 py-5">
      <PageTitle className="mb-1">Compare a site</PageTitle>
      <AboutPage page="Compare a site" />
      {/* An answer is on screen only while it belongs to these choices, so the
          second step is there only once one was asked for. Back drops it. */}
      <Wizard id="drift" title="Compare a site" route="drift" openAt={1} maxStep={checking || result || err ? 2 : 1} flow={{ reset: clear }} steps={[
        { title: 'What to compare', body: form, next: 'Compare', needs: [!template && 'pick a template'], why: template ? '' : 'To compare, pick a template.', onNext: check },
        { title: 'What is different', short: 'Differences', body: answer },
      ]} />
    </div>
  )
}
