import ItemLink from '../components/ItemLink.jsx'
import { useMemo, useRef, useState } from 'react'
// FetchError is the same shared component SelfService.jsx uses — /api/templates
// answers 500 and /api/ipam/spaces answers 502 on an upstream failure, and both
// collapse into the same empty list a tenant that owns nothing produces.
import { ColumnHeading, FormColumns, PageTitle } from '../components/kit.jsx'
import FilterSelect from '../components/FilterSelect.jsx'
import { COLORS, Empty, FetchError, FormHint, Skeleton, TabIntro } from '../components/ui.jsx'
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
  const pick = (set) => (v) => {
    askSeq.current++
    set(v)
    setResult(null)
    setErr(null)
    setChecking(false)
  }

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
        setResult(body)
        setChecking(false)
      })
      .catch((e) => {
        if (seq !== askSeq.current) return
        setErr(String(e?.message || e))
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

  // Inputs on the left, the answer on the right (owner, 2026-11-11): the
  // result appears beside the button that asked for it. Below lg they stack.
  const form = (
    <section aria-labelledby="drift-form-h" data-drift-form="">
      <ColumnHeading id="drift-form-h">Compare</ColumnHeading>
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
        {/* The same size as Preview on the other forms, with its hint beside it. */}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <button
            disabled={checking || !template}
            onClick={check}
            aria-describedby={!template ? 'drift-needs' : undefined}
            className="px-3.5 py-1.5 rounded-control text-copy font-medium disabled:cursor-not-allowed"
            // Greyed, not faded: white on a faded blue was hard to read in the
            // light theme. The field fill with dim words reads in both.
            style={checking || !template
              ? { background: 'var(--color-field)', color: 'var(--color-dim)', boxShadow: 'inset 0 0 0 1px var(--color-border)' }
              : { background: COLORS.accent, color: COLORS.onAccent }}
          >
            {checking ? 'Comparing…' : 'Compare'}
          </button>
          {!template && <span id="drift-needs" className="text-note text-muted">To compare, pick a template.</span>}
        </div>
      </div>
    </section>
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
              <span className="text-note text-muted">{countOf(result.subnet_count, 'subnet')}</span>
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
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {sortedCats.map(([cat, items]) => {
                const open = openCats.has(cat)
                const shown = open ? items : items.slice(0, 6)
                return (
                  <div key={cat}>
                    <div className="text-note font-medium text-dim mb-1.5">{cat.charAt(0).toUpperCase() + cat.slice(1)}</div>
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

  const resultCol = (
    <section aria-labelledby="drift-result-h" data-drift-result="">
      <ColumnHeading id="drift-result-h">Result</ColumnHeading>
      {err ? (
        <div role="alert" className="text-copy" style={{ color: COLORS.crit }}>{err}</div>
      ) : checking ? (
        <p role="status" className="text-copy text-muted">Comparing…</p>
      ) : result ? (
        <div role="status">{findings}</div>
      ) : (
        <FormHint missing={templatesApi.error && templates.length === 0 && 'site templates'}>Pick a template and press Compare. The differences are listed here.</FormHint>
      )}
    </section>
  )

  return (
    <div className="w-full px-6 py-5">
      <PageTitle className="mb-1">Compare to template</PageTitle>
      <TabIntro>Shows what is missing from Infoblox, what is extra, and what differs from the template. It changes nothing.</TabIntro>
      <FormColumns form={form} result={resultCol} />
    </div>
  )
}
