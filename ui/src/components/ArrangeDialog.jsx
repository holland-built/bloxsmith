import { useEffect, useRef, useState } from 'react'
import { dialogKeyDown } from '../lib/focusTrap.js'
import { insertionIndex } from '../lib/layout.js'
import { overlayEl } from '../lib/overlayEl.js'

// The sentences that explain reorder, resize, hide and auto-save. They live
// here rather than in panelHelp.js because they are facts about the LAYOUT
// SYSTEM, not about a panel: which grids are managed can change, and 96
// hand-copied sentences would go stale the moment one did. Still ONE string in
// ONE place, still generated from the same truth — only the place it is read
// has moved.
//
// SAID ONCE PER PAGE, NOT ONCE PER PANEL. Until 2026-08-09 Card appended these
// to EVERY managed panel's help, so the same ~60 words printed 83 times on a
// tab, under text that was otherwise about that one panel. Reported as "dont
// need that every time". They now render only inside the "Arrange this page"
// window — where somebody is standing precisely when they want to know how
// arranging works — folded into the footer line that already said changes save
// themselves, so the window gains one paragraph rather than stacking two.
//
// TWO PARTS, BECAUSE THEY ARE NOT TRUE OF THE SAME PAGES. Moving needs another
// panel to move past; resizing, auto-save and hiding do not. On a grid showing
// one panel (#editor did, until 2026-11-11) the move sentence was describing a
// gesture the operator could not perform — and the Move button it names is not
// rendered there either. The gate is `items.length > 1`, which is the same
// count CardGrid's `reorderable` uses (arrangeItems is the order minus the
// hidden tiles) AND the same one that decides whether the rows in this window
// are draggable at all, so the copy and the chrome cannot disagree.
const LAYOUT_HELP_MOVE =
  'Drag a row up or down to change the order, or use the buttons. On the page ' +
  'itself, open a panel’s ⋯ menu and drag Move.'

const LAYOUT_HELP_REST =
  'Drag a panel’s right edge to make it wider or narrower. Take off the page, in a ' +
  'panel’s ⋯ menu, hides it, and the list here puts it back at the end. Changes here save ' +
  'right away — there is no Save button.'

