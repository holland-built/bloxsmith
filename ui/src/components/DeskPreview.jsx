// The preview of Make a new network, Set up a branch office and Get a demo
// ready (Automate.jsx), in the one preview look (WritePreview.jsx, mockup A 1):
// one line per thing the run makes, every one a line the job always makes.
// Its own chunk, fetched only once a preview is shown, so the job's form
// stays inside the page's download budget.
import WritePreview from './WritePreview.jsx'
import { networkLines, siteLines } from '../lib/writeLines.js'
import { usableCount } from '../lib/sizes.js'

export default function DeskPreview({ kind, res, args = {}, where = '', apply, children }) {
  if (kind === 'network') {
    const plan = networkLines({ res, ...args })
    const would = res?.would_create
    if (!plan.lines.length) {
      return (
        <p role="status" className="rounded-control border border-border bg-card px-4 py-3 text-copy text-txt">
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
  const plan = siteLines({ res, server: !!args.server })
  return (
    <WritePreview lines={plan.lines} tech={plan.tech} checkedRes={res} about={{ where }} apply={apply}>{children}</WritePreview>
  )
}
