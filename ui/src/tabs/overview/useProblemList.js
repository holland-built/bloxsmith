import { useEffect, useState } from 'react'
import { useOnAccountChange } from '../../lib/useKept.js'
import { useWriteTarget } from '../../lib/writeTarget.js'
import { activeMarks, migrateMarks, problemRows, readMarks, storageKey } from './problems.js'

export function useProblemList(list, inc) {
  const target = useWriteTarget()
  const account = target.data?.known ? target.data.tenant : ''
  const [revision, reset] = useState(0)
  useOnAccountChange(() => reset(n => n + 1))
  const scope = account + ':' + revision
  const [saved, setSaved] = useState(() => ({ scope, marks: readMarks(account) }))
  if (saved.scope !== scope) setSaved({ scope, marks: readMarks(account) })
  const marks = saved.scope === scope ? activeMarks(saved.marks) : {}
  const signals = Array.isArray(inc.data?.signals) ? inc.data.signals : []
  useEffect(() => {
    if (!account || !inc.data?.signals?.length) return
    const migrated = migrateMarks(account, inc.data.signals)
    if (migrated) setSaved({ scope, marks: migrated })
  }, [account, inc.data, scope])
  const all = problemRows(list.rows, signals, marks)
  const seen = all.filter(r => r.acknowledged)
  const rows = all.filter(r => !r.acknowledged)
  const count = list.count == null ? null : rows.filter(r => r.sev !== 'note').length
  const change = (keys, undo) => {
    const next = keys ? { ...marks } : {}
    for (const m of keys ?? []) {
      if (undo) delete next[m.key]
      else next[m.key] = { ...m, at: Date.now() }
    }
    setSaved({ scope, marks: next })
    try { if (account) localStorage.setItem(storageKey(account), JSON.stringify(next)) } catch { /* For this visit only. */ }
  }
  return { ...list, seen, rows, count, scope, signals, marks, change }
}
