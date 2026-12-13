// Which demo is still being built or removed on this account, or ''. A run says
// "built" as soon as its server has started (desk_site.go), so the servers are
// looked at too: the ones a run made, and the older ones with no run. One with
// no account recorded counts, because it may be this one's.
export function demoStillGoing(data, tenant) {
  const busy = (r) => (r.status === 'building' || r.status === 'removing') && (!tenant?.id || !r.tenant || r.tenant === tenant.id)
  const run = (data?.runs ?? []).find((r) => r.job === 'demo' && busy(r))
  const server = run ? null : [...Object.values(data?.demo ?? {}), ...(data?.older_demos ?? [])].find(busy)
  const it = run || server
  if (!it) return ''
  const name = run ? run.title || 'A demo' : `Demo server ${server.ip || server.change || ''}`.trim()
  return `${name} is still being ${it.status === 'building' ? 'built' : 'removed'}. Wait for it to finish before you build another.`
}
