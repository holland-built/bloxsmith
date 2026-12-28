import Button from '../components/ax/Button.jsx'
import { questionFromHash } from '../lib/oneBox.js'
import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { chatContext } from '../lib/aiContext.js'
import { readAccount, readChat, saveChat, fitChatHeight } from '../lib/aiChat.js'
import { useChartTheme, Card, CardGrid } from '../components/ui.jsx'
import { tokenFetch } from '../lib/authFetch.js'
import { parseInline } from '../lib/markdown.js'
import { answerBlocks, tableExport } from '../lib/aiAnswer.js'
import { failureText } from '../lib/api.js'
import { PageTitle, ReadOnlyNote } from '../components/kit.jsx'
import { ASK_JOBS, FORMS } from '../components/jobForms.js'
import { JOB_TITLES } from '../lib/automateJobs.js'
import { useReadOnly } from '../lib/writeTarget.js'
import { linkOn, useGroups } from '../lib/groups.js'
import { jobExamples } from '../lib/askJobs.js'

// The example asks, in two groups (mockup actions.html, C 1): jobs, which open
// their Automate form in the chat, and questions, which the AI answers.
const QUESTIONS = [
  'Which subnets are over 80% full?',
  'Which sites are on known-bad lists?',
  'Any lookalike domains of my brand?',
  'Are any of my DNS zones set up wrong?',
  'Which hosts are offline?',
  'What changed in the last 24 hours?',
]
const EXAMPLE_GRID = 'grid grid-cols-[repeat(auto-fit,minmax(min(100%,240px),1fr))] gap-2 mt-3.5'

// A job the AI or an example filled in: the job's own Automate form, so
// Preview and its button run exactly as on Automate. The words above it are
// Bloxsmith's, never the model's, so an answer cannot say the job is done.
function JobReply({ job }) {
  const ro = useReadOnly()
  const Form = FORMS[job.job]
  // Another account is in use (switched in another tab): as on Automate, the
  // form starts afresh, so its preview and the IDs it was filled with, which
  // belong to the old account, are gone and its button cannot write there.
  const [cleared, setCleared] = useState(0)
  useEffect(() => {
    const fresh = () => setCleared((n) => n + 1)
    window.addEventListener('bx:tenant-changed', fresh)
    return () => window.removeEventListener('bx:tenant-changed', fresh)
  }, [])
  return (
    <div data-chat-job={job.job} className="w-full text-txt text-copy">
      <p className="mb-2">That is a job, so here is its form, filled in.</p>
      <div className="border-t border-border py-3.5 min-w-0">
        <h3 className="text-copy font-semibold mb-1">{JOB_TITLES[job.job]}</h3>
        <p className="rounded-control px-3 py-2 mb-2.5" style={{ background: 'var(--color-pick-bg)' }}>Filled from your ask. Check it, then press {job.job === 'dns' ? 'Create. Nothing changes until then.' : 'Preview. Nothing changes until you press the button the preview shows.'}</p>
        {cleared > 0 && <p role="status" className="text-warn mb-2">The Infoblox account changed, so this form was cleared. Fill it in again, or ask again.</p>}
        <ReadOnlyNote ro={ro} what={job.job === 'dns' ? 'The check still works, because it changes nothing. Create is off.' : 'Preview works, because it changes nothing. Build, Apply, Delete and Remove are off.'} />
        <Suspense fallback={<p role="status" className="text-muted">Loading…</p>}>
          <Form key={cleared} start={cleared ? {} : job.answers || {}} ro={ro.off} onBuilt={() => {}} focus={false} />
        </Suspense>
      </div>
    </div>
  )
}

const isAskJob = (job) => !!job && typeof job === 'object' && ASK_JOBS.includes(job.job)

// ---------- chat ----------

