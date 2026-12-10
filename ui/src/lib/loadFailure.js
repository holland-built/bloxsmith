export const LOAD_NEXT_STEP = 'Reload, or check the connection in Settings.'
export function loadFailureLabel(label) {
  if (!/ unavailable$/i.test(label)) return label
  return `Couldn't load ${label.replace(/(?: feed)?(?: is| are)? unavailable$/i, '')}`
}
