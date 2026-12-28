import { useEffect, useId, useRef, useState } from 'react'
import './PageTabs.css'
import { TabsEndSlot } from './pageSlots.js'
import { showTop } from '../lib/showTop.js'

// The keyboard also stops on the panel itself. The browser leaves a panel taller
// than the window where it is, so its top could stay under the page's header.
const PANEL = { role: 'tabpanel', tabIndex: 0, onFocus: (e) => { if (e.target === e.currentTarget && e.target.matches(':focus-visible')) showTop(e.target) } }

// Keep the panel shell for aria-controls, and its contents after the first visit.
function TabPanel({ active, children, ...props }) {
  const [visited, setVisited] = useState(active)
  if (active && !visited) setVisited(true)
  return <div {...PANEL} hidden={!active} {...props}>{visited && children}</div>
}

export default function PageTabs({ tabs, label, value, onChange, children: page }) {
  const prefix = useId()
  // A link can open one tab: #assets?tab=connections.
  const [selected, select] = useState(() => {
    const asked = new URLSearchParams(location.hash.split('?')[1] ?? '').get('tab')
    return tabs.some(t => t.id === asked) ? asked : tabs[0]?.id
  })
  const [previous, remember] = useState({})
  // A repeated link to the same panel carries a fresh request, as in Fold.
  if (tabs.some(({ id, asked }) => asked !== previous[id])) {
    const target = tabs.find(({ id, asked }) => asked && asked !== previous[id])
    remember(Object.fromEntries(tabs.map(({ id, asked }) => [id, asked])))
    if (target) select(target.id)
  }
  const active = value ?? (tabs.some(t => t.id === selected) ? selected : tabs[0]?.id)
  if (!value && active !== selected) select(active)
  // A lazy route can briefly hide the tablist and drop keyboard focus.
  // Restore it only for a choice made here, never for a bookmark or Back.
  const pending = useRef(null)
  const [end, setEnd] = useState(null)
  const list = useRef(null)
  function choose(id) {
    if (!onChange) return select(id)
    pending.current = id === active ? null : id
    onChange(id)
  }
  useEffect(() => {
    if (pending.current === active) list.current?.querySelector('[aria-selected=true]')?.focus()
    pending.current = null
  }, [active])

  // Routed tabs share one panel. In particular, Made and Deleted share
  // the same live restore operation and its focus target.
  const panelId = id => value ? prefix + '-page' : prefix + '-panel-' + id

  function move(e, index) {
    const last = tabs.length - 1
    const next = { ArrowLeft: index ? index - 1 : last, ArrowRight: index === last ? 0 : index + 1, Home: 0, End: last }[e.key]
    if (next === undefined) return
    e.preventDefault()
    choose(tabs[next].id)
    e.currentTarget.parentElement.children[next].focus()
  }

  return (
    <>
      <div className="page-tabs-row">
      <div ref={list} role="tablist" className="page-tabs" aria-label={label}>
        {tabs.map(({ id, name, failed }, index) => (
          <button key={id} type="button" role="tab" id={`${prefix}-tab-${id}`} aria-controls={panelId(id)}
            aria-selected={active === id} tabIndex={active === id ? 0 : -1}
            onClick={() => choose(id)} onKeyDown={e => move(e, index)}>
            {name}{failed && <span> {failed === true ? "Couldn't read it" : failed}</span>}
          </button>
        ))}
      </div>
      {/* The page's own title-line controls land here (PageTitle's `end`). */}
      <div ref={setEnd} className="page-tabs-end" />
      </div>
      <TabsEndSlot value={end}>
      {value ? <div {...PANEL} id={panelId(active)} aria-labelledby={`${prefix}-tab-${active}`}>{page}</div>
        : tabs.map(({ id, children }) => (
        <TabPanel key={id} id={`${prefix}-panel-${id}`} aria-labelledby={`${prefix}-tab-${id}`} active={active === id}>{children}</TabPanel>
      ))}
      </TabsEndSlot>
    </>
  )
}
