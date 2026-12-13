import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import TextInput from './ax/TextInput.jsx'
import Select from './ax/Select.jsx'
import { Empty, FeedUnavailable, FIELD_CLS, Skeleton } from './ui.jsx'
import { MACHINE_TEXT } from '../lib/machineText.js'
import { countLine, cutMiddle, FIRST_ROWS, filterChoices, matchingRows, MORE_ROWS } from '../lib/evidenceRows.js'
import './EvidenceList.css'

// A list you can search, beside the detail of one row. On a phone the list is
// the page and the detail opens as a full page with Back.
//
// The caller gives facts; this owns finding, sorting, the 25-row steps, which
// row is picked, and coming back to it. A row is:
//   id      what it is called in `stateKey` memory; must not repeat
//   title   the name, and the detail's heading
//   note    one line under it (an office name), left out when there is none
//   number  the one number, already in words: "5 free"
//   status  { word, tone } tone: crit | warn | ok | neutral
//   extra   a small node shown between the name and the number, wide screens only
//   group   what the filter filters by; the filter hides when no row has one
//   find    more words the find box looks in
//   sort    { [key]: number | string | null }, one per entry in `sorts`
//   href    set when the row leaves the page instead of opening a detail
//
// Nothing here asks the server for anything: finding, sorting and Show 25 more
// work on the rows given. `onLoadMore` is the caller's own next read.

// What each list looked like when it was left, for as long as the page stays
// open. Coming back with the browser's Back puts it all back.
const remembered = new Map()
const PHONE = '(max-width: 740px)'
const isPhone = () => window.matchMedia(PHONE).matches
// Marks this step in the browser's history, so only Back (never a fresh visit)
// moves the focus and the page.
const mark = (more) => window.history.replaceState({ ...window.history.state, ...more }, '')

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
      <span className="ev-row-name">
        <Name text={row.title} width={width} />
        {row.note && <small className="ev-note">{row.note}</small>}
        {row.status && <small className="ev-state" data-tone={row.status.tone}>{row.status.word}</small>}
      </span>
      {row.extra && <span className="ev-extra">{row.extra}</span>}
      {row.number && <strong className="ev-number">{row.number}</strong>}
      <svg className="ev-go" viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3.5 4.5 4.5L6 12.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </>
  )
  if (row.href) return <a className="ev-row" data-ev-row={row.id} href={row.href}>{inside}</a>
  // A click the keyboard made has no press count.
  return <button type="button" className="ev-row" data-ev-row={row.id} aria-current={picked || undefined} onClick={(e) => onPick(row, e.detail === 0)}>{inside}</button>
}

