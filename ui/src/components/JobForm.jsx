import { useState } from 'react'
import { useDraftAccount } from '../lib/draftAccount.js'

// A one-page form of a job: the account, and Start another, which opens an empty one.
export default function JobForm({ Form, start, ...props }) {
  const [n, setN] = useState(0)
  const account = useDraftAccount()
  return <Form key={n} {...props} start={n ? {} : start} account={account} onRestart={() => setN(n + 1)} />
}
