import { lazy, Suspense } from 'react'
import { setPurpose, usePurpose } from '../lib/purpose.js'

// "What is this Bloxsmith for?" (mockup demo.html, D 1: say what changes, two
// large choices side by side). The same question in Finish setting up and in
// Settings; both change the one saved answer (lib/purpose.js).

// The page title's size (kit.jsx PageTitle): this question stands in for one.
const TITLE = { fontSize: 'var(--text-title)', fontWeight: 600, lineHeight: 1.2, letterSpacing: '-.01em' }

const DemoDataRow = lazy(() => import('./DemoDataRow.jsx'))

const CHOICES = [
  ['demo', 'Demos and practice', 'Adds a demo space named after you, and examples on every Automate job. Examples only change that demo space.'],
  ['network', 'My real network', 'No examples and no demo space. Everything you run changes your real Infoblox network, after a preview.'],
]

export default function PurposeChoice({ idPrefix, removable = false, headingLevel = 3 }) {
  const purpose = usePurpose()
  const H = `h${headingLevel}`
  return (
    <div className="flex flex-col gap-3" data-purpose-choice="">
      <fieldset className="min-w-0">
        <legend className="contents">
          <H id={`${idPrefix}-title`} className="text-txt m-0" style={TITLE}>What is this Bloxsmith for?</H>
        </legend>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3.5 max-w-[760px]">
          {CHOICES.map(([id, title, says]) => {
            const on = purpose === id
            return (
              <label key={id}
                className={`block cursor-pointer rounded-control border bg-card p-4 text-left has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-link ${on ? 'border-accent ring-1 ring-accent' : 'border-border'}`}>
                <input type="radio" name={`${idPrefix}-purpose`} value={id} checked={on} onChange={() => setPurpose(id)}
                  className="sr-only" aria-labelledby={`${idPrefix}-${id}-name`} aria-describedby={`${idPrefix}-${id}-says`} />
                <strong id={`${idPrefix}-${id}-name`} className="block text-copy font-semibold text-txt mb-1">{title}</strong>
                <span id={`${idPrefix}-${id}-says`} className="text-copy text-muted">{says}</span>
              </label>
            )
          })}
        </div>
      </fieldset>
      <p className="text-copy text-muted">You can change this later in Settings.</p>
      {purpose === 'demo' && (
        <Suspense fallback={<p className="text-copy text-muted">Checking your demo data…</p>}>
          <DemoDataRow removable={removable} />
        </Suspense>
      )}
    </div>
  )
}
