import { useState } from 'react'
import { CardGrid } from './ui.jsx'

// One panel behind its name, for Novice. `asked` is an address that points at
// this panel (a link to one lease, or to one coverage gap): it opens by itself,
// and again for the next such address after somebody closed it. `failed` is said
// on the closed name when its numbers could not be read. Once drawn, the panel
// stays, so closing the name loses nothing typed in it. Styled in Network.css.
export default function PanelFold({ name, asked, failed, children }) {
  const [state, setState] = useState({ open: !!asked, drawn: !!asked, asked })
  if (asked !== state.asked) setState({ open: !!asked || state.open, drawn: !!asked || state.drawn, asked })
  return (
    <details className="net-fold" open={state.open} onToggle={(e) => { const open = e.currentTarget.open; setState((s) => ({ ...s, open, drawn: s.drawn || open })) }}>
      <summary>{name}{failed && <span className="net-fold-failed">{failed}</span>}</summary>
      {state.drawn && <CardGrid>{children}</CardGrid>}
    </details>
  )
}
