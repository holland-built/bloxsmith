// The newest three items made on one page that still exist, each with Delete,
// and a link to Made with Bloxsmith for the rest.
import { lazy, Suspense } from 'react'
import { useApi } from '../lib/api.js'
import { useHeld } from '../lib/useHold.js'
import { formatDay } from '../lib/dates.js'
import { KIND_WORDS } from '../lib/kindWords.js'
import { newestLive } from '../lib/madeRecent.js'
import { ColumnHeading } from './kit.jsx'
import { COLORS, FetchError } from './ui.jsx'
// Fetched only when there is an item to delete, so an empty list costs nothing.
const DeleteCheck = lazy(() => import('./DeleteCheck.jsx'))
const DemoDelete = lazy(() => import('./RunRow.jsx').then((m) => ({ default: m.DemoDelete })))

// A job that made one thing is known by its title; one that made several needs
// each item named.
function nameOf({ run, o }, demo) {
  if (o.kind === 'demo_server') return demo[o.id]?.ip ? `Demo server ${demo[o.id].ip}` : 'Demo server'
  if (run.objects.length === 1 && run.title) return run.title
  const kind = KIND_WORDS[o.kind]
  return `${kind[0].toUpperCase()}${kind.slice(1)}: ${o.label}`
}

export function MadeRecentItems({ api: feed, sources, ro: off, skip }) {
  const api = useHeld(feed)
  const ro = off || api.kept
  const tenant = api.data?.tenant
  const demo = api.data?.demo ?? {}
  const items = newestLive(api.data?.runs ?? [], sources, tenant, 3, skip, demo)
  return (
    <>
      {items.length > 0 && (
        <ul data-made-recent="">
          {items.map((x) => (
            <li key={x.run.id + x.o.kind + x.o.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1 md:px-2.5 py-3 border-b border-border text-copy">
              <span className="basis-[40%] md:basis-0 grow-[2] min-w-0 break-words font-semibold text-txt">{nameOf(x, demo)}</span>
              <span className="basis-[20%] md:basis-0 grow">{formatDay(x.run.created)}</span>
              {/* On a phone the question Delete asks is wide, so it wraps to its own line. */}
              <div className="md:grow md:basis-0 flex">
                <Suspense>
                  {x.o.kind === 'demo_server'
                    ? <DemoDelete id={x.o.id} what={nameOf(x, demo)} created={x.run.created} ro={ro} onChanged={api.refetch} />
                    : <DeleteCheck kind={x.o.kind} id={x.o.id} what={x.o.label} ro={ro} onDone={api.refetch} asLink />}
                </Suspense>
              </div>
            </li>
          ))}
        </ul>
      )}
      {items.length === 0 && api.data && (
        <p className="text-copy text-muted">
          {tenant ? 'Nothing made on this page is still in this account.' : 'Cannot tell which account this is, so nothing is listed.'}
        </p>
      )}
      <FetchError error={api.error} stale={!!api.data} what="what was made here" />
      <p className="mt-1"><a href="#made" className="text-copy underline underline-offset-2" style={{ color: COLORS.link }}>See everything made</a></p>
    </>
  )
}

export default function MadeRecent({ id, sources, ro }) {
  // Every 10 seconds, so something just made on the page shows without a reload.
  const api = useApi('/api/desk/runs', { poll: 10000, live: true })
  return (
    <section className="mt-8" aria-labelledby={id}>
      <ColumnHeading id={id}>Made with Bloxsmith on this page</ColumnHeading>
      <MadeRecentItems api={api} sources={sources} ro={ro} />
    </section>
  )
}
