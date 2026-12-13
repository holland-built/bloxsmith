import { Fragment } from 'react'

// One set of labels, links and groups for the plain and Astryx menus.
export default function MenuContents({ groups, Item }) {
  const rows = items => items.map(({ key, heading, current, ...item }) => <Fragment key={key}>
    {heading && <p aria-hidden="true" className="menu-subheading">{heading}</p>}
    {/* 'true' is the choice the open page is inside of; true is the page itself. */}
    <Item {...item} data-value={key} aria-current={current === true ? 'page' : current || undefined}
      className="ax-menu-row" endContent={current ? <span aria-hidden="true">✓</span> : undefined} />
  </Fragment>)
  return groups.map(group => group.label ? <div key={group.key} role="group" aria-label={group.label}>
    {group.href
      ? <Item icon={group.icon} label={group.label} href={group.href} onClick={group.onClick} data-value={group.key} aria-current={group.current ? 'page' : undefined}
          className="ax-menu-row ax-menu-group" endContent={group.current ? <span aria-hidden="true">✓</span> : undefined} />
      : <div aria-hidden="true" className="px-2.5 pt-2 pb-1 text-note text-dim">{group.icon}{group.label}</div>}
    {group.note && <p aria-hidden="true" className="menu-group-note">{group.note}</p>}
    {rows(group.items)}
  </div> : <Fragment key={group.key}>{rows(group.items)}</Fragment>)
}
