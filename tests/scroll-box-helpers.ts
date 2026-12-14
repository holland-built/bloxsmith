import { expect } from './fixtures';
import type { Locator } from '@playwright/test';

// A long list must stop at a set height and scroll inside (owner, 2026-12-11:
// "a certain size and then a scroll in that"). Finds the nearest ancestor of
// `list` that actually scrolls, and checks that it is no taller than `max`,
// that it is a keyboard stop, and that the last row can be scrolled into view.
// On a list that grows the page, the nearest scroller is the page itself, far
// taller than `max`, so this fails.
export async function expectBoundedScroll(list: Locator, last: Locator, max: number) {
  await expect(last).toBeAttached();
  const box = await list.evaluate((el) => {
    for (let n = el.parentElement; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (/(auto|scroll)/.test(s.overflowY) && n.scrollHeight > n.clientHeight + 1) {
        return { height: n.clientHeight, tab: n.getAttribute('tabindex'), role: n.getAttribute('role'), label: n.getAttribute('aria-label') };
      }
    }
    return null;
  });
  expect(box, 'a scrolling box around the list').not.toBeNull();
  expect(box!.height).toBeLessThanOrEqual(max + 2);
  // The box marks itself on the first frame after its rows arrive.
  await expect.poll(() => list.evaluate((el) => {
    for (let n = el.parentElement; n; n = n.parentElement) if (n.hasAttribute('data-scroll-box')) return [n.getAttribute('tabindex'), n.getAttribute('role'), !!n.getAttribute('aria-label'), getComputedStyle(n).overscrollBehaviorY].join(',');
    return '';
  })).toBe('0,group,true,contain');
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
}
