import { useRef, useState } from 'react'
import { workbookNames, searchNames, exampleSites, exampleStates, needsReviewCount } from '../lib/protectedNamesComparison.js'
import { MACHINE_TEXT } from '../lib/machineText.js'
import './ProtectedNamesComparison.css'

function ExampleState({ value }) {
  const tone = value.startsWith('In use') ? 'in_use' : value === 'Open' ? 'open' : value === 'Protected' ? 'owned' : 'unchecked'
  return <span className={`pn-compare-state pn-${tone}`}>Example · {value}</span>
}

function WorkbookName({ row }) {
  return <th scope="row"><strong>{row.name}</strong><p>{row.category} · Workbook row {row.row}</p></th>
}

// Self-contained sample view: no account, report, or write handlers are accepted.
export default function ProtectedNamesComparison() {
  const [view, setView] = useState('overview')
  const [site, setSite] = useState('Boston')
  const detailsRef = useRef(null)
  const [siteQuery, setSiteQuery] = useState('')
  const [gridQuery, setGridQuery] = useState('')
  const overview = view === 'overview'
  const query = overview ? siteQuery : gridQuery
  const rows = searchNames(query)
  const search = <div className="pn-compare-search">
    <label>{overview ? 'Find a protected name' : 'Find a name'}
      <input {...MACHINE_TEXT} type="search" value={query} onChange={event => (overview ? setSiteQuery : setGridQuery)(event.target.value)} />
    </label>
    <span role="status">{rows.length} of {workbookNames.length} entries</span>
  </div>

  return <details open className="pn-box pn-compare">
    <summary>Site comparison · Sample data</summary>
    <section aria-label="Sample site comparison">
      <p className="pn-compare-notice">Demo data only; no Infoblox settings are changed. No live NIOS checks. All site and system results below are examples.</p>
      <div className="pn-row pn-compare-views" role="group" aria-label="Comparison view">
        <button type="button" aria-pressed={overview} onClick={() => setView('overview')}>Site overview</button>
        <button type="button" aria-pressed={!overview} onClick={() => setView('grid')}>Name grid</button>
      </div>
      {overview ? <div className="pn-compare-layout">
        <section className="pn-box" aria-label="Sites and systems">
          <h2>Sites and systems</h2>
          <p>Choose a site to inspect its example results for each name.</p>
          <div className="pn-compare-scroll">
            <table className="pn-compare-table" aria-label="Example sites">
              <thead><tr><th scope="col">Site</th><th scope="col">NIOS Grid</th><th scope="col">Universal DDI</th><th scope="col">Needs review</th></tr></thead>
              <tbody>{exampleSites.map(example => <tr key={example.name} className={site === example.name ? 'pn-compare-selected' : ''}>
                <th scope="row"><button type="button" aria-pressed={site === example.name} onClick={() => {
                  setSite(example.name)
                  detailsRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
                }}>{example.name}</button></th>
                <td data-label="NIOS Grid">Example · {example.nios}</td>
                <td data-label="Universal DDI">Example · {example.uddi}</td>
                <td data-label="Needs review">{needsReviewCount(example.name)} names</td>
              </tr>)}</tbody>
            </table>
          </div>
          <p>“Protected” illustrates a confirmed block or protected record. It does not report a check of your network.</p>
        </section>
        <section ref={detailsRef} className="pn-box" aria-label="Selected site details">
          <div className="pn-row pn-spread">
            <h2>{site} · Protected names</h2>
            <label className="pn-policy">Selected example site
              <select value={site} onChange={event => setSite(event.target.value)} aria-label="Selected example site">
                {exampleSites.map(example => <option key={example.name} value={example.name}>{example.name}</option>)}
              </select>
            </label>
          </div>
          <p>Compare the same workbook entries in NIOS and Universal DDI.</p>
          {search}
          <div className="pn-compare-scroll">
            <table className="pn-compare-table" aria-label="Selected site example names">
              <thead><tr><th scope="col">Name</th><th scope="col">Risk</th><th scope="col">NIOS</th><th scope="col">Universal DDI</th></tr></thead>
              <tbody>{rows.length ? rows.map(row => {
                const [nios, uddi] = exampleStates(row.name, site)
                return <tr key={row.row}>
                  <WorkbookName row={row} />
                  <td data-label="Risk">{row.risk}</td>
                  <td data-label="NIOS"><ExampleState value={nios} /></td>
                  <td data-label="Universal DDI"><ExampleState value={uddi} /></td>
                </tr>
              }) : <tr><td colSpan={4}>No matching workbook entries. Try another search.</td></tr>}</tbody>
            </table>
          </div>
          <p className="pn-compare-notice">Blocking lookups does not stop a device registering the name again.</p>
        </section>
      </div> : <section className="pn-box" aria-label="Names across every site">
        <h2>Names across every site</h2>
        <p>Each site has separate NIOS and Universal DDI examples.</p>
        {search}
        <div className="pn-compare-scroll">
          <table className="pn-compare-table pn-compare-matrix" aria-label="Example names across every site">
            <thead>
              <tr><th scope="col" rowSpan={2}>Name</th><th scope="col" rowSpan={2}>Risk</th>{exampleSites.map(example => <th key={example.name} scope="colgroup" colSpan={2}>{example.name}</th>)}</tr>
              <tr>{exampleSites.flatMap(example => ['NIOS', 'UDDI'].map(product => <th key={`${example.name}-${product}`} scope="col">{product}</th>))}</tr>
            </thead>
            <tbody>{rows.length ? rows.map(row => <tr key={row.row}>
              <WorkbookName row={row} />
              <td data-label="Risk">{row.risk}</td>
              {exampleSites.flatMap(example => exampleStates(row.name, example.name).map((value, index) => <td key={`${example.name}-${index}`} data-label={`${example.name} · ${index ? 'UDDI' : 'NIOS'}`}><ExampleState value={value} /></td>))}
            </tr>) : <tr><td colSpan={8}>No matching workbook entries. Try another search.</td></tr>}</tbody>
          </table>
        </div>
      </section>}
      <p>Workbook list: {workbookNames.length} entries across 211 distinct names. Search includes category, severity, risk type, use, and mitigation class.</p>
    </section>
  </details>
}
