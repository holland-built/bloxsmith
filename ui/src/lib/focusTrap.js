// Keeps Tab inside a dialog. Every dialog in the app used to carry its own copy
// of this; one copy means a fix lands everywhere at once.
//
// The list of controls is read on every press, not captured on open, because
// dialogs add and remove controls while they are open (a preview image, a
// confirm step, a section switch).
export const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

// Call from the dialog's onKeyDown with the dialog panel element. Only the two
// ends need handling: everything between them is the browser's own Tab order.
// Shift+Tab from the panel itself (where focus lands on open) goes to the last
// control. A dialog with no visible control keeps focus on the panel.
export function trapTab(e, panel) {
  if (e.key !== 'Tab' || !panel) return
  const items = [...panel.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null && el.tabIndex >= 0)
  if (!items.length) {
    e.preventDefault()
    panel.focus()
    return
  }
  const first = items[0]
  const last = items[items.length - 1]
  const cur = panel.ownerDocument.activeElement
  if (e.shiftKey && (cur === first || cur === panel)) {
    e.preventDefault()
    last.focus()
  } else if (!e.shiftKey && cur === last) {
    e.preventDefault()
    first.focus()
  }
}

// The usual dialog keys: Escape closes, Tab stays inside. Escape is stopped
// here so it cannot also reach App.jsx's document-level Escape, which belongs
// to the group menus.
export function dialogKeyDown(e, panel, onClose) {
  if (e.key === 'Escape') {
    e.stopPropagation()
    onClose()
    return
  }
  trapTab(e, panel)
}

// A page that finishes loading underneath Help must leave focus in the dialog.
export function focusPageHeading(heading) {
  if (!heading || heading.ownerDocument.querySelector('[aria-modal="true"]')) return
  // So must a page that comes back while its own tick is being pressed in Parts and settings.
  const inUse = heading.ownerDocument.activeElement?.closest?.('[role="dialog"]')
  if (inUse && !inUse.contains(heading)) return
  heading.tabIndex = -1
  // A page that has only just opened has no keyboard user to show the place to
  // yet, and a box round its title reads as a fault. Any key or click ends that.
  heading.toggleAttribute('data-just-opened', heading.ownerDocument.defaultView?.navigator.userActivation?.hasBeenActive === false)
  heading.focus()
}

// The heading focus goes to when a job opens: the job's own, or the page title
// when the job's own is not drawn because the title already says it. None while
// the job's section is hidden: its step-by-step form moves focus itself.
export function visibleJobHeading(own, pageTitle) {
  if (!own || own.closest('section')?.hidden) return null
  return own.hidden || own.classList.contains('sr-only') ? pageTitle : own
}
