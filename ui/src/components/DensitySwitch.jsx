import { DENSITIES, setDensity, useDensity } from '../lib/density.js'
import SegmentedControl from './ax/SegmentedControl.jsx'

// Sibling of ThemeSwitch, deliberately the same pill: both are whole-app modes
// that persist, so a second shape would imply a second kind of thing. Two cells
// instead of three, because density has no "system" to defer to.
//
// Like ThemeSwitch it lives in its own file and has two homes — the header bar
// at desk widths, and the Settings sheet below `lg` where the header folds it
// away — so neither can be the "real" one that gets fixed while the other rots.
//
// The icons say what the control does rather than naming it: three rows with
// air around them, three rows without. Same 24-box, same stroke weight, same
// three lines — only the spacing differs, which is the only thing the setting
// changes.
const ComfortableIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <path d="M4 5h16M4 12h16M4 19h16" />
  </svg>
)
const CompactIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <path d="M4 8h16M4 12h16M4 16h16" />
  </svg>
)

const ICONS = { comfortable: ComfortableIcon, compact: CompactIcon }
const LABELS = { comfortable: 'Comfortable', compact: 'Compact' }

export default function DensitySwitch({ className = 'flex' }) {
  const density = useDensity()
  return <SegmentedControl className={className} label="Density" value={density} onChange={setDensity}
    options={DENSITIES.map(id => {
      const Icon = ICONS[id]
      return { value: id, icon: <Icon />, label: `${LABELS[id]} density`, title: `${LABELS[id]} spacing` }
    })} />
}
