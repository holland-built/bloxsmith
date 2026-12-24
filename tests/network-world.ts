import { installBaselineWorld } from './page-fixtures';
import type { Page, Route } from '@playwright/test';

export const ACCOUNT = 'baseline-tenant/2001';
export const NAME = 'Baseline Tenant';
export const SPACE = 'ipam/ip_space/look';
export const json = (r: Route, body: unknown, status = 200) => r.fulfill({ status, json: body });
export const sse = (...frames: object[]) => ({ status: 200, contentType: 'text/event-stream', body: frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join('') });

export type World = {
  target: { known: boolean; tenant?: string; label?: string; writable?: boolean; require_ref?: boolean; reason?: string };
  changes: string[]; // everything that is not a read or a preview, as "METHOD path?query body"
};

export async function networkWorld(page: Page, over: Partial<World> = {}) {
  const w: World = { target: { known: true, tenant: ACCOUNT, label: NAME, writable: true }, changes: [], ...over };
  await installBaselineWorld(page);
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (!u.pathname.startsWith('/api/')) return;
    const body = r.postData() || '';
    const live = u.searchParams.get('dry') === '0';
    if (live) w.changes.push(`${r.method()} ${u.pathname}${u.search} ${body}`.trim());
  });
  await page.route('**/api/vault/write-target*', (r) => json(r, w.target));
  await page.route('**/api/whoami*', (r) => json(r, { role: 'admin' }));
  await page.route('**/api/desk/spaces*', (r) => json(r, { spaces: [{ id: SPACE, name: 'Baseline Space' }] }));
  await page.route('**/api/ipam/spaces*', (r) => json(r, { spaces: [{ id: SPACE, name: 'Baseline Space' }] }));
  return w;
}

// The account in use is another one from now on, as a switch in this tab tells the page.
export async function switchAccount(page: Page, w: World, target: World['target']) {
  w.target = target;
  await page.evaluate(() => { window.dispatchEvent(new Event('bx:write-target')); });
}

// Text that is too faint or cut off, and whether the page scrolls sideways.
export const faults = (page: Page, within: string) => page.locator(within).first().evaluate((el) => {
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  const rgb = (c: string) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data]; };
  const lum = (c: string) => rgb(c).slice(0, 3).map((x) => x / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((n, x, i) => n + x * [0.2126, 0.7152, 0.0722][i], 0);
  const bad: string[] = [];
  if (document.documentElement.scrollWidth - innerWidth > 0) bad.push('the page scrolls sideways');
  for (const node of el.querySelectorAll('h1, h2, h3, p, li, dt, dd, strong, a, button, span, label')) {
    if (!node.getClientRects().length || ![...node.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())) continue;
    if ((node as HTMLButtonElement).disabled || node.closest('button:disabled, .sr-only') || node.classList.contains('sr-only')) continue;
    let back: Element | null = node;
    while (back && rgb(getComputedStyle(back).backgroundColor)[3] < 255) back = back.parentElement;
    const [lo, hi] = [lum(getComputedStyle(node).color), lum(back ? getComputedStyle(back).backgroundColor : '#fff')].sort((a, b) => a - b);
    const ratio = (hi + 0.05) / (lo + 0.05);
    if (ratio < 4.5) bad.push(`${ratio.toFixed(2)}: ${node.textContent!.trim().slice(0, 60)}`);
  }
  return bad;
});
