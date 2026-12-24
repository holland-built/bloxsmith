import WritePreview from './WritePreview.jsx'
import { networkLines } from '../lib/writeLines.js'
import { usableCount } from '../lib/sizes.js'

export default function DeskPreview({ res, args = {}, apply }) {
  const plan = networkLines({ res, ...args })
  const would = res?.would_create
  if (!plan.lines.length) {
    return (
      <p role="status" className="rounded-surface border border-border bg-card px-4 py-3 text-copy text-txt">
        {would?.address_preview === 'none-available'
          ? 'This block has no free network of that size. Pick a smaller size or another block.'
          : `Infoblox could not say which network it would make${would?.reason ? ` (${would.reason})` : ''}. Try Preview again.`}
      </p>
    )
  }
  const held = would?.held ?? []
  return (
    <WritePreview lines={plan.lines} tech={plan.tech} checkedRes={res} about={plan.about} apply={apply}>
      {held.length > 0 && (
        <p data-held="" className="mb-3 text-note text-muted">
          {args.cloudName} keeps these in every network. That leaves {usableCount(args.cidr) - held.length} for devices.
        </p>
      )}
    </WritePreview>
  )
}
