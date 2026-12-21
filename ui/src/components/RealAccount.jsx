import { FOCUS_RING } from './ui.jsx'
import { accountWords, sure } from '../lib/realAccount.js'

const LINK = `text-link underline ${FOCUS_RING}`
const Fact = ({ name, children }) => <div className="flex flex-wrap gap-x-2 min-w-0"><dt className="text-muted">{name}</dt><dd className="min-w-0 font-semibold break-words">{children}</dd></div>

// The account a demo job would change. With `note` it is the "Real changes"
// warning at the top of a page, as plain amber words; without it, the box a review shows.
export default function RealAccount({ tenant, note = '' }) {
  const t = sure(tenant)
  const { connection, account } = accountWords(t)
  return (
    <div className={`flex text-copy text-txt mb-4 ${note ? 'flex-wrap items-baseline gap-x-6 gap-y-1' : 'flex-col gap-2 p-3 border rounded-control is-review border-card-border bg-card'}`} data-real-account={t?.read || 'checking'}>
      {note && <p className="text-warn"><strong>Real changes.</strong> {note} Use a separate demo account, never a customer’s.</p>}
      {t?.read === 'known' ? (
        <dl className="flex flex-wrap gap-x-6 gap-y-1"><Fact name="Connection">{connection}</Fact><Fact name="Account">{account}</Fact></dl>
      ) : t?.read === 'failed' ? (
        <p role="alert">Bloxsmith cannot tell which account this is, so nothing can be changed.{' '}
          <button type="button" className={LINK} onClick={t.reload}>Check again</button></p>
      ) : <p role="status">Checking which account this is…</p>}
    </div>
  )
}
