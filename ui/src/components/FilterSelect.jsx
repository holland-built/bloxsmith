import TextInput from './ax/TextInput.jsx'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { FIELD_CLS } from './ui.jsx'
import { MACHINE_TEXT } from '../lib/machineText.js'
import Select from './ax/Select.jsx'

// Shared by every form that picks from lists long enough to need a search
// (hundreds of spaces, hundreds of subnets).
const inputCls = `${FIELD_CLS} w-full`

const RESULTS_CAP = 50
// A list this short is read at a glance in a plain dropdown. Counted on the
// whole list, not on the matches, so the control never changes mid-search.
const SEARCH_FROM = 9
// The open list: at most this tall, this far from its box and the screen edge.
const LIST_MAX = 320
const GAP = 4
const EDGE = 8
// A box under this has no room for a name and its note on one line, so its list
// is as wide as the form it is in.
const NARROW = 300

// The label inside a sentence: lower case, except words written in capitals
// (acronyms such as IP or DNS), so "IP space" stays "IP space".
const inSentence = (label) => label.split(' ').map((w) => (w === w.toUpperCase() ? w : w.toLowerCase())).join(' ')

// The selected row uses the house fill, which keeps both names and notes readable.
const PICKED_CLS = 'bg-pick-bg'

// One box for a long list: it reads as a text box, shows the pick when closed,
// and opens a list that typing narrows (a WAI-ARIA combobox). Only a click on a
// row, or Enter on the marked row, picks anything; leaving any other way puts
// the pick back. An option may carry a `note`, shown on the right of its row. `search` draws
// the box for a shorter list too.
export default function FilterSelect({ label, value, onChange, options, placeholder, disabled, search }) {
  const id = useId()
  const rootRef = useRef(null)
  const inputRef = useRef(null)
  const panelRef = useRef(null)
  const listRef = useRef(null)
  const hadFocus = useRef(false)
  const [open, setOpen] = useState(false)
  // What has been typed since the list opened; null until something is.
  const [q, setQ] = useState(null)
  // The marked row, kept with its value: if the options change underneath, the
  // mark is dropped rather than landing on a different row.
  const [active, setActive] = useState(null)

  const searchable = search || options.length >= SEARCH_FROM
  const close = () => { setOpen(false); setQ(null); setActive(null) }
  if (open && (disabled || !searchable)) close()

  const chosen = value ? options.find((o) => o.value === value) : undefined
  const needleOf = (text) => (text ?? '').trim().toLowerCase()
  const matchesFor = (needle) => (needle ? options.filter((o) => o.label.toLowerCase().includes(needle)) : options)
  const rowsFor = (needle) => {
    const shown = matchesFor(needle).slice(0, RESULTS_CAP)
    if (needle || !chosen) return shown
    // With nothing typed, the pick is always in the list, under a row that
    // takes the pick back out, as the dropdown's first row does.
    const list = shown.some((o) => o.value === value) ? shown : [chosen, ...shown.slice(0, RESULTS_CAP - 1)]
    return [{ value: '', label: placeholder }, ...list]
  }
  const needle = needleOf(q)
  const matches = matchesFor(needle)
  const rows = open ? rowsFor(needle) : []
  const at = active && rows[active.i]?.value === active.value ? active.i : -1
  const mark = (list, i) => setActive(list[i] ? { i, value: list[i].value } : null)

  const openList = (edge) => {
    const list = rowsFor('')
    const pickAt = value ? list.findIndex((o) => o.value === value) : -1
    setOpen(true)
    setQ(null)
    mark(list, pickAt >= 0 ? pickAt : edge === 'first' ? 0 : edge === 'last' ? list.length - 1 : -1)
  }
  const pick = (v) => { close(); if (v !== value) onChange(v) }

  const onKeyDown = (e) => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Enter') {
      // Never sends the form: in an open list Enter only picks the marked row.
      e.preventDefault()
      if (at >= 0) pick(rows[at].value)
    } else if (e.key === 'Escape') {
      if (!open) return
      e.preventDefault()
      e.stopPropagation()
      close()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const down = e.key === 'ArrowDown'
      e.preventDefault()
      if (!open) openList(down ? 'first' : 'last')
      else mark(rows, at < 0 ? (down ? 0 : rows.length - 1) : Math.max(0, Math.min(rows.length - 1, at + (down ? 1 : -1))))
    }
  }

  // Under the box, or over it when there is more room there. In the browser's
  // top layer, so no card clips it.
  const place = () => {
    const panel = panelRef.current
    const box = inputRef.current?.getBoundingClientRect()
    if (!panel || !box) return
    const view = window.visualViewport
    const below = view.offsetTop + view.height - box.bottom - GAP - EDGE
    const above = box.top - view.offsetTop - GAP - EDGE
    const { style } = panel
    const form = box.width < NARROW && panel.dataset.notes && inputRef.current.closest('section')
    const { left, width } = form ? form.getBoundingClientRect() : box
    style.width = `${width}px`
    style.left = `${left}px`
    style.maxHeight = `${LIST_MAX}px`
    const up = panel.offsetHeight > below && above > below
    style.maxHeight = `${Math.min(LIST_MAX, Math.max(0, up ? above : below))}px`
    style.top = `${up ? box.top - GAP - panel.offsetHeight : box.bottom + GAP}px`
  }

  useLayoutEffect(() => {
    if (!open) return
    if (!panelRef.current.matches(':popover-open')) panelRef.current.showPopover()
    place()
  })
  useLayoutEffect(() => {
    if (at >= 0) listRef.current?.children[at]?.scrollIntoView({ block: 'nearest' })
  }, [at, open])
  useEffect(() => {
    if (!open) return
    const move = (e) => { if (e.target !== listRef.current) place() }
    const each = (does) => [window, window.visualViewport].forEach((target) => {
      for (const name of ['scroll', 'resize']) target[does](name, move, true)
    })
    each('addEventListener')
    return () => each('removeEventListener')
  }, [open])
  // Selected while closed, so the next letter typed starts a new search
  // instead of being added to the end of the pick.
  useLayoutEffect(() => {
    if (!open && document.activeElement === inputRef.current) inputRef.current?.select()
  }, [open, value])
  // A list that loads while its short dropdown has focus becomes this box, and
  // the focus moves with it rather than falling to the page.
  useLayoutEffect(() => {
    if (hadFocus.current && document.activeElement === document.body) rootRef.current?.querySelector('input, select')?.focus()
  }, [searchable])

  const total = options.length.toLocaleString()
  const count = matches.length.toLocaleString()
  const more = matches.length > RESULTS_CAP
  const says = needle
    ? matches.length === 0
      ? `No ${inSentence(label)} matches “${q.trim()}”.`
      : `${count} of ${total} match${more ? `. First ${RESULTS_CAP} shown, keep typing to narrow it.` : ''}`
    : more ? `First ${RESULTS_CAP} of ${total} shown. Type to narrow it.` : `${total} to pick from`

  return (
    <div ref={rootRef} className="flex flex-col gap-1.5" onFocus={() => { hadFocus.current = true }} onBlur={() => { hadFocus.current = false }}>
      {/* Said out loud as the matches change. Always in the page, because a live
          region that appears already holding its text is announced unreliably. */}
      <span role="status" className="sr-only">{open ? says : ''}</span>
      {searchable ? (
        <>
          <TextInput {...MACHINE_TEXT}
            ref={inputRef}
            type="text"
            role="combobox"
            aria-label={label}
            aria-autocomplete="list"
            aria-expanded={rows.length > 0}
            aria-controls={rows.length > 0 ? `${id}-list` : undefined}
            aria-activedescendant={at >= 0 ? `${id}-${at}` : undefined}
            placeholder={placeholder}
            className={`${inputCls} ax-field text-ellipsis`}
            value={q ?? chosen?.label ?? ''}
            onChange={(e) => {
              setOpen(true)
              setQ(e.target.value)
              const n = needleOf(e.target.value)
              // The best match is marked so Enter can take it; nothing typed,
              // nothing marked.
              if (n) mark(rowsFor(n), 0)
              else setActive(null)
            }}
            onClick={(e) => { if (!open) { openList(); e.currentTarget.select() } }}
            onKeyDown={onKeyDown}
            onBlur={close}
            disabled={disabled}
          />
          {open && (
            <div
              ref={panelRef}
              popover="manual"
              data-filter-list=""
              data-notes={options.some((o) => o.note) || undefined}
              // Keeps the cursor in the box while a row is pressed or the list scrolled.
              onMouseDown={(e) => e.preventDefault()}
              className="fixed inset-auto m-0 p-1.5 flex flex-col overflow-hidden rounded-surface shadow-[var(--shadow-overlay)] border border-border bg-card text-copy text-field-txt"
            >
              {rows.length > 0 && (
                <ul ref={listRef} id={`${id}-list`} role="listbox" aria-label={label} className="min-h-0 overflow-y-auto overscroll-contain">
                  {/* Index in the key: two spaces can share a name, and the site
                      and seed pickers use the name as the value. */}
                  {rows.map((o, i) => (
                    <li
                      key={`${i}:${o.value}`}
                      id={`${id}-${i}`}
                      role="option"
                      data-value={o.value}
                      data-label={o.label}
                      aria-selected={o.value === value}
                      onClick={() => pick(o.value)}
                      className={`flex items-center justify-between gap-3 px-2.5 py-2 rounded-control pointer-coarse:min-h-11 cursor-pointer ${o.value === value ? PICKED_CLS : 'hover:bg-pick-bg'} ${i === at ? 'outline-2 -outline-offset-2 outline-[var(--focus-outline-color)]' : ''}`}
                    >
                      <span className="min-w-0 wrap-anywhere">{o.label}</span>
                      {o.note && <span className="text-right text-muted">{o.note}</span>}
                    </li>
                  ))}
                </ul>
              )}
              <div aria-hidden="true" data-filter-count="" className={`shrink-0 px-2.5 py-2 text-note text-muted wrap-anywhere ${rows.length ? 'mt-1.5 border-t border-card-border' : ''}`}>{says}</div>
            </div>
          )}
        </>
      ) : (
        <Select aria-label={label} className={inputCls} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled}>
          {/* An empty list may have failed to load or may really be empty, and
              this box cannot tell which, so it claims neither. A disabled one
              keeps the page's own reason ("Pick a space first"). */}
          <option value="">{options.length === 0 && !disabled ? 'Nothing to pick yet' : placeholder}</option>
          {options.map((o, i) => <option key={`${i}:${o.value}`} value={o.value}>{o.note ? `${o.label} (${o.note})` : o.label}</option>)}
        </Select>
      )}
    </div>
  )
}
