import { useContext } from 'react'
import { FrameTabs } from '../lib/frame.js'

/** The pages of the part you are in, on the line of the page's title. */
export default function SubTabs() {
  const { part, pages, lit } = useContext(FrameTabs)
  if (pages.length < 2) return null
  return (
    <nav aria-label={`${part} pages`} className="frame-sub">
      {pages.map((p) => <a key={p.id} href={p.href} aria-current={p.id === lit ? 'page' : undefined}>{p.label}</a>)}
    </nav>
  )
}
