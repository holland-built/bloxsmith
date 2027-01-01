import { sections } from '../lib/listSections.js'
// Give useListPlace options grouped:true. Pass sorted rows (unique string id),
// found (the filtered subset), and choices [{key,label,plural,of(row),name?(row),
// child?, compare?, first?, limit?, groupDetail?}]. needs(row) marks urgent rows, quiet(row) returns a fold label.
// Supply row/worst/detail renderers, headings and optional status/foot content.
// Optional layout returns groups, open alerts and a folded bottom group.
// pinned keeps an editing row mounted even when filtered out.
import { Fragment, useRef, useState } from 'react'
import Select from './ax/Select.jsx'
import TextInput from './ax/TextInput.jsx'
import { MACHINE_TEXT } from '../lib/machineText.js'
import { foldGroups, groupRows, searchGroups, visibleRows } from '../lib/groupRows.js'
import './GroupedList.css'

const n = v => v.toLocaleString('en-US')

export default function GroupedList({ place, rows, found, choices, needs, quiet, noun, singular, headings, tableLabel,
  renderRow, worst, detail, pinned, onPick, disabled, status, empty, foot, count, barClass = '', layout }) {
  const by = choices.find(c => c.key === place.group) || choices[0]
  const searching = !!place.find.trim()
  const { groups, look, alerts = [look], bottom } = layout ? layout(rows, found, by, searching) : groupRows(rows, found, by, needs)
  const list = searching || layout ? groups : foldGroups(groups, by.plural, by.first)
  const onlyQuiet = searching && quiet && !found.some(r => !quiet(r))
  const search = searching && searchGroups([...alerts, ...groups, ...(bottom ? [bottom] : [])], by, onlyQuiet ? null : quiet)
  const top = by.first && !list[0]?.summary ? list[0] : null
  // An alert and its normal group are two headings, even for the same rows.
  const sole = !alerts.some(a => a.rows.length) && (bottom ? !groups.length && bottom : groups.length === 1 && groups[0])
  const first = alerts[0]?.rows[0] || (by.groupDetail ? top : top?.rows[0])
  const inLook = alerts.some(g => g.rows.some(r => r.id === place.row))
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
  function moreButton(id, limit, remaining, depth, noun = '') {
    if (remaining <= 0) return null
    const step = Math.min(25, remaining)
    return <tr><td colSpan={3} style={{ paddingLeft: 14 + depth * 20 + (noun ? 18 : 0) }}>
      <button type="button" disabled={disabled} onClick={() => place.set({ more: { ...place.more, [id]: limit + step } })}>
        Show {step} more{remaining > step && ' of ' + n(remaining)}{noun && ' ' + noun}
      </button>
    </td></tr>
  }
  function drawRows(g, depth) {
    const id = (searching ? 'find:' : '') + g.id
    const shown = visibleRows(g, place.more[id], place.row, by.limit)
    const limit = shown.length
    const left = g.rows.length - limit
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
      {moreButton(id, limit, left, depth)}
    </>
  }
  // One match per range can still mean thousands of open groups.
  function drawGroups(list, depth, id) {
    const child = depth > 0 ? by.child : null
    const limit = place.more[id] || child?.limit || (searching ? 25 : 50)
    const left = list.length - limit
    const batch = list.slice(0, limit)
    if (left > 0 && selected) {
      const selectedGroup = list.find(g => g.id === selected.id || g.rows.some(r => r.id === selected.id))
      if (selectedGroup && !batch.includes(selectedGroup)) batch[limit - 1] = selectedGroup
    }
    return <>
      {batch.map(g => drawGroup(g, depth))}
      {moreButton(id, limit, left, depth, child?.plural || 'groups')}
    </>
  }
  function drawGroup(g, depth = 0, folded = false) {
    const key = (searching ? 'find:' : '') + g.id
    const urgent = alerts.includes(g)
    const style = urgent ? 'text-warn' : g === bottom ? 'group-bottom'
      : g.summary || g.id === 'singles' ? 'group-summary' : depth && by.groupDetail ? 'group-link' : ''
    const selectable = by.groupDetail && !depth && !g.summary
    const current = selectable && selected === g
    const linked = current || (selected && (g.children?.includes(selected) || g.rows.some(r => r.id === selected.id)))
    const initial = searching ? search.has(g.id) : urgent || g === top || g === sole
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
      if (g.children) return drawGroups(g.children, depth + (g.summary ? 0 : 1), (searching ? 'find:groups:' : 'groups:') + g.id)
      if (!quiet || folded || urgent || by.quietGroups || onlyQuiet) return drawRows(g, depth + 1)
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
      <tr aria-current={current || undefined} className={style}>
        {g === bottom ? <td colSpan={3}>
          {open ? 'Showing' : 'Folded'}: <button type="button" disabled={disabled} aria-expanded={open} onClick={toggle}>{g.label}</button>
        </td> : <>
        <td style={{ paddingLeft: 14 + depth * 20 }}>
          <button type="button" aria-expanded={open} disabled={disabled} onClick={toggle}>
            <span aria-hidden="true">{open ? '▾' : '▸'}</span>{g.label}
          </button>
        </td>
        <td>{(!folded || searching) && <>{n(g.rows.length)}{searching && ' of ' + n(g.all.length)}</>}</td>
        <td>{worst(g.rows, null, { urgent, depth })}</td>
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
        value={place.find} onChange={e => place.set({
          find: e.target.value,
          more: Object.fromEntries(Object.entries(place.more).filter(([k]) => !k.startsWith('find:'))),
          open: place.open.filter(k => !k.startsWith('find:')),
        })} />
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
          {alerts.map(g => g.rows.length ? drawGroup(g) : null)}
          {drawGroups(list, 0, searching ? 'find:groups' : 'groups')}
          {bottom && drawGroup(bottom)}
        </tbody>
        {foot && <tfoot><tr><td colSpan={3}>{foot}</td></tr></tfoot>}
      </table>}</div>
      {selected && <aside className="group-details"><div>
        <button type="button" className="group-close" aria-label="Close details" disabled={disabled} onClick={close}>Close</button>
        {detail(selected)}
      </div></aside>}
    </div>
  </div>
}

// Tables with their own columns keep one sortable header. This body shares
// the same disclosure, count and incremental reveal across the columns.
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

export function GroupRows({ rows, classify, expanded, place, columns, children, wideFirst, layout }) {
  const own = useGroupLayout(rows, layout ? null : classify, expanded, place)
  const groups = layout || own
  if (!groups) return rows.map(children)
  return groups.map(g => <Fragment key={g.key}>
    {!g.summary && <GroupHeading wideFirst={wideFirst} columns={columns} label={g.label} count={g.rows.length}
      urgent={!g.order} shown={g.shown} toggle={g.toggle} />}
    {g.visible.map(children)}
    {g.shown && g.visible.length < g.rows.length && <tr data-group-more=""><td colSpan={columns}>
      <button type="button" className="text-link" onClick={g.more}>
        Show {Math.min(25, g.rows.length - g.visible.length)} more
      </button>
    </td></tr>}
  </Fragment>)
}

export function GroupHeading({label, count, columns, shown, toggle, urgent, note, wideFirst, disabled}) {
  return <tr className={urgent ? 'list-band urgent' : 'list-band'}>
    <th colSpan={wideFirst ? 2 : 1}><button disabled={disabled} type="button" className="section-toggle" aria-expanded={shown} onClick={toggle}>
      <span aria-hidden="true">{shown ? '▾' : '▸'}</span> {label}
    </button></th>
    <th className="band-count">{count.toLocaleString('en-US')}</th>
    {columns > (wideFirst ? 3 : 2) && <th colSpan={columns-(wideFirst ? 3 : 2)}>{note}</th>}
  </tr>
}
