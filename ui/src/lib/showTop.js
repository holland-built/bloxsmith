/** Brings the top of something into view when it is above the page or under its header. */
export function showTop(el) {
  if (el.getBoundingClientRect().top < parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop)) el.scrollIntoView({ block: 'start' })
}
