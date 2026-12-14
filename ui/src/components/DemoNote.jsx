import RealAccount from './RealAccount.jsx'

// Build a demo: the account it changes, or (asked) that the job described a
// demo server, which still needs the person's own tick.
export default function DemoNote({ tenant, asked }) {
  if (asked) return <p className="text-note text-muted">The job you described asks for a demo server. Tick the box if you want it.</p>
  return <RealAccount tenant={tenant} note="Build a demo creates real items in Infoblox." />
}
