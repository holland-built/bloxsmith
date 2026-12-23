import { createPortal } from 'react-dom'
import { useTick } from '../tabs/overview/useTick.js'
import { updatedWords } from '../lib/dates.js'

// "Updated just now" in the top bar beside the search, for a page whose title
// sits there (App.jsx, calm pages). `at` is when the page's list was read.
export default function CalmTime({ at, failed }) {
  useTick()
  const header = document.getElementById('calm-time')
  const text = failed
    ? (at ? "Couldn't refresh · " + updatedWords(at) : 'Information is unavailable')
    : at && updatedWords(at)
  return header && text ? createPortal(<span data-updated="">{text}</span>, header) : null
}
