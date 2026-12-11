import { lazy, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import ControlBoundary from './ControlBoundary.jsx'
import { dialogKeyDown } from '../../lib/focusTrap.js'
import './Dialog.css'

const DialogSurface = lazy(() => import('./DialogSurface.jsx'))

// The portal stays mounted when the shell is replaced. Moving its host preserves
// field DOM, local component state, selection and scroll, even after a download fails.
export default function Dialog({ children, drawer = false, appearance, panelRef, initialFocusRef, onClose, returnFocus = () => true, ...aria }) {
  const ownRef = useRef(null)
  const panel = panelRef || ownRef
  const [content] = useState(() => document.createElement('div'))
  const [opener] = useState(() => document.activeElement)
  const focus = useRef(null)
  const latestReturn = useRef(returnFocus)
  latestReturn.current = returnFocus
  content.className = 'ax-dialog-content'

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
    <ControlBoundary fallback={<PlainDialog {...props} />}>
      <DialogSurface {...props} />
    </ControlBoundary>
    {createPortal(<div className="ax-dialog-body" onKeyDown={onKeyDown}>{children}</div>, content)}
  </>
}

export function Drawer(props) { return <Dialog {...props} drawer /> }

// Both shells use this same mount point, outside the form's React tree. Capture
// focus before detaching the old shell; restore after Astryx calls showModal().
export function DialogContent({ panel, content, focus, initialFocusRef }) {
  const mount = useCallback(node => {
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
      focus.current.focus({ preventScroll: true })
    }
  }, [content, focus])
  useEffect(() => {
    // Drawer opens in a passive effect. Wait until that effect has run before
    // restoring the field, otherwise showModal() takes focus back from it.
    queueMicrotask(() => {
      if (!panel.current?.isConnected) return
      const target = focus.current || initialFocusRef?.current || panel.current
      target.focus({ preventScroll: true })
      focus.current = null
    })
  }, [panel, focus, initialFocusRef])
  useLayoutEffect(() => () => {
    const active = document.activeElement
    if (content.contains(active)) focus.current = active
  }, [content, focus])
  return <div className="ax-dialog-mount" ref={mount} />
}

function PlainDialog({ drawer: _drawer, appearance, panel, content, focus, initialFocusRef, onClose, onKeyDown, ...aria }) {
  useLayoutEffect(() => {
    const node = panel.current
    // Already open when a swap opened it early (DialogContent's mount).
    if (!node.open) node.showModal()
    return () => {
      if (content.contains(document.activeElement)) focus.current = document.activeElement
      node.close()
    }
  }, [panel, content, focus])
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
