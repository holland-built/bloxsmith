// The one look for every write preview (owner's pick, mockup A 1, 2026-12-02,
// mockups/actions.html): "Preview. Nothing has been changed yet.", then one
// line per write the run will really make, each with its own box. A write the
// job always makes is ticked and greyed; an optional one (a DNS name, a reverse
// record) can be ticked or unticked, and the caller builds its request from
// those ticks, so unticking a line takes that write out of what is sent. Then
// a green tick and the plain "checked" sentence, the technical detail folded
// under "What Bloxsmith sends to Infoblox" as a plain list (never raw JSON),
// and a button that counts the ticked lines, beside "Change the form".
//
// lines: see lib/writeLines.js. onToggle(key, on) for an optional line.
// In a step-by-step job (Wizard.jsx) the button is drawn at the foot of the
// question instead, where Next was.
// apply: PreviewApply's own button (its children-as-function hands a
// function of the words), labelled here with the count of ticked lines; or a
// button of the caller's own. children sit between the lines and the checked
// sentence, for a job's own notes.
import { useRef } from 'react'
import CheckedAgainst from './CheckedAgainst.jsx'
import { changesLabel, tickedCount } from '../lib/writeLines.js'
import './ax/choices.css'
import Button from './ax/Button.jsx'


// Back to the job's form: the first field of the form this preview belongs to.
// In a step-by-step job the form is the step before, so this is its Back.
function backToForm(from) {
  const step = from?.closest('[data-wizard]')?.querySelector('[data-wizard-back]')
  if (step) { step.click(); return }
  const root = from?.closest('[data-automate-job], [data-panel-id], [data-preview-root]') || document
  const field = [...root.querySelectorAll('input, select, textarea')].find((el) =>
    !el.closest('[data-write-preview]') && !el.disabled && el.type !== 'hidden' && el.offsetParent !== null)
  field?.scrollIntoView?.({ block: 'center' })
  field?.focus?.()
}

function Line({ line, onToggle }) {
  const locked = line.fixed || !!line.off
  const checked = line.fixed ? true : !!line.on && !line.off
  return (
    <li data-write-line={line.key} className="border-t border-card-border py-2.5 first:border-t-0 first:pt-0.5">
      <label className={`flex items-start gap-2.5 ${locked ? 'cursor-default' : 'cursor-pointer'}`}>
        <input
          type="checkbox"
          className="ax-choice mt-1 shrink-0"
          checked={checked}
          disabled={locked}
          onChange={(e) => onToggle?.(line.key, e.target.checked)}
        />
        <span className="min-w-0">
          <span className="block text-copy font-medium text-txt [overflow-wrap:anywhere]">{line.title}</span>
          {line.sub && <span className="block text-note text-muted">{line.sub}</span>}
          {line.off && <span data-line-off="" className="block text-note text-warn">{line.off}</span>}
          {line.warn && checked && <span data-line-warn="" className="block text-note text-warn">{line.warn}</span>}
        </span>
      </label>
    </li>
  )
}

// back replaces "Change the form" where there is no form, as { label, onClick } (a Cancel), or false for no second button.
export default function WritePreview({ lines, onToggle, checkedRes, about, checked, tech = [], apply, back, children }) {
  const box = useRef(null)
  return (
    <div ref={box} data-write-preview="" className="rounded-surface border border-border bg-card px-4 py-3.5 min-w-0">
      <p className="text-note text-dim mb-2">Preview. Nothing has been changed yet.</p>
      <ul className="mb-3 list-none p-0">
        {lines.map((l) => <Line key={l.key} line={l} onToggle={onToggle} />)}
      </ul>
      {children}
      {checkedRes && <div className="mb-3"><CheckedAgainst res={checkedRes} about={about} /></div>}
      {checked && (
        <p data-checked-against="" className="mb-3 flex gap-2 text-copy text-txt">
          <span aria-hidden="true" className="shrink-0 text-ok">&#10003;</span>
          <span>{checked}</span>
        </p>
      )}
      {tech.length > 0 && (
        <details className="mb-3">
          <summary className="cursor-pointer text-copy text-link">What Bloxsmith sends to Infoblox</summary>
          <ul className="mt-1.5 list-disc pl-5 text-note text-muted">
            {tech.map((t, i) => <li key={i}>{t}</li>)}
          </ul>
        </details>
      )}
      <div className="flex flex-wrap items-center gap-3 empty:hidden">
        {typeof apply === 'function' ? apply(changesLabel(tickedCount(lines))) : apply}
        {back !== false && (
          <Button onClick={() => (back ? back.onClick() : backToForm(box.current))} label={back ? back.label : 'Change the form'} />
        )}
      </div>
    </div>
  )
}
