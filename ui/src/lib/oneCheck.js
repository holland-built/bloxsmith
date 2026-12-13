import { useRef, useState } from 'react'

// One open check at a time in a list. Pressing Delete on another row starts the
// row before afresh, so its open check closes and a late reply opens nothing. A
// row that is deleting, or says why a delete failed, stays. Give each row
// onClickCapture={(e) => pick(e, id)} and its DeleteCheck key={turns[id] ?? 0}.
export function useOneCheck() {
  const picked = useRef(null)
  const [turns, setTurns] = useState({})
  function pick(e, id) {
    const pressed = e.target.closest('button')?.closest('[data-delete-check]')
    if (!pressed || pressed.hasAttribute('data-delete-open')) return
    const was = picked.current
    picked.current = { id, row: e.currentTarget }
    if (was && was.id !== id && !was.row.querySelector('[data-delete-keep]')) setTurns((n) => ({ ...n, [was.id]: (n[was.id] ?? 0) + 1 }))
  }
  return [turns, pick]
}