export default function EvidenceList({
  label, summary, rows, sorts = [], firstSort = null, groupLabel = 'All', findLabel = 'Find', renderDetail, detailNote,
  stateKey, loading = false, failed = null, onRetry, stale, emptyText = 'Nothing to show', total = null, more = false, loadingMore = false, moreError = null, onLoadMore, headingLevel = 2,
}) {
  const [was] = useState(() => (stateKey ? remembered.get(stateKey) : null) ?? null)
  const [find, setFind] = useState(was?.find ?? '')
  const [group, setGroup] = useState(was?.group ?? '')
  const [sort, setSort] = useState(was?.sort ?? firstSort)
  const [shown, setShown] = useState(was?.shown ?? FIRST_ROWS)
  const [pickedId, setPickedId] = useState(was?.pickedId ?? null)
  // On a phone the detail takes the page only once a row is opened.
  const [open, setOpen] = useState(() => !!stateKey && window.history.state?.evidence === stateKey && !!window.history.state?.evidenceOpen)
  const [width, setWidth] = useState(0)
  const [said, setSaid] = useState('')
  const listRef = useRef(null)
  const detailRef = useRef(null)
  const toFocus = useRef(null)
  const openRef = useRef(open)
  openRef.current = open
  const ids = useId()
  const H = `h${headingLevel}`
  const D = `h${Math.min(6, headingLevel + (renderDetail ? 0 : 1))}`

  const matching = useMemo(() => matchingRows(rows, { find, group, sort }), [rows, find, group, sort])
  const groups = useMemo(() => filterChoices(rows), [rows])
  const visible = matching.slice(0, shown)
  // The picked row stays picked while a search hides it; the first row is
  // picked until somebody picks another.
  const picked = renderDetail ? rows.find((r) => r.id === pickedId) ?? matching[0] ?? null : null

  useEffect(() => {
    if (stateKey) remembered.set(stateKey, { ...remembered.get(stateKey), find, group, sort, shown, pickedId })
  }, [stateKey, find, group, sort, shown, pickedId])

  useLayoutEffect(() => {
    const el = listRef.current
    if (!el) return undefined
    const watch = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  const rowEl = (id) => [...(listRef.current?.querySelectorAll('[data-ev-row]') ?? [])].find((el) => el.dataset.evRow === String(id))

  // Back from another page: the same place in the page, on the same row.
  const ready = rows.length > 0
  const returned = useRef(false)
  useEffect(() => {
    if (!ready || returned.current) return
    returned.current = true
    if (!stateKey || !was || window.history.state?.evidence !== stateKey) return
    // After the app's own move of focus to the new page.
    const id = setTimeout(() => {
      if (window.history.state?.evidenceOpen && isPhone()) detailRef.current?.focus({ preventScroll: true })
      else {
        window.scrollTo(0, was.y ?? 0)
        rowEl(was.pickedId)?.focus({ preventScroll: true })
      }
    }, 0)
    return () => clearTimeout(id)
  }, [ready, stateKey, was])

  // The browser's Back closes an open phone detail before it leaves the page.
  useEffect(() => {
    const onPop = () => {
      const now = !!window.history.state?.evidenceOpen && window.history.state?.evidence === stateKey
      if (openRef.current && !now) toFocus.current = 'row'
      setOpen(now)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [stateKey])

  useEffect(() => {
    if (toFocus.current === 'detail') {
      if (isPhone()) window.scrollTo(0, 0)
      detailRef.current?.focus({ preventScroll: !isPhone() })
    } else if (toFocus.current === 'row') {
      if (remembered.get(stateKey)?.y != null && isPhone()) window.scrollTo(0, remembered.get(stateKey).y)
      // A search can hide the picked row; the list itself takes the focus then.
      ;(rowEl(picked?.id) ?? listRef.current?.querySelector('input, select, [data-ev-row]'))?.focus({ preventScroll: isPhone() })
    }
    toFocus.current = null
  })

  const keepPlace = () => {
    if (!stateKey) return
    remembered.set(stateKey, { ...remembered.get(stateKey), y: window.scrollY })
    mark({ evidence: stateKey })
  }
  const onPick = (row, byKeyboard) => {
    keepPlace()
    setPickedId(row.id)
    setSaid(`Showing ${row.title}`)
    if (isPhone()) {
      // Its own step in the history, so the phone's Back returns to the list.
      window.history.pushState({ ...window.history.state, evidence: stateKey, evidenceOpen: true }, '')
      setOpen(true)
      toFocus.current = 'detail'
    } else if (byKeyboard) toFocus.current = 'detail'
  }
  const back = () => {
    if (open && window.history.state?.evidenceOpen) { window.history.back(); return }
    toFocus.current = 'row'
    setOpen(false)
    // Asks for the focus to move even when nothing else changed.
    setSaid('Back to the list')
  }
  // A link out of the list or its detail: remember the place for the way back.
  // An open phone detail keeps the list's own place, taken when it opened.
  const onLinkClick = (e) => {
    const link = e.target.closest('a[href]')
    if (!link || !stateKey) return
    if (open) return
    keepPlace()
    if (link.dataset.evRow) remembered.set(stateKey, { ...remembered.get(stateKey), pickedId: link.dataset.evRow })
  }

  const change = (set) => (value) => { set(value); setShown(FIRST_ROWS) }
  const sortBy = sorts.find((s) => s.key === sort?.key)
  const way = sortBy ? (sort.dir === 'desc' ? sortBy.desc : sortBy.asc) : ''
  const count = countLine({ shown: visible.length, matching: matching.length, loaded: rows.length, total, more })
  const searchable = rows.length > FIRST_ROWS || more || !!find || !!group

  return (
    <div className="ev" data-evidence={stateKey || ''} data-open={open || undefined} data-solo={!renderDetail || undefined}>
      <section className="ev-list" ref={listRef} aria-labelledby={`${ids}-h`} onClickCapture={onLinkClick}>
        <div className="ev-head">
          <div className="ev-title">
            <H id={`${ids}-h`}>{label}</H>
            {ready && <span className="ev-count" data-ev-count="">{count}</span>}
          </div>
          {summary && <p className="ev-summary">{summary}</p>}
          {stale && <p className="ev-summary" role="status" data-ev-stale="">{stale}</p>}
          {ready && (searchable || sorts.length > 1) && (
            <div className="ev-tools">
              {searchable && <TextInput {...MACHINE_TEXT} type="search" aria-label={findLabel} placeholder={findLabel} value={find} onChange={(e) => change(setFind)(e.target.value)} className={`${FIELD_CLS} ev-find`} />}
              {sorts.length > 1 && (
                <Select aria-label="Sort by" className={FIELD_CLS} value={sort ? `${sort.key}:${sort.dir}` : ''} onChange={(e) => { const [key, dir] = e.target.value.split(':'); change(setSort)({ key, dir }) }}>
                  {!sort && <option value="">Sort by</option>}
                  {sorts.flatMap((s) => (s.first === 'desc' ? ['desc', 'asc'] : ['asc', 'desc']).map((dir) => <option key={`${s.key}:${dir}`} value={`${s.key}:${dir}`}>{s.label}: {s[dir]}</option>))}
                </Select>
              )}
              {groups.length > 0 && (
                <Select aria-label={groupLabel} className={FIELD_CLS} value={group} onChange={(e) => change(setGroup)(e.target.value)}>
                  <option value="">{groupLabel}</option>
                  {groups.map((g) => <option key={g} value={g}>{g}</option>)}
                </Select>
              )}
            </div>
          )}
        </div>
        {loading && !ready ? <div className="ev-pad" role="status" aria-label={`Checking ${label}`}><Skeleton h={160} /></div>
          : failed && !ready ? <FeedUnavailable label={`Couldn't read ${label}`} reason={failed} onRetry={onRetry} />
          : !ready ? <Empty>{emptyText}</Empty>
          : matching.length === 0 ? (
            <Empty>
              <span>No match in the {rows.length.toLocaleString('en-US')} loaded. <button type="button" className="text-link underline underline-offset-2" onClick={() => { change(setFind)(''); setGroup('') }}>Clear</button></span>
            </Empty>
          ) : (
            <ul className="ev-rows">
              {visible.map((row) => <li key={row.id}><Row row={row} width={width} picked={row.id === picked?.id} onPick={onPick} /></li>)}
            </ul>
          )}
        {matching.length > shown && (
          <button type="button" className="ev-more" onClick={() => setShown((s) => s + MORE_ROWS)}>Show 25 more</button>
        )}
        {more && onLoadMore && (
          <div className="ev-load">
            <span>{total === null ? 'There are more that are not loaded yet.' : `${rows.length.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} are loaded.`} Find and sort use only what is loaded.</span>
            <button type="button" className="text-link underline underline-offset-2" disabled={loadingMore} onClick={onLoadMore}>{loadingMore ? 'Loading…' : 'Load more'}</button>
            {moreError && <span role="status" className="ev-warn">{moreError}</span>}
          </div>
        )}
        <span role="status" className="sr-only" data-ev-said="">{ready ? `${count}${way ? `, sorted by ${sortBy.label}, ${way}` : ''}. ${said}` : ''}</span>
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
                  {picked.note && <p className="ev-note">{picked.note}</p>}
                </div>
                <StatusTag status={picked.status} />
              </div>
              {renderDetail(picked)}
              {detailNote}
            </>
          ) : <Empty>Pick a row to see its details.</Empty>}
        </section>
      )}
    </div>
  )
}
