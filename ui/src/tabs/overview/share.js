import { activityWords, newProblems, recentNote, sighting, subjectParts } from './newSinceYesterday.js'
import { age, columns, level, levels } from './problems.js'

export const asText = sections => sections.map(s => [s.title, ...s.lines.map(l => '- ' + l)].join('\n')).join('\n\n')

export function overviewSections(board, list, problems, audit, now = Date.now()) {
  const { rows, total, note } = newProblems(board, list, now / 1000)
  const activity = activityWords(audit)
  const changes = activity.note ? 'Changes · ' + activity.note
    : ['People made ' + activity.people, activity.results, activity.services].filter(Boolean).join(' · ')
  const { head, seen } = problems
  const line = r => [r.sev === 'note' ? 'Note' : levels[level(r.sev)], ...columns(r), age(r, now), r.window].filter(Boolean).join(' · ')
  return [
    { title: 'New since yesterday', lines: [
      ...rows.map(r => subjectParts(r).join('') + ' · New · ' + sighting(r.seen * 1000, now)),
      recentNote(rows, total, note), changes,
    ].filter(Boolean) },
    { title: 'Needs a look', lines: [
      head.scope, head.beside, !problems.rows.length && (seen.length ? 'All marked as seen' : head.title),
      ...problems.rows.map(line), ...seen.map(r => 'Seen · ' + line(r)),
    ].filter(Boolean) },
  ]
}
