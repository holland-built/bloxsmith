// Give useListPlace options grouped:true. Pass sorted rows (unique string id),
// found (the filtered subset), and choices [{key,label,plural,of(row),name?(row),
// child?, compare?, first?, limit?, groupDetail?}]. needs(row) marks urgent rows, quiet(row) returns a fold label.
// Supply row/worst/detail renderers, headings and optional status/foot content.
// pinned keeps an editing row mounted even when filtered out.
import { Fragment, useRef } from 'react'
import Select from './ax/Select.jsx'
import TextInput from './ax/TextInput.jsx'
import { MACHINE_TEXT } from '../lib/machineText.js'
import { foldGroups, groupRows, visibleRows } from '../lib/groupRows.js'
import './GroupedList.css'

const n = v => v.toLocaleString('en-US')

export default function GroupedList({ place, rows, found, choices, needs, quiet, noun, singular, headings, tableLabel,
  renderRow, worst, detail, pinned, onPick, disabled, status, empty, foot, count, barClass = '' }) {
  const by = choices.find(c => c.key === place.group) || choices[0]
  const { groups, look } = groupRows(rows, found, by, needs)
  const searching = !!place.find.trim()
  const list = searching ? groups : foldGroups(groups, by.plural, by.first)
  const top = by.first && !list[0]?.summary ? list[0] : null
  const first = look.rows[0] || (by.groupDetail ? top : top?.rows[0])
  const inLook = look.rows.some(r => r.id === place.row)
  const selected = pinned || (place.row ? (by.groupDetail && groups.find(g => g.id === place.row)) || found.find(r => r.id === place.row) : first)
  const origin = useRef(null)
  const root = useRef(null)
  function close() {
    if (disabled) return
    const back = origin.current?.closest('tr')?.hasAttribute('aria-current') && origin.current.isConnected
      ? origin.current : root.current.querySelector('tr[aria-current] button') || root.current.querySelector('input')
    onPick?.()
    place.set({ row: '-', open: place.open.filter(k => k !== 'picked') })
    back?.focus({ preventScroll: true })
  }
  function drawRows(g, depth) {
    const id = (searching ? 'find:' : '') + g.id
    const shown = visibleRows(g, place.more[id], place.row, by.limit)
    const limit = shown.length
    const left = Math.min(25, g.rows.length - limit)
    return <>
      {shown.map(r => {
        const pick = e => {
          if (disabled) return
          origin.current = e.currentTarget.querySelector('button')
          if (r.id !== pinned?.id) onPick?.(r)
          place.set({ row: r.id, open: [...new Set([...place.open, 'picked'])] })
        }
        return <tr key={r.id} data-list-row={r.id} aria-current={selected?.id === r.id || undefined} onClick={pick}>
          <td colSpan={2} style={{ paddingLeft: 14 + depth * 20 }}>
            <button type="button" aria-expanded={selected?.id === r.id} disabled={disabled}>{renderRow(r)}</button>
          </td><td>{worst([r], r)}</td>
        </tr>
      })}
      {left > 0 && <tr><td colSpan={3} style={{ paddingLeft: 14 + depth * 20 }}>
        <button type="button" disabled={disabled} onClick={() => place.set({ more: { ...place.more, [id]: limit + left } })}>Show {left} more</button>
      </td></tr>}
    </>
  }
  // One match per range can still mean thousands of open groups.
  function drawGroups(list, depth, id) {
    const child = depth > 0 ? by.child : null
    const limit = place.more[id] || (searching ? (child?.limit && groups.length > 5 ? child.limit : 50) : child?.limit || 50)
    const left = Math.min(25, list.length - limit)
    const batch = list.slice(0, limit)
    if (left > 0 && selected) {
      const selectedGroup = list.find(g => g.id === selected.id || g.rows.some(r => r.id === selected.id))
      if (selectedGroup && !batch.includes(selectedGroup)) batch[limit - 1] = selectedGroup
    }
    return <>
      {batch.map(g => drawGroup(g, depth))}
      {left > 0 && <tr><td colSpan={3}>
        <button type="button" disabled={disabled} onClick={() => place.set({ more: { ...place.more, [id]: limit + left } })}>Show {left} more {child?.plural || 'groups'}</button>
      </td></tr>}
    </>
  }
  function drawGroup(g, depth = 0, folded = false) {
    const key = (searching ? 'find:' : '') + g.id
    const selectable = by.groupDetail && !depth && !g.summary
    const current = selectable && selected === g
    const linked = current || (selected && (g.children?.includes(selected) || g.rows.some(r => r.id === selected.id)))
    const initial = searching || g === look || g === top
    // A standalone row link opens its ancestors. A pick during a search
    // leaves the original expansion state alone when the filter is cleared.
    const automatic = !!place.row && !!linked && !inLook && !place.open.includes('picked')
    const open = place.open.includes(key) ? !initial : initial || automatic
    function toggle(e) {
      const changes = place.open.filter(k => k !== key)
      if (open === initial) changes.push(key)
      if (selectable && !open) origin.current = e.currentTarget
      place.set({ open: changes, ...(selectable && !open && { row: g.id }), ...(linked && open && !pinned && { row: '-' }) })
    }
    function body() {
      if (g.children) return drawGroups(g.children, depth + (g.summary ? 0 : 1), 'groups:' + g.id)
      if (!quiet || folded || g === look || by.quietGroups) return drawRows(g, depth + 1)
      const labels = [...new Set(g.all.map(quiet).filter(Boolean))]
      const active = g.rows.filter(r => !quiet(r))
      return <>
        {drawRows({ ...g, rows: active }, depth + 1)}
        {labels.map(label => {
          const part = g.rows.filter(r => quiet(r) === label)
          return part.length ? drawGroup({ id: g.id + ':' + label, label: n(part.length) + ' ' + label,
            rows: part, all: g.all.filter(r => quiet(r) === label) }, depth + 1, true) : null
        })}
      </>
    }
    return <Fragment key={g.id}>
      <tr aria-current={current || undefined} className={g === look ? 'text-warn' : ''}>
        <td style={{ paddingLeft: 14 + depth * 20 }}>
          <button type="button" aria-expanded={open} disabled={disabled} onClick={toggle}>
            <span aria-hidden="true">{open ? '▾' : '▸'}</span>{g.label}
          </button>
        </td>
        <td>{(!folded || searching) && <>{n(g.rows.length)}{searching && ' of ' + n(g.all.length)}</>}</td>
        <td>{worst(g.rows, null, depth)}</td>
      </tr>
      {open && body()}
    </Fragment>
  }
  return <div className="group-list" ref={root} onClickCapture={e => {
    if (disabled && e.target.closest('a')) { e.preventDefault(); e.stopPropagation() }
  }} onKeyDown={e => {
    if (e.key === 'Escape' && selected && !e.defaultPrevented) { e.stopPropagation(); close() }
  }}>
    <div className={'group-bar ' + barClass}>
      <TextInput {...MACHINE_TEXT} disabled={disabled} placeholder={'Filter ' + noun} aria-label={'Filter ' + noun}
        value={place.find} onChange={e => place.set({ find: e.target.value, open: place.open.filter(k => !k.startsWith('find:')) })} />
      {choices.length > 1 && <label>Group by: <Select aria-label="Group by" disabled={disabled} value={by.key}
        onChange={e => place.set({ group: e.target.value, ...(choices.some(c => c.first) && { row: '' }), open: [], more: {} })}>
        {choices.slice(0, 3).map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
      </Select></label>}
      <span>{count ?? <>{n(found.length)} {found.length === 1 && singular || noun}{groups.length > 0 && <> in {n(groups.length)} {groups.length === 1 ? by.unit || by.label : by.plural}</>}</>}</span>
    </div>
    {status}
    <div className="group-body">
      <div>{empty || <table aria-label={tableLabel}>
        <thead><tr>{headings}</tr></thead>
        <tbody>
          {!!look.rows.length && drawGroup(look)}
          {drawGroups(list, 0, 'groups')}
        </tbody>
        {foot && <tfoot><tr><td colSpan={3}>{foot}</td></tr></tfoot>}
      </table>}</div>
      {selected && <aside className="group-details">
        <button type="button" className="group-close" disabled={disabled} onClick={close}>Close</button>
        {detail(selected)}
      </aside>}
    </div>
  </div>
}
