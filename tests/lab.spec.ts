import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// Build a lab writes to a NIOS Grid and AWS. The server is faked here; these
// tests check that the page never builds without a preview, never deletes
// without listing first, and says what it does not know. LAB_SHOTS saves a
// picture of each step.

const SHOTS = process.env.LAB_SHOTS || '';

const BUILD = {
  id: 'acme-co-lab-1a2b3c', status: 'built', cidr: '10.20.0.0/24', left: [],
  input: { customer: 'Acme & Co', size: 24, reserve: [1, 2, 3, 50] },
};
const PLAN = {
  input: { customer: 'Acme & Co', size: 24, reserve: [1, 2, 3, 50], dnsView: 'default' },
  name: 'acme-co-lab', zone: 'acme-co-lab.test', cidr: '10.20.0.0/24', spaceName: 'default-example',
  awsAccount: '111111111111', items: [], newParent: true, parent: '10.20.0.0/16',
};
const LINKS = {
  networks: 'https://csp.infoblox.com/#/ipam', zones: 'https://csp.infoblox.com/#/dns/views', nios: 'https://gm.example.test/ui/',
  subnets: 'https://us-east-1.console.aws.amazon.com/vpcconsole/home', route53: 'https://us-east-1.console.aws.amazon.com/route53/v2/hostedzones',
};

async function world(page, sent: { url: string; body: any }[]) {
  await installBaselineWorld(page);
  await page.route('**/api/lab/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace('/api/lab/', '');
    const body = route.request().method() === 'POST' ? route.request().postDataJSON() : null;
    if (body) sent.push({ url: path, body });
    const json = {
      state: { ok: true, why: '', settings: {}, builds: [], spaces: [{ id: 'ipam/ip_space/s1', name: 'default-example', grid: 'example' }] },
      grid: { ok: true, grid: { name: 'example', nios: 'gm.example.test', networkViews: ['default'], networkView: 'default', dnsViews: [{ name: 'default', networkView: 'default' }], blocks: [{ name: '10.20.0.0/16', networkView: 'default' }] } },
      preflight: { ok: true, checks: [{ ok: false, says: 'AWS is signed in', fix: 'Run: aws login --profile lab --region us-east-1' }] },
      preview: { ok: true, preview: 'p1', plan: { ...PLAN, links: LINKS } },
      build: { ok: true, build: BUILD },
      check: { ok: true, links: LINKS, seen: { nios: { ok: true, says: 'NIOS has it' }, portal: { ok: false, says: 'Portal: waiting (about 12 minutes)' }, aws: { ok: true, says: 'AWS has it' } } },
      teardown: body?.dry
        ? { ok: true, plan: { removes: ['AWS VPC acme-co-lab (vpc-1)', 'Grid network 10.20.0.0/24'], left: [], keeps: 'The parent block 10.20.0.0/16 stays.' } }
        : { ok: true, build: { ...BUILD, status: 'removed' } },
    }[path];
    await route.fulfill({ json });
  });
}

for (const [size, viewport] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
  test(`the four steps, ${size}`, async ({ page }) => {
    const sent: { url: string; body: any }[] = [];
    await page.setViewportSize(viewport);
    await world(page, sent);
    const shot = async (n: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${size}-${n}.png`, fullPage: size === 'phone' }); };
    await page.goto('/#lab');

    await expect(page.getByRole('heading', { name: 'Who is it for, and where does it go?' })).toBeVisible();
    await page.getByLabel('Customer name').fill('Acme & Co');
    await page.getByLabel('Grid space').selectOption('ipam/ip_space/s1');
    await page.getByLabel('Parent block').fill('10.20.0.0/16');
    await page.getByLabel('AWS profile').fill('lab');
    await page.getByLabel('AWS region').fill('us-east-1');
    await expect(page.getByText('aws login --profile lab --region us-east-1')).toBeVisible();
    await shot('1-who');
    await page.getByRole('button', { name: 'Next' }).click();

    await expect(page.getByText('app01.acme-co-lab.test')).toBeVisible();
    await shot('2-what');
    await page.getByRole('button', { name: 'Preview', exact: true }).click();

    await expect(page.getByText('No overlap in the Grid or AWS')).toBeVisible();
    await expect(page.getByText('(new, stays after tear down)')).toBeVisible();
    await expect(page.getByRole('link', { name: 'AWS subnets' })).toBeVisible();
    expect(sent.map((s) => s.url)).toEqual(['preview']);
    await shot('3-preview');
    await page.getByRole('button', { name: 'Build', exact: true }).click();

    await expect(page.getByText('Portal: waiting (about 12 minutes)')).toBeVisible();
    await expect(page.getByText('NIOS has it')).toBeVisible();
    await expect(page.getByText('DNS names answering queries is not checked in this version.')).toBeVisible();
    await shot('4-built');
    await page.getByRole('button', { name: 'Tear down' }).click();
    await expect(page.getByText('Tear down removes these:')).toBeVisible();
    expect(sent.filter((s) => s.url === 'teardown').map((s) => s.body.dry)).toEqual([true]);
    await shot('5-teardown-list');
    await page.getByRole('button', { name: 'Delete these' }).click();
    await expect(page.getByRole('heading', { name: 'Removed for Acme & Co' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}
