// Membership belongs to each page. Filtering out a sibling must not take
// away the heading above the pages that remain.
export function navPages(group, tabs) {
  const pages = group.tabIds.map((id) => tabs.find((t) => t.id === id)).filter(Boolean)
  return pages.map((page, i) => ({ ...page,
    heading: group.subheadings?.[page.id] !== group.subheadings?.[pages[i - 1]?.id] ? group.subheadings?.[page.id] : '',
  }))
}
