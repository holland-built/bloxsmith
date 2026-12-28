import Select from './ax/Select.jsx'
import { pageOf } from '../lib/evidenceRows.js'
import { showTop } from '../lib/showTop.js'
import { pickGroups, useKeptPage } from '../lib/listPlace.js'
import './ListParts.css'

// What the app's lists share: headings that sort, the one filter beside the text
// box, and the pages under the list. `place` is useListPlace's (lib/listPlace.js).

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

/**
 * The line under a list longer than one page: "1 to 12 of 537 names", then
 * Previous and Next. `page` is pageOf's (lib/evidenceRows.js). `of` says how
 * many there are when "537 names" would not be true. `always` keeps the count on
 * a list of one page, and `children` is what else the page offers there.
 */
export function Pager({ page, onPage, what, of, busy, disabled, error, always, children }) {
  const { at, from, to, next } = page
  const paged = at > 0 || next
  if (!paged && !always && !children && !error) return null
  const turn = (by, can) => {
    const off = !can || busy || disabled
    // Off is said with aria-disabled, so the button pressed keeps the keyboard on the last page.
    return { type: 'button', 'aria-disabled': off || undefined, onClick: (e) => {
      if (off) return
      const bar = e.currentTarget.closest('.list-pager')
      const list = bar.closest('tbody') ?? bar.parentElement
      onPage(at + by)
      // The new page is read from its top, unless that is on screen already.
      showTop(list)
    } }
  }
  const n = (v) => v.toLocaleString('en-US')
  return <div className="list-pager" {...(paged && { role: 'group', 'aria-label': `Pages of ${what}` })}>
    {(paged || always) && <span role="status" data-page-range="">
      {to >= from && <><b>{from < to ? `${n(from)} to ${n(to)}` : n(to)}</b>{of ? ` of ${of}` : next ? ', more not counted' : ''}</>}{busy ? ' Loading…' : ''}
    </span>}
    {children}
    {error && <span role="alert" className="text-crit">{error}</span>}
    {paged && <span className="list-turn">
      <button {...turn(-1, at > 0)}>Previous</button>
      <button {...turn(1, next)}>Next</button>
    </span>}
  </div>
}

/** A list with its pages under it, for one that is not a DataTable. `children`
 *  draws the rows of a page; `narrowed` is as DataTable's. */
export function Paged({ rows, what, narrowed, children }) {
  const [asked, setPage] = useKeptPage(what, narrowed)
  const page = pageOf(rows, asked)
  return <div>
    {children(page.rows)}
    <Pager page={page} onPage={setPage} what={what} of={`${rows.length.toLocaleString('en-US')} ${what}`} />
  </div>
}
