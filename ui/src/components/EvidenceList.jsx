import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import TextInput from './ax/TextInput.jsx'
import Select from './ax/Select.jsx'
import { Empty, FeedUnavailable, FIELD_CLS, Skeleton } from './ui.jsx'
import { MACHINE_TEXT } from '../lib/machineText.js'
import { Pager } from './ListParts.jsx'
import { countLine, cutMiddle, filterChoices, matchingRows, nextPage, PAGE_ROWS, pageOf } from '../lib/evidenceRows.js'
import './EvidenceList.css'

// A list you can search, beside the detail of one row. On a phone the list is
// the page and the detail opens as a full page with Back.
//
// The caller gives facts; this owns finding, sorting, the pages, which
// row is picked, and coming back to it. A row is:
//   id      what it is called in `stateKey` memory; must not repeat
//   title   the name, and the detail's heading
//   note    one line under it (an office name), left out when there is none
//   where   what tells two rows with the same name apart (an IP space); given
//           only when the list needs it, and then shown on a phone too
//   number  the one number, already in words: "5 free"
//   status  { word, tone } tone: crit | warn | ok | neutral
//   extra   a small node shown between the name and the number, wide screens only
//   group   what the filter filters by; the filter hides when no row has one
//   find    more words the find box looks in
//   sort    { [key]: number | string | null }, one per entry in `sorts`
//   href    set when the row leaves the page instead of opening a detail
//   lead    a small drawing before the name
//   attrs   attributes for the row's list item, such as a data- mark
//
// Around the rows the caller may also give `heading` (drawn in place of
// `label`), `aside` (said in place of the count while every row is shown),
// `control` (always in that corner, however many rows there are),
// `notices` (above the rows) and `footer` (under them).
//
// `hold` says the readings have settled: from then on the row being shown stays
// shown when new readings move it, even if nobody clicked it. `onShown(id)`
// tells the caller which row that is, so it can keep the row in its list.
//
// Nothing here asks the server for anything: finding, sorting and turning the
// page work on the rows given. `onLoadMore` is the caller's own next read, which
// Next asks for as well when the loaded rows end.
//
// A list that should survive a reload or a shared link passes two more:
//   start    { find, group, sort, pickedId } read from the address; the address
//            then says how the list opens, not what was remembered
//   address  (those four) => the "#page?…" that says them, kept in the address bar
// arriving={false} says the list was already on screen in this visit: it then
// takes neither the page nor the focus back to its row.
// alwaysFind keeps the find box on a list short enough to read without it, and on one with no rows.
// goneText is said in the detail when the row being shown leaves the list, so
// the detail never turns into another row by itself.

// What each list looked like when it was left, for as long as the page stays
// open. Coming back with the browser's Back puts it all back.
const remembered = new Map()
// What was picked or typed for one Infoblox account is not the next one's.
// The browser's history names the row too, and a list drawn again would read it there.
if (typeof window !== 'undefined') window.addEventListener('bx:tenant-changed', () => {
  remembered.clear()
  if (window.history.state?.evidenceRow != null) mark({ evidenceRow: null })
})
const PHONE = '(max-width: 740px)'
const isPhone = () => window.matchMedia(PHONE).matches
// Marks this step in the browser's history, so only Back (never a fresh visit)
// moves the focus and the page.
// The row's id goes with it, because a reload forgets everything else.
const mark = (more) => window.history.replaceState({ ...window.history.state, ...more }, '')
const marked = (stateKey) => (stateKey && window.history.state?.evidence === stateKey ? window.history.state : null)
const openedRow = (stateKey) => { const at = marked(stateKey); return at?.evidenceOpen ? at.evidenceRow ?? null : null }
const tabOf = (hash) => hash.split('?')[0]
const sameAddress = (a, b) => tabOf(a) === tabOf(b) && `${new URLSearchParams(a.split('?')[1])}` === `${new URLSearchParams(b.split('?')[1])}`
// Writes the address without a new step in the history. Safari refuses after
// 100 of these in 30 seconds; the next one puts it right.
const writeAddress = (hash) => {
  if (tabOf(hash) !== tabOf(window.location.hash) || sameAddress(hash, window.location.hash)) return
  try { window.history.replaceState(window.history.state, '', hash) } catch { /* too many at once */ }
}
const under = (row) => [row.note, row.where].filter(Boolean).join(' · ')

