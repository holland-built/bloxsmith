import { Dialog } from '@astryxdesign/core/Dialog'
import { Drawer } from '@astryxdesign/core/Drawer'
import { DialogContent } from './Dialog.jsx'

export default function DialogSurface({ drawer, appearance, panel, content, focus, initialFocusRef, onClose, onKeyDown, ...aria }) {
  const Surface = drawer ? Drawer : Dialog
  return <Surface {...aria} ref={panel} isOpen onOpenChange={open => { if (!open) onClose() }}
    label={drawer ? aria['aria-label'] : undefined}
    experimental={drawer ? { isFullWidthOnMobile: true } : undefined}
    role="dialog" aria-modal="true" tabIndex={-1} padding={0}
    className={`ax-dialog ax-dialog--${appearance}`} data-ax-overlay="ready" onKeyDown={onKeyDown}>
    <DialogContent {...{ panel, content, focus, initialFocusRef }} />
  </Surface>
}