function Message({ item, onRetry, onAsk }) {
  const groups = useGroups()
  if (item.role === 'user') {
    return (
      <div data-role="user" className="flex justify-end">
        <div className="max-w-[85%] px-4 py-2.5 rounded-surface bg-fill-quiet text-txt text-copy whitespace-pre-wrap">{item.text}</div>
      </div>
    )
  }
  if (item.error) {
    return (
      <div className="flex justify-start">
        <div
          className="max-w-[85%] px-3 py-2 rounded-control border text-copy"
          style={{ borderColor: 'var(--color-crit)', background: 'var(--pill-crit-bg)', color: 'var(--pill-crit-fg)' }}
        >
          {item.error}
          {onRetry && item.question ? <RetryButton onClick={() => onRetry(item.question)} /> : null}
        </div>
      </div>
    )
  }
  if (isAskJob(item.job)) return groups.automation ? <JobReply job={item.job} />
    : <p data-chat-job-off="" className="text-copy text-warn">That is a job, and Automation is switched off. Turn it on in Settings.</p>
  // A calm centred column, the way the Claude chat reads: the answer is the one
  // loud thing, its proof sits right under it, and what to ask next comes after
  // a rule.
  const suggestions = (item.suggestions || []).slice(0, 3)
  return (
    <div className="max-w-[560px] mx-auto w-full text-field-txt text-copy leading-relaxed">
      <AnswerText text={item.text} />
      {madeVisibilityFile(item.trace) && (
        <p className="mt-2.5 text-note text-center">
          <a className="underline underline-offset-2" href="/api/visibility-counts" download>Download the assessment file</a>
        </p>
      )}
      {!!(item.trace && item.trace.length) && <Lookups trace={item.trace} />}
      {item.ranOut && onRetry && item.question ? <RetryButton onClick={() => onRetry(item.question)} /> : null}
      {suggestions.length > 0 && (
        <div className="mt-9 pt-4 border-t border-line">
          <p className="text-note text-muted mb-1">Ask next</p>
          <ul aria-label="Ask next">
            {suggestions.map((sg, i) => (
              <li key={i} className="border-b border-line last:border-b-0">
                <button
                  type="button"
                  disabled={!onAsk}
                  onClick={() => onAsk(sg)}
                  className="w-full text-left py-2.5 px-0.5 text-txt hover:bg-pick-bg disabled:opacity-60"
                >
                  {sg}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

// The server ran the Visibility Assessment tool and it worked: only then does
// its trace entry carry a fact. The link's address is fixed here and never read
// from the answer (see AnswerInline).
const madeVisibilityFile = (trace) => (trace || []).some((t) => t.tool === 'visibility_counts' && t.fact)

// How the answer was found, folded away. The facts stay in view on one line:
// `fact` is counted by the server from the rows themselves, not written by the
// model. Text inside the tenant's own data can steer the prose above
// (demonstrated: a hostname carrying an injected instruction made the model
// report "all hosts are online" while holding data showing one offline). It
// cannot change these facts, so an answer that contradicts them is visibly
// contradicted.
// Where the rows behind an answer are listed. Read from the lookup the server
// ran, never from the answer's words.
const SEE = {
  get_hosts: ['See the hosts', '#infra'],
  get_subnets: ['See the networks', '#network'],
  get_overlapping_ranges: ['See the overlaps', '#network?focus=overlaps'],
  get_dns: ['See the DNS zones', '#dns'],
  get_audit_logs: ['See History', '#audit'],
  asset_insights: ['See the devices', '#assets'],
}

function Lookups({ trace }) {
  const [open, setOpen] = useState(false)
  const groups = useGroups()
  const see = [...new Set(trace.filter((t) => t.fact).map((t) => SEE[t.tool]))].filter((s) => s && linkOn(groups, s[1]))
  const facts = trace.map((t) => t.fact).filter(Boolean)
  // "72535 subnets exist in total; the 25 below are a sample, not the full
  // list." keeps its count. Only that clause goes; any other part stays. One
  // fact can hold two sentences (get_dns sends views and zones together), so
  // every sample clause goes, and each sentence becomes its own item.
  const short = facts
    .flatMap((f) => f.replace(/;?\s*the \d+ below (are|is) a sample, not the full list\.?/gi, '|').split(/\||\.\s+/))
    .map((f) => f.trim().replace(/\.$/, '').replace(/(^|[\s(])(\d{4,})(?=\s+[A-Za-z])/g, (_, pre, n) => pre + Number(n).toLocaleString('en-US')))
    .filter(Boolean)
  return (
    <div className="mt-2.5 text-copy text-muted text-center">
      {short.length > 0 && <span title={facts.join('\n')}>Counted by Bloxsmith: {short.join(' · ')}. </span>}
      <button type="button" aria-expanded={open} className="underline underline-offset-2 text-link" onClick={() => setOpen(!open)}>How I got this</button>
      {see.map(([label, href]) => (
        <span key={href}>{' '}<a href={href} className="underline underline-offset-2 text-link whitespace-nowrap">{label}</a></span>
      ))}
      {open && (
        <div className="mt-2 text-note font-mono space-y-1 text-left">
          {trace.map((t, i) => (
            <div key={i}>
              <div>{t.tool} <span className="opacity-70 break-all">{JSON.stringify(t.args)}</span></div>
              {t.fact ? <div className="opacity-90">↳ {t.fact}</div> : null}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// Bold, code and links in the answer. A link shows as its words only, never
// as a clickable link: the answer can carry text planted in the tenant's own
// data (see rule 9 in go/internal/ai/schema.go), so it must not be able to put
// a working link in front of the reader.
function AnswerInline({ text }) {
  return parseInline(text).map((tok, i) => {
    if (tok.type === 'strong') return <strong key={i} className="font-semibold">{tok.text}</strong>
    if (tok.type === 'em') return <em key={i}>{tok.text}</em>
    if (tok.type === 'code') return <code key={i} className="font-mono text-note">{tok.text}</code>
    return <span key={i}>{tok.text}</span>
  })
}

// The answer as markdown (lib/aiAnswer.js). React escapes every string here,
// so nothing in the answer can become markup.
// A table cell that is a number ("1,447", "1,607+", "82%"), and one that says
// a part could not be counted.
const NUMBER = /^[<>~≈]?\s*-?[\d,.]+\s*[%+]?$/
const MISSING = /^(couldn't check|could not check|not checked)$/i

// Saves an answer's table as a file, the way Build a chart's CSV export does.
function saveFile(text, name, type) {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}

function TableDownloads({ table, name }) {
  const save = (kind) => {
    const file = tableExport(table)
    saveFile(file[kind], `${name}.${kind}`, kind === 'csv' ? 'text/csv' : 'application/json')
  }
  return (
    <div className="mt-1.5 flex justify-center gap-4 text-copy" data-answer-downloads="">
      <button type="button" onClick={() => save('csv')} className="py-1 text-link underline underline-offset-2">Download as CSV</button>
      <button type="button" onClick={() => save('json')} className="py-1 text-link underline underline-offset-2">Download as JSON</button>
    </div>
  )
}

function AnswerText({ text }) {
  const day = new Date().toISOString().slice(0, 10)
  let tables = 0
  return answerBlocks(text).map((b, i) => {
    // The answer's first line is the answer: large, bold, centred.
    if (i === 0 && b.type === 'para') {
      return <p key={i} className="mt-8 text-center text-figure font-bold leading-snug [&_strong]:font-bold"><AnswerInline text={b.text} /></p>
    }
    if (b.type === 'table') {
      // Centred under the answer. A column of numbers lines up on the right, a
      // Total row is bold, and a part that could not be checked is in amber,
      // so the table carries the caveat and nothing else has to repeat it.
      const plain = (c) => String(c).replace(/\*\*/g, '').trim()
      const numCol = b.head.map((_, m) => {
        const cells = b.body.map((r) => plain(r[m] ?? '')).filter((c) => c && !MISSING.test(c))
        return cells.length > 0 && cells.every((c) => NUMBER.test(c))
      })
      tables += 1
      return (
        <div key={i} className="my-3">
          <div className="overflow-x-auto w-fit max-w-full mx-auto">
            <table className="border-collapse text-copy">
              <thead>
                <tr>
                  {b.head.map((h, n) => (
                    <th key={n} className={`${numCol[n] ? 'text-right' : 'text-left'} text-note font-medium text-muted border-b border-border px-2 py-1`}><AnswerInline text={h} /></th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.body.map((row, n) => (
                  <tr key={n} className={/^total\b/i.test(plain(row[0] ?? '')) ? 'font-semibold' : undefined}>
                    {row.map((c, m) => (
                      <td
                        key={m}
                        className={`align-top border-b border-border px-2 py-1 ${numCol[m] ? 'text-right tabular-nums' : 'text-left'}`}
                        style={MISSING.test(plain(c)) ? { color: 'var(--color-warn)' } : undefined}
                      >
                        <AnswerInline text={c} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <TableDownloads table={b} name={`bloxsmith-answer-${day}${tables > 1 ? `-${tables}` : ''}`} />
        </div>
      )
    }
    if (b.type === 'ul' || b.type === 'ol') {
      const List = b.type === 'ul' ? 'ul' : 'ol'
      return (
        <List key={i} className={`${b.type === 'ul' ? 'list-disc' : 'list-decimal'} pl-5 my-1`}>
          {b.items.map((it, n) => <li key={n}><AnswerInline text={it} /></li>)}
        </List>
      )
    }
    if (b.type === 'hr') return <hr key={i} className="border-0 border-t border-border my-1.5" />
    // Paragraphs, and headings or quotes the model was told not to write,
    // all show as a plain line.
    return <p key={i} className="my-0.5"><AnswerInline text={b.text} /></p>
  })
}

function RetryButton({ onClick }) {
  return (
    <div className="mt-2">
      <Button onClick={onClick} label="Try again" />
    </div>
  )
}

// While a question runs there is nothing to stream, so say what is happening
// and how long it has taken: 35 silent seconds read as a hang.
function Working() {
  const [secs, setSecs] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setSecs((n) => n + 1), 1000)
    return () => clearInterval(id)
  }, [])
  return (
    <div className="py-1 mt-1">
      Looking this up in your Infoblox account, <span aria-hidden="true" className="tabular-nums">{secs} s</span>
      {secs >= 20 ? <div>Questions that need several lookups can take up to a minute.</div> : null}
    </div>
  )
}

// BudgetLine is the whole point of this feature, so its rules are literal:
//   1. No "limit_tokens" in the response -> no denominator, no percent, no bar.
//      We do not know the provider's cap, so we say only what we counted.
//   2. The count is what THIS server counted, never the account's true usage —
//      the same key used elsewhere is invisible to us. Said in plain text, not
//      buried in a tooltip.
//   3. "near_limit" true -> a warning that answers are about to stop, as text
//      (not colour alone) so it survives screen readers and colour-blindness.
//   4. No "budget" object at all on a response -> render nothing. Silence,
//      never a fabricated zero.
function BudgetLine({ budget }) {
  if (!budget) return null
  const hasLimit = typeof budget.limit_tokens === 'number'
  const near = !!budget.near_limit
  return (
    <div
      role={near ? 'status' : undefined}
      className={`text-note mt-1.5 ${near ? 'font-medium' : 'text-dim'}`}
      style={near ? { color: 'var(--color-warn)' } : undefined}
    >
      {hasLimit
        ? `${budget.tokens_today.toLocaleString()} / ${budget.limit_tokens.toLocaleString()} tokens today`
        : `${budget.tokens_today.toLocaleString()} tokens today`}
      {' '}· counted by this server only, other uses of this key aren't visible to us
      {near ? ', near the daily limit, the AI may stop answering soon' : ''}
    </div>
  )
}

const NO_ACCOUNT = "Couldn't tell which Infoblox account is in use, so this was not asked."
const ACCOUNT_UNKNOWN = "Couldn't tell which Infoblox account this question was opened on, so it was not asked. Press Ask to ask it on the account in use now."
const ACCOUNT_MOVED = 'The account changed, so that question was not asked. Ask it again here.'
const NOT_KEPT = "Couldn't confirm this answer came from this account, so it was not kept."

// The question an AI link brought, kept on its own entry in the browser's
// history with the account it was opened on, so a reload or Back finds it.
const onAiPage = () => /^#ai(\?|$)/.test(location.hash)
const readLinkDraft = () => (onAiPage() && history.state?.aiDraft) || null
function writeLinkDraft(draft) {
  if (!onAiPage()) return
  const { aiDraft: _old, ...rest } = history.state || {}
  history.replaceState(draft ? { ...rest, aiDraft: draft } : rest, '', location.pathname + location.search + '#ai')
}

function ChatCard({ panelId }) {
  const { COLORS } = useChartTheme()
  const [input, setText] = useState('')
  // What is in the box right now. A press of Stop can land before the render
  // that emptied the box, and must not take the sent question for a new one.
  const inputNow = useRef('')
  const setInput = (v) => { inputNow.current = v; setText(v) }
  // The link's question while it waits in the box (writeLinkDraft), or null.
  const draft = useRef(null)
  const keepDraft = (next) => { draft.current = next; writeLinkDraft(next) }
  const [busy, setBusy] = useState(false)
  const [stopped, setStopped] = useState(false)
  // The chat of one account (lib/aiChat.js). account is '' until the server has
  // said which one is in use, and the chat is empty until then. The ref is the
  // same value, for code that runs after a wait and must not act on an old one.
  const [chat, setChat] = useState(() => ({ account: '', items: readChat('') }))
  const { items } = chat
  const chatRef = useRef(chat)
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const put = (next) => {
    // A question can come back after the reader left this page. Saving then
    // would write over the chat of the page they came back to.
    if (!alive.current) return
    chatRef.current = next
    setChat(next)
    saveChat(next.account, next.items)
  }
  // Adds to one account's chat, on screen or not.
  const append = (account, item) => {
    const now = chatRef.current
    if (now.account === account) put({ account, items: [...now.items, item] })
    else saveChat(account, [...readChat(account), item])
  }
  // Reads which account is in use and shows that account's chat. When two reads
  // overlap, both wait for the newer one. Another tab can switch the account
  // without reloading this one, so this runs before every question, after every
  // answer, and whenever the reader comes back to the window.
  const asking = useRef(null)
  const lastAccount = useRef('')
  // The read made as the page opened. Its answer is the account the page was
  // opened on, so it counts even when a newer read overtakes it.
  const first = useRef(null)
  const check = async () => {
    let read = asking.current = readAccount()
    first.current ??= read
    let account = await read
    while (read !== asking.current) {
      read = asking.current
      account = await read
    }
    // What was typed for one account does not carry into the next.
    const was = lastAccount.current || await first.current
    if (account && was && account !== was) setInput('')
    if (account) lastAccount.current = account
    if (account !== chatRef.current.account) put({ account, items: readChat(account) })
    return account
  }
  const checkRef = useRef(check)
  checkRef.current = check
  useEffect(() => {
    const look = () => { if (!document.hidden) checkRef.current() }
    look()
    window.addEventListener('focus', look)
    document.addEventListener('visibilitychange', look)
    window.addEventListener('bx:write-target', look)
    return () => {
      window.removeEventListener('focus', look)
      document.removeEventListener('visibilitychange', look)
      window.removeEventListener('bx:write-target', look)
    }
  }, [])
  const [budget, setBudget] = useState(null)
  const [egress, setEgress] = useState({ loaded: false, host: '', key: null })
  // Understood also holds for this visit when the browser will not store it.
  const [acceptedHere, setAcceptedHere] = useState(null)
  useEffect(() => { readEgress().then(setEgress) }, [])
  // An unknown host can never be accepted: nothing is sent until the user knows where it goes.
  const accepted = (e) => !!e.key && (egressAccepted(e.key) || acceptedHere === e.key)
  // The question on its way, from the press to its answer, or null. A stopped
  // one is aborted and no longer here, so a late reply to it is dropped and
  // cannot end the wait of the question after it.
  const running = useRef(null)
  const start = (q) => {
    running.current = { q, account: '', askedOn: lastAccount.current, ctl: new AbortController() }
    setStopped(false)
    setBusy(true)
    return running.current
  }
  const finish = (run) => {
    if (running.current !== run) return
    running.current = null
    setBusy(false)
  }
  const inRef = useRef(null)
  const askRef = useRef(null)
  // The box grows with its text, up to its max height, like a chat box.
  useLayoutEffect(() => {
    const el = inRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [input])
  const hasChat = items.length > 0
  const chatBox = useRef(null)
  useLayoutEffect(() => {
    const el = chatBox.current
    if (!el || !hasChat) return
    const card = el.closest('[data-panel-id]')
    const fit = () => {
      const box = el.getBoundingClientRect()
      const below = card.getBoundingClientRect().bottom - box.bottom
      // The examples stay above the answer. On a short window the page must
      // grow, rather than squeezing the conversation to zero height.
      const controls = Array.from(el.children).filter((child) => child.getAttribute('role') !== 'log')
        .reduce((height, child) => {
          const css = getComputedStyle(child)
          return height + child.getBoundingClientRect().height + parseFloat(css.marginTop) + parseFloat(css.marginBottom)
        }, 0)
      el.style.height = `${fitChatHeight(window.innerHeight, box.top + window.scrollY, below, controls)}px`
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(card)
    const header = document.querySelector('.calm-top')
    if (header) observer.observe(header)
    window.addEventListener('resize', fit)
    return () => { observer.disconnect(); window.removeEventListener('resize', fit) }
  }, [hasChat])
  const logRef = useRef(null)
  // Put the latest question at the top of the box, so its answer reads from
  // the start. Scrolling to the very end hid the bold answer above the fold.
  useEffect(() => {
    const el = logRef.current
    const q = el?.querySelectorAll('[data-role="user"]')
    const last = q?.[q.length - 1]
    if (!last) return
    el.scrollTop += last.getBoundingClientRect().top - el.getBoundingClientRect().top
  }, [items, busy])
  // Stop turns back into Ask, switched off while the box is empty, which drops
  // focus to the page. Put it in the box when the answer lands.
  const wasBusy = useRef(false)
  useEffect(() => {
    // Someone who has gone on to another control while waiting keeps it.
    const a = document.activeElement
    if (wasBusy.current && !busy && (!a || a === document.body || a === askRef.current)) inRef.current?.focus()
    wasBusy.current = busy
  }, [busy])

  // Every question passes here: typed or a suggestion. Until the notice is understood for the provider host, it waits in the
  // box instead of being sent.
  const submit = (qArg) => {
    // What the box holds now: a changed account empties it before the next draw.
    const q = String(qArg != null ? qArg : inputNow.current).trim()
    if (!q) return
    // One question at a time. One that arrives mid-answer waits in the box.
    if (running.current) { if (qArg != null) setInput(q); return }
    const run = start(q)
    // Selected at once, so typing the next question replaces this one.
    if (document.activeElement === inRef.current) inRef.current.select()
    // The account this question was written for. Before the first check has
    // answered this is the wait for that answer.
    const writtenFor = lastAccount.current || first.current
    const link = draft.current?.q.trim() === q ? draft.current : null
    // The account is read last, so nothing is waited on between it and sending.
    readEgress().then(async (e) => {
      const from = await writtenFor
      const account = await check()
      setEgress(e)
      if (run.ctl.signal.aborted) return
      if (account && from && account !== from) {
        finish(run)
        append(account, { role: 'assistant', error: ACCOUNT_MOVED })
        return
      }
      if (!accepted(e)) { finish(run); setInput(q); return }
      if (!account) {
        // Kept in the box, and nothing is sent or stored.
        finish(run)
        setInput(q)
        put({ account: '', items: [{ role: 'assistant', error: NO_ACCOUNT, question: q }] })
        return
      }
      if (link && (!from || link.unknown)) {
        finish(run)
        keepDraft({ q: link.q, account })
        append(account, { role: 'assistant', error: ACCOUNT_UNKNOWN })
        return
      }
      send(run, account)
    })
  }

  const send = (run, account) => {
    const { q, ctl } = run
    run.account = account
    if (draft.current?.q.trim() === q) keepDraft(null)
    const context = chatContext(chatRef.current.items)
    append(account, { role: 'user', text: q })
    // The question stays in the box while it is answered, selected, so typing
    // the next one replaces it. A pressed suggestion fills an empty box; what
    // was typed after asking is never replaced.
    if (!inputNow.current.trim()) setInput(q)
    // A pressed suggestion leaves the page with the empty view; put the cursor
    // in the box. Only when nothing else has it: the question waits on a check
    // first, and someone who has moved on to another box meanwhile keeps their
    // cursor (and what they type) there.
    requestAnimationFrame(() => {
      const a = document.activeElement
      if (!a || a === document.body || a === inRef.current) { inRef.current?.focus(); if (inputNow.current.trim() === q) inRef.current?.select() }
    })
    tokenFetch('/api/query', {
      method: 'POST',
      // Stop closes the request, and that ends the server's call to the provider.
      signal: ctl.signal,
      headers: { 'Content-Type': 'application/json' },
      // The server refuses when this is not the account in use by then.
      body: JSON.stringify({ question: q, context, account }),
    })
      .then(async (r) => {
        const j = await r.json().catch(() => null)
        return { r, j }
      })
      .then(async ({ r, j }) => {
        if (ctl.signal.aborted) return
        // Budget can ride along on a rate-limit error response too — that IS the
        // near_limit warning this feature exists for, so read it before branching
        // on outcome. Only ever set from a real "budget" object; never inferred.
        if (j && j.budget) setBudget(j.budget)
        if (r.status === 503 || (j && j.locked)) {
          append(account, { role: 'assistant', error: 'Your saved keys are locked. Unlock Bloxsmith, then ask again.' })
          return
        }
        if (j && j.account_changed === true) {
          const now = await check()
          if (ctl.signal.aborted) return
          append(account, { role: 'assistant', error: ACCOUNT_MOVED, question: q })
          if (now !== account) append(now, { role: 'assistant', error: ACCOUNT_MOVED })
          return
        }
        // Switched while it ran: the lookups may have read the other account.
        const now = await check()
        if (ctl.signal.aborted) return
        if (now !== account) {
          append(account, { role: 'assistant', error: NOT_KEPT, question: q })
          return
        }
        if (j && j.error) {
          append(account, { role: 'assistant', error: String(j.error), question: q })
          return
        }
        if (!r.ok && !(j && typeof j.answer === 'string')) {
          append(account, { role: 'assistant', error: failureText(r.status, 'answer that question'), question: q })
          return
        }
        // No answer, only a reason (the server's own fields, never the model's).
        if (j && j.failed === true && typeof j.answer === 'string') {
          append(account, { role: 'assistant', error: j.answer, question: j.retry === true ? q : undefined })
          return
        }
        // A job the server checked: its form, filled in. A refused one is
        // said in the server's words, not the model's.
        if (j && isAskJob(j.job)) {
          append(account, { role: 'assistant', job: { job: j.job.job, answers: j.job.answers || {} }, question: q })
          return
        }
        if (j && typeof j.job_refused === 'string') {
          append(account, { role: 'assistant', error: j.job_refused, question: q })
          return
        }
        append(account, {
          role: 'assistant',
          text: j && typeof j.answer === 'string' ? j.answer : 'The answer could not be read. Ask again.',
          suggestions: j && Array.isArray(j.suggestions) ? j.suggestions : [],
          trace: j && Array.isArray(j.trace) ? j.trace : null,
          question: q,
          // The server's words when its lookups ran and no answer came of
          // them (go/internal/ai/ai.go ranOutJSON): offer the same question again.
          ranOut: j && typeof j.answer === 'string' && j.answer.includes("couldn't put an answer together"),
        })
      })
      .catch(() => {
        if (ctl.signal.aborted) return
        append(account, { role: 'assistant', error: 'Bloxsmith could not be reached, so there is no answer. Ask again in a moment.', question: q })
      })
      .finally(() => {
        // Answered: the box empties, unless the next question is being typed.
        if (running.current === run && inputNow.current.trim() === q) setInput('')
        finish(run)
      })
  }

  // The question goes back to the box and out of the chat, as if not asked yet.
  const stop = () => {
    const run = running.current
    if (!run) return
    run.ctl.abort()
    finish(run)
    setStopped(true)
    inRef.current?.focus()
    const { q, account } = run
    // Not sent yet: there is no line in the chat to take back. A question asked
    // on another account does not come back on this one.
    if (!account) { if (!inputNow.current.trim() && (!run.askedOn || run.askedOn === lastAccount.current)) setInput(q); return }
    const here = chatRef.current.account === account
    // Something else was typed meanwhile. It keeps the box, and the stopped
    // question stays in the chat with a way to ask it again.
    if (here && inputNow.current.trim() && inputNow.current.trim() !== q) { append(account, { role: 'assistant', error: 'Stopped.', question: q }); return }
    const items = here ? chatRef.current.items : readChat(account)
    const last = items[items.length - 1]
    if (last?.role === 'user' && last.text === q) {
      if (here) put({ account, items: items.slice(0, -1) })
      else saveChat(account, items.slice(0, -1))
    }
    if (here) setInput(q)
  }

  const ask = (sg) => submit(sg)

  // A Do a job example opens its form in the chat, filled from the example's
  // own values. No AI is asked, so it works with no AI key, and nothing leaves
  // this machine.
  const groups = useGroups()
  const jobs = groups.automation ? jobExamples : []
  const showJob = async (ex) => {
    if (running.current) return
    const account = await check()
    append(account, { role: 'user', text: ex.ask })
    append(account, { role: 'assistant', job: { job: ex.job, answers: ex.answers }, question: ex.ask })
  }

  // A question from the header box or an "Ask why" link arrives as #ai?q=…
  // and waits in the box: only Ask or Enter sends it. The q moves from the
  // address to the history entry, where an edit follows it and sending or
  // emptying the box ends it.
  useEffect(() => {
    if (draft.current && input !== draft.current.q) keepDraft(input ? { ...draft.current, q: input } : null)
  }, [input])
  useEffect(() => {
    const take = () => {
      // Only this page's own links: a search from the header is leaving for
      // #dossier?q=, and that name must not be sent to the AI as a question.
      const q = onAiPage() ? questionFromHash(location.hash) : ''
      const next = q ? { q, account: lastAccount.current } : readLinkDraft()
      if (!next) return
      // Left before its account was known, so this visit's account may be another.
      if (!q && !next.account) next.unknown = true
      keepDraft(next)
      // Opened on an account before this visit: the next check compares with it.
      if (next.account) lastAccount.current = next.account
      else if (!next.unknown) {
        if (!first.current) checkRef.current()
        first.current.then((account) => {
          if (account && alive.current && draft.current === next) keepDraft({ ...draft.current, account })
        })
      }
      setInput(next.q)
      // After the page's own focus move, so Enter sends what the link brought.
      requestAnimationFrame(() => inRef.current?.focus())
    }
    take()
    window.addEventListener('hashchange', take)
    return () => window.removeEventListener('hashchange', take)
  }, [])

  const notice = (
    <EgressNotice
      egress={egress}
      accepted={accepted(egress)}
      onAccept={() => {
        acceptEgress(egress.key)
        setAcceptedHere(egress.key)
        inRef.current?.focus()
      }}
    />
  )

  // A held key never asks: holding Enter in Search opens the question here and
  // moves the cursor to it, and the same press must not go on to send it.
  const noHeldEnter = (e) => {
    if (e.key === 'Enter' && e.repeat && !e.shiftKey) { e.preventDefault(); e.stopPropagation() }
  }

  const composer = (
    <div className="flex items-end gap-2">
      <div className="min-w-0 flex-1 flex rounded-control border border-field-border bg-field px-3 has-[textarea:focus-visible]:ring-2 has-[textarea:focus-visible]:ring-accent">
        <textarea
          ref={inRef}
          id="ai-question"
          rows={1}
          className="min-w-0 flex-1 resize-none bg-transparent text-field-txt text-copy py-2 outline-none max-h-40"
          aria-label="Ask a question or describe a job"
          placeholder="Ask a question or describe a job"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              submit()
            }
          }}
        />
      </div>
      <button
        ref={askRef}
        type="button"
        className="shrink-0 min-w-16 px-4.5 py-2 border border-transparent bg-clip-border rounded-control text-copy font-medium text-on-accent disabled:opacity-40"
        style={{ background: busy ? COLORS.crit : 'var(--color-accent)', color: busy ? 'var(--color-on-crit)' : 'var(--color-on-accent)' }}
        // The second press of a double-click on Ask must not stop it.
        onClick={(e) => { if (!busy) submit(); else if (e.detail < 2) stop() }}
        disabled={!busy && (!input.trim() || !accepted(egress))}
      >
        {busy ? 'Stop' : 'Ask'}
      </button>
    </div>
  )

  return (
    <Card panelId={panelId} title="Ask AI" span={6}>
      {/* With a chat open, fills the window below the page title, so a long answer shows more of itself. */}
      <div ref={chatBox} onKeyDownCapture={noHeldEnter} style={items.length ? undefined : { height: 'auto' }} className={`ai-chat w-full flex flex-col ${items.length ? '' : 'pb-3'}`}>
        <h3 className="text-[length:var(--text-title)] font-semibold tracking-tight text-txt">What do you want to know or do?</h3>
        <label htmlFor="ai-question" className="mt-3 mb-1.5 text-copy font-medium text-txt">Ask a question or describe a job</label>
        {composer}
        {/* Always here, so a screen reader hears it change. */}
        <div role="status" className="text-copy text-muted">
          {busy ? <Working /> : stopped ? <p className="py-1 mt-1">Stopped.</p> : null}
        </div>
        {egress.loaded && egress.hasKey === false && (
          <p data-no-ai-key="" className="text-copy text-muted mt-2">
            Typing your own ask, and the questions under Ask about your network, need an AI key. Add one in Settings, Integrations, AI provider.{jobs.length > 0 && ' The Do a job examples work without one.'}
          </p>
        )}
        {accepted(egress) ? null : notice}
        {/* The examples stay under the box once a chat starts (mockup C 1); the conversation follows below them. */}
        <>
            {jobs.length > 0 && <div role="group" aria-labelledby="ask-jobs">
              <h4 id="ask-jobs" className="mt-5 font-semibold text-txt text-copy">Do a job</h4>
              <div className={EXAMPLE_GRID}>
                {jobs.map((ex) => (
                  <button key={ex.ask} type="button" data-job-example={ex.job} onClick={() => showJob(ex)}
                    className="text-left text-copy px-3 py-2.5 rounded-control border border-line bg-fill-quiet text-txt hover:bg-fill-hover">
                    {ex.ask}
                  </button>
                ))}
              </div>
            </div>}
            <div role="group" aria-labelledby="ask-questions">
              <h4 id="ask-questions" className="mt-5 font-semibold text-txt text-copy">Ask about your network</h4>
              <div className={EXAMPLE_GRID}>
                {QUESTIONS.map((sg) => (
                  <button key={sg} type="button" onClick={() => ask(sg)}
                    className="text-left text-copy px-3 py-2.5 rounded-control border border-border text-field-txt hover:bg-pick-bg">
                    {sg}
                  </button>
                ))}
              </div>
            </div>
        </>
        {items.length > 0 && (
          <>
            <div className="flex justify-end mt-2">
              <button
                type="button"
                className="text-note text-muted hover:text-field-txt underline-offset-2 hover:underline disabled:opacity-40"
                onClick={() => { put({ ...chatRef.current, items: [] }); setInput(''); setStopped(false) }}
                disabled={busy}
              >
                New chat
              </button>
            </div>
            <div role="log" aria-live="polite" aria-label="Conversation" tabIndex={0} ref={logRef} className="flex-1 min-h-[240px] overflow-y-auto overscroll-contain">
              <div className="flex flex-col gap-5 py-2">
                {items.map((it, i) => <Message key={i} item={it} onRetry={busy ? null : submit} onAsk={busy ? null : submit} />)}
              </div>
            </div>
          </>
        )}
        {accepted(egress) ? notice : null}
      </div>
      <BudgetLine budget={budget} />
    </Card>
  )
}

// The egress notice states, before the first question, that asking sends live
// tenant data off this machine and to where. Asking stays off until the reader
// has pressed Understood, once per provider host: a new host asks again.
//
// NOTHING SAID SO. Not this tab, not the README, not DEPLOYMENT.md. Measured
// against a capture server standing in for the provider, one question ("which
// hosts are offline?") sent 5,879 bytes including real hostnames and internal IP
// addresses; across the eleven tools the same path sends subnet names and
// addresses, DNS zone FQDNs, DNS view comments, DHCP lease hostnames, threat feed
// names, and audit log entries with the user identity and role attached.
//
// That egress is not a bug — the feature cannot work without it. Not telling the
// operator was. The destination is the server's llmSendsTo (the vault's base URL, else
// LLM_BASE_URL, else api.groq.com) rather than hardcoded, so a self-hosted or proxied endpoint reports itself honestly
// instead of being described as Groq.
const EGRESS_KEY = 'bx:ai-egress-ok'

// The company behind a provider address, so the notice names who gets the
// question (GUI audit E8). An address not listed is named as it is.
const AI_COMPANY = {
  'api.groq.com': 'Groq',
  'api.openai.com': 'OpenAI',
  'api.anthropic.com': 'Anthropic',
  'generativelanguage.googleapis.com': 'Google',
  'api.mistral.ai': 'Mistral',
}
const aiCompany = (host) => AI_COMPANY[host] || `the AI service at ${host}`

// Read fresh before every question: the provider can change in Settings while
// this page stays open. key is null when the host is unknown.
async function readEgress() {
  try {
    const r = await fetch('/api/vault/status', { cache: 'no-store' })
    if (!r.ok) throw new Error(String(r.status))
    const d = await r.json()
    const host = (d && d.llmSendsTo) || ''
    // Only a plain false says there is no key; a server that does not say is taken as having one.
    return { loaded: true, host, key: host || null, hasKey: d?.llmHasKey !== false }
  } catch {
    return { loaded: true, host: '', key: null, hasKey: true }
  }
}

function egressAccepted(key) {
  if (!key) return false
  try { return JSON.parse(localStorage.getItem(EGRESS_KEY) || '[]').includes(key) } catch { return false }
}

function acceptEgress(key) {
  if (!key) return
  try {
    const list = JSON.parse(localStorage.getItem(EGRESS_KEY) || '[]')
    if (!list.includes(key)) localStorage.setItem(EGRESS_KEY, JSON.stringify([...list, key].slice(-20)))
  } catch { /* storage off: asked again next visit */ }
}

function EgressNotice({ egress, accepted, onAccept }) {
  const [open, setOpen] = useState(false)
  const { host, loaded } = egress
  if (accepted && !open) {
    return (
      <p className="text-copy text-muted mt-3">
        Questions send details from this account to {host ? aiCompany(host) : 'your AI provider'}.{' '}
        <button type="button" className="underline underline-offset-2" onClick={() => setOpen(true)}>Details</button>
      </p>
    )
  }
  const text = !loaded
    ? 'Checking where questions are sent…'
    : host
      ? `Asking a question sends live details from this account, such as hostnames, IP addresses, DNS names and audit entries, to ${AI_COMPANY[host] ? `${AI_COMPANY[host]} (${host})` : aiCompany(host)}. Nothing is sent until you ask.`
      : 'Asking a question sends live details from this account to your AI provider. Its address could not be read, so asking is off until it can be. Reload the page to try again.'
  return (
    <div role="note" className="mt-3 text-copy text-left rounded-control border px-3 py-2.5" style={{ borderColor: 'var(--color-warn)', color: 'var(--color-warn)' }}>
      {text}
      <div className="mt-2 flex justify-end">
        {accepted ? (
          <button type="button" className="underline underline-offset-2" onClick={() => setOpen(false)}>Hide</button>
        ) : (
          <Button disabled={!host} onClick={onAccept} label="Allow AI questions" />
        )}
      </div>
    </div>
  )
}

// ---------- main ----------

// One centered chat (the owner's pick C 1, 2026-12-01). The grid saves no
// layout: with one panel there is nothing to arrange, and a layout saved when
// Threat lookup sat beside it could otherwise hide or squeeze the chat.
export default function Ai() {
  return (
    <div className="w-full px-8 pt-7 pb-5">
      <PageTitle className="mb-4">Ask AI</PageTitle>
      <CardGrid>
        <ChatCard panelId="ai-ask" />
      </CardGrid>
    </div>
  )
}
