import { useState } from 'react'
import { setView } from '../lib/view.js'
import { CardGrid } from './ui.jsx'
// The look is Networks and DHCP's, where the folds were first built.
import '../tabs/Network.css'

// Novice: every other panel of a page behind its name. `note` is said on the
// closed name when the panel holds something that must not wait to be opened.
// Once drawn, the panel stays, so closing the name loses nothing typed in it.
export function PanelFold({ name, note, children }) {
  const [drawn, setDrawn] = useState(false)
  return (
    <details className="net-fold" onToggle={(e) => { if (e.currentTarget.open) setDrawn(true) }}>
      <summary>{name}{note && <span className="net-fold-failed">{note}</span>}</summary>
      {drawn && <CardGrid>{children}</CardGrid>}
    </details>
  )
}

export function PanelFolds({ children }) {
  return (
    <div className="net-folds">
      {children}
      <p className="net-more">
        To see every panel at once, or move, resize or hide one,{' '}
        <button type="button" className="text-link underline underline-offset-2" onClick={() => setView('advanced')}>switch to Advanced</button>.
      </p>
    </div>
  )
}
