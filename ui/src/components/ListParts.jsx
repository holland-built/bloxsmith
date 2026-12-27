import Select from './ax/Select.jsx'
import { MORE_ROWS } from '../lib/evidenceRows.js'
import { pickGroups } from '../lib/listPlace.js'
import './ListParts.css'

// What the lists on DNS, Addresses and Servers share: headings that sort, the
// one filter beside the text box, and the line under the list.
// `place` is useListPlace's (lib/listPlace.js).

/** A heading that sorts, both ways. `first` is the way its first press sorts.
 *  A plain heading with no `place`. */
export function SortTh({ by, place, first = 'asc', disabled, children }) {
  if (!place) return <th>{children}</th>
  const dir = place.sort?.key === by ? place.sort.dir : null
  return <th aria-sort={dir ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}>
    <button type="button" className="list-sort" disabled={disabled} onClick={() => place.sortBy(by, first)}>
      {children}{dir && <span aria-hidden="true">{dir === 'asc' ? '▲' : '▼'}</span>}
    </button>
  </th>
}

/** One filter for all the ways to narrow the list. Not there when none could. */
export function ListPick({ label, all, rows, groups, place, disabled }) {
  const shown = pickGroups(rows, groups, place.pick)
  if (!shown.length) return null
  return <Select className="list-pick" aria-label={label} disabled={disabled} value={place.pick} onChange={(e) => place.set({ pick: e.target.value })}>
    <option value="">{all}</option>
    {shown.map((g) => <optgroup key={g.key} label={g.label}>
      {g.values.map((v) => <option key={v} value={`${g.key}:${v}`}>{g.word?.(v) ?? v}</option>)}
    </optgroup>)}
  </Select>
}

/** The line under the list: "Showing 7 of 605 zones. Show 25 more, Show all",
 *  then what else the page offers there (`children`). */
export function MoreRows({ place, shown, total, what, disabled, children }) {
  const more = total > place.first
  if (!more && !children) return null
  const to = (n) => () => place.set({ shown: n })
  return <p className="list-more">{more && <span>Showing {shown.toLocaleString()} of {total.toLocaleString()} {what}.</span>}
    {more && total - shown > MORE_ROWS && <button type="button" disabled={disabled} onClick={to(shown + MORE_ROWS)}>Show 25 more</button>}
    {more && shown < total && <button type="button" disabled={disabled} onClick={to(Infinity)}>Show all</button>}
    {more && shown > place.first && <button type="button" disabled={disabled} onClick={to(place.first)}>Show fewer</button>}
    {children}
  </p>
}
