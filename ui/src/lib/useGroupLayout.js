import { useState } from 'react'
import { sections } from './listSections.js'

export function useGroupLayout(rows, classify, expanded, place) {
  const [local, setLocal] = useState({ open: [], more: {} })
  if (!classify) return null
  const state = place || local
  const set = patch => place ? place.set(patch) : setLocal({ ...local, ...patch })
  const groups = sections(rows, r => {
    const [order, label] = classify(r)
    return order <= 0 ? [0, 'Needs a look'] : [order, label]
  })
  return groups.map(group => {
    const key = encodeURIComponent(group.key)
    const summary = group.rows.some(r => r._fold)
    const initial = expanded || !group.order || groups.length === 1
    const shown = summary || state.open.includes(key) || (initial && !state.open.includes('-' + key))
    const limit = state.more[key] ?? (summary ? 25 : expanded || group.rows.length <= 4 ? 12 : 4)
    const visible = shown ? group.rows.slice(0,limit) : []
    const toggle = () => set({ open: [...state.open.filter(k => k !== key && k !== '-' + key), shown ? '-' + key : key] })
    const more = () => set({ more: { ...state.more, [key]: limit + 25 } })
    return { ...group, summary, shown, visible, toggle, more }
  })
}
