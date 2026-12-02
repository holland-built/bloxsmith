// What the short "Made with Bloxsmith on this page" lists show, from the runs
// record (/api/desk/runs, newest first).
import { canDelete } from './kindWords.js'

const GOING_OR_FAILED = ['building', 'removing', 'failed', 'remove-failed']

/**
 * The newest n items made on these pages and this account that still exist.
 * Single items, not jobs, so a job with many items can fill the list. A demo
 * server counts while its own record (demo, by id) says it is ready.
 */
export function newestLive(runs, sources, tenant, n, skip = [], demo = {}) {
  const here = (o) => (o.kind === 'demo_server' ? demo[o.id]?.status === 'ready' : canDelete(o.kind))
  if (!tenant) return []
  return runs
    .filter((r) => r.source !== 'delete' && sources.includes(r.source || '') && r.tenant === tenant && !skip.includes(r))
    .flatMap((run) => run.objects.filter((o) => o.state === 'created' && here(o)).map((o) => ({ run, o })))
    .slice(0, n)
}

/** An Automate job still going, or that failed and is not yet cleared up. */
export function needsAttention(run, demo) {
  const left = run.objects.filter((o) => o.state === 'created' || o.state === 'failed')
  if (left.some((o) => o.kind === 'demo_server' && GOING_OR_FAILED.includes(demo[o.id]?.status))) return true
  // A failed job that made nothing, or whose items were all removed since, has
  // nothing left to do here. It is still on Made with Bloxsmith.
  if (run.status === 'failed' && left.length === 0) return false
  return GOING_OR_FAILED.includes(run.status)
}
