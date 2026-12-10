import { order } from './bestPractices.js'

export const LIMITS = [
  ['Grid settings', 'Security, authentication and logging settings'],
  ['Capacity and database percent', 'How full each member is'],
  ['Backup schedule', 'Whether backups run and where they go'],
  ['Grid licences', 'What is licensed and when it ends'],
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
