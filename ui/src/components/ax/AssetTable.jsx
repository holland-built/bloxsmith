import { useGroupLayout } from '../../lib/useGroupLayout.js'
import { useSyncExternalStore } from 'react'
import { DataTable } from '../DataTable.jsx'
import AssetCheckbox from './AssetCheckbox.jsx'

const phoneQuery = '(max-width: 767px)'
const subscribe = callback => {
  const query = window.matchMedia(phoneQuery)
  query.addEventListener('change', callback)
  return () => query.removeEventListener('change', callback)
}

// Astryx 0.7.22 Table sizes from column definitions and scrolls on phones.
// Keep the measured DataTable for this pilot: it preserves content widths,
// stacked phone rows, server sorting, sticky headings and row detail buttons.
// Only its selection controls use Astryx, through the lazy wrapper above.
export default function AssetTable({ rows, columns, ticks, onTicks, disabled, ...props }) {
  const phone = useSyncExternalStore(subscribe, () => window.matchMedia(phoneQuery).matches, () => false)
  const layout = useGroupLayout(rows, props.classify, props.expanded)
  const shown = layout ? layout.flatMap(g => g.visible) : rows
  const eligible = shown.filter(row => row.managed != null || ticks.has(row.cqid))
  const selected = eligible.filter(row => ticks.has(row.cqid)).length
  const all = <AssetCheckbox label="Select all shown"
    checked={selected && selected === eligible.length ? true : selected ? 'indeterminate' : false}
    disabled={disabled || !eligible.length}
    onChange={checked => onTicks(current => {
      const next = new Map(current)
      for (const row of eligible) {
        if (checked) next.set(row.cqid, row)
        else next.delete(row.cqid)
      }
      return next
    })} />
  const selection = {
    key: 'select', label: phone ? '' : all, keep: true, width: 42,
    render: (_value, row) => <AssetCheckbox label={`Select ${row.name || row.cqid}`}
      checked={ticks.has(row.cqid)} disabled={disabled || (row.managed == null && !ticks.has(row.cqid))}
      reason={row.managed == null ? 'Managed state could not be read' : undefined}
      onChange={checked => onTicks(current => {
        const next = new Map(current)
        if (checked) next.set(row.cqid, row)
        else next.delete(row.cqid)
        return next
      })} />,
  }
  return <div className="ax-asset-table">
    {phone && <div className="ax-asset-select-all">{all}
      {/* Tapping the words ticks the box too; the box keeps its own accessible name. */}
      <span aria-hidden="true" onClick={event => event.currentTarget.parentElement.querySelector('input[type="checkbox"]')?.click()}>Select all shown</span>
    </div>}
    <DataTable {...props} layout={layout} rows={rows} columns={[selection, ...columns]} />
  </div>
}
