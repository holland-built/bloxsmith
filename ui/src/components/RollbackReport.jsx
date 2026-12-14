import { COLORS } from './ui.jsx'

// What the server attempted to undo after a provision failed, and — the part
// that matters — what it could not. A residual object is still live on the
// customer's network: it was created by the run that failed and cleanup could
// not delete it, so someone has to go remove it by hand.
//
// Only 'incomplete' is critical. 'complete' and 'not_needed' are calm one-
// liners, because they are the answer "nothing is left behind". Both silent
// cases are silent on purpose: 'skipped_dry_run' means no cleanup was ever
// attempted (a preview writes nothing, so there is nothing to report), and an
// absent/unrecognised outcome means the server did not tell us — and an
// unknown answer must never be painted as a reassuring one.
// The server marks a cleanup delete with no clear answer: it may have worked.
const cleanupUnknown = (o) => o?.unknown
const Warn = (p) => <div {...p} className="text-copy font-semibold" style={{ color: COLORS.warn }} />

export default function RollbackReport({ report }) {
  if (!report) return null
  const residual = Array.isArray(report.residual) ? report.residual : []
  const deleted = report.deleted ?? 0
  const attempted = report.attempted ?? 0
  // The create that stopped the run got no clear answer, so it may exist.
  const doubt = report.note && <Warn>{report.note}</Warn>

  if (report.outcome === 'unknown') return <div role="alert">{doubt}</div>
  if (report.outcome === 'incomplete') {
    const unknown = residual.filter(cleanupUnknown).length
    const stuck = (residual.length || attempted - deleted) - unknown
    return (
      <div role="alert" className="flex flex-col gap-0.5">
        {doubt}
        {stuck > 0 && (
          <div className="text-copy font-semibold" style={{ color: COLORS.crit }}>
            Cleanup could not remove {stuck} object{stuck === 1 ? '' : 's'} — {stuck === 1 ? 'it is' : 'they are'} still live on the customer&rsquo;s
            network
          </div>
        )}
        {unknown > 0 && (
          <Warn>Cleanup result unknown for {unknown} object{unknown === 1 ? '' : 's'}. Bloxsmith did not get an answer.</Warn>
        )}
        <div className="text-note text-dim mb-1">{deleted} of {attempted} removed</div>
        {residual.map((o, i) => (
          <div key={o?.id || i} className="font-mono text-note" style={{ color: COLORS.crit }}>
            ✕ {o?.kind || 'object'}{' '}
            <code className="font-mono text-note px-1 py-0.5 rounded-mark bg-field">{o?.label || o?.id || '—'}</code>
            {cleanupUnknown(o)
              ? <span className="text-dim"> (result unknown: check whether it still exists)</span>
              : o?.status ? <span className="text-dim"> (could not remove it)</span> : null}
          </div>
        ))}
      </div>
    )
  }
  if (report.outcome === 'complete') {
    return (
      <div className="text-note text-dim">
        Cleanup removed all {deleted} object{deleted === 1 ? '' : 's'} it had created — nothing was left behind.
      </div>
    )
  }
  if (report.outcome === 'not_needed') {
    return <div className="text-note text-dim">Nothing had been created, so nothing needed removing.</div>
  }
  return null
}
