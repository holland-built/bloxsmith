import { PartTicks } from './PartsMenu.jsx'

// Settings, Parts: the same four ticks as the header's menu.
export default function GroupSwitches() {
  return (
    <div className="flex flex-col gap-3">
      <PartTicks />
      <p className="text-note text-muted">Unticked, a part&apos;s tab goes and the server refuses its reads and changes. Nothing is deleted.</p>
    </div>
  )
}
