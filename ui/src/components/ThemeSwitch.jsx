import { useTheme } from '../lib/theme.jsx'

// The same three choices in the header and Settings: Light, Dark, Auto.
//
// It lives in its own file because it now has two homes: the header bar at
// desk widths, and the Settings sheet below `lg`, where the header folds it
// away. Both render the same component, so the two can never drift apart —
// and neither can be the "real" one that got fixed while the other rotted.
const SunIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </svg>
)
const MoonIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
  </svg>
)
const MonitorIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <rect x="2" y="3" width="20" height="14" rx="2" /><path d="M8 21h8M12 17v4" />
  </svg>
)

// Cycle the saved choice, so Auto stays a choice even when it resolves to dark.
// The icon shows the saved choice; the label names the next choice.
//
// Hidden under 380px: with a long tenant name and an update ready the bar is
// already 14px too wide at 360 and 320, and Settings still has the switch.
export function ThemeToggle({ className = '' }) {
  const { mode, setMode } = useTheme()
  const next = mode === 'light' ? 'dark' : mode === 'dark' ? 'system' : 'light'
  const label = next === 'system' ? 'Switch to Auto mode' : `Switch to ${next} mode`
  return (
    <button
      type="button"
      data-theme-toggle
      onClick={() => setMode(next)}
      title={label}
      aria-label={label}
      className={`hidden min-[380px]:inline-grid w-8 h-8 place-items-center rounded-control border border-border bg-field text-muted hover:text-txt hover:border-border-hover ${className}`}
    >
      {mode === 'light' ? <SunIcon /> : mode === 'dark' ? <MoonIcon /> : <MonitorIcon />}
    </button>
  )
}

export default function ThemeSwitch({ className = 'flex' }) {
  const { mode, setMode } = useTheme()
  const opts = [
    { id: 'light', Icon: SunIcon, label: 'Light' },
    { id: 'dark', Icon: MoonIcon, label: 'Dark' },
    { id: 'system', Icon: MonitorIcon, label: 'Auto' },
  ]
  return (
    <div className={`${className} items-center rounded-control border border-border bg-card p-0.5`}>
      {opts.map(({ id, Icon, label }) => (
        <button
          key={id}
          onClick={() => setMode(id)}
          title={label}
          aria-label={`${label} theme`}
          aria-pressed={mode === id}
          className={`w-6 h-6 rounded-control flex items-center justify-center ${
            mode === id ? 'bg-accent-muted text-txt' : 'text-dim hover:text-muted'
          }`}
        >
          <Icon />
        </button>
      ))}
    </div>
  )
}
