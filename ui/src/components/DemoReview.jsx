import { useEffect } from 'react'
import DeskPreview from './DeskPreview.jsx'
import RealAccount from './RealAccount.jsx'
import { useApi } from '../lib/api.js'
import { demoStillGoing } from '../lib/demoGoing.js'
import { accountStop } from '../lib/realAccount.js'

// The check of Build a demo: the account it changes, then what it makes. Build
// is not offered for an unknown or another account, or while a demo is still
// being built, so one build is never started twice.
export default function DemoReview({ tenant, res, server, where, apply, children }) {
  const runs = useApi('/api/desk/runs')
  const wait = demoStillGoing(runs.data, tenant)
  const going = !!wait
  const { refetch } = runs
  useEffect(() => {
    if (!going) return undefined
    const t = setInterval(refetch, 20000)
    return () => clearInterval(t)
  }, [going, refetch])
  const stop = accountStop(tenant, res?.account)
  return (
    <>
      <RealAccount tenant={tenant} />
      {(stop || wait) && <p role="status" data-demo-wait="" className="mb-3 text-copy text-warn">{stop || wait}</p>}
      {runs.error && !runs.data && <p role="status" className="mb-3 text-note text-warn">Could not check whether another demo is being built.</p>}
      <DeskPreview kind="site" res={res} args={{ server }} where={where} apply={stop || wait || (runs.loading && !runs.data) ? null : apply}>{children}</DeskPreview>
    </>
  )
}
