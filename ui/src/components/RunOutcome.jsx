import RollbackReport from './RollbackReport.jsx'
import { List } from './TeardownItems.jsx'
import { deletedBefore, halfMade, keptItems, teardownItems, unconfirmedItems } from '../lib/teardownLog.js'

// What a run that changed things did: done, already there, kept, failed and no
// answer, kept apart. It is shown after a real run only, and also when the
// connection was cut, where it lists what had been confirmed by then. going is
// the server saying that run has not ended, so there is nothing to retry yet.
const GROUPS = {
  make: [['succeeded', 'Made'], ['skipped', 'Already there, left as it was'], ['failed', 'Not finished'], ['unconfirmed', 'Result unknown']],
  remove: [['succeeded', 'Deleted, or already gone'], ['skipped', 'Left as it was'], ['unconfirmed', 'Result unknown'], ['failed', 'Not finished, so some of it may still be there']],
}
// A site with anything left in it is skipped as already there, so one that was
// half made has to go before the retry.
const AGAIN = {
  make: (press, half, cut) => (half.length || cut
    ? `Before you try again, tear down ${half.length ? half.join(', ') : 'the site it was on'}. It may be half made, and a site with anything left in it is skipped as already there. Then press Preview, and ${press}.`
    : `Press Preview, then ${press} again. It skips what is already there and makes only the rest.`),
  remove: (press) => `Press Preview, then ${press} again. It finds and deletes only what is still there.`,
}

export default function RunOutcome({ kind, rows, cut, failed = false, log = [], partials = [], press, going = false }) {
  const all = Object.entries(rows)
  const of = (r) => (r.error ? 'failed' : r.phase)
  const unfinished = cut || failed || all.some(([, r]) => ['failed', 'unconfirmed'].includes(of(r)))
  const items = kind === 'remove' ? teardownItems(log) : []
  // Asked for, but their site never said how it ended.
  const open = cut ? items.filter((x) => !x.kept && !rows[x.template]).map((x) => x.says) : []
  return (
    <div data-run-outcome={kind} className="flex flex-col gap-3 text-copy">
      {GROUPS[kind].map(([phase, title]) => {
        const of1 = all.filter(([, r]) => of(r) === phase)
        return of1.length > 0 && (
          <div key={phase} data-outcome={phase}>
            <p className="font-semibold">{title}: {of1.length}</p>
            <ul className="list-disc pl-5 break-words">{of1.map(([name, r]) => <li key={name}>{name}{r.error ? `: ${r.error}` : ''}<RollbackReport report={r.rollback} /></li>)}</ul>
          </div>
        )
      })}
      {partials.map((p, i) => <List key={i} mark="before" title={`Deleted at ${p.site} before it stopped`} items={deletedBefore(p)} />)}
      {partials.map((p, i) => <List key={i} mark="unknown" title={`Result unknown at ${p.site}. Check under Create or edit an item`} items={unconfirmedItems(p)} />)}
      <List mark="kept" title="Kept" items={kind === 'remove' ? keptItems(log) : []} />
      <List mark="open" title="Asked to delete, with no answer" items={open} />
      {cut && <p className="text-warn">{all.length || open.length ? 'Anything not listed here has no answer: it may or may not have been done.' : 'Nothing was confirmed before the connection closed, so Bloxsmith cannot say what was done.'}</p>}
      {unfinished && !going && <p data-run-again="">{AGAIN[kind](press, halfMade(rows, log, cut), cut)}</p>}
    </div>
  )
}
