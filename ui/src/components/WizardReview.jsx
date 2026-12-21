import { createPortal } from 'react-dom'
import { FOCUS_RING, PreviewApply } from './ui.jsx'
import WizardAccess from './WizardAccess.jsx'
import './wizard-review.css'

// The review of a step-by-step job's write (Wizard.jsx): the permission, the
// preview and its outcome. Its own file, so the job chooser does not load it.
// PreviewApply still owns Apply, its change reference and its MCP/API line.
// They are only drawn in the wizard's footer (foot): what to read or fill in
// first above Back, and Apply itself where Next was.
export default function WizardReview({ id, flow, lookOnly, applyLabel, foot, action, account, granted }) {
  const placeApply = (apply) => (label) => action === 'apply' && foot && apply(label, (lines, button) =>
    <>{createPortal(lines, foot.firstChild)}{createPortal(button, foot.lastChild)}</>)
  const line = (words, props) => foot && createPortal(<p className="wizard-reason" {...props}>{words}</p>, foot.firstChild)
  const showAccess = () => foot.parentElement.querySelector('.wizard-access [role="switch"], .wizard-access button')?.focus()
  return <>
    {action === 'unread' && line('Could not check whether this account allows changes.', { role: 'alert' })}
    {action === 'off' && line(<>This account is look only.{' '}
      <button type="button" className={`text-link underline ${FOCUS_RING}`} onClick={showAccess}>Allow changes for {account || 'this account'}</button></>, { id: `${id}-off` })}
    {flow.doubt && action !== 'stuck' && flow.status !== 'applied' && line(flow.doubt)}
    {lookOnly && <WizardAccess again />}
    {granted && action !== 'stuck' && flow.status === 'idle' && !flow.error && <p role="status">{granted} Preview again before you apply.</p>}
    <PreviewApply {...flow} applyLabel={applyLabel} applyDisabled={!!(flow.readOnly || flow.applyDisabled)}
      applyNote={typeof flow.readOnly === 'string' ? `${flow.readOnly}, so nothing can be applied.` : undefined} part="outcome"
      error={flow.error} unclear={!!flow.doubt} message={flow.status === 'applied' ? flow.message : null}>
      {(apply) => flow.renderPreview ? flow.renderPreview(placeApply(apply)) : placeApply(apply)()}
    </PreviewApply>
    {flow.status === 'previewed' && !flow.stale && flow.recipe}
    {flow.status === 'busy' && <p role="status">{flow.busyLabel || 'Checking what will be made…'}</p>}
  </>
}