function Name({ text, width }) {
  const ref = useRef(null)
  const [shown, setShown] = useState(text)
  // Two lines, then the middle goes. Measured, because only the browser knows
  // where a name wraps.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const twoLines = parseFloat(getComputedStyle(el).lineHeight) * 2
    const fits = (t) => { el.textContent = t; return el.scrollHeight <= twoLines + 1 }
    let best = text
    if (!fits(text)) {
      let [low, high] = [2, text.length - 1]
      while (low < high) {
        const mid = Math.ceil((low + high) / 2)
        if (fits(cutMiddle(text, mid))) low = mid
        else high = mid - 1
      }
      best = cutMiddle(text, low)
    }
    el.textContent = best
    setShown(best)
  }, [text, width])
  const cut = shown !== text
  return (
    <>
      <b ref={ref} className="ev-name" aria-hidden={cut || undefined}>{shown}</b>
      {cut && <span className="sr-only">{text}</span>}
      {cut && <span className="ev-full" aria-hidden="true">{text}</span>}
    </>
  )
}

export function StatusTag({ status }) {
  return status ? <span className="ev-tag" data-tone={status.tone}>{status.word}</span> : null
}

function Row({ row, picked, width, onPick }) {
  const inside = (
    <>
      {row.lead}
      <span className="ev-row-name">
        <Name text={row.title} width={width} />
        {under(row) && <small className="ev-note">{under(row)}</small>}
        {row.status && <small className="ev-state" data-tone={row.status.tone}>{[row.status.word, row.where].filter(Boolean).join(' · ')}</small>}
      </span>
      {row.extra && <span className="ev-extra">{row.extra}</span>}
      {row.number && <strong className="ev-number">{row.number}</strong>}
      <svg className="ev-go" viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3.5 4.5 4.5L6 12.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </>
  )
  if (row.href) return <a className="ev-row" data-ev-row={row.id} aria-current={picked || undefined} href={row.href}>{inside}</a>
  // A click the keyboard made has no press count.
  return <button type="button" className="ev-row" data-ev-row={row.id} aria-current={picked || undefined} onClick={(e) => onPick(row, e.detail === 0)}>{inside}</button>
}

