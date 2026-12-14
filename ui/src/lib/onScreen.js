/** Whether any of it can be seen without scrolling. */
export const onScreen = (el) => { const box = el.getBoundingClientRect(); return box.height > 0 && box.bottom > 0 && box.top < window.innerHeight }
