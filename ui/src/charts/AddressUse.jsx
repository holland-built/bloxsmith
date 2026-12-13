import ShareBar from './ShareBar.jsx'
import { addressSquareLimit, rowColour } from './chartList.js'
import { printed } from './chartLayout.js'

// How full one network is: a square for each address while they can be told
// apart, the share bar above that. A square is an amount, not an address, so
// none of them is named. Counts that cannot be right draw nothing.
export default function AddressUse({ label, data = [] }) {
  const row = data[0]
  if (!row || !Number.isInteger(row.value) || !Number.isInteger(row.total) || row.total < 1 || row.value < 0 || row.value > row.total) return null
  const free = row.total - row.value
  const colour = rowColour(row, 'addressUse')
  const squares = row.total <= addressSquareLimit
  return <div className="chart-drawing chart-addresses">
    {squares ? (
      <div className="chart-address-squares" role="img" aria-label={`${label} chart`} aria-description={`${row.name}: ${printed(row.value)} of ${printed(row.total)} used, ${printed(free)} free.`}>
        {Array.from({ length: row.total }, (_, i) => i < row.value
          ? <i key={i} style={{ background: colour }} />
          : <i key={i} data-free="" />)}
      </div>
    ) : <ShareBar label={label} data={data} />}
    <div className="chart-address-key">
      <span>{squares && <i aria-hidden="true" style={{ background: colour }} />}{printed(row.value)} of {printed(row.total)} used</span>
      <span>{squares && <i aria-hidden="true" data-free="" />}{printed(free)} free</span>
    </div>
  </div>
}
