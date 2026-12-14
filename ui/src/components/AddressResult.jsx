import { useCallback, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import AssetDetail from './AssetDetail.jsx'
import { StatusTag } from './EvidenceList.jsx'
import IPHistory from './IPHistory.jsx'
import ItemLink from './ItemLink.jsx'
import { Skeleton } from './ui.jsx'
import { parseSeen } from '../lib/assetTypes.js'
import { useApi } from '../lib/api.js'
import { formatTime, formatWhen } from '../lib/dates.js'
import { firstHolder } from '../lib/ipHistory.js'
import { countOf } from '../lib/plainWords.js'
import { noSubnetWords, refused, spacesLine, spacesOf } from '../lib/searchReadings.js'

// Who has one full address, and who had it before: the dated holders beside one
// device. Every device here says when it had the address, because the device on
// it today is not the one an older event is about.
//
// The caller keys this by the address, so a late answer for another one has
// nowhere to land. A new `account` starts it afresh without taking the reads
// below off the page: the shared refresh asks those again, once. `devices` is
// what the page's own device read said and `history` what onHistory was told, or
// null until it was; this reads the one device that is open.
const FEW = 5
const NONE = Object.freeze([])
const FROM_HISTORY = 'Device from the address history'
const seenAt = (row) => parseSeen(row.last_seen)?.getTime() ?? 0

export default function AddressResult({ ip, account, devices, onRetryDevices, history, onHistory, run }) {
  // The last good answer stays while the same search is read again, with its time.
  const [held, setHeld] = useState(null)
  const read = devices.state === 'ok' || devices.state === 'none'
  if (read && held?.body !== devices.body) {
    setHeld({ body: devices.body, at: devices.at, rows: [...(devices.body?.rows ?? NONE)].sort((a, b) => seenAt(b) - seenAt(a)) })
  }
  const rows = held?.rows ?? NONE
  // One opens by itself, once both lists have answered: opening the first device
  // sooner could show an earlier holder as today's. After that only a press
  // changes it. `left` is a device of the account before: out of sight until the
  // next one opens, so that its read is asked again once and not twice.
  const [open, setOpen] = useState(null)
  const [mine, setMine] = useState(account)
  if (mine !== account) {
    setMine(account)
    setHeld(null)
    if (open) setOpen({ ...open, left: true })
  }
  // Not while the list just read is still on its way into `rows`.
  const settled = mine === account && history && devices.state !== 'loading' && (!read || held?.body === devices.body)
  const first = settled ? firstHolder(rows, history.rows) : null
  if (settled && (!open || open.left)) {
    const start = first?.cqid ? first : rows[0] ? { cqid: rows[0].cqid, name: rows[0].name } : null
    if (start || open) setOpen(start)
  }
  const shownDevice = open && !open.left ? open : null
  const now = shownDevice && rows.find((r) => r.cqid === open.cqid)
  const [all, setAll] = useState(false)
  const shown = all ? rows : rows.slice(0, FEW)
  const title = useRef(null)
  // Pressing a device takes the reader to it; on a phone it is further down.
  const pick = useCallback((device) => {
    flushSync(() => setOpen({ ...device, picked: true }))
    title.current?.focus({ preventScroll: true })
    title.current?.scrollIntoView({ block: 'nearest' })
  }, [])
  const failed = devices.state === 'error' || devices.state === 'unsupported'
  const days = held?.body?.window_days
  const listed = rows.length > 1 || (rows.length === 1 && !now)
  // The history knows a later holder than the device that opened by itself.
  const later = first?.period && shownDevice?.cqid !== first.cqid && !shownDevice?.picked ? first : null
  const within = days ? ` in the last ${countOf(days, 'day')}` : ''

  return (
    <div className="sr-address" data-address-result="">
      <div className="sr-holders">
        <IPHistory ip={ip} onSelect={pick} onRead={onHistory} run={run} picked={shownDevice?.cqid} />
      </div>
      <section className="sr-device" aria-label={`Devices with ${ip}`}>
        <h3>{listed ? `${countOf(rows.length, 'managed device')} seen with this address${within}` : shownDevice?.period ? FROM_HISTORY : 'Device with this address'}</h3>
        {failed && (
          <p role="status" className="sr-warn">
            {held ? `Couldn't refresh the devices. These are from ${formatTime(held.at)}.` : 'The devices with this address could not be read.'}{' '}
            {refused(devices) ? 'Check the key in Settings.' : <button type="button" className="text-link underline underline-offset-2" onClick={onRetryDevices}>Try again</button>}
          </p>
        )}
        {!failed && !shownDevice && !(settled && held) && <Skeleton h={110} />}
        {held && rows.length === 0 && <p className="sr-quiet">No managed device with this address was seen{within}. Older and unmanaged ones can only be listed under Who has had {ip}.</p>}
        {held?.body?.truncated && <p className="sr-warn">There are more. Only the first {countOf(held.body.fetched ?? rows.length, 'device')} found can be shown.</p>}
        {listed && (
          <div className="sr-devices" role="group" aria-label={`Devices seen with ${ip}`}>
            {shown.map((r) => (
              <button key={r.cqid} type="button" aria-pressed={r.cqid === shownDevice?.cqid} onClick={() => pick({ cqid: r.cqid, name: r.name })}>
                <b>{r.name || r.cqid}</b>
                <span>{r.last_seen ? `Last seen ${formatWhen(parseSeen(r.last_seen))}` : 'Last seen: not recorded'}</span>
              </button>
            ))}
            {rows.length > FEW && <button type="button" className="sr-all" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${rows.length.toLocaleString()}`}</button>}
          </div>
        )}
        {later && (
          <p role="status" className="sr-warn">
            {later.period.stillSeen ? `The history shows ${later.name || later.cqid || 'a device with no name'} still seen on ${ip}.` : `The history shows ${later.name || later.cqid || 'a device with no name'} had ${ip} last, until ${later.period.until}.`}
            {later.cqid && <>{' '}<button type="button" className="text-link underline underline-offset-2" onClick={() => pick(later)}>Show it</button></>}
          </p>
        )}
        {open && (
          <div className="sr-open" hidden={!shownDevice} data-holder={shownDevice?.cqid}>
            {shownDevice && (
              <>
                {listed && open.period && <h3>{FROM_HISTORY}</h3>}
                <div className="sr-open-head">
                  <h4 ref={title} tabIndex={-1}>{open.name || open.cqid}</h4>
                  {open.period?.earlier && <StatusTag status={{ word: 'Earlier holder', tone: 'neutral' }} />}
                </div>
                <p className="sr-quiet">{when(open, now, ip, rows.length)}</p>
              </>
            )}
            <AssetDetail key={open.cqid} cqid={open.cqid} />
          </div>
        )}
      </section>
    </div>
  )
}

// When this device had the address, in the words of the reading it came from.
function when({ period }, now, ip, count) {
  if (period) {
    if (period.status === 'seen once') return `Seen once with ${ip}, on ${period.from}.`
    if (period.stillSeen) return `Has had ${ip} since ${period.from}, and was seen in the last 24 hours.`
    if (period.until === 'End not recorded') return `Had ${ip} from ${period.from}. No end is on record.`
    return period.earlier ? `Had ${ip} from ${period.from} until ${period.until}.` : `Last seen on ${period.until}. Had ${ip} from ${period.from}.`
  }
  if (!now) return count ? 'No longer in this list. Pick another device.' : 'No longer in this list.'
  const type = [now.type, now.provider && `seen by ${now.provider}`].filter(Boolean).join(', ')
  return `${now.last_seen ? `Last seen ${formatWhen(parseSeen(now.last_seen))}` : 'When it was last seen is not recorded'}${type ? ` · ${type}` : ''}`
}

// The same address can be one device in one IP space and another in the next, so
// each space it is in is listed. No reading on this page carries a space's name:
// that is asked for only when somebody presses the button.
// `subnet` says how the subnet read went: { state, truncated, rows, retry }.
export function AddressSpaces({ ipam, subnet }) {
  const spaces = spacesOf(ipam?.rows && ipam.body?.rows, subnet.rows ?? undefined)
  const line = spacesLine(spaces.length, ipam, subnet)
  const again = subnet.state === 'failed'
    ? <> <button type="button" className="text-link underline underline-offset-2" onClick={subnet.retry}>Try again</button></>
    : subnet.state === 'refused' ? ' Check the key in Settings.' : null
  if (!line) return again && <p className="sr-spaces" data-address-spaces="">{noSubnetWords(subnet)}.{again}</p>
  return (
    <div className="sr-spaces" data-address-spaces="">
      <p><b>{line.lead}</b> {line.rest}{again}</p>
      <ul>{spaces.map((s) => <Space key={s.id} {...s} none={noSubnetWords(subnet)} />)}</ul>
    </div>
  )
}

function Space({ id, subnet, subnetName, state, none }) {
  const short = id.split('/').pop()
  const [asked, setAsked] = useState(false)
  const api = useApi(asked ? `/api/item/space?${new URLSearchParams({ q: short, id })}` : null)
  const name = api.data?.rows?.find((r) => r.id === id)?.name
  return (
    <li>
      <span>{[subnet ? `${subnet}${subnetName ? ` (${subnetName})` : ''}` : none, state].filter(Boolean).join(' · ')}</span>
      <span>
        IP space <ItemLink kind="space" value={name || short} id={id}>{name || (short.length > 12 ? `${short.slice(0, 8)}…` : short)}</ItemLink>{' '}
        {!asked ? <button type="button" className="text-link underline underline-offset-2" onClick={() => setAsked(true)}>Show its name</button>
          : name ? null
            : api.loading ? <span role="status">Checking…</span>
              : api.error || api.data?.availability !== 'ok' ? <span role="status">Couldn&apos;t read its name. <button type="button" className="text-link underline underline-offset-2" onClick={api.refetch}>Try again</button></span>
                : <span>Name not known</span>}
      </span>
    </li>
  )
}
