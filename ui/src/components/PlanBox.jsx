import { lazy, Suspense, useState } from 'react'
import Button from './ax/Button.jsx'
import TextInput from './ax/TextInput.jsx'
import { COLORS, FIELD_CLS } from './ui.jsx'
import { failureText } from '../lib/api.js'
import { authFetch } from '../lib/authFetch.js'

const PlanResults = lazy(() => import('./PlanResults.jsx'))

// Describe it in one sentence: the AI suggests which jobs and fills in what it
// can. It builds nothing. Each job opens in its form for the person to check,
// preview and build.
export default function PlanBox({ onOpen }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [plan, setPlan] = useState(null)
  const [error, setError] = useState(null)
  const off = busy || !text.trim()
  async function ask(e) {
    e.preventDefault()
    if (!text.trim()) return
    setBusy(true)
    setError(null)
    setPlan(null)
    const r = await authFetch('/api/desk/plan', { method: 'POST', body: JSON.stringify({ sentence: text.trim() }) })
    setBusy(false)
    if (!r.ok) setError(r.data?.error || failureText(r.status, 'plan this job'))
    else setPlan(r.data)
  }
  return (
    <div className="flex flex-col gap-2">
      <form className="flex flex-wrap items-center gap-2" onSubmit={ask}>
        <label htmlFor="automate-describe" className="text-copy w-full sm:w-auto">Describe the job</label>
        <TextInput id="automate-describe" className={`${FIELD_CLS} flex-1 min-w-0 basis-full sm:basis-48`} value={text}
          onChange={(e) => setText(e.target.value)} placeholder="e.g. a demo for acme-bank in Europe" />
        <Button type="submit" variant="primary" disabled={off} className="ax-button-field min-w-[7.5rem]" label={busy ? 'Planning…' : 'Plan it'} />
      </form>
      {error && <p role="alert" className="text-note" style={{ color: COLORS.crit }}>{error}</p>}
      {plan && <Suspense><PlanResults plan={plan} onOpen={onOpen} /></Suspense>}
    </div>
  )
}
