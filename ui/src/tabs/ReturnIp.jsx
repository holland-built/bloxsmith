// Return an IP, opened under its network's row (NetworkList.jsx) like Reserve
// next free. The address is typed, read and checked as it is typed, and Return
// sends the code that check gave. The checks and their words are the Return an
// IP page's (lib/returnAddress.js). `change` is the list's (useListChange), so
// how it ended is still said when the account is switched meanwhile.
import { useEffect, useRef, useState } from 'react'
import { Facts } from '../components/BeforeAfter.jsx'
import LinkedRecords from '../components/LinkedRecords.jsx'
import { ChangeInDoubt } from '../components/ListChange.jsx'
import TextInput from '../components/ax/TextInput.jsx'
import { classifyIndicator } from '../lib/indicator.js'
import { MACHINE_TEXT } from '../lib/machineText.js'
import { confirmDelete, whoMade } from '../lib/madeDelete.js'
import { useRefGate } from '../lib/refGate.js'
import { changeFailure, checkReturn, deleteFailure, readAddress } from '../lib/returnAddress.js'
import '../components/InlineChange.css'
import './ReturnIp.css'

const isIP = (v) => ['ipv4', 'ipv6'].includes(classifyIndicator(v)?.kind)
const orNone = (v) => (v === '' || v == null ? 'None' : String(v))

export default function ReturnIp({ row, named, target, change, close, listHref }) {
  const subnet = row.raw.id
  const [text, setText] = useState('')
  const [found, setFound] = useState(null) // { of, check, is, fresh } or { of, stop }
  const [again, setAgain] = useState(0)
  const gate = useRefGate()
  const box = useRef(null)
  const status = useRef(null)
  const asked = useRef(0)
  const ip = text.trim()
  const scope = row.space?.name?.trim()
  const scopeId = row.raw.space

  useEffect(() => { box.current?.querySelector('input')?.focus() }, [])

  // Every edit, a switched account and a list that failed to refresh retire the
  // check before them: its code is only ever sent for what is in the box. None
  // starts while a return is on its way.
  const stopped = target.blocked && !(target.readOnly && !target.partOff)
  useEffect(() => {
    const run = ++asked.current
    setFound(null)
    if (!isIP(ip) || stopped || change.stuck || change.sending) return undefined
    const timer = setTimeout(async () => {
      if (run !== asked.current) return
      const read = await readAddress(subnet, ip)
      if (run !== asked.current) return
      if (read.none) { setFound({ of: ip, stop: `${ip} is not in use in ${named}, so there is nothing to return.` }); return }
      const got = await checkReturn(subnet, read.row ?? { address: ip }, { scope, scopeId, read })
      if (run !== asked.current) return
      setFound({ of: ip, ...got, ...(got.gone ? { stop: `${ip} is no longer in use in ${named}.` } : {}) })
    }, 300)
    return () => clearTimeout(timer)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ip, again, stopped, target.id, target.blocked, change.stuck, subnet])

  const done = change.result?.tone === 'ok'
  const now = found?.of === ip ? found : null
  const ready = !!now?.check && !target.blocked && !gate.blocked && !change.sending && !change.stuck && !done
  const off = target.blocked ? `${target.off}.` : ''

  function send() {
    if (!ready || !change.start()) return
    const { fresh, check } = now
    const what = `Return ${fresh.address}${fresh.name ? ` (${fresh.name})` : ''}`
    asked.current++
    change.begin(what, subnet)
    confirmDelete('address', fresh.id, check)
      .catch(() => ({ ok: false, status: 0, data: null }))
      .then(({ ok, status: code, data }) => {
        const j = data || {}
        if (!ok || !data || j.error || j.ok === false) change.end(...changeFailure(what, deleteFailure(code, data, 'return the address', 'The address was not returned.'), data))
        else change.end({ what, tone: 'ok', text: j.already_gone ? `${fresh.address} was already gone.` : `${fresh.address} was returned.` }, { made: true })
        // The code is used up either way: another try starts with a new check.
        setFound(null)
        status.current?.focus()
      })
  }

  const said = change.sending ? 'Returning the address…' : change.result ? change.result.text
    : now?.stop || (now?.check ? `${whoMade(now.check)} This returns ${now.is.value}${now.is.name ? ` (${now.is.name})` : ''}.`
      : !ip ? '' : !isIP(ip) ? 'Type the full IP address.' : stopped || change.stuck ? '' : 'Checking…')

  return <section ref={box} className="inline-change return-ip" data-return-ip="">
    <h3>Return an IP to {named}</h3>
    {change.stuck && !change.sending && <>
      <ChangeInDoubt what="address" where="network" doubt={change.doubt} />
      <p><a className="text-link underline" href={change.doubt.list ? `#automate?job=giveback&subnet=${encodeURIComponent(change.doubt.list)}` : listHref}>Open that network’s addresses to check</a></p>
    </>}
    {!done && <fieldset disabled={change.sending}>
      <label>IP address<TextInput {...MACHINE_TEXT} placeholder="Full IP address" value={text} onChange={(e) => { change.clear(); setText(e.target.value) }} /></label>
    </fieldset>}
    <div role={change.result && !done ? 'alert' : 'status'} ref={status} tabIndex={-1} data-tone={change.result?.tone}>{off && !change.result ? `${off} ` : ''}{said}</div>
    {now?.check && !change.sending && !change.result && <div className="return-ip-facts">
      <Facts two items={[['IP address', now.is.value], ['Held by', now.is.name || 'No name recorded'], ['IP space', now.is.scope], ['State', orNone(now.fresh.state)], ['Comment', orNone(now.fresh.comment)], ['What is removed', 'Only this address']]} />
      <LinkedRecords key={now.is.value} address={now.is.value} />
    </div>}
    {now?.check && !done && gate.box}
    {now?.check && gate.blocked && <p>Add a change reference to return.</p>}
    <div className="inline-buttons">
      {!done && <button type="button" className="inline-go" disabled={!ready} onClick={send}>Return</button>}
      {!done && change.result && !change.stuck && <button type="button" onClick={() => { change.clear(); setAgain((n) => n + 1) }}>Check again</button>}
      <button type="button" disabled={change.sending} onClick={close}>{done ? 'Close' : 'Cancel'}</button>
      {!done && <a href={listHref}>See the addresses in use</a>}
    </div>
  </section>
}
