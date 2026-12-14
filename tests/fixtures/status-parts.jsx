import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Theme } from '@astryxdesign/core/theme'
import { bloxsmithHouseTheme } from '../../ui/generated/theme/bloxsmith-house.js'
import { ThemeProvider, useTheme } from '../../ui/src/lib/theme.jsx'
import { Empty, Skeleton, FetchError, FeedUnavailable } from '../../ui/src/components/ui.jsx'
import '../../ui/src/index.css'

function Fixture() {
  const { effective } = useTheme()
  const [retries, setRetries] = useState(0)
  return <Theme theme={bloxsmithHouseTheme} mode={effective}>
    <main style={{ padding: 20 }}>
      <section data-case="empty"><Empty>No networks found</Empty></section>
      <section data-case="rich"><Empty><div>Pick a network <button onClick={() => setRetries(n => n + 1)}>Choose network</button></div></Empty></section>
      <section data-case="default"><Skeleton /></section>
      <section data-case="short"><Skeleton h={72} /></section>
      <section data-case="css-height"><Skeleton h="8rem" /></section>
      <section data-case="error"><FetchError error="upstream timeout" stale what="IP spaces" /></section>
      <section data-case="feed"><FeedUnavailable reason="upstream timeout" label="Device list" onRetry={() => setRetries(n => n + 1)} /></section>
      <section data-case="denied"><FeedUnavailable reason={{ status: 403 }} /></section>
      <output aria-label="Retry count">{retries}</output>
      <button type="button">Next control</button>
    </main>
  </Theme>
}

// App pages arrive after the theme effect; this synchronous fixture must set
// the root mode first too, before useChartTheme reads the resolved colours.
document.documentElement.dataset.theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
createRoot(document.getElementById('root')).render(<ThemeProvider><Fixture /></ThemeProvider>)
