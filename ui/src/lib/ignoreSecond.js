// A press on a card shows the next question, so the second click of a
// double-click lands on whatever is there by then. It does nothing in the job;
// the header and menu are somewhere else, so a press there counts.
export function ignoreSecond() {
  const at = Date.now()
  window.addEventListener('click', (e) => {
    if (!e.target.closest('.wizard')) return
    if (e.detail > 1 || (e.detail && e.pointerType !== 'mouse' && Date.now() - at < 400)) { e.stopPropagation(); e.preventDefault() }
  }, { capture: true, once: true })
}
