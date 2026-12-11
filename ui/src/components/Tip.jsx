import Tooltip from './ax/Tooltip.jsx'

// Keep the shared public props and all page callers on one tooltip wrapper.
export default function Tip(props) {
  return <Tooltip {...props} />
}
