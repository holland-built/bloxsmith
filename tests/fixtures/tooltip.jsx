import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Theme } from '@astryxdesign/core/theme'
import { bloxsmithHouseTheme } from '../../ui/generated/theme/bloxsmith-house.js'
import Tip from '../../ui/src/components/Tip.jsx'
import '../../ui/src/index.css'

function Fixture() {
  const [escapes, setEscapes] = useState(0)
  return <Theme theme={bloxsmithHouseTheme} mode="light">
    <main style={{ padding: 16 }}>
      <dialog open onKeyDown={event => { if (event.key === 'Escape') setEscapes(n => n + 1) }}>
        <p id="existing-description">Existing description.</p>
        <Tip as="button" type="button" aria-label="Help" aria-describedby="existing-description"
          tip="The same tooltip text while loading and after it loads.">Help</Tip>
        <output aria-label="Dialog escapes">{escapes}</output>
        <Tip as="div" tip={null} className="empty-tip" data-testid="empty">No tip</Tip>
        <button type="button">Next control</button>
      </dialog>
    </main>
  </Theme>
}

createRoot(document.getElementById('root')).render(<Fixture />)
