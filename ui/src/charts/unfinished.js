// Whether a time bar is still filling up. Its own small file, because pages need
// it before the chart code loads (tests/bundle-budget.spec.ts).
function utcDate(value) {
  if (typeof value !== 'string') return new Date(value)
  const text = value.trim().replace(' ', 'T')
  return new Date(/^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T00:00:00Z` : /(?:Z|[+-]\d{2}:?\d{2})$/i.test(text) ? text : `${text}Z`)
}

export function unfinishedBucket(start, step, now = Date.now()) {
  const end = utcDate(start)
  if (step === 'month') end.setUTCMonth(end.getUTCMonth() + 1)
  else {
    const hours = { hour: 1, day: 24, week: 168 }[step]
    if (!hours) throw new Error(`Unknown bucket step: ${step}`)
    end.setUTCHours(end.getUTCHours() + hours)
  }
  return end.getTime() > utcDate(now).getTime()
}
