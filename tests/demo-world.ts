import { installBaselineWorld } from './page-fixtures';
import type { Page, Route } from '@playwright/test';

// The stand-in server for the demo pages (look-12a and look-12b): made-up data
// only, and it counts every request that would change something.
export const ACCOUNT = 'baseline-tenant/2001';
export const NAME = 'Baseline Tenant';
export const SPACE = 'ipam/ip_space/look';
export const json = (r: Route, body: unknown, status = 200) => r.fulfill({ status, json: body });
export const sse = (...frames: object[]) => ({ status: 200, contentType: 'text/event-stream', body: frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join('') });

export const SETTINGS = { pve: 'root@10.0.0.2', pveName: 'pve1', pveIp: '10.0.0.2', pool: 'local-zfs', bridge: 'vmbr9', subnet: '10.99.0.0/24', gateway: '10.99.0.1', image: '/tmp/server.qcow2', owner: 'demo', ram: 4096, cores: 3, disk: '64G', hasJoinToken: true };
export const STEPS = [{ ID: 'ip', Says: 'Take the next free IP in the demo network' }, { ID: 'vm', Says: 'Build the demo server on Proxmox' }];
export const KIT = { id: 'r-kit', job: 'demo', title: 'Demo for lakeside', tenant: ACCOUNT, created: '2026-01-01T09:00:00Z', status: 'built', objects: [{ id: 'ipam/subnet/kit', kind: 'subnet', label: '10.30.1.0/24', state: 'created' }] };

const NONE = { ok: true, who: 'jsmith', name: 'bloxsmith-demo-jsmith', ready: false, partial: false, space: null, block: null, view: null, zone: null, subnet: null };
export const EXAMPLES = { ...NONE, ready: true, space: { id: 'ipam/ip_space/d', name: NONE.name }, block: { id: 'ipam/address_block/d', cidr: '10.250.0.0/16' }, view: { id: 'dns/view/d', name: NONE.name }, zone: { id: 'dns/auth_zone/d', fqdn: 'jsmith.bloxsmith-demo.test.' }, subnet: { id: 'ipam/subnet/d', cidr: '10.250.1.0/24' } };

export type World = {
  target: { known: boolean; tenant?: string; label?: string; writable?: boolean; require_ref?: boolean; reason?: string };
  runs: Record<string, unknown>[]; older: Record<string, unknown>[]; kits: Record<string, unknown>; servers: Record<string, unknown>[]; runsStatus: number; examples: object; job: object | null;
  changes: string[]; // everything that is not a read or a preview, as "METHOD path?query body"
  previews: string[];
};

export async function demoWorld(page: Page, over: Partial<World> = {}) {
  const w: World = { target: { known: true, tenant: ACCOUNT, label: NAME, writable: true }, runs: [], older: [], kits: {}, servers: [], runsStatus: 200, examples: NONE, job: null, changes: [], previews: [], ...over };
  await installBaselineWorld(page);
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (!u.pathname.startsWith('/api/')) return;
    const body = r.postData() || '';
    const live = u.searchParams.get('dry') === '0' || (/^\/api\/(desk|demo-data|lab|dns|edit|selfservice)\b/.test(u.pathname) && r.method() !== 'GET' && !/"dry":true/.test(body) && !u.pathname.endsWith('/preview'));
    const dry = u.searchParams.get('dry') === '1' || /"dry":true/.test(body) || u.pathname === '/api/lab/preview';
    if (live) w.changes.push(`${r.method()} ${u.pathname}${u.search} ${body}`.trim());
    else if (dry) w.previews.push(`${r.method()} ${u.pathname}${u.search} ${body}`.trim());
  });
  await page.route('**/api/vault/write-target*', (r) => json(r, w.target));
  await page.route('**/api/whoami*', (r) => json(r, { role: 'admin' }));
  await page.route('**/api/desk/runs*', (r) => json(r, w.runsStatus === 200 ? { tenant: w.target.tenant ?? '', runs: w.runs, older_demos: w.older, demo: w.kits } : { error: 'The list could not be read.' }, w.runsStatus));
  await page.route('**/api/desk/spaces*', (r) => json(r, { spaces: [{ id: SPACE, name: 'Baseline Space' }] }));
  await page.route('**/api/ipam/spaces*', (r) => json(r, { spaces: [{ id: SPACE, name: 'Baseline Space' }] }));
  await page.route('**/api/templates', (r) => json(r, [{ name: 'amer/lab/look.yaml', site: 'amer-lab', type: 'site', valid: true }]));
  await page.route('**/api/demo/status', (r) => json(r, { tenant: w.target.tenant ?? '', settings: SETTINGS, problems: [], terraform: 'tofu', unlocked: true, steps: STEPS, runs: w.servers }));
  await page.route('**/api/demo/regional-job', (r) => json(r, { job: w.job }));
  await page.route('**/api/vault/demo', (r) => json(r, { ok: true }));
  await page.route('**/api/demo-data', (r) => {
    if (r.request().method() === 'GET') return json(r, w.examples);
    const body = r.request().postDataJSON();
    if (body.dry) return json(r, { ...NONE, dry_run: true, confirm: 'make-code', would_make: [{ kind: 'ip_space', name: NONE.name }] });
    w.examples = EXAMPLES;
    return json(r, { ...EXAMPLES, made: [] });
  });
  await page.route('**/api/demo-data/remove', (r) => {
    const body = r.request().postDataJSON();
    if (body.dry) return json(r, { ok: true, dry_run: true, confirm: 'remove-code', would_remove: [{ id: 'ipam/ip_space/d', kind: 'ip_space', label: NONE.name, exists: true }] });
    w.examples = NONE;
    return json(r, { ok: true, removed: [] });
  });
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
