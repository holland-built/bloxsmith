import { useState } from 'react'
import { useApi } from '../../lib/api.js'
import { Card, FeedUnavailable, FOCUS_RING, Skeleton } from '../../components/ui.jsx'
import { licenceModel } from './licenceModel.js'
import { formatWhen } from '../../lib/dates.js'
import '../../components/RecordPanels.css'

const SERVERS = [
  ['protocol-self-managed', 'Self-managed protocol servers'],
  ['protocol-as-a-service', 'Protocol servers as a service'],
  ['nios', 'NIOS'],
]

function Reading({ pool, retry, loading }) {
  if (!pool || pool.availability === 'error') return (
    <div role="status" className="my-2">
      <div className="licence-reading">
        <span className="text-crit">couldn't read</span>
        <button type="button" className={`text-link ${FOCUS_RING}`} disabled={loading} onClick={retry}>{loading ? 'Trying again…' : 'Try again'}</button>
      </div>
      <p className="text-muted">{pool?.reason || 'Infoblox did not supply this reading.'}</p>
    </div>
  )
  return pool.availability === 'ok'
    ? <p className="tabular-nums"><strong className="licence-number">{pool.tokens.toLocaleString('en-GB')}</strong> tokens used</p>
    : <p>{pool.text}</p>
}

export default function LicenceUse({ panelId }) {
  const api = useApi('/api/csp/licence-use', { poll: 15 * 60 * 1000, waitForRefetch: true })
  const model = licenceModel(api.data)
  const pool = id => model.pools.find(item => item.id === id)
  const objects = pool('management-objects')
  const rows = api.data?.pools?.find(item => item.id === 'management-objects')?.rows ?? []
  const readable = model.pools.some(item => item.availability !== 'error')
  const empty = model.availability === 'empty'
  const dated = typeof model.asOf === 'string' && /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(model.asOf) && Number.isFinite(Date.parse(model.asOf))
  const [retrying, setRetrying] = useState([])
  const retry = async id => {
    setRetrying(ids => [...ids, id])
    try { await api.refetch() }
    finally { setRetrying(ids => ids.filter(item => item !== id)) }
  }
  const reading = id => <Reading pool={pool(id)} retry={() => retry(id)} loading={retrying.includes(id)} />

  return (
    <Card panelId={panelId} span={2} fit={false} title="Licence use" className="record-panel">
      <p className="text-muted mb-2">tokens used, by pool</p>
      {api.loading && !api.data ? <Skeleton h={220} /> : !readable ? (
        <FeedUnavailable label="Couldn't read licence use" reason={api.error?.message || api.data?.reason} onRetry={() => retry(null)} />
      ) : empty ? (
        <p role="status" className="py-3">Nothing on record yet. Infoblox has no token use on record in the last 7 days.</p>
      ) : (
        <>
          {api.error && <FeedUnavailable label="Couldn't refresh licence use" reason="Showing the previous readings." onRetry={() => retry(null)} />}
          <div>
            <section className="licence-pool" aria-label="Management">
              <div className="licence-reading"><h3 className="font-semibold">Management</h3>{reading('management')}</div>
              <p className="text-muted">purchased amount not available</p>
              <details>
                <summary className={FOCUS_RING}>What uses these tokens</summary>
                {!objects || objects.availability !== 'ok' ? reading('management-objects') : rows.length === 0 ? <p>No objects reported.</p> : (
                  <dl>{rows.map((row, index) => <div key={index}>
                    <dt>{[row.object_type, row.object_sub_type, row.category].filter(value => typeof value === 'string' && value).join(' · ') || 'Unlabelled objects'}</dt>
                    <dd className="tabular-nums shrink-0">{typeof row.tokens === 'number' && Number.isFinite(row.tokens) ? `${row.tokens.toLocaleString('en-GB')} tokens` : 'Not recorded'}</dd>
                  </div>)}</dl>
                )}
              </details>
            </section>
            <section className="licence-pool" aria-label="Servers">
              <h3 className="font-semibold">Servers</h3>
              {SERVERS.map(([id, name]) => <div key={id} className="mt-2" role="group" aria-label={name}>
                <div className="licence-reading"><span>{name}</span>{reading(id)}</div>
              </div>)}
              <p className="text-muted">purchased amount not available</p>
            </section>
            {['reporting', 'security'].map(id => <section key={id} className="licence-pool" aria-label={id === 'reporting' ? 'Reporting' : 'Security'}>
              <div className="licence-reading"><h3 className="font-semibold">{id === 'reporting' ? 'Reporting' : 'Security'}</h3>{reading(id)}</div>
              <p className="text-muted">purchased amount not available</p>
            </section>)}
          </div>
          <p className="text-muted mt-3">as of {dated ? <time dateTime={model.asOf} title={model.asOf}>{formatWhen(model.asOf)}</time> : model.asOf ?? 'time not supplied'}{model.asOf != null && ' (Management)'}{model.asOf != null && !dated && ' · timestamp format not supplied'}. Other pool dates are not supplied.</p>
        </>
      )}
    </Card>
  )
}
