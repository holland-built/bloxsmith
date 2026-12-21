import { pickOption } from './pick-option';
import { test, expect } from './fixtures';
import { installBaselineWorld } from './page-fixtures';

// Build a lab writes to a NIOS Grid and AWS. The server is faked here; these
// tests check that the page never builds without a preview, never deletes
// without listing first, and says what it does not know. LAB_SHOTS saves a
// picture of each step.

const SHOTS = process.env.LAB_SHOTS || '';
const AZURE_ACCOUNT = '11111111-1111-1111-1111-111111111111/22222222-2222-2222-2222-222222222222/user/demo@example.test';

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

async function world(page, sent: { url: string; body: any }[], cloud = 'aws') {
  await installBaselineWorld(page);
  await page.route('**/api/lab/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace('/api/lab/', '');
    const body = route.request().method() === 'POST' ? route.request().postDataJSON() : null;
    if (body) sent.push({ url: path, body });
    const json = {
      state: { ok: true, why: '', settings: {}, builds: [], spaces: [{ id: 'ipam/ip_space/s1', name: 'default-example', grid: 'example' }] },
      grid: { ok: true, grid: { name: 'example', nios: 'gm.example.test', networkViews: ['default'], networkView: 'default', dnsViews: [{ name: 'default', networkView: 'default' }], blocks: [{ name: '10.20.0.0/16', networkView: 'default' }] } },
      preflight: { ok: true, checks: [{ ok: false, says: cloud === 'aws' ? 'AWS is signed in' : 'Azure is signed in', fix: cloud === 'aws' ? 'Run: aws login --profile lab --region us-east-1' : 'Run: az login' }, ...(cloud === 'aws' ? [] : [{ ok: true, says: 'Azure labs have not yet been run against a live account.' }])] },
      preview: { ok: true, preview: 'p1', plan: { ...PLAN, ...(cloud === 'aws' ? {} : { cloud, cloudAccount: AZURE_ACCOUNT, input: body }), links: LINKS } },
      build: { ok: true, build: cloud === 'aws' ? BUILD : { ...BUILD, cloud } },
      check: { ok: true, links: LINKS, seen: { nios: { ok: true, says: 'NIOS has it' }, portal: { ok: false, says: 'Portal: waiting (about 12 minutes)' }, [cloud === 'aws' ? 'aws' : 'cloud']: { ok: true, says: cloud === 'aws' ? 'AWS has it' : 'Azure has it' } } },
      teardown: body?.dry
        ? { ok: true, plan: { removes: ['AWS VPC acme-co-lab (vpc-1)', 'Grid network 10.20.0.0/24'], left: [], keeps: 'The parent block 10.20.0.0/16 stays.' } }
        : { ok: true, build: { ...BUILD, status: 'removed' } },
    }[path];
    await route.fulfill({ json });
  });
}

test('Azure uses its own scope, preview and readback', async ({ page }) => {
  const sent: { url: string; body: any }[] = [];
  await world(page, sent, 'azure');
  await page.goto('/#lab');
  await page.getByLabel('Customer name').fill('Acme & Co');
  await pickOption(page.getByLabel('Grid space'), 'ipam/ip_space/s1');
  await page.getByLabel('Parent block').fill('10.20.0.0/16');
  await page.getByLabel('AWS profile').fill('old-aws-profile');
  await page.getByRole('radio', { name: 'Azure', exact: true }).check();
  await expect(page.getByLabel('AWS profile')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Next' })).toBeDisabled();
  await page.getByLabel('Azure subscription').fill('subscription-1');
  const preflight = page.waitForRequest(request => {
    const url = new URL(request.url());
    return url.pathname === '/api/lab/preflight' && url.searchParams.get('cloud') === 'azure' && url.searchParams.get('subscription') === 'subscription-1' && url.searchParams.get('region') === 'eastus';
  });
  await page.getByLabel('Azure region').fill('eastus');
  const checked = new URL((await preflight).url());
  expect(checked.searchParams.get('profile')).toBe('');
  await expect(page.getByText('Azure labs have not yet been run against a live account.')).toBeVisible();
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    for (const [size, width] of [['desktop', 1440], ['narrow', 1024]] as const) {
      await page.setViewportSize({ width, height: 900 });
      await expect(page.getByRole('radio', { name: 'Google Cloud', exact: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/azure-${theme}-${size}.png`, fullPage: true });
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByRole('option', { name: '/24 (251 usable in Azure)', exact: true })).toHaveCount(1);
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  expect(sent[0].body).toMatchObject({ cloud: 'azure', subscription: 'subscription-1', region: 'eastus', profile: '', project: '' });
  await expect(page.getByText('No overlap in the Grid or Azure')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Azure subnets' })).toBeVisible();
  await expect(page.getByText(AZURE_ACCOUNT, { exact: true })).toBeVisible();
  await expect(page.getByText('AWS account:')).toHaveCount(0);
  await page.setViewportSize({ width: 1024, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/azure-dark-phone-preview.png`, fullPage: true });
  await page.getByRole('button', { name: 'Build', exact: true }).click();
  await expect(page.getByText('Azure has it')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open Azure' })).toBeVisible();
});

for (const [size, viewport] of [['desktop', { width: 1440, height: 900 }], ['narrow', { width: 1024, height: 900 }]] as const) {
  test(`the four steps, ${size}`, async ({ page }) => {
    const sent: { url: string; body: any }[] = [];
    await page.setViewportSize(viewport);
    await world(page, sent);
    const shot = async (n: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${size}-${n}.png`, fullPage: size === 'narrow' }); };
    await page.goto('/#lab');

    await expect(page.getByRole('heading', { name: 'Who is it for, and where does it go?' })).toBeVisible();
    await page.getByLabel('Customer name').fill('Acme & Co');
    await pickOption(page.getByLabel('Grid space'), 'ipam/ip_space/s1');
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
