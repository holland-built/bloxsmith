// A short list of facts, one to a line: what it is, then its value. Empty ones
// are left out. Drawn by tabs/reserve-ip.css.
export default function Facts({ rows }) {
  return <dl className="ip-facts">{rows.filter(([, v]) => v || v === 0).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
}
