// The sticky header takes one to three rows, by window width, touch and the
// account's name. Whatever is scrolled into view has to stop below it, so its
// real height is kept in --header-height, which html's scroll-padding-top uses.

/** A ref for the header. */
export function followHeader(header) {
  const { style } = document.documentElement
  const measure = () => style.setProperty('--header-height', `${header.offsetHeight}px`)
  const sizes = new ResizeObserver(measure)
  sizes.observe(header, { box: 'border-box' })
  measure()
  return () => sizes.disconnect()
}
