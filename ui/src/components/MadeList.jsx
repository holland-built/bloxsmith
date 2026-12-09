// What Bloxsmith made and deleted, newest first, from the runs record
// (go/internal/runs). The caller wraps it in its own <Card> with a literal
// title, so "Arrange this page" can name the panel (arrangeNames.test.js).
// Each item still there gets Delete with its one check. An Automate job also
// gets its whole-job Remove, and the older demo servers follow the list.
// Delete is offered only on items recorded on the tenant in use now: a list id
// from another tenant could name a different list here, and a run with no
// tenant recorded (before 2026-11-13) could be from any of them.
import { useApi } from '../lib/api.js'
import { COLORS, Empty, FetchError } from './ui.jsx'
import DeleteCheck from './DeleteCheck.jsx'
import UndoAll from './UndoAll.jsx'
import RunRow, { OlderDemos } from './RunRow.jsx'
import { canDelete, KIND_WORDS, when } from '../lib/madeDelete.js'
import { WRITE_UNKNOWN } from '../lib/writeFailure.js'

const STATE_WORDS = { created: '', removed: 'deleted', gone: 'was already gone', failed: 'could not be deleted' }
const PAGE_WORDS = { address: 'Automate', dns: 'Automate', lists: 'Site lists', editor: 'Automate', delete: 'Delete' }

export default function MadeList({ ro, empty }) {
  // Every 10 seconds, so something just made on the page shows without a reload.
  const api = useApi('/api/desk/runs', { poll: 10000, live: true })
  const tenant = api.data?.tenant
  const list = api.data?.runs ?? []
  const here = (r) => !!tenant && r.tenant === tenant
  const elsewhere = (r) => {
    if (!tenant) return 'cannot tell which account this is'
    return r.tenant ? 'another account' : 'account not recorded'
  }

  const deleteFor = (r, o) => o.state === 'created' && canDelete(o.kind) && here(r) && (
    <DeleteCheck kind={o.kind} id={o.id} what={o.label} ro={ro} onDone={api.refetch} />
  )

  return (
    <>
      {list.length > 0 && <UndoAll runs={list} tenant={tenant} ro={ro} refetch={api.refetch} />}
      {list.length === 0
        ? (!api.loading && !api.error && <Empty>{empty}</Empty>)
        : (
          <ul data-made-list="">
            {list.map((r) => !r.source ? (
              <RunRow key={r.id} run={r} ro={ro} tenant={tenant} demo={api.data?.demo} page="Automate"
                onChanged={api.refetch} itemAction={(o) => deleteFor(r, o)} />
            ) : (
              <li key={r.id} data-made-run={r.id} className="flex flex-col gap-1 px-3 py-2 border-b border-border last:border-b-0">
                <p className="text-copy font-medium text-txt">{r.title}</p>
                <p className="text-note text-muted">
                  {[when(r.created), PAGE_WORDS[r.source], r.source === 'delete' && r.note, !here(r) && elsewhere(r)]
                    .filter(Boolean).join(', ')}
                </p>
                {r.error && <p className="text-note" style={{ color: COLORS.warn }}>{r.error}</p>}
                {r.source !== 'delete' && r.note && <p className="text-note text-muted">{r.note}</p>}
                {r.source !== 'delete' && (
                  <ul className="flex flex-col gap-1">
                    {r.objects.map((o) => (
                      <li key={o.kind + o.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 text-note">
                        <span className="flex-1 min-w-[12rem] break-words">
                          {KIND_WORDS[o.kind] || o.kind}: {o.label}
                          {STATE_WORDS[o.state] ? <span className="text-muted"> ({o.error === WRITE_UNKNOWN ? 'result unknown' : STATE_WORDS[o.state]})</span> : null}
                        </span>
                        {deleteFor(r, o)}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        )}
      <OlderDemos api={api} ro={ro} />
      <FetchError error={api.error} stale={list.length > 0} what="what was made here" />
    </>
  )
}