export default function EvidenceList({
  label, summary, rows, sorts = [], firstSort = null, groupLabel = 'All', findLabel = 'Find', renderDetail, detailNote,
  stateKey, loading = false, failed = null, onRetry, stale, emptyText = 'Nothing to show', total = null, more = false, loadingMore = false, moreError = null, onLoadMore, headingLevel = 2, start, arriving = true, address: addressFor, alwaysFind = false, hold = false, onShown, goneText,
  heading, aside, control, notices, footer,
}) {
  const [was] = useState(() => (stateKey ? remembered.get(stateKey) : null) ?? null)
  const [find, setFind] = useState((start ? start.find : was?.find) ?? '')
  const [group, setGroup] = useState((start ? start.group : was?.group) ?? '')
  const [chosenSort, setSort] = useState((start ? start.sort : was?.sort) ?? firstSort)
  // With no sort to choose, an order chosen earlier could not be changed back.
  const sort = sorts.length ? chosenSort : firstSort
  const [asked, setPage] = useState((start && !marked(stateKey) ? null : was?.page) ?? 0)
  const [pickedId, setPickedId] = useState(() => (start ? start.pickedId : was?.pickedId) ?? marked(stateKey)?.evidenceRow ?? null)
  // On a phone the detail takes the page only once a row is opened, and only
  // for that row: if it is gone, the list is the page.
  const [openId, setOpenId] = useState(() => openedRow(stateKey))
  const open = openId !== null && rows.some((r) => r.id === openId)
  // The row nobody picked but somebody may be reading.
  const [heldId, setHeldId] = useState(null)
  // Where the focus goes next. A new object each time, so asking twice for the
  // same place moves it twice.
  const [move, setMove] = useState(null)
  const [width, setWidth] = useState(0)
  const [said, setSaid] = useState('')
  const listRef = useRef(null)
  const detailRef = useRef(null)
  // The address this list is on, to tell Back from a link that leaves.
  const address = useRef(window.location.href)
  const newRows = useRef(null)
  const ids = useId()
  const H = `h${headingLevel}`
  const D = `h${Math.min(6, headingLevel + (renderDetail ? 0 : 1))}`

  const matching = useMemo(() => matchingRows(rows, { find, group, sort }), [rows, find, group, sort])
  const groups = useMemo(() => filterChoices(rows), [rows])
  const page = pageOf(matching, asked)
  // The picked row stays picked while a search hides it; the first row is
  // picked until somebody picks another.
  const has = (id) => rows.some((r) => r.id === id)
  const keptId = pickedId ?? heldId
  // With goneText, the row being shown has left the list and the detail says so.
  const left = !!goneText && !open && keptId !== null && !has(keptId)
  const picked = renderDetail && !left ? rows.find((r) => r.id === (open ? openId : pickedId)) ?? rows.find((r) => r.id === heldId) ?? matching[0] ?? null : null
  const pickedRowId = picked?.id ?? null
  // Also after a search or filter let go of it, though the same row is first again.
  useEffect(() => { if (hold && !left && heldId !== pickedRowId) setHeldId(pickedRowId) }, [hold, left, heldId, pickedRowId])
  useEffect(() => { onShown?.(keptId) }, [onShown, keptId])
  // Without goneText, a clicked row that has gone is forgotten, so it cannot take
  // the details back later. Only after a second look: onShown may make the caller
  // list it again.
  const [missingId, setMissingId] = useState(null)
  const missing = hold && !goneText && pickedId !== null && !has(pickedId)
  useEffect(() => {
    if (!missing) setMissingId(null)
    else if (missingId === pickedId) setPickedId(null)
    else setMissingId(pickedId)
  }, [missing, missingId, pickedId])
  // What was read or clicked for one Infoblox account is not the next one's. The
  // old account's rows stay until the new ones arrive: a list with goneText lets
  // go then, or it would say that a network of the old account has left the list.
  const [oldIds, setOldIds] = useState(null)
  const rowIds = () => rows.map((r) => r.id).join('\n')
  if (oldIds !== null && oldIds !== rowIds()) { setOldIds(null); setPickedId(null); setHeldId(null); setFind(''); setGroup('') }
  useEffect(() => {
    const changed = () => {
      if (goneText) setOldIds(rowIds())
      else { setPickedId(null); setHeldId(null) }
    }
    window.addEventListener('bx:tenant-changed', changed)
    return () => window.removeEventListener('bx:tenant-changed', changed)
  })

  useEffect(() => {
    if (stateKey) remembered.set(stateKey, { ...remembered.get(stateKey), find, group, sort: chosenSort, page: asked, pickedId })
  }, [stateKey, find, group, chosenSort, asked, pickedId])

  useLayoutEffect(() => {
    const el = listRef.current
    if (!el) return undefined
    const watch = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  useEffect(() => {
    if (!addressFor) return
    writeAddress(addressFor({ find, group, sort, pickedId }))
    address.current = window.location.href
  }, [addressFor, find, group, sort, pickedId])

  const rowEl = (id) => [...(listRef.current?.querySelectorAll('[data-ev-row]') ?? [])].find((el) => el.dataset.evRow === String(id))
  // The row asked for; when it is not on screen, the find box, or whatever the list still has.
  const focusList = (id, options) => {
    const el = rowEl(id) ?? ['input[type="search"]', 'select', '[data-ev-row]', 'button'].map((s) => listRef.current?.querySelector(s)).find(Boolean)
    el?.focus(options)
  }
  // Turns to the page a row is on, as after a reload.
  const reveal = (id) => {
    const i = matching.findIndex((r) => r.id === id)
    if (i >= 0) setPage(Math.floor(i / PAGE_ROWS))
  }

  // Back from another page: the same place in the page, on the same row.
  const ready = rows.length > 0
  const returned = useRef(false)
  useEffect(() => {
    if (!ready || returned.current) return
    returned.current = true
    if (!arriving) {
      if (start?.pickedId) reveal(start.pickedId)
      return
    }
    if (!was || !marked(stateKey)) {
      // A reload or a shared link: the row it names, back on screen.
      if (!start?.pickedId || open) return
      reveal(start.pickedId)
      const id = setTimeout(() => rowEl(start.pickedId)?.scrollIntoView({ block: 'center' }), 50)
      return () => clearTimeout(id)
    }
    // After the app's own move of focus to the new page.
    const id = setTimeout(() => {
      if (open && isPhone()) detailRef.current?.focus({ preventScroll: true })
      else {
        window.scrollTo(0, was.y ?? 0)
        focusList(was.pickedId, { preventScroll: true })
      }
    }, 0)
    return () => clearTimeout(id)
    // Once, when the rows first arrive.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, stateKey, was])

  // The row an open detail was about is no longer in the list: the list is the
  // page again, and stays it if the row comes back later.
  const gone = ready && openId !== null && !open
  useEffect(() => {
    if (!gone) return
    if (openedRow(stateKey) !== null) mark({ evidenceOpen: false })
    setOpenId(null)
    if (document.activeElement === document.body && isPhone()) setMove({ to: 'row' })
  }, [gone, stateKey])

  // The browser's Back closes an open phone detail before it leaves the page.
  // A link to another page fires the same event, before that page is drawn:
  // this list is then on its way out and must not show itself again.
  useEffect(() => {
    const onPop = () => {
      if (window.location.href !== address.current) return
      const now = openedRow(stateKey)
      if (now !== null) setPickedId(now)
      else if (open) { reveal(openId); setMove({ to: 'row' }) }
      setOpenId(now)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  })

  useEffect(() => {
    if (!move) return
    if (move.to === 'detail') {
      if (isPhone()) window.scrollTo(0, 0)
      detailRef.current?.focus({ preventScroll: !isPhone() })
    } else if (move.to === 'row') {
      const y = remembered.get(stateKey)?.y
      if (y != null && isPhone()) window.scrollTo(0, y)
      focusList(picked?.id, { preventScroll: y != null && isPhone() })
    } else if (move.to === 'new') focusList(move.id)
    else focusList(null)
    // Only when a move is asked for, with what is on screen then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [move])

  // The last Load more takes its button away, and the focus with it: it goes to the first new row.
  useEffect(() => {
    if (loadingMore || !newRows.current) return
    const had = newRows.current
    newRows.current = null
    if (more || document.activeElement !== document.body) return
    const id = matching.find((r) => !had.has(r.id))?.id
    reveal(id)
    setMove({ to: 'new', id })
    // Once per read, with the rows it brought.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadingMore, more])

  const keepPlace = (id) => {
    if (!stateKey) return
    remembered.set(stateKey, { ...remembered.get(stateKey), y: window.scrollY, pickedId: id })
    mark({ evidence: stateKey, evidenceRow: id })
  }
  const onPick = (row, byKeyboard) => {
    keepPlace(row.id)
    setPickedId(row.id)
    setSaid(`Showing ${row.title}`)
    if (isPhone()) {
      // Its own step in the history, so the phone's Back returns to the list.
      if (addressFor) writeAddress(addressFor({ find, group, sort, pickedId: row.id }))
      window.history.pushState({ ...window.history.state, evidence: stateKey, evidenceOpen: true, evidenceRow: row.id }, '')
      address.current = window.location.href
      setOpenId(row.id)
      setMove({ to: 'detail' })
    } else if (byKeyboard) setMove({ to: 'detail' })
  }
  const back = () => {
    if (open && window.history.state?.evidenceOpen) { window.history.back(); return }
    reveal(picked?.id)
    setOpenId(null)
    setSaid('Back to the list')
    setMove({ to: 'row' })
  }
  const loadMore = () => {
    if (loadingMore) return
    newRows.current = new Set(rows.map((r) => r.id))
    onLoadMore()
  }
  // Past the loaded rows, Next loads the rest first. Not while a search or filter
  // narrows the list: what it loads may hold no match.
  const reads = !!more && !!onLoadMore && matching.length === rows.length
  page.next ||= reads
  const turnTo = (to) => {
    if (!reads || to < page.at) { setPage(to); return }
    const next = nextPage(page.at, matching.length)
    setPage(next.to)
    if (next.read) loadMore()
  }
  // A link out of the list or its detail: remember the place for the way back.
  // An open phone detail keeps the list's own place, taken when it opened.
  const onLinkClick = (e) => {
    const link = e.target.closest('a[href]')
    if (!link || !stateKey || open) return
    keepPlace(link.dataset.evRow ?? picked?.id ?? null)
  }

  const change = (set) => (value) => { set(value); setPage(0); setHeldId(null); if (left) setPickedId(null) }
  const sortBy = sorts.find((s) => s.key === sort?.key)
  const way = sortBy ? (sort.dir === 'desc' ? sortBy.desc : sortBy.asc) : ''
  const count = countLine({ matching: matching.length, loaded: rows.length, total, more })
  const searchable = alwaysFind || rows.length > PAGE_ROWS || more || !!find || !!group

  return (
    <div className="ev" data-evidence={stateKey || ''} data-open={open || undefined} data-solo={!renderDetail || undefined}>
      <section className="ev-list" ref={listRef} aria-labelledby={`${ids}-h`} onClickCapture={onLinkClick}>
        <div className="ev-head">
          <div className="ev-title">
            <H id={`${ids}-h`}>{heading ?? label}</H>
            {control ? <span className="ev-count">{control}</span> : ready && (aside && !searchable ? <span className="ev-count">{aside}</span> : <span className="ev-count" data-ev-count="">{count}</span>)}
          </div>
          {summary && <p className="ev-summary">{summary}</p>}
          {stale && <p className="ev-summary" role="status" data-ev-stale="">{stale}</p>}
          {(ready || (alwaysFind && !loading && !failed)) && (searchable || sorts.length > 1) && (
            <div className="ev-tools">
              {searchable && <TextInput {...MACHINE_TEXT} type="search" aria-label={findLabel} placeholder={findLabel} value={find} onChange={(e) => change(setFind)(e.target.value)} className={`${FIELD_CLS} ev-find`} />}
              {sorts.length > 1 && (
                <Select aria-label="Sort by" className={FIELD_CLS} value={sort ? `${sort.key}:${sort.dir}` : ''} onChange={(e) => { const [key, dir] = e.target.value.split(':'); change(setSort)({ key, dir }) }}>
                  {!sort && <option value="">Sort by</option>}
                  {sorts.flatMap((s) => (s.first === 'desc' ? ['desc', 'asc'] : ['asc', 'desc']).map((dir) => <option key={`${s.key}:${dir}`} value={`${s.key}:${dir}`}>{s.label}: {s[dir]}</option>))}
                </Select>
              )}
              {control && searchable && <span className="ev-count" data-ev-count="">{count}</span>}
              {groups.length > 0 && (
                <Select aria-label={groupLabel} className={FIELD_CLS} value={group} onChange={(e) => change(setGroup)(e.target.value)}>
                  <option value="">{groupLabel}</option>
                  {groups.map((g) => <option key={g} value={g}>{g}</option>)}
                </Select>
              )}
            </div>
          )}
        </div>
        {notices}
        {loading && !ready ? <div className="ev-pad" role="status" aria-label={`Checking ${label}`}><Skeleton h={160} /></div>
          : failed && !ready ? <FeedUnavailable label={`Couldn't read ${label}`} reason={failed} onRetry={onRetry} />
          : !ready ? <Empty>{emptyText}</Empty>
          : matching.length === 0 ? (
            <Empty>
              <span>No match in the {rows.length.toLocaleString('en-US')} loaded. <button type="button" className="text-link underline underline-offset-2" onClick={() => { change(setFind)(''); setGroup(''); setMove({ to: 'find' }) }}>Clear</button></span>
            </Empty>
          ) : (
            <ul className="ev-rows">
              {page.rows.map((row) => <li key={row.id} {...row.attrs}><Row row={row} width={width} picked={row.id === picked?.id} onPick={onPick} />{row.action}</li>)}
            </ul>
          )}
        <Pager page={page} onPage={turnTo} what={label} of={count} busy={loadingMore} />
        {more && onLoadMore && (
          <div className="ev-load">
            <span>{total === null ? 'There are more that are not loaded yet.' : `${rows.length.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} are loaded.`} Find and sort use only what is loaded.</span>
            <button type="button" className="text-link underline underline-offset-2" aria-disabled={loadingMore || undefined} onClick={loadMore}>{loadingMore ? 'Loading…' : 'Load more'}</button>
            {moreError && <span role="status" className="ev-warn">{moreError}</span>}
          </div>
        )}
        {footer}
        <span role="status" className="sr-only" data-ev-said="">{ready ? `${label}: ${count}${way ? `, sorted by ${sortBy.label}, ${way}` : ''}. ${said}` : ''}</span>
      </section>
      {renderDetail && (
        <section className="ev-detail" aria-label={picked ? `${picked.title} details` : 'Details'} onClickCapture={onLinkClick}
          onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented && !isPhone()) back() }}>
          {picked ? (
            <>
              <button type="button" className="ev-back" onClick={back}>
                <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3.5 5.5 8l4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
                Back to the list
              </button>
              <div className="ev-detail-head">
                <div>
                  <D ref={detailRef} tabIndex={-1} className="ev-detail-title">{picked.title}</D>
                  {under(picked) && <p className="ev-note">{under(picked)}</p>}
                </div>
                <StatusTag status={picked.status} />
              </div>
              {renderDetail(picked)}
              {detailNote}
            </>
          ) : <Empty>{left ? goneText : 'Pick a row to see its details.'}</Empty>}
        </section>
      )}
    </div>
  )
}
