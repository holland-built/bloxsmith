// Give useListPlace options grouped:true. Pass sorted rows (unique string id),
// found (the filtered subset), and choices [{key,label,plural,of(row),name?(row),
// child?}]. needs(row) marks urgent rows, quiet(row) returns a fold label.
// Supply row/worst/detail renderers, headings and optional status/foot content.
// Optional layout returns groups, open alerts and a folded bottom group.
// pinned keeps an editing row mounted even when filtered out.
import { Fragment, useRef } from 'react'
import Select from './ax/Select.jsx'
import TextInput from './ax/TextInput.jsx'
import { MACHINE_TEXT } from '../lib/machineText.js'
import { foldGroups, groupRows, visibleRows } from '../lib/groupRows.js'
import './GroupedList.css'

const n = v => v.toLocaleString('en-US')

export default function GroupedList({ place, rows, found, choices, needs, quiet, noun, singular, headings,
  renderRow, worst, detail, pinned, onPick, disabled, status, empty, foot, count, barClass = '', layout }) {
  const by = choices.find(c => c.key === place.group) || choices[0]
  const searching = !!place.find.trim()
  const { groups, look, alerts = [look], bottom } = layout ? layout(rows, found, by, searching) : groupRows(rows, found, by, needs)
  const first = alerts[0]?.rows[0]
  const inLook = alerts.some(g => g.rows.some(r => r.id === place.row))
  const selected = pinned || (place.row ? found.find(r => r.id === place.row) : first)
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
    const shown = visibleRows(g, place.more[id], place.row)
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
    const limit = searching || layout ? place.more[id] || 50 : list.length
    const left = Math.min(25, list.length - limit)
    const batch = list.slice(0, limit)
    if (left > 0 && selected) {
      const selectedGroup = list.find(g => g.rows.some(r => r.id === selected.id))
      if (selectedGroup && !batch.includes(selectedGroup)) batch[limit - 1] = selectedGroup
    }
    return <>
      {batch.map(g => drawGroup(g, depth))}
      {left > 0 && <tr><td colSpan={3}>
        <button type="button" disabled={disabled} onClick={() => place.set({ more: { ...place.more, [id]: limit + left } })}>Show {left} more groups</button>
      </td></tr>}
    </>
  }
  function drawGroup(g, depth = 0, folded = false) {
    const key = (searching ? 'find:' : '') + g.id
    const linked = selected && g.rows.some(r => r.id === selected.id)
    const urgent = alerts.includes(g)
    const initial = searching || urgent
    // A standalone row link opens its ancestors. A pick during a search
    // leaves the original expansion state alone when the filter is cleared.
    const automatic = !!place.row && !!linked && !inLook && !place.open.includes('picked')
    const open = place.open.includes(key) ? !initial : initial || automatic
    function toggle() {
      const changes = place.open.filter(k => k !== key)
      if (open === initial) changes.push(key)
      place.set({ open: changes, ...(linked && open && !pinned && { row: '-' }) })
    }
    function body() {
      if (g.children) return drawGroups(g.children, depth + (g.summary ? 0 : 1), 'groups:' + g.id)
      if (!quiet || folded || urgent || by.quietGroups) return drawRows(g, depth + 1)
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
      <tr className={urgent ? 'text-warn' : g === bottom ? 'group-bottom' : ''}>
        {g === bottom ? <td colSpan={3}>
          {open ? 'Showing' : 'Folded'}: <button type="button" disabled={disabled} aria-expanded={open} onClick={toggle}>{g.label}</button>
        </td> : <>
        <td style={{ paddingLeft: 14 + depth * 20 }}>
          <button type="button" aria-expanded={open} disabled={disabled} onClick={toggle}>
            <span aria-hidden="true">{open ? '▾' : '▸'}</span>{g.label}
          </button>
        </td>
        <td>{(!folded || searching) && <>{n(g.rows.length)}{searching && ' of ' + n(g.all.length)}</>}</td>
        <td>{worst(g.rows, null, urgent)}</td>
        </>}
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
        onChange={e => place.set({ group: e.target.value, open: [], more: {} })}>
        {choices.slice(0, 3).map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
      </Select></label>}
      <span>{count ?? <>{n(found.length)} {found.length === 1 && singular || noun}{groups.length > 0 && <> in {n(groups.length)} {groups.length === 1 ? by.unit || by.label : by.plural}</>}</>}</span>
    </div>
    {status}
    <div className="group-body">
      <div>{empty || <table>
        <thead><tr>{headings}</tr></thead>
        <tbody>
          {alerts.map(g => g.rows.length ? drawGroup(g) : null)}
          {drawGroups(searching || layout ? groups : foldGroups(groups, by.plural), 0, 'groups')}
          {bottom && drawGroup(bottom)}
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
