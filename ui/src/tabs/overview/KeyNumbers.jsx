import Tip from '../../components/Tip.jsx'
import { keyNumbers } from './model.js'

const SEV_WORD = { crit: 'Critical', warn: 'Warning' }

/** The one sign for "needs a look": a shape as well as the amber, so it reads without color. */
export function Mark() {
  return <svg className="ov-mark" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 2 15 14H1z" fill="currentColor" /></svg>
}

/** Five readings in one row, each a link to its page. How each was counted is its tip. */
export default function KeyNumbers({ board, services, dns, threats }) {
  return (
    <section aria-label="Key numbers" className="ov-keys" data-tip-align="start" data-tip-narrow="">
      {keyNumbers({ board, services, dns, threats }).map((item) => (
        <Tip as="a" key={item.key} data-key={item.key} data-state={item.value === null ? 'unread' : item.value === 0 ? 'zero' : item.sev} href={item.href}
          className="ov-key" tip={item.tip} aria-labelledby={`ov-key-${item.key}-label ov-key-${item.key}-number`}>
          <span className="ov-key-number" id={`ov-key-${item.key}-number`}>{item.display}{item.unit && ` ${item.unit}`}</span>
          <span className="ov-key-label" id={`ov-key-${item.key}-label`}>
            {item.sev !== 'none' && <><Mark /><span className="sr-only">{SEV_WORD[item.sev]}: </span></>}{item.label}
          </span>
          {/* The line stays when it is empty, so nothing below moves when a note arrives. */}
          <span className="ov-key-note">{item.note || '\u00a0'}</span>
        </Tip>
      ))}
    </section>
  )
}
