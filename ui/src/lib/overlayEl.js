// One piece of drag chrome, such as an insertion line: fixed to the page, above
// it and out of its layout. Whoever asks for it removes it.
export function overlayEl(attr, css) {
  const el = document.createElement('div')
  el.setAttribute(attr, '')
  el.style.cssText = `position:fixed;z-index:60;pointer-events:none;${css}`
  document.body.appendChild(el)
  return el
}
