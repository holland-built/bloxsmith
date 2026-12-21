import { lazy, Suspense } from 'react'
import { PURPOSE_NAMES, setPurpose, usePurpose } from '../lib/purpose.js'
import { useGroups } from '../lib/groups.js'
import './ax/choices.css'

// "What is this Bloxsmith for?" (mockup demo.html, D 1: say what changes, two
// large choices side by side). The same question in Finish setting up and in
// Settings, and the header's PurposeSwitch.jsx; all change the one saved answer
// (lib/purpose.js).

const DemoDataRow = lazy(() => import('./DemoDataRow.jsx'))

const CHOICES = [
  ['demo', PURPOSE_NAMES.demo, 'Adds a demo space named after you, and examples on every Make a change job. Examples only change that demo space.'],
  ['network', PURPOSE_NAMES.network, 'No examples and no demo space. Everything you run changes your real Infoblox network, after a preview.'],
]

export default function PurposeChoice({ idPrefix, removable = false, headingLevel = 3 }) {
  const purpose = usePurpose()
  const H = `h${headingLevel}`
  const { demos: demo } = useGroups()
  if (!demo) return <p className="text-copy text-muted">Demo space and examples are switched off. Turn on Demo in Settings, under Pages.</p>
  return (
    <div className="flex flex-col gap-3" data-purpose-choice="">
      <fieldset className="min-w-0">
        <legend className="contents">
          <H id={`${idPrefix}-title`} className="page-title text-txt m-0">What is this Bloxsmith for?</H>
        </legend>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3.5 max-w-[760px]">
          {CHOICES.map(([id, title, says]) => {
            const on = purpose === id
            return (
              <label key={id}
                className={`block cursor-pointer rounded-control border bg-card p-4 text-left has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-link ${on ? 'border-accent ring-1 ring-accent' : 'border-border'}`}>
                <input type="radio" className="ax-choice sr-only" name={`${idPrefix}-purpose`} value={id} checked={on} onChange={() => setPurpose(id)}
aria-labelledby={`${idPrefix}-${id}-name`} aria-describedby={`${idPrefix}-${id}-says`} />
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
