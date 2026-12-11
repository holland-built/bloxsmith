import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Theme } from '@astryxdesign/core/theme'
import { bloxsmithHouseTheme } from '../../ui/generated/theme/bloxsmith-house.js'
import Switch from '../../ui/src/components/ax/Switch.jsx'
import '../../ui/src/index.css'

function Fixture() {
  const [checked, setChecked] = useState(false)
  return <Theme theme={bloxsmithHouseTheme} mode="dark">
    <main style={{ padding: 100 }}>
      <Switch checked={checked} onChange={setChecked} label="Notifications" description="Account updates"
        disabled disabledMessage="Only an admin can change this" />
      <button type="button">Next control</button>
    </main>
  </Theme>
}

createRoot(document.getElementById('root')).render(<Fixture />)
