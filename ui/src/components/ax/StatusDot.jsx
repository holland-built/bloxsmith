import './badges.css'

// The live/down/wait dot beside the "Updated …" words. Drawn directly: Astryx's
// StatusDot would be fully restyled to the app's 7px --ov-* dot anyway, and
// loading it pulled in Astryx's tooltip code on every tab for no visible change.
// The adjacent words carry the status, so the dot is hidden from screen readers.
export default function StatusDot({ state = '' }) {
  return <span className={`ax-status-dot ov-live${state ? ` ${state}` : ''}`} aria-hidden="true" />
}
