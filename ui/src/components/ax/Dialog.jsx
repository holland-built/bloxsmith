import { lazy, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import ControlBoundary from './ControlBoundary.jsx'
import { dialogKeyDown } from '../../lib/focusTrap.js'
import './Dialog.css'

const DialogSurface = lazy(() => import('./DialogSurface.jsx'))

// The portal stays mounted when the shell is replaced. Moving its host preserves
// field DOM, local component state, selection and scroll, even after a download fails.
export default function Dialog({ children, drawer = false, appearance, panelRef, initialFocusRef, onClose, opener: from, returnFocus = () => true, ...aria }) {
  const ownRef = useRef(null)
  const panel = panelRef || ownRef
  const [content] = useState(() => document.createElement('div'))
  const [opener] = useState(() => from || document.activeElement)
  const focus = useRef(null)
  const latestReturn = useRef(returnFocus)
  latestReturn.current = returnFocus
  content.className = 'ax-dialog-content'
  // True once the whole dialog is closing, as opposed to one shell replacing
  // the other while it stays open. Layout cleanup runs parent first, so the
  // stand-in reads it in its own cleanup. Reset on mount for StrictMode.
  const closing = useRef(false)
  useLayoutEffect(() => {
    closing.current = false
    return () => { closing.current = true }
  }, [])
  const [isClosing] = useState(() => () => closing.current)

  useEffect(() => () => {
    const restore = latestReturn.current()
    queueMicrotask(() => {
      if (restore && opener?.isConnected && (document.activeElement === document.body || content.contains(document.activeElement))) {
        opener.focus({ preventScroll: true })
      }
    })
  }, [content, opener])

  const onKeyDown = (event) => {
    // Prevent the native cancel as well as the app's document-level Escape.
    if (event.key === 'Escape') event.preventDefault()
    dialogKeyDown(event, panel.current, onClose)
  }
  const props = { ...aria, drawer, appearance, panel, content, focus, initialFocusRef, onClose, onKeyDown }
  return <>
    <ControlBoundary fallback={<PlainDialog {...props} isClosing={isClosing} />}>
      <DialogSurface {...props} />
    </ControlBoundary>
    {createPortal(<div className="ax-dialog-body" onKeyDown={onKeyDown}>{children}</div>, content)}
  </>
}

export function Drawer(props) { return <Dialog {...props} drawer /> }

// The focus a closing shell hands over: inside the contents, or on the shell's
// own panel (where focus lands on open when there is no initialFocusRef).
function saveFocus(focus, content, shell) {
  const active = document.activeElement
  if (content.contains(active) || (shell && active === shell)) focus.current = active
}

// The saved element, unless it was the old shell's panel, which is gone now.
const saved = focus => (focus.current?.isConnected ? focus.current : null)

// Both shells use this same mount point, outside the form's React tree. Capture
// focus before detaching the old shell; restore after Astryx calls showModal().
export function DialogContent({ panel, content, focus, initialFocusRef }) {
  const mountNode = useRef(null)
  const mount = useCallback(node => {
    mountNode.current = node
    if (!node) return
    node.append(content)
    // A shell swap while open (focus.current was saved by the old shell): the
    // old dialog is gone in this same commit, but Astryx opens the new one only
    // in its passive effect, a frame or more later. Until then focus sat on the
    // row behind the scrim, where Tab and Enter acted on the page. Open the new
    // host now and put focus back, so there is no moment outside the dialog.
    // Astryx sees its host already open and skips its own showModal.
    const host = node.closest('dialog')
    if (focus.current && host && !host.open) {
      host.showModal()
      const target = saved(focus) || host
      target.focus({ preventScroll: true })
    }
  }, [content, focus])
  useEffect(() => {
    // Drawer opens in a passive effect. Wait until that effect has run before
    // restoring the field, otherwise showModal() takes focus back from it.
    queueMicrotask(() => {
      if (!panel.current?.isConnected) return
      const target = saved(focus) || initialFocusRef?.current || panel.current
      target.focus({ preventScroll: true })
      focus.current = null
    })
  }, [panel, focus, initialFocusRef])
  useLayoutEffect(() => () => {
    saveFocus(focus, content, mountNode.current?.closest('dialog'))
  }, [content, focus])
  return <div className="ax-dialog-mount" ref={mount} />
}

function PlainDialog({ drawer: _drawer, appearance, panel, content, focus, initialFocusRef, onClose, onKeyDown, isClosing, ...aria }) {
  useLayoutEffect(() => {
    const node = panel.current
    // Already open when a swap opened it early (DialogContent's mount).
    if (!node.open) node.showModal()
    return () => {
      saveFocus(focus, content, node)
      // On a shell swap, leave the open stand-in for React to remove: close()
      // would hand focus to the row behind the scrim (and scroll to it) before
      // the new shell takes it back. Removal moves no focus.
      if (isClosing()) node.close()
    }
  }, [panel, content, focus, isClosing])
  return <dialog {...aria} ref={panel} role="dialog" aria-modal="true" tabIndex={-1}
    className={`ax-dialog ax-dialog--${appearance}`} data-ax-overlay="plain"
    onKeyDown={onKeyDown}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); onClose() }}
    onClick={event => {
      const box = event.currentTarget.getBoundingClientRect()
      if (event.target === event.currentTarget && (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom)) onClose()
    }}>
    <DialogContent {...{ panel, content, focus, initialFocusRef }} />
  </dialog>
}
