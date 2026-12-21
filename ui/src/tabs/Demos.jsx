// Every demo in one table: what it shows, how far it is, and the one thing to do
// with it. Sample data changes nothing; the rest adds real items to the account.
import { lazy, Suspense } from 'react'
import { PageTitle } from '../components/kit.jsx'
import { useApi } from '../lib/api.js'
import { useDemoData } from '../lib/demoData.js'
import { examplesStatus, labStatus, networkStatus, NOT_CHECKED, serverStatus } from '../lib/demoStatus.js'
import { useHashParams } from '../lib/hash.js'
import { PRESENT, READINESS } from '../lib/presentLink.js'
import { sure } from '../lib/realAccount.js'
import { useReadOnly } from '../lib/writeTarget.js'
import '../components/automation.css'

const DemoViews = lazy(() => import('../components/DemoViews.jsx'))

function Row({ name, more, shows, status, action, href, remove }) {
  return (
    <tr>
      <th scope="row">{name}{more && <a className="calm-more" href={more[1]}>{more[0]}</a>}</th>
      <td>{shows}</td>
      <td data-demo-status="" className={status.tone === 'warn' ? 'calm-warn' : undefined}>{status.word}</td>
      <td className="calm-act">
        {status.built && remove && <a href={remove} aria-label={`Remove ${name}`}>Remove</a>}
        <a href={href} aria-label={`${action} ${name}`}>{action}</a>
      </td>
    </tr>
  )
}

function Table({ title }) {
  const tenant = sure(useReadOnly('demos'))
  const desk = useApi('/api/desk/runs')
  const regional = useApi('/api/demo/regional-job')
  const server = useApi('/api/demo/status')
  const lab = useApi('/api/lab/state')
  const examples = useDemoData()
  const account = tenant.read === 'known' ? tenant.name : 'the connected account'
  return (
    <div className="px-6 py-5 flex flex-col gap-4">
      <PageTitle>{title}</PageTitle>
      <table className="calm demo-table" data-page-index="demos">
        <thead><tr><th scope="col" className="demo-name">Demo</th><th scope="col">What it shows</th><th scope="col" className="demo-status">Status</th><th scope="col" className="demo-do"><span className="sr-only">Open</span></th></tr></thead>
        <tbody>
          <tr className="calm-group"><th scope="rowgroup" colSpan={4}>Sample data<span>Changes nothing</span></th></tr>
          <Row name="Customer demo" more={[READINESS.label, READINESS.url]} shows="10-minute walkthrough" status={NOT_CHECKED} action="Present" href={PRESENT.url} />
          <Row name="Risky names" shows="Fix a name conflict" status={NOT_CHECKED} action="Start" href="#protected-demo" />
        </tbody>
        <tbody>
          <tr className="calm-group"><th scope="rowgroup" colSpan={4}>Real account<span>Adds items to {account}</span><span className="calm-warn">Use a separate demo account, never a customer’s</span></th></tr>
          <Row name="Demo network" more={['For one customer', '#demo-ready']} shows="Sites, zones and addresses" status={networkStatus(desk, regional.data?.job)} action="Build" href="#demo-data" remove="#demos?show=runs" />
          <Row name="DNS server" shows="A live server on Proxmox" status={serverStatus(server)} action="Build" href="#demo" remove="#demo" />
          <Row name="Lab" shows="Same network on site and in the cloud" status={labStatus(lab)} action="Build" href="#lab" remove="#lab" />
          <Row name="Personal examples" shows="A small network and zone with your name on them" status={examplesStatus(examples.data)} action="Open" href="#demos?show=examples" />
        </tbody>
      </table>
      <p className="calm-foot"><a className="text-link" href="#demos?show=runs">Demos built and removed</a></p>
    </div>
  )
}

export default function Demos({ title }) {
  const { show } = useHashParams()
  if (['examples', 'runs'].includes(show)) return <Suspense fallback={<p role="status" className="px-6 py-5">Loading…</p>}><DemoViews key={show} show={show} /></Suspense>
  return <Table title={title} />
}
