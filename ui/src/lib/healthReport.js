import { order } from './bestPractices.js'

export const LIMITS = [
  ['Grid settings', 'Security, authentication and logging settings'],
  ['Capacity and database percent', 'How full each member is'],
  ['Backup schedule', 'Whether backups run and where they go'],
  ['Grid licenses', 'What is licensed and when it ends'],
  ['Feature use', 'Which features are switched on and used'],
]
export function reportState(report) {
  if (!report?.grids || (report.grids.status === 'ok' && !Array.isArray(report.grids.data))) return 'error'
  return report.grids.status === 'ok' && report.grids.data.length === 0 ? 'empty' : 'ready'
}
export function problemItems(check) {
  const items = Array.isArray(check.items) ? check.items : []
  return { shown: items.slice(0, 50), more: Math.max(0, items.length - 50) }
}
export const gridMembers = (grid, members) => (members || []).filter(m => m.grid === grid.name && m.gridmaster_ip === grid.gridmaster_ip)
export function reportChecks(checks = []) {
  const sorted = order(checks || [])
  return { problems: sorted.filter(c => c.status === 'problem'), passed: sorted.filter(c => c.status === 'passed'), unknown: sorted.filter(c => c.status !== 'problem' && c.status !== 'passed') }
}

export function reportSummary(report) {
  if (report?.checks_status === 'ok') return { ...report.summary, read: true }
  return { read: false, high: '—', medium: '—', low: '—', passed: '—', unknown: '—', sentence: 'Checks could not be read.' }
}
export const sectionReason = section => `Couldn't tell: ${section?.reason || 'This data could not be read.'}`

// Build and revision suffixes can differ on the same NIOS release.
export function versionIssues(report) {
  if (report?.grids?.status !== 'ok' || report.members?.status !== 'ok') return []
  const issues = []
  for (const grid of report.grids.data) {
    const versions = new Set()
    for (const member of gridMembers(grid, report.members.data)) {
      const release = member.version?.match(/\b(\d+)\.(\d+)\.(\d+)\b/)?.[0]
      if (!release) continue
      versions.add(release)
      let value
      if (/^9\.0\.[0-5]$/.test(release)) value = 'Support ended March 30, 2026'
      else if (release.startsWith('8.6.')) value = 'Support ended April 30, 2025'
      else if (/^8\.[2345]\./.test(release)) value = 'Past the end of support'
      else if (release.startsWith('8.')) value = 'Older than 9.0'
      if (value) issues.push({ where: [grid.name, member.name].join(' · '), check: 'NIOS ' + release, value, severity: 'medium' })
    }
    if (versions.size > 1) issues.push({ where: grid.name, check: 'Different NIOS versions', value: [...versions].join(', '), severity: 'medium' })
  }
  return issues
}

export function gridLimits(appendix = [], detail) {
  return {
    limits: LIMITS.filter(([name]) => !detail?.read?.[name]),
    notes: appendix.map(line => detail?.appendix && line.startsWith('Bloxsmith does not read grid settings') ? detail.appendix : line),
  }
}
