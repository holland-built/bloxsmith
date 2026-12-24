import { FOCUS_RING } from './ui.jsx'
import { accountWords, sure } from '../lib/realAccount.js'

const LINK = `text-link underline ${FOCUS_RING}`
const Fact = ({ name, children }) => <div className="flex flex-wrap gap-x-2 min-w-0"><dt className="text-muted">{name}</dt><dd className="min-w-0 font-semibold break-words">{children}</dd></div>

export default function RealAccount({ tenant }) {
  const t = sure(tenant)
  const { connection, account } = accountWords(t)
  return (
    <div className="flex text-copy text-txt mb-4 flex-col gap-2 p-3 border rounded-control is-review border-card-border bg-card" data-real-account={t?.read || 'checking'}>
      {t?.read === 'known' ? (
        <dl className="flex flex-wrap gap-x-6 gap-y-1"><Fact name="Connection">{connection}</Fact><Fact name="Account">{account}</Fact></dl>
      ) : t?.read === 'failed' ? (
        <p role="alert">Bloxsmith cannot tell which account this is, so nothing can be changed.{' '}
          <button type="button" className={LINK} onClick={t.reload}>Check again</button></p>
      ) : <p role="status">Checking which account this is…</p>}
    </div>
  )
}
