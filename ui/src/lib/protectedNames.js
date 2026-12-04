const STATES = {
  in_use: 'In use by a device', owned: 'Owned', open: 'Open to anyone',
  listed: 'Listed; not tested', blocked: 'Lookups blocked', unchecked: 'Could not check',
}

export function stateText(row) {
  if (row.state === 'unchecked' || !STATES[row.state]) return 'Could not check'
  if (row.state === 'listed') return STATES.listed
  return row.state_text || STATES[row.state]
}

export function tileText(key, report, demo) {
  if (key === 'blocked' && !demo) return 'Not tested'
  const n = report?.tiles?.[key]
  return Number.isFinite(n) ? String(n) : 'Could not check'
}

const sameName = (name) => String(name).toLowerCase().replace(/\.$/, '')

export function rowNames(row) { return row.names?.length ? row.names : [row.name] }

export function selectedNames(rows, selection) {
  const selected = selection === null ? null : new Set(selection)
  return [...new Set(rows.filter(row => row.can_block).flatMap(row =>
    rowNames(row).filter(name => selected ? selected.has(name) : row.preticked)))]
}

export function undoResult(data) {
  return { outcome: data.outcome, error: data.error,
    message: data.outcome === 'already gone' ? 'Already gone.' : data.outcome === 'undone' ? 'Undone.' : `Undo result: ${data.outcome || 'check the report below'}.`,
    changes: data.changes }
}

function expandedRows(group) {
  return (group.rows || []).flatMap(row => {
    if (!row.names?.length) return [row]
    const contexts = row.contexts || row.names.map((name, i) => ({ name, zone: row.domains?.[i] || '', view: '' }))
    return contexts.map(context => ({ ...row, ...context, state_text: row.state === 'open' ? STATES.open : row.state_text }))
  })
}

// Download and print share these readings so an unreadable name cannot look
// healthy in one report while the page says it could not be checked.
export function reportRows(report) {
  const changed = new Set((report?.applied?.names || []).map(sameName))
  return (report?.groups || []).flatMap((group) => expandedRows(group).map((row) => ({
    ...row, group: group.title, stateText: stateText(row),
    changed: changed.has(sameName(row.name)) ? `List recorded for policy ${report.applied.policy}; ${row.state === 'blocked' ? 'lookup blocked' : 'not tested'}` : 'No change recorded',
    stillOpen: ({
      in_use: 'Device holds this name', open: 'Open to anyone', listed: 'Lookup not tested',
      blocked: 'Registration is still possible', owned: '', unchecked: 'Could not check',
    })[row.state] ?? 'Could not check',
  })))
}

export function reportSummary(report) {
  const found = reportRows(report)
  const applied = report?.applied
  return {
    found,
    changed: { names: applied?.names || [], text: applied ? `Recorded list ${applied.list} for policy ${applied.policy}.` : 'No change recorded.' },
    open: found.filter((row) => row.stillOpen),
    errors: report?.errors || [],
  }
}

function csvCell(value) {
  let text = String(value ?? '')
  if (/^[\s]*[=+@-]/.test(text)) text = `'${text}`
  return `"${text.replaceAll('"', '""')}"`
}

export function reportCsv(report) {
  const rows = reportRows(report)
  return [
    ['Found', 'Who has it', 'State', 'Suggested action', 'Changed', 'Still open', 'Group', 'Zone', 'View', 'Note'],
    ...rows.map((row) => [row.name, row.holder, row.stateText, row.suggested, row.changed, row.stillOpen, row.group, row.zone, row.view, row.note]),
  ].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n'
}

export function ruleText(rule) {
  if (typeof rule === 'string') return rule
  const action = String(rule.action || '').replace(/^action_/, '').replaceAll('_', ' ')
  return `${rule.data || rule.name || rule.type || 'Rule'}${action ? `: ${action}` : ''}`
}