// ---------- "Arrange this page" ----------
//
// A VIEW OF THE GRID'S STATE, NEVER A COPY OF IT. Every button here calls
// straight back into CardGrid's helpers, which call ctx.apply(next, true) —
// the one commit path. There is no draft order in this component, no Save
// button and no second place that writes, so the popup cannot drift from the
// page behind it and there is nothing to reconcile when it closes.
//
// THE MODAL MACHINERY IS COPIED FROM HeaderHelp.jsx, NOT INVENTED. Dialog role,
// focus onto the panel rather than onto its first button, a Tab trap re-read on
// every press, Escape stopped so it cannot also reach App.jsx's document-level
// Escape (which belongs to the nav menus). That file's own comment says a
// second, subtly different dialog is the version that rots, so this one follows
// it line for line.
//
// ONE DELIBERATE DIFFERENCE: HeaderHelp's background is made `inert` by
// App.jsx, which owns the flag. This dialog is opened from inside the tab
// content that App.jsx's inert wrapper contains, so it cannot set that flag on
// its own ancestor without editing App.jsx. The Tab trap below is what holds
// focus instead — stated rather than left as a silent gap.
//
// FOCUS RETURN is owned here rather than by the caller, because unlike
// HeaderHelp this component's trigger button stays mounted the whole time: the
// strip keeps rendering behind the popup, so the button is still there to
// receive focus when the popup goes.
export default function ArrangeDialog({ items, hiddenTiles, nameOf, onMove, onDrop, onTakeOff, onPutBack, onClose }) {
  const panelRef = useRef(null)

  // Focus goes to the panel, not to its ✕: what a screen reader then reads is
  // the dialog and its name, rather than "Close button" with no idea what would
  // be closed. Same choice, same reason, as the settings sheet.
  useEffect(() => { panelRef.current?.focus() }, [])

  // WHERE FOCUS GOES AFTER A BUTTON DOES ITS JOB. Every action here re-orders
  // or re-sections the rows, and React moving a focused node between parents
  // drops focus to <body> — which would dump a keyboard user out of the popup
  // mid-task, once per press. So each handler names the control it wants focus
  // on afterwards, and this effect puts it there once the new rows exist.
  // The fallback matters: Move up on the row that just reached the top leaves
  // its own button disabled, so focus lands on that row's Move down instead.
  const refocusRef = useRef(null)
  useEffect(() => {
    const wanted = refocusRef.current
    if (!wanted) return
    refocusRef.current = null
    const panel = panelRef.current
    if (!panel) return
    for (const sel of wanted) {
      if (!sel) continue
      const el = panel.querySelector(sel)
      if (el && !el.disabled) {
        el.focus()
        return
      }
    }
    panel.focus()
  })

  const act = (run, ...refocus) => {
    refocusRef.current = refocus
    run()
  }

  // ---- drag a row to a new position ----
  //
  // WHY THE BUTTONS STAYED. Dragging is the fast way for a pointer; it is no
  // way at all for a keyboard, a screen reader or a shaky hand. Move up / Move
  // down are still the whole feature for those, so this is added ALONGSIDE
  // them and neither route knows about the other — both end at the grid's one
  // ctx.apply(next, true).
  //
  // ONLY THE ORDERED SECTION IS DRAGGABLE. The rows under "Off this page" get
  // no handler and no [data-arrange-row], so there is no gesture that can put a
  // hidden tile into the ranked list. `order` and `layout.hidden` are separate
  // fields in the saved blob, and a hidden tile with a rank is a state the grid
  // itself can never produce.
  const dragCancelRef = useRef(null)
  // A drag released over the backdrop would otherwise fire a click there and
  // close the window on the operator mid-task. Cleared on the next task, i.e.
  // after that click has been and gone.
  const swallowClickRef = useRef(false)
  const [dragId, setDragId] = useState(null)

  // A drag left running when the popup unmounts — Escape, or the tab changing
  // under it — must not leave its insertion line behind on <body>.
  useEffect(() => () => dragCancelRef.current?.(), [])

  // WHICH SLOT THE POINTER IS ASKING FOR, and the reason there is no counting
  // loop here. insertionIndex (lib/layout.js) already answers exactly this
  // question for the grid, where the items sit side by side; this list is the
  // same problem rotated 90°, so the rects are handed to it TRANSPOSED — each
  // row's top/bottom goes in as left/right, and the pointer's y goes in as x.
  // Every rect then falls into its "these two are on the same row, so the
  // midpoint decides" branch, which is precisely the rule a single column
  // needs: count the rows whose middle the pointer has passed.
  const rowSlot = (rects, y) =>
    insertionIndex(rects.map((r) => ({ top: 0, bottom: 0, left: r.top, right: r.bottom })), y, 0)

  const onRowPointerDown = (e, id) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    // A press on one of the row's own buttons is a click on that button.
    if (e.target.closest('button')) return
    // Keeps the press from blurring whatever inside the dialog currently holds
    // focus. Without it, focus falls to <body> and the Tab trap below — which
    // reasons about first/last — has nothing sensible to trap.
    e.preventDefault()

    const rowEl = e.currentTarget
    const startY = e.clientY
    let started = false
    let line = null
    let target = 0
    const ac = new AbortController()
    const { signal } = ac

    // Re-read on every move rather than cached at the start: the popup is
    // scrollable, and a stale rect aims the drop at the wrong slot.
    const rowRects = () =>
      [...(panelRef.current?.querySelectorAll('[data-arrange-row]') ?? [])].map((el) =>
        el.getBoundingClientRect(),
      )

    const begin = () => {
      started = true
      setDragId(id)
      // z-index 210 clears the dialog's own z-[200]; overlayEl writes 60 first
      // and the later declaration in the same inline style wins.
      line = overlayEl(
        'data-arrange-insert-line',
        'height:3px;border-radius:var(--radius-mark);background:var(--color-accent-mark);z-index:210;',
      )
      document.body.style.userSelect = 'none'
      dragCancelRef.current = () => finish(false)
    }

    const placeLine = (idx, rects) => {
      if (!rects.length) return
      const last = idx >= rects.length
      const r = rects[last ? rects.length - 1 : idx]
      line.style.left = `${r.left}px`
      line.style.width = `${r.width}px`
      line.style.top = `${(last ? r.bottom : r.top) - 1}px`
    }

    function finish(commit) {
      ac.abort()
      dragCancelRef.current = null
      if (line) line.remove()
      document.body.style.userSelect = ''
      if (!started) return
      setDragId(null)
      swallowClickRef.current = true
      setTimeout(() => { swallowClickRef.current = false }, 0)
      if (!commit) return
      // Through act(), exactly as every button here does: the rows re-sort
      // under the drop, and naming where focus should land afterwards is what
      // keeps a keyboard user inside the window.
      act(() => onDrop(id, target), `[data-arrange="up:${id}"]`, `[data-arrange="down:${id}"]`)
    }

    rowEl.addEventListener(
      'pointermove',
      (ev) => {
        if (!started) {
          // Below the threshold this is still a press, not a drag.
          if (Math.abs(ev.clientY - startY) < 4) return
          begin()
        }
        const rects = rowRects()
        target = rowSlot(rects, ev.clientY)
        placeLine(target, rects)
      },
      { signal },
    )
    rowEl.addEventListener('pointerup', () => finish(true), { signal })
    rowEl.addEventListener('pointercancel', () => finish(false), { signal })
    try {
      rowEl.setPointerCapture(e.pointerId)
    } catch {
      // Best-effort, as everywhere else in this file: the listeners work without it.
    }
  }

  const onKeyDown = (e) => {
    // A drag still in flight is abandoned rather than committed, the same way
    // Escape abandons a keyboard move: nothing was saved on the way here.
    if (e.key === 'Escape') dragCancelRef.current?.()
    dialogKeyDown(e, panelRef.current, onClose)
  }

  const rowBtn =
    'cursor-pointer rounded-control border border-border bg-card px-1.5 py-0.5 text-note leading-none text-muted hover:text-field-txt hover:border-border-hover disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:text-muted disabled:hover:border-border'

  return (
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center bg-[var(--color-scrim)] px-4"
      // Clicking the backdrop closes the window — unless the "click" is the
      // tail of a drag that happened to be released out here, which is a move,
      // not a dismissal.
      onClick={() => { if (!swallowClickRef.current) onClose() }}
      onKeyDown={onKeyDown}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="arrange-title"
        data-arrange-dialog=""
        tabIndex={-1}
        className="w-[460px] max-w-full max-h-[80vh] overflow-y-auto bg-card border border-card-border rounded-surface shadow-[var(--shadow-overlay)] p-5 outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center mb-4">
          <h2 id="arrange-title" className="text-copy font-semibold">Arrange this page</h2>
          <span className="flex-1" />
          <button type="button" className="text-muted text-copy cursor-pointer" onClick={onClose} aria-label="Close">✕</button>
        </div>

        <h3 className="text-note font-semibold text-field-txt mb-1.5">On this page</h3>
        {items.length === 0 ? (
          <p className="m-0 mb-4 text-note text-muted">Every panel is off the page right now.</p>
        ) : (
          <ul className="m-0 mb-4 list-none p-0">
            {items.map((id, i) => (
              // A list of one has nowhere to drag to, so it gets no grip, no
              // grab cursor and no handler — the same rule the grid's own ⠿
              // handle follows on a one-panel tab, and for the same reason: an
              // affordance for a gesture that cannot do anything is a lie.
              <li
                key={id}
                {...(items.length > 1
                  ? { 'data-arrange-row': id, onPointerDown: (e) => onRowPointerDown(e, id) }
                  : null)}
                className={`flex items-center gap-1.5 py-1 border-b border-line-2 last:border-b-0 ${
                  items.length > 1 ? 'cursor-grab' : ''
                } ${dragId === id ? 'opacity-40' : ''}`}
              >
                {/* The affordance, and it is only that — the row itself is the
                    drag surface, so nobody has to hit a 10px target to move a
                    panel. Hidden from assistive tech: it names no action a
                    keyboard user can take, and the two Move buttons beside it
                    do. */}
                {items.length > 1 && (
                  <span aria-hidden="true" className="select-none text-dim text-note leading-none">⠿</span>
                )}
                <span data-arrange-name="" className="flex-1 min-w-0 truncate text-note text-field-txt">{nameOf(id)}</span>
                {/* DISABLED, never missing. A button that vanishes at the top
                    of the list moves every other button under the pointer and
                    out from under the keyboard, and gives no answer to "why
                    can't I move this one up". */}
                <button
                  type="button"
                  data-arrange={`up:${id}`}
                  disabled={i === 0}
                  // Every row's button says the same two words, so the name a
                  // screen reader or a voice-control user gets has to carry the
                  // panel. It STARTS with the visible words, which is what keeps
                  // WCAG 2.5.3 Label in Name true and "click Move up" working.
                  aria-label={`Move up: ${nameOf(id)}`}
                  onClick={() => act(() => onMove(id, -1), `[data-arrange="up:${id}"]`, `[data-arrange="down:${id}"]`)}
                  className={rowBtn}
                >
                  Move up
                </button>
                <button
                  type="button"
                  data-arrange={`down:${id}`}
                  disabled={i === items.length - 1}
                  aria-label={`Move down: ${nameOf(id)}`}
                  onClick={() => act(() => onMove(id, 1), `[data-arrange="down:${id}"]`, `[data-arrange="up:${id}"]`)}
                  className={rowBtn}
                >
                  Move down
                </button>
                <button
                  type="button"
                  data-arrange={`off:${id}`}
                  aria-label={`Take off the page: ${nameOf(id)}`}
                  onClick={() => act(() => onTakeOff(id), `[data-arrange="back:${id}"]`)}
                  className={rowBtn}
                >
                  Take off the page
                </button>
              </li>
            ))}
          </ul>
        )}

        {/* Only when there is something off the page. An empty "Off this page"
            heading on every tidy tab is a section that says nothing. */}
        {hiddenTiles.length > 0 && (
          <>
            <h3 className="text-note font-semibold text-field-txt mb-1.5">Off this page</h3>
            <ul className="m-0 mb-4 list-none p-0">
              {hiddenTiles.map((tile) => (
                <li key={tile.id} className="flex items-center gap-1.5 py-1 border-b border-line-2 last:border-b-0">
                  <span data-arrange-name="" className="flex-1 min-w-0 truncate text-note text-field-txt">{tile.name}</span>
                  <button
                    type="button"
                    data-arrange={`back:${tile.id}`}
                    aria-label={`Put back on the page: ${tile.name}`}
                    onClick={() => act(() => onPutBack(tile.id), `[data-arrange="off:${tile.id}"]`)}
                    className={rowBtn}
                  >
                    Put back on the page
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}

        {/* THE ONE PLACE THE LAYOUT SYSTEM IS EXPLAINED. Says the drag exists,
            because a ⠿ on a row does not say it to anyone who has not already
            met the pattern; says resize and hide, which are otherwise invisible
            (the resize hotspot is opacity-0 until hover); and says nothing
            needs saving. Generated from the same gate as the rows above, so a
            window listing one panel never promises a reorder. */}
        <p className="m-0 text-note text-muted">
          {items.length > 1 ? `${LAYOUT_HELP_MOVE} ${LAYOUT_HELP_REST}` : LAYOUT_HELP_REST}
        </p>
      </div>
    </div>
  )
}
