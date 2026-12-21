import type { Page, Route } from '@playwright/test';
import { expect } from '@playwright/test';
import CHART_OPTIONS from './chart-options.json';

// Synthetic API responses for tests/page-baseline.spec.ts (tier 2 of
// plans/033-page-baselines.md).
//
// WHY THIS EXISTS. Tier-1 baselines were captured with no Infoblox tenant, so
// every data panel on the page held "feed unavailable"-class copy, and five
// tabs — changes, provision, selfservice, editor, drift — could not be recorded
// at all because their upstream calls die on `dial tcp: lookup csp.invalid: no
// such host` and the console errors that follow are real errors, not empty
// states. Faking every response turns that into a fixed, healthy page that
// looks the same on every machine and on CI, which is the only way those five
// get a baseline and the only way any of them proves more than page structure.
//
// EVERYTHING HERE IS INVENTED. Nothing was recorded from the real tenant. This
// repo is public, and a HAR or a copied payload of live Infoblox traffic would
// publish real hostnames, IP space and tenant identifiers. Response SHAPES were
// read from the running server (key names only, no values) and from the
// payloads the 20-odd existing mocking specs already use; every value below was
// written by hand to be obviously fake.
//
// THE ENDPOINT LIST IS MEASURED, NOT GUESSED. A temporary probe spec recorded
// every /api/ request each page issues on load (2026-08-12). Five calls are
// made by the app shell on every page — brand, data, update/check, vault/status,
// views — and each page adds at most two of its own. Reading the JSX would have
// missed /api/data, which every tab depends on and no tab names.
//
// The five */stream endpoints on Provision are deliberately absent: the probe
// shows they are never touched on load, only on submit. A page-load baseline
// does not reach them.

// The instant the browser clock is frozen to. Every timestamp below is derived
// from it, so a row is always the same number of minutes old and a rendered
// "3 hours ago" cannot drift between two captures.
export const FIXED_NOW = new Date('2026-01-01T12:00:00Z');

const HOUR = 60 * 60 * 1000;
const agoIso = (ms: number) => new Date(FIXED_NOW.getTime() - ms).toISOString();

type Handler = {
  method: string;
  path: string;
  body: unknown;
  status?: number;
  // Some shell endpoints are not requested by every page. Only handlers marked
  // required are asserted to have actually been hit.
  required?: boolean;
};

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

// ---------------------------------------------------------------------------
// Audit rows, defined here rather than next to the Changes fixture because
// /api/data's `auditLogs` feed carries the same shape and the shell payload
// below needs them. Shape measured from the live server on 2026-08-06 and
// already relied on by tests/changes.spec.ts: action, id, resource, result, ts,
// user, who_kind, who_role. `ts` is the timestamp — `created_at` is the upstream
// ordering param and is not on the row.
// ---------------------------------------------------------------------------
const auditRow = (over: Record<string, string>) => ({
  action: 'UPDATE',
  resource: 'addressservice',
  result: 'success',
  user: 'service.baseline',
  who_kind: 'service',
  who_role: 'ib-baseline-admin',
  ...over,
});

// Six hours of span with three actors, one delete and one failure, all fixed
// against FIXED_NOW so the 24-hour window, the grouping and the midpoint split
// land in the same place on every run.
const CSP_AUDIT_ROWS = [
  auditRow({ id: 'b1', ts: agoIso(6 * HOUR), user: 'actor-alpha', resource: 'auth_zone' }),
  auditRow({ id: 'b2', ts: agoIso(5 * HOUR), user: 'actor-beta', resource: 'addressservice' }),
  auditRow({ id: 'b3', ts: agoIso(4 * HOUR), user: 'actor-alpha', action: 'DELETE', resource: 'dnsrecord' }),
  auditRow({ id: 'b4', ts: agoIso(2 * HOUR), user: 'actor-beta', resource: 'subnetservice' }),
  auditRow({ id: 'b5', ts: agoIso(1 * HOUR), user: 'actor-gamma', result: 'failed: denied', resource: 'addressservice' }),
];

// ---------------------------------------------------------------------------
// The app shell — requested by every page.
// ---------------------------------------------------------------------------

// The single payload every tab reads. `_meta` carries one status per feed and
// the UI renders a failed feed differently from an empty one — that difference
// is what tests/failure-not-absence*.spec.ts exists to protect. Every feed is
// `ok` here, which is the whole point: it is the state no credential-free run
// can produce, and the state in which a lost panel is actually visible.
//
// The arrays used to be EMPTY, which rendered each panel's healthy no-rows state
// and left row rendering unproven everywhere. Each feed now carries a small
// number of rows in the shape the live server returns (read as key names only on
// 2026-08-13), so a regression in how a row renders fails instead of passing.
//
// Row counts are deliberately tiny — two or three each. These feed tables, maps
// and charts across a dozen panels, and a baseline is read by a human in a diff:
// 500 synthetic subnets would make every one of those YAML files unreadable and
// nobody would review them. Enough rows to prove grouping, sorting and
// severity-band rendering, and no more.
const DATA_FEEDS = ['subnets', 'leases', 'hosts', 'zones', 'dnsViews', 'secPolicies', 'feeds', 'auditLogs'];

// util drives the "≥N% full" bands, so the three rows sit either side of the
// thresholds rather than clustering: one healthy, one warn, one critical.
const SUBNETS = [
  { id: 'ipam/subnet/baseline-1', addr: '10.10.0.0', cidr: 24, name: 'baseline-net-a', site: 'baseline-site', total: 254, used: 25, util: 10 },
  { id: 'ipam/subnet/baseline-2', addr: '10.20.0.0', cidr: 24, name: 'baseline-net-b', site: 'baseline-site', total: 254, used: 215, util: 85 },
  { id: 'ipam/subnet/baseline-3', addr: '10.30.0.0', cidr: 24, name: 'baseline-net-c', site: 'other-site', total: 254, used: 249, util: 98 },
];
const LEASES = [
  { addr: '10.10.0.5', host: 'baseline-host-a', state: 'active', subnet: '10.10.0.0/24', subnet_id: 'ipam/subnet/baseline-1' },
  { addr: '10.20.0.9', host: 'baseline-host-b', state: 'expired', subnet: '10.20.0.0/24', subnet_id: 'ipam/subnet/baseline-2' },
];
// THREE statuses, not two. The host-status legend renders one entry per status
// present, and tests/drilldown.spec.ts clicks the "Offline" entry to prove it
// drills through to Infra with the status carried across. With only ok and
// degraded there is no Offline entry to click and that spec fails on a fixture
// gap that looks exactly like a platform difference — which is how it spent
// months mis-diagnosed in LINUX_CI_UNPROVEN_SPECS.
const HOSTS = [
  { id: 'infra/host/baseline-1', ip: '10.10.0.2', name: 'baseline-host-a', status: 'ok', type: 'onprem' },
  { id: 'infra/host/baseline-2', ip: '10.20.0.2', name: 'baseline-host-b', status: 'degraded', type: 'onprem' },
  { id: 'infra/host/baseline-3', ip: '10.30.0.2', name: 'baseline-host-c', status: 'offline', type: 'onprem' },
];
const ZONES = [
  { id: 'dns/auth_zone/baseline-1', fqdn: 'baseline.example.', view: 'baseline-view', records: 12, ttl: 3600, neg_ttl: 900, dnssec_status: 'SIGNED', anomaly: false, issues: [] },
  { id: 'dns/auth_zone/baseline-2', fqdn: 'other.example.', view: 'baseline-view', records: 3, ttl: 300, neg_ttl: 900, dnssec_status: 'UNSIGNED', anomaly: true, issues: ['TTL Too Low'] },
];
const DNS_VIEWS = [{ id: 'dns/view/baseline-1', name: 'baseline-view', comment: 'the only view' }];
const SEC_POLICIES = [
  { id: 'sec/policy/baseline-1', name: 'baseline-policy', action: 'block', active: true, created: agoIso(48 * HOUR), rules: 4 },
];
const FEEDS = [
  { id: 1, name: 'baseline-feed', cat: 'malware', conf: 'high', entries: 1200, level: 'high', active: true },
  { id: 2, name: 'baseline-feed-off', cat: 'phishing', conf: 'medium', entries: 40, level: 'medium', active: false },
];

// Exported so a spec can serve a VARIANT of the same payload rather than
// route.fetch()-ing past the fixture layer to a server that has no tenant —
// which returns an empty estate and looks like the panel simply not updating.
// tests/keyboard-reach.spec.ts inverts the network utilisations with it.
//
// IT IS A SHALLOW COPY. The arrays inside are the module's own SUBNETS, HOSTS
// and so on, so a caller that mutates a row rewrites the fixture for every test
// after it in the same worker. structuredClone it first.
export const dataPayload = () => ({
  subnets: SUBNETS,
  leases: LEASES,
  hosts: HOSTS,
  zones: ZONES,
  dnsViews: DNS_VIEWS,
  secPolicies: SEC_POLICIES,
  feeds: FEEDS,
  auditLogs: CSP_AUDIT_ROWS,
  _totals: { degraded: false, hosts: HOSTS.length, subnets: SUBNETS.length, subnetsCrit: 1, subnetsWarn: 1 },
  _meta: Object.fromEntries(DATA_FEEDS.map((k) => [k, 'ok'])),
});

const SHELL: Handler[] = [
  // Returns {} on a real server with no brand configured — the default, and the
  // state a new customer is in.
  { method: 'GET', path: '/api/brand', body: {}, required: true },
  { method: 'GET', path: '/api/data', body: dataPayload(), required: true },
  // Pinned to "no update available". A live check would put a version banner in
  // the header, and the answer would change every time a release is cut, which
  // is a baseline that rots on its own.
  {
    method: 'GET',
    path: '/api/update/check',
    body: { available: false, current: 'v0.0.0-baseline', latest: 'v0.0.0-baseline', checkDisabled: false, selfUpdate: false, url: '' },
    required: true,
  },
  {
    method: 'GET',
    path: '/api/vault/status',
    body: {
      active: 'baseline-tenant',
      exists: true,
      ready: true,
      unlocked: true,
      vaultMode: false,
      hasGroq: false,
      llm: { base_url: '', hasKey: false, model: '' },
      llmSendsTo: 'api.groq.com',
      tenants: [{ id: 'baseline-tenant', label: 'Baseline Tenant' }],
      update: { available: false, checkDisabled: false, current: 'v0.0.0-baseline', latest: 'v0.0.0-baseline', selfUpdate: false, url: '' },
      version: 'v0.0.0-baseline',
      writeAllowed: [],
    },
    required: true,
  },
  // No saved layouts. A saved view reorders panels, so an empty list is the
  // only arrangement that means "the order the code ships with".
  { method: 'GET', path: '/api/views', body: { views: [] }, required: true },
  // Which tenant a write lands in and whether it may be changed. The tenant
  // chip in the header asks on every page, so it belongs to the shell. Writable
  // in the baseline world, so the Provision stream specs run as before;
  // provision-write-access.spec.ts overrides it to read-only.
  { method: 'GET', path: '/api/vault/write-target', body: { known: true, tenant: 'baseline-tenant/-', label: 'Baseline Tenant', writable: true }, required: true },
];

// ---------------------------------------------------------------------------
// Per-page additions.
// ---------------------------------------------------------------------------

// `truncated: true` DELIBERATELY, and it is not a lie about these five rows: the
// flag is the server's statement that more entries exist upstream, which is what
// CSPAudit sends whenever its `_limit` was reached (measured on the live tenant
// 2026-08-20: count 500, truncated true). It was `false` here, so the branch that
// had the defect — the count chip printing a request cap as though it were the
// number of matching entries — was the one branch no baseline ever rendered.
// A fixture that only exercises the healthy path cannot catch the sick one.
const CSP_AUDIT = { status: 'ok', truncated: true, count: CSP_AUDIT_ROWS.length, rows: CSP_AUDIT_ROWS };

// The Overview's Changes line: the whole 24 hours counted on the server
// (dashboard/audit_count.go), not the newest 500 rows.
const CSP_AUDIT_COUNT = { status: 'ok', total: 3412, people: 41, failed: 0, no_result: 0, complete: true, ceiling: 50000 };

const SPACES = { spaces: [{ id: 'ipam/ip_space/baseline-1', name: 'Baseline Space' }] };
// The ranked list the Automate page and the older pages' space pickers read.
// Not "yours", so no page picks a space by itself in the baseline.
const DESK_SPACES = { spaces: [{ id: 'ipam/ip_space/baseline-1', name: 'Baseline Space', yours: false, reason: '250 of 256 addresses free' }] };
// The picker's zone shape, which is NOT /api/data's zone shape — that one carries
// dnssec_status, records, ttl and issues. Two different reads of the same object.
const DNS_ZONES_PICKER = {
  views: [{ id: 'dns/view/baseline-1', name: 'default' }],
  zones: [{ id: 'dns/auth_zone/baseline-1', fqdn: 'baseline.example.', name: 'baseline.example.' }],
};

// Shape from the live server: a bare array of template objects.
// TWO types, not one. Provision's Full-site mode is gated on `!siteTemplate`
// (ui/src/tabs/Provision.jsx:394) and filters this list by type, so a
// subnet-only fixture leaves its Preview button permanently disabled — a fixture
// gap that reads on screen as a broken page.
const TEMPLATES = [
  { name: 'baseline-subnet', type: 'subnet', site: 'baseline-site', region: 'baseline-region', environment: 'test', valid: true },
  { name: 'baseline-site', type: 'site', site: 'baseline-site', region: 'baseline-region', environment: 'test', valid: true },
];

const WHOAMI = { actor: 'baseline-operator', role: 'admin', tenant: 'baseline-tenant', token_auth: false };

// /api/csp/dns-health: one tenant-wide average per metric over 24 hours, in the
// units csp.go dnsHealthMetrics records (seconds, 0-100, per second). One
// metric is "empty" so the baseline shows "no readings", as the demo tenant does.
const DNS_HEALTH_METRIC = (metric: string, unit: string, value: number | null) => ({
  metric, unit, status: value == null ? 'empty' : 'ok', value, hosts: [],
});
const DNS_HEALTH = {
  status: 'ok',
  window: 'last 24 hours',
  metrics: {
    answer_time: DNS_HEALTH_METRIC('dns_latency_all_iq', 'seconds', 0.064),
    answer_time_own: DNS_HEALTH_METRIC('dns_latency_auth_iq', 'seconds', null),
    answer_time_upstream: DNS_HEALTH_METRIC('dns_latency_upstream_iq', 'seconds', 0.063),
    success: DNS_HEALTH_METRIC('dns_success_percent_iq', 'percent', 62.1),
    servfail: DNS_HEALTH_METRIC('dns_servfail_percent_iq', 'percent', 1.6),
    nxdomain: DNS_HEALTH_METRIC('dns_nxdomain_percent_iq', 'percent', 35.6),
    cache_hit: DNS_HEALTH_METRIC('cache_hit_ratio_iq', 'percent', 46.5),
    timeouts: DNS_HEALTH_METRIC('dns_timeout_rate_iq', 'per_second', 14.3),
  },
};

// /api/csp/dns-failures?window=: failed lookups for the picked window (the
// panel starts on Today). Invented numbers; shape from csp dns_failures.go.
const DNS_FAILURES = {
  status: 'ok',
  window: 'today',
  source: 'failure_records',
  total: 1290,
  codes: { nxdomain: 1200, servfail: 40, refused: 45, other: 5 },
  codes_status: 'ok',
  names: [
    { name: 'missing.baseline.example.', count: 900 },
    { name: 'old-printer.baseline.example.', count: 250 },
  ],
  names_status: 'ok',
};

// /api/csp/dhcp-requests: DHCP DISCOVER and no-address totals. One total is
// "error" so the baseline shows "not checked".
const DHCP_REQUESTS = {
  status: 'partial',
  metrics: {
    discover: { metric: 'dhcp_discover_iq', today: { status: 'ok', value: 4200 }, last_30_days: { status: 'ok', value: 130000 } },
    no_address: { metric: 'dhcp_demand_gap_iq', today: { status: 'ok', value: 12 }, last_30_days: { status: 'error', value: null } },
  },
};

// /api/host-metrics: latest CPU and memory per host. One host has no memory
// reading (null), so the baseline shows "not checked" for it.
const HOST_METRICS = {
  availability: 'ok',
  metrics: [
    { host: 'host-1', host_name: 'baseline-ns1', metric_name: 'host_cpu', metric_name_label: 'host_cpu', avg_value: 13 },
    { host: 'host-1', host_name: 'baseline-ns1', metric_name: 'host_memory', metric_name_label: 'host_memory', avg_value: 59 },
    { host: 'host-2', host_name: 'baseline-ns2', metric_name: 'host_cpu', metric_name_label: 'host_cpu', avg_value: 5 },
    { host: 'host-2', host_name: 'baseline-ns2', metric_name: 'host_memory', metric_name_label: 'host_memory', avg_value: null },
  ],
};

// Read-only host triage uses the normalized host inventory fields.
export const HOST_TRIAGE = {
  status: 'ok', total: 8, truncated: false, reason: '',
  thresholds: { cpu: 90, memory: 80 },
  rows: [
    ['nios-x-east', 'offline', 'Dallas', '9.6.2'],
    ['nios-x-dal-2', 'offline', 'Dallas', '9.6.2'],
    ['nios-x-dal-3', 'offline', 'Dallas', '9.6.0'],
    ['bloxone-sj-01', 'online', 'San Jose', '3.12.1'],
    ['bloxone-ny-04', 'online', 'New York', '3.12.1'],
    ['bloxone-lon-02', 'online', 'London', '3.12.1'],
    ['bloxone-syd-01', 'unknown', 'Sydney', '3.11.8'],
    ['nios-x-dal-4', 'online', 'Dallas', '9.6.2'],
  ].map(([name, status, location, version], i) => ({
    id: `infra/host/triage-${i}`, name, status, location, version,
    ip: `10.20.4.${17 + i}`, nat_ip: `203.0.113.${40 + i}`,
    ophid: String(i + 1).padStart(32, '0'), host_type: '3', reasons: [],
  })),
};

const DNS_QPS = {
  status: 'ok',
  count: 3,
  rows: [
    { hour: agoIso(3 * HOUR), avg_value: 100.0 },
    { hour: agoIso(2 * HOUR), avg_value: 150.0 },
    { hour: agoIso(1 * HOUR), avg_value: 125.0 },
  ],
};

const LICENSE_ALERTS = { status: 'ok', licenses: [] };

// --- daily / security -------------------------------------------------------
// /api/hub/health — the three-bucket service rollup (#152).
//
// Deliberately NOT three healthy rows. A fixture where every state is the same
// state proves only that one branch renders, and the panel's whole job is
// telling four different states apart, so one of each is baselined: a healthy
// bucket, a degraded one, and one the service inventory could not account for
// because it hit its row cap. That last is the case that must NOT read as
// "0 deployed" — nobody counted to zero.
const HUB_HEALTH = [
  { name: 'DNS', status: 'ok', statusLabel: 'healthy', meta: '2/2 online', availability: 'ok' },
  { name: 'DHCP', status: 'warn', statusLabel: 'degraded', meta: '1 stopped · 1/2 up', availability: 'ok' },
  {
    name: 'Security',
    status: 'unknown',
    statusLabel: 'unknown',
    meta: 'only part of the list arrived',
    availability: 'partial',
    reason: 'service inventory truncated at the 500-row limit — a service type absent here may exist but not be listed',
  },
];

// /api/hub/domains — the security inventory sections (#152).
//
// Every rendering rule the panel has, in one payload: ordinary counts, a
// roaming section that is an OBJECT with its own total rather than an array,
// a by_status where every endpoint is unknown, an empty-but-ok section that
// must read "none configured" rather than "unavailable", and one section whose
// own availability is error while its neighbours stay real.
//
// dfp_services and host_inventory are present because the endpoint returns them
// and the fixture mirrors the endpoint; the panel deliberately does not draw
// them, because Infra already does.
//
// EVERY SECTION HERE IS availability:"ok", and that is a constraint of this
// suite rather than a choice. These baselines are the HEALTHY page: the harness
// asserts up front that nothing on screen reads "unavailable", so a fixture
// failing one section makes the whole case abort with "a feed is reporting
// unavailable despite every fixture returning ok". Tried it, watched it fail,
// moved the case. The per-section failure path is covered instead by
// ui/src/lib/securityInventory.test.js, which asserts a dead section renders as
// unavailable while its neighbours stay real.
const HUB_DOMAINS = {
  security_policies: [{ name: 'baseline-policy-a' }, { name: 'baseline-policy-b' }],
  threat_feeds: [{ name: 'baseline-feed-a' }, { name: 'baseline-feed-b' }, { name: 'baseline-feed-c' }, { name: 'baseline-feed-d' }],
  named_lists: [{ name: 'baseline-list-a' }, { name: 'baseline-list-b' }, { name: 'baseline-list-c' }],
  roaming_endpoints: { total: 9, by_status: { unknown: 9 }, top_countries: [['baseline-country', 9]] },
  anycast_ha: [],
  dfp_services: [{ name: 'baseline-dfp' }],
  host_inventory: { returned: 0, by_status: {}, hosts: [] },
  availability: {
    security_policies: 'ok',
    threat_feeds: 'ok',
    named_lists: 'ok',
    roaming_endpoints: 'ok',
    anycast_ha: 'ok',
    dfp_services: 'ok',
    host_inventory: 'ok',
  },
};

const HUB_SECURITY = {
  availability: 'ok',
  blocked: 12,
  logged: 8,
  total: 20,
  counts: { critical: 1, high: 2, medium: 3, low: 4 },
  events: [
    { device: 'baseline-device-a', event_time: agoIso(2 * HOUR), feed_name: 'baseline-feed', network: 'baseline-net-a', policy_action: 'BLOCK', qname: 'bad.baseline.example', severity: 'HIGH', threat_indicator: 'baseline-indicator-1' },
    { device: 'baseline-device-b', event_time: agoIso(4 * HOUR), feed_name: 'baseline-feed', network: 'baseline-net-b', policy_action: 'LOG', qname: 'watch.baseline.example', severity: 'MEDIUM', threat_indicator: 'baseline-indicator-2' },
  ],
};

// The service types this tenant "owns". tests/hidden-panels.spec.ts proves panels
// for unowned services are hidden, so this list decides which panels exist at
// all — `dns` is in it deliberately, otherwise the DNS tab's panels vanish and
// the baseline records their absence as normal.
const SERVICE_INVENTORY = { availability: 'ok', service_types: ['dfp', 'dhcp', 'dns', 'discovery', 'ntp', 'orpheus'] };

// --- network ----------------------------------------------------------------
const DHCP_LEASES = {
  status: 'ok',
  count: 2,
  rows: [
    { address: '10.10.0.5', ends: agoIso(-6 * HOUR), hardware: '00:00:5e:00:53:01', hostname: 'baseline-host-a', state: 'active' },
    { address: '10.20.0.9', ends: agoIso(1 * HOUR), hardware: '00:00:5e:00:53:02', hostname: 'baseline-host-b', state: 'expired' },
  ],
};
// GET /api/ipam/overlaps (go/internal/dashboard/overlaps.go): two ranges used
// by more than one IP space.
const IPAM_OVERLAPS = {
  status: 'ok',
  blocks: 3,
  subnets: 2,
  spaces: 3,
  portal: 'https://csp.infoblox.com',
  groups: [
    {
      range: '10.0.0.0/8',
      spaces: 3,
      members: [
        { id: 'ipam/ip_space/a', name: 'Corp', prefixes: ['10.0.0.0/8'], ranges: [{ prefix: '10.0.0.0/8', id: 'ipam/address_block/a1', kind: 'address_block' }] },
        { id: 'ipam/ip_space/b', name: 'Lab', prefixes: ['10.1.0.0/16'], ranges: [{ prefix: '10.1.0.0/16', id: 'ipam/address_block/b1', kind: 'address_block' }] },
        { id: 'ipam/ip_space/c', name: 'Branch', prefixes: ['10.2.0.0/16'], ranges: [{ prefix: '10.2.0.0/16', id: 'ipam/subnet/c1', kind: 'subnet' }] },
      ],
    },
    {
      range: '192.168.0.0/16',
      spaces: 2,
      members: [
        { id: 'ipam/ip_space/a', name: 'Corp', prefixes: ['192.168.0.0/16'], ranges: [{ prefix: '192.168.0.0/16', id: 'ipam/address_block/a2', kind: 'address_block' }] },
        { id: 'ipam/ip_space/b', name: 'Lab', prefixes: ['192.168.1.0/24'], ranges: [{ prefix: '192.168.1.0/24', id: 'ipam/subnet/b2', kind: 'subnet' }] },
      ],
    },
  ],
};

// GET /api/item/{kind} (go/internal/server/item.go): one network, IP space,
// DNS zone or site, for the item page a linked name opens. Each matches a row
// the tables above already show, so a click lands on that row's own details.
const ITEM_NETWORK = {
  availability: 'ok',
  rows: [{ id: 'ipam/subnet/baseline-3', address: '10.30.0.0', cidr: 24, name: 'baseline-net-c', comment: 'third floor', space: 'ipam/ip_space/baseline-1', space_name: 'Baseline Space', utilization: { utilization: 98 } }],
};
const ITEM_SPACE = {
  availability: 'ok',
  rows: [{ id: 'ipam/ip_space/baseline-1', name: 'Baseline Space', comment: 'the main space', utilization: { utilization: 42 } }],
};
const ITEM_ZONE = {
  availability: 'ok',
  rows: [{ id: 'dns/auth_zone/baseline-1', fqdn: 'baseline.example.', view: 'dns/view/baseline-1', view_name: 'baseline-view', comment: 'baseline zone', primary_type: 'cloud', disabled: false }],
};
const ITEM_SITE = {
  availability: 'ok',
  rows: [
    { id: 'ipam/subnet/baseline-1', address: '10.10.0.0', cidr: 24, name: 'baseline-net-a', space: 'ipam/ip_space/baseline-1', space_name: 'Baseline Space' },
    { id: 'ipam/subnet/baseline-2', address: '10.20.0.0', cidr: 24, name: 'baseline-net-b', space: 'ipam/ip_space/baseline-1', space_name: 'Baseline Space' },
  ],
};
// An address's page asks IPAM about it, and which subnet holds it.
const SEARCH_IPAM = {
  availability: 'ok',
  rows: [{ id: 'ipam/address/baseline-1', address: '10.10.0.5', name: 'baseline-host-a', comment: 'lease holder', state: 'used', space: 'ipam/ip_space/baseline-1' }],
};
const SEARCH_SUBNET = {
  availability: 'ok',
  rows: [{ id: 'ipam/subnet/baseline-1', address: '10.10.0.0', cidr: 24, name: 'baseline-net-a', space: 'ipam/ip_space/baseline-1' }],
};

const IPAM_UTIL = {
  status: 'ok',
  count: 2,
  rows: [
    { id: 'ipam/ip_space/baseline-1', label: 'Baseline Space', pct: 42, total: 1024, used: 430 },
    { id: 'ipam/ip_space/baseline-2', label: 'Other Space', pct: 91, total: 256, used: 233 },
  ],
};

// --- dns --------------------------------------------------------------------
const DNS_SERVICES = { status: 'ok', count: 1, rows: [{ comment: 'baseline', id: 'dns/service/baseline-1', name: 'baseline-dns-service', pool_id: 'pool/baseline-1' }] };
const DNSSEC = {
  status: 'ok',
  count: 3,
  summary: { SIGNED: 1, UNSIGNED: 2 },
  rows: [
    { dnssec_signing_policy: 'default', dnssec_status: 'SIGNED', fqdn: 'baseline.example.', id: 'dns/auth_zone/baseline-1', view: 'baseline-view', public_name: true },
    { dnssec_signing_policy: '', dnssec_status: 'UNSIGNED', fqdn: 'other.example.', id: 'dns/auth_zone/baseline-2', view: 'baseline-view', public_name: true },
    // An internal zone: counted apart, never listed as unsigned.
    { dnssec_signing_policy: '', dnssec_status: 'UNSIGNED', fqdn: '10.in-addr.arpa.', id: 'dns/auth_zone/baseline-3', view: 'baseline-view', public_name: false },
  ],
};
const DTC_LBDN = { status: 'ok', count: 1, rows: [{ comment: 'baseline', disabled: false, dtc_policy: 'baseline-policy', name: 'baseline-lbdn', precedence: 10, ttl: 300, view: 'baseline-view' }] };
const RPZ = { status: 'ok', count: 1, rows: [{ comment: 'baseline', disabled: false, fqdn: 'rpz.baseline.example.', policy_override: 'NONE', priority: '1', severity: 'HIGH', type: 'local' }] };
// Drives Query Volume — 7d. The live server answered this with an EMPTY BODY
// when it was sampled on 2026-08-13, so an empty object looked like the honest
// fake — but it left the panel in its no-data state and two chart-tooltips tests
// with nothing to hover. The row shape is recorded in ui/src/tabs/Dns.jsx:283
// against the live feed on 2026-08-07: {timestamp, "timestamp.day",
// total_query_count}, with no `hour` field despite the code still accepting one.
// Seven days, because the panel is named for seven days and a shorter series
// would not exercise its axis.
const DNS_ANALYTICS = {
  availability: 'ok',
  volume: Array.from({ length: 7 }, (_, i) => {
    const day = agoIso((6 - i) * 24 * HOUR).slice(0, 10);
    return { timestamp: day, 'timestamp.day': day, total_query_count: 1000 + i * 250 };
  }),
};

// --- security ---------------------------------------------------------------
const ASSET_INSIGHTS = { status: 'ok', total: 42, breakdown_available: false, note: 'baseline' };
const EMPTY_DATA_OK = { status: 'ok', data: {} };
const EMPTY_EXPOSURE_OK = { status: 'ok', availability: 'ok', data: {}, reason: '' };
const THREATS = {
  status: 'ok',
  count: 2,
  rows: [
    { action: 'BLOCK', day: agoIso(48 * HOUR).slice(0, 10), requests: 120 },
    { action: 'LOG', day: agoIso(24 * HOUR).slice(0, 10), requests: 45 },
  ],
};
const INSIGHTS = {
  availability: 'ok',
  data: [
    { currentStatus: 'Active', feedSource: 'baseline-feed', id: 'insight/baseline-1', mostRecentAt: agoIso(2 * HOUR), name: 'Baseline Insight', severity: 'HIGH', startedAt: agoIso(72 * HOUR), timeSaved: null, totalEvents: 9, totalVerifiedAssets: null },
  ],
};
const LOOKALIKES = {
  unavailable: null,
  targets: ['baseline.example'],
  domains: [
    { detected_at: agoIso(6 * HOUR), host: 'baseline-host-a', lookalike: 'baselíne.example', reason: 'homoglyph', suspicious: true, target: 'baseline.example' },
  ],
};

// The healthy Axur shape. `configured` has to be true: a baseline captured with
// it false would record the "Axur not configured" empty state as this page's
// normal, which is the opposite of what this tier exists to prove. Fixed dates
// rather than agoIso() because the panel prints neither — the window it shows
// comes from window_days — and a moving value in a snapshot is a flake waiting.
const AXUR = {
  configured: true,
  customer: 'BASELINE',
  total_credentials: 9,
  not_entitled: false,
  vendors: [
    { name: 'baseline-supplier-a', asset_key: 'BSA', credentials: 7, types_affected: 3 },
    { name: 'baseline-supplier-b', asset_key: 'BSB', credentials: 2, types_affected: 1 },
  ],
};

// --- infra ------------------------------------------------------------------
const DFP ={ status: 'ok', count: 1, rows: [{ id: 1, name: 'baseline-dfp', status: 'ok' }] };
const DISCOVERY_STATUS = { status: 'ok', total: 7, breakdown_available: false, note: 'baseline' };
const JOBS = { status: 'ok', count: 1, rows: [{ created_at: agoIso(3 * HOUR), id: 'job/baseline-1', status: 'completed', type: 'discovery', user: 'baseline-operator' }] };
const MAINTENANCE = { status: 'ok', enabled: false };
const ONPREM_HOSTS = { status: 'ok', count: 1, rows: [{ app_count: 2, apps: [], name: 'baseline-onprem-a', ophid: 'ophid-baseline-1' }] };

// --- assets / dossier -------------------------------------------------------
const ASSET_FILTERS = { availability: 'ok', total: 2, types: [{ count: 1, label: 'Server' }, { count: 1, label: 'Router' }] };
const ASSETS = {
  availability: 'ok',
  dir: 'asc',
  sort: 'name',
  page: 1,
  page_size: 50,
  has_more: false,
  total: 1,
  rows: [{ cqid: 'cq/baseline-1', last_seen: agoIso(5 * HOUR), name: 'baseline-asset-a', provider: 'baseline-provider', type: 'Server', vendor: 'baseline-vendor' }],
};
export const IP_HISTORY = {
  availability: 'ok', truncated: false,
  rows: [
    { cqid: 'cq/printer', name: 'print-srv-02', ip: '10.1.2.3', resource_type: 'Server', from_time: '2025-12-01T11:00:00Z', to_time: '2026-01-01T11:00:00Z', last_discovered: '2026-01-01T11:00:00Z' },
    { cqid: 'cq/scanner', name: 'scanner-12', ip: '10.1.2.77', resource_type: 'Handheld', from_time: '2025-11-01T12:00:00Z', to_time: '2025-11-01T12:00:00Z', last_discovered: '2025-11-01T12:00:00Z' },
  ],
};
// One device's own details (go/internal/dashboard/assets.go assembleAssetDetail).
export const ASSET_DETAIL = {
  availability: 'ok',
  detail: { cqid: 'cq/baseline-1', os: 'Linux', ip_addresses: '10.1.2.3', mac_addresses: '00:00:5e:00:53:01', model: 'Baseline Printer 400', location: 'Baseline office' },
};
export const LICENCE_USE = {
  availability: 'ok', purchased: null, as_of: '2026-01-01T11:00:00Z', as_of_source: 'Management last_updated',
  pools: [
    ['management', 'Management', 12480], ['management-objects', 'Management objects', 12480],
    ['protocol-self-managed', 'Protocol servers (self-managed)', 2000], ['protocol-as-a-service', 'Protocol servers (as a service)', 1000],
    ['nios', 'NIOS', 215], ['reporting', 'Reporting', 860], ['security', 'Security', 0],
  ].map(([id, name, tokens]) => ({ id, name, tokens, availability: 'ok', purchased: null, rows: id === 'management-objects' ? [
    { object_type: 'Protected DDI objects', tokens: 7900 }, { object_type: 'Active IP addresses', tokens: 2900 }, { object_type: 'Managed assets', tokens: 1680 },
  ] : [] })),
};
// An IP or MAC in the Assets search box goes to Infoblox's asset search
// instead of the name search (go/internal/dashboard/assetsearch.go). The reply
// carries mode "address" and the search's 7-day window, so the page can say
// why an empty answer is empty. Specs serve it with page.route for one query.
export const ASSETS_BY_ADDRESS = {
  availability: 'ok', mode: 'address', matched: 'ip', address: '172.17.0.4', window_days: 7,
  dir: 'desc', sort: 'last_seen', page: 0, page_size: 100, has_more: false, truncated: false, total: 1,
  rows: [{ cqid: 'cq/baseline-gm', last_seen: agoIso(2 * HOUR), name: 'baseline-gm-1', provider: 'DHCP Logs, NIOS Grid', type: 'Server', vendor: 'baseline-vendor' }],
};
// Coverage gaps (assetcoverage.go): one tile per tool meant to know every
// device, counting devices the network sources saw and that tool did not.
export const ASSET_COVERAGE = {
  availability: 'ok', total: 2, network: ['DHCP Logs', 'NIOS Grid'],
  gaps: [{ source: 'Infoblox Endpoint', role: 'Infoblox agent', count: 1 }],
};
// Connection health (connectors.go): failing first, then partly working,
// then the rest. The second message is two lines, the way the live API sends
// a partial DNS sync.
export const ASSET_CONNECTORS = {
  availability: 'ok', truncated: false,
  counts: { failing: 1, partial: 1, ok: 1 },
  connectors: [
    { name: 'baseline-aws', type: 'Amazon Web Services', status: 'Error', state: 'failing', word: 'Failing', last_sync: agoIso(12 * 60 * 1000), message: 'Access denied to resource. Please check your permissions.' },
    { name: 'baseline-azure', type: 'Microsoft Azure', status: 'partiallysynced', state: 'partial', word: 'Partly working', last_sync: agoIso(2 * HOUR), message: 'Asset Discovery and sync completed successfully\nDNS sync has failed partially: errors occurred while reconciling records in view baseline-view' },
    { name: 'baseline-gcp', type: 'Google Cloud Platform', status: 'Synced', state: 'ok', word: 'Working', last_sync: agoIso(5 * 60 * 1000), message: 'Sync completed successfully' },
  ],
};
export const ASSETS_BY_ADDRESS_NONE = { ...ASSETS_BY_ADDRESS, address: '10.9.9.9', rows: [], total: 0 };
const DOSSIER = {
  query: 'baseline.example',
  type: 'host',
  unavailable: null,
  // assessed: true — #89 made a clean verdict opt-in, and this fixture drives
  // the dossier page's healthy baseline, so it has to describe a lookup that
  // something actually graded rather than one nobody did.
  summary: { actor: 'baseline-actor', assessed: true, country: 'ZZ', malicious: false, max_threat_level: 0, properties: [], registrar: 'baseline-registrar', threat_classes: [] },
  sources: [
    { source: 'baseline-source-a', detail: '{"note":"baseline"}' },
    { source: 'baseline-source-b', detail: '{"note":"baseline"}' },
  ],
};
const SEARCH_DNS = { availability: 'ok', limit: 50, truncated: false, rows: [{ fqdn: 'baseline.example.', type: 'A', value: '10.10.0.5', view: 'baseline-view' }] };

// --- incidents --------------------------------------------------------------
// Epoch SECONDS here, not an ISO string — measured from the live server, and the
// UI's age column divides by 1000 nowhere.
const epochSec = (msAgo: number) => (FIXED_NOW.getTime() - msAgo) / 1000;
const INCIDENTS = {
  _meta: { leases: 'ok', subnets: 'ok', zones: 'ok' },
  incidents: [
    { category: 'capacity', count: 2, entity_type: 'subnet', first_detected_at: epochSec(8 * HOUR), key: 'capacity/subnet', message: 'subnets close to full', sample_entities: ['ipam/subnet/baseline-3'], severity: 'high' },
  ],
  signals: [
    { category: 'capacity', detected_at: epochSec(3 * HOUR), entity_id: 'ipam/subnet/baseline-3', entity_type: 'subnet', message: 'baseline-net-c at 98% utilization', severity: 'critical', source: 'baseline' },
    { category: 'dns', detected_at: epochSec(1 * HOUR), entity_id: 'dns/auth_zone/baseline-2', entity_type: 'zone', message: 'other.example.: TTL Too Low', severity: 'medium', source: 'baseline' },
  ],
  signals_degraded: false,
  signals_total: 2,
  signals_truncated: false,
  snoozes: {},
};
// Infoblox IQ Actions — the SOC Queue and Action Volume panels. Priority is
// low/medium/high, which the tab maps onto its own severity vocabulary.
//
// NO `message`, `total_count` OR `pagination` HERE, and their absence is the
// fixture's whole point (issue #171). /api/actions pages upstream and merges
// every page into `actions`, but those three keys described only the FINAL
// upstream page, so they travelled beside a set they did not count. Measured
// live 2026-08-21: 78 merged rows under `total_count: 28`, with
// `pagination.offset: 50` naming a page nobody was looking at. The server now
// strips all three (go/internal/dashboard/actions.go, asserted by
// pageScopedActionKeys in actions_test.go).
//
// A fixture that kept sending them would green-light a UI that started reading
// a key the server no longer sends: every baseline run would pass on a
// `total_count` that only this file still produces, and the panel would print
// 28 over 78 rows the first time it met the real endpoint.
const IQ_ACTIONS = {
  success: true,
  availability: 'ok',
  actions: [
    { affected: 'baseline.example', created_by_name: 'baseline-analyst', id: 'baseline-action-1', last_activity: agoIso(5 * HOUR), priority: 'high', status: 'active', title: 'Baseline suspicious domain', type: 'investigation' },
    { affected: 'other.example', created_by_name: 'baseline-analyst', id: 'baseline-action-2', last_activity: agoIso(29 * HOUR), priority: 'low', status: 'resolved', title: 'Baseline resolved lookup', type: 'investigation' },
  ],
};

// --- audit ------------------------------------------------------------------
//
// These entries ARE the Audit tab's main table now. They used to feed only the
// chain-integrity line above it while the table below rendered `auditLogs` — the
// Infoblox portal feed — under the note "Bloxsmith actions" (issue #168).
//
// Event names are hyphenated, not dotted, because that is what the log actually
// writes: `write-authorized`, `write-refused-read-only`, `update-apply`,
// `provision-subnet`, `rbac_denied`, `*-error` (measured on the live tenant
// 2026-08-20 across 837 entries). The old `update.apply` / `tenant.write` were
// invented and matched nothing the server has ever produced.
//
// Five kinds, chosen so the three colour branches in Audit.jsx's eventColor all
// render in the baseline: a refusal (amber), an error (red), and the rest
// (green). `ts` is float epoch SECONDS, which is the shape that made the naive
// `new Date(ts)` render 1970.
const AUDIT_ENTRIES = [
  { actor: 'baseline-operator', detail: { from: 'v0.0.0-baseline', image_digest: 'app-v0.0.0-baseline', instance_id: 'baseline' }, event: 'update-apply', hash: 'baselinehash1', prev_hash: '', seq: 0, ts: epochSec(6 * HOUR) },
  { actor: 'baseline-operator', detail: { method: 'POST', path: '/api/provision/subnet' }, event: 'write-authorized', hash: 'baselinehash2', prev_hash: 'baselinehash1', seq: 1, ts: epochSec(5 * HOUR) },
  { actor: 'baseline-operator', detail: { block: 'ipam/address_block/baseline-1', cidr: '24', subnet: '10.10.0.0' }, event: 'provision-subnet', hash: 'baselinehash3', prev_hash: 'baselinehash2', seq: 2, ts: epochSec(4 * HOUR) },
  { actor: 'baseline-operator', detail: { method: 'POST', path: '/api/edit/dnsrecord', reason: 'tenant-read-only', tenant: 'baseline/-' }, event: 'write-refused-read-only', hash: 'baselinehash4', prev_hash: 'baselinehash3', seq: 3, ts: epochSec(2 * HOUR) },
  { actor: 'baseline-operator', detail: { error: 'request refused', id: 'dns/record/baseline-1' }, event: 'dns-record-delete-error', hash: 'baselinehash5', prev_hash: 'baselinehash4', seq: 4, ts: epochSec(1 * HOUR) },
];
const AUDIT_LOG = {
  chain_valid: true,
  chain_state: 'ok',
  chain_detail: 'baseline chain',
  chain_verify_error: null,
  broken_index: null,
  broken_reason: null,
  append_failures: 0,
  entries: AUDIT_ENTRIES,
  // The newest-N cap's three fields (go/internal/server/state.go:145-154). The
  // server sends them on every response now, so a fixture without them models a
  // payload nothing produces.
  //
  // Both counts are DERIVED from the array rather than written as literals: a
  // later edit that adds or drops an entry would otherwise leave a stale figure
  // here, and a fixture whose `returned` disagrees with its own `entries` is the
  // exact disagreement issue #169 is about.
  //
  // `truncated: false` IS LOAD-BEARING, not a shape-filling default.
  // tests/page-baseline.spec.ts-snapshots/audit.aria.yml is a committed
  // accessibility snapshot of this page, and the truncation warning (Audit.jsx's
  // TruncationNote, plus noMatchText's longer empty state) renders ONLY when
  // `truncated` is true. Flipping this to true adds a warning sentence to both
  // audit cards and changes that baseline. If the snapshot ever needs
  // regenerating because of this line, the gating broke, not the snapshot.
  returned: AUDIT_ENTRIES.length,
  total: AUDIT_ENTRIES.length,
  truncated: false,
};

// One /api/chart answer: the default picks (top 10 devices, last 7 days).
// Shape from dashboard.RunChart: rows keep their Cube.field keys.
const CHART_RESULT = {
  status: 'ok',
  endpoint: '/api/cubejs/v1/query',
  query: {
    measures: ['DnsActivityV1.total_query_count'],
    dimensions: ['DnsActivityV1.device_name', 'DnsActivityV1.device_ip'],
    timeDimensions: [{ dimension: 'DnsActivityV1.timestamp', dateRange: 'last 7 days' }],
    order: { 'DnsActivityV1.total_query_count': 'desc' },
    limit: 10,
  },
  rows: [
    { 'DnsActivityV1.device_name': 'baseline-ws-1', 'DnsActivityV1.device_ip': '10.10.0.21', 'DnsActivityV1.total_query_count': '48211' },
    { 'DnsActivityV1.device_name': 'baseline-ws-2', 'DnsActivityV1.device_ip': '10.10.0.22', 'DnsActivityV1.total_query_count': '9120' },
  ],
};

// --- the four pages that had no fixtures until 2026-11-25 ---------------------
// Best practices, Value, Site lists and Demo server asked for data nothing
// answered, so their "working" screenshots showed errors (screen audit A, step
// 0). Shapes read from the Go handlers: dashboard/best_practices.go (check),
// dashboard/value_security.go, value_platform.go, value_daily.go,
// server/lists.go, server/sitesync.go and the demo status the Demo server spec
// already fakes. Every name is invented.
const BEST_PRACTICES = {
  checks: [
    {
      id: 'hosts-down', severity: 'high', status: 'problem', title: '1 on-prem host is offline or in error',
      why: "A host that's down serves nothing.", link: '#infra',
      items: [{ name: 'baseline-host-c', detail: 'offline' }],
    },
    {
      id: 'gm-resilience', severity: 'high', status: 'unknown', title: 'Grid Masters with no HA and no candidate', why: 'A lone Grid Master is a single point of failure.', items: [],
      reason: "1 grid couldn't be checked: not all of its members are visible in the Portal.",
    },
    { id: 'dhcp-aap', severity: 'medium', status: 'passed', title: 'No DHCP HA group uses Advanced Active/Passive', why: 'That mode is retired.', items: [] },
  ],
};
const VALUE_WINDOW = ['2025-12-02', '2025-12-31'];
const VALUE_SECURITY = {
  status: 'ok',
  window: 'last 30 days',
  metrics: {
    blocked: { status: 'ok', value: 48210, covered: true, days_from: VALUE_WINDOW[0], days_to: VALUE_WINDOW[1], previous: 41000, previous_status: 'ok', window_range: VALUE_WINDOW },
    zero_day: { status: 'ok', value: 12 },
    sus_to_mal: { status: 'ok', value: 7, ahead_minutes: 640 },
  },
};
const VALUE_PLATFORM = {
  status: 'ok',
  window: 'last 30 days',
  metrics: {
    queries: { status: 'ok', unit: 'queries', value: 1250000 },
    cache_hit: { status: 'ok', unit: 'percent', value: 62.5 },
    uptime: { status: 'ok', unit: 'percent', value: 99.9, hosts: [{ host_name: 'baseline-host-a', value: 99.9 }, { host_name: 'baseline-host-b', value: 99.8 }] },
    dhcp_assigned: { status: 'ok', unit: 'addresses', value: 3400 },
    roaming: { status: 'ok', unit: 'devices', value: 25 },
  },
};
const VALUE_DAILY = {
  status: 'ok',
  window: 'last 30 days',
  days: Array.from({ length: 30 }, (_, i) => ({ day: `2025-12-${String(i + 2).padStart(2, '0')}`, value: 1200 + ((i * 37) % 500) })),
};
const LIST_TARGETS = {
  ok: true,
  lists: [{ id: 5, name: 'baseline-allow', item_count: 3, policies: ['Baseline office'] }],
  policies: [{ id: 7, name: 'Baseline office', rules: [
    { type: 'named_feed', data: 'Base', action: 'action_block' },
    { type: 'custom_list', data: 'baseline-allow', action: 'action_allow' },
  ] }],
  redirects: ['baseline-page'],
};
const DEMO_STATUS = {
  settings: {
    pve: 'root@10.10.9.2', pveName: 'baseline-pve', pveIp: '10.10.9.2', pool: 'baseline-pool', bridge: 'vmbr9',
    subnet: '10.10.9.0/24', gateway: '10.10.9.1', image: '/tmp/baseline.qcow2', owner: 'baseline-owner',
    ram: 4096, cores: 2, disk: '64G', hasJoinToken: true,
  },
  problems: [],
  terraform: 'tofu',
  unlocked: true,
  steps: [
    { ID: 'ip', Says: 'Take the next free IP in the demo network' },
    { ID: 'vm', Says: 'Build the demo server on Proxmox' },
  ],
  runs: [],
};

// The Visibility page's read (GET /api/visibility-counts?view=page): the 19
// counts in data.json's shape, plus which way each finding group's reads went
// (go/internal/dashboard/visibility_counts.go VisPage). Every number is
// invented. Count 18 was not read and count 13 is a real 0, so the page shows
// both. High-risk DNS records went partly through the MCP and Subnet use only
// through the API, so the lines under them differ.
const VIS_REFS = [
  'Inventory: Zombie + Storage Volume', 'Inventory: Zombie + Public IP Address', 'Inventory: Zombie + Virtual Machine',
  'Inventory: Zombie + Load Balancer', 'Networked Assets: Noncompliant Assets', 'Networked Assets: Noncompliant Assets',
  'Inventory: Providers NOTIN ServiceNow', 'Asset Reconciliation', 'Networked Assets: Assets with Missing Records',
  'Networked Assets: Assets with Missing Records', 'UDDI DDI: Subnet Utilization, 0-20% bar', 'UDDI DDI: Subnet Utilization, 80-100% bar',
  'UDDI DDI: Overlapping IP Blocks', 'UDDI DDI: DNS Record Classifications', 'UDDI DDI: DNS Record Classifications',
  'UDDI DDI: DNS Record Classifications', 'UDDI DDI: DNS Record Classifications', 'UDDI DDI: DNS Record Classifications',
  'UDDI DDI: DNS Zones, compare cloud providers for each name',
];
const VIS_COUNTS = [41, 9, 3, 12, 58, 20, 3400, 5120, 64, 70, 120, 2, 0, 55, 4, 18, 0, null, 2];
export const VISIBILITY = {
  customer: '',
  region: '',
  reportDate: '2026-01-01',
  source: { kind: 'bloxsmith', name: 'Bloxsmith, read from the Infoblox Portal API', link: '' },
  counts: VIS_COUNTS.map((count, i) => ({
    n: i + 1,
    count,
    raw: count == null ? '' : String(count),
    from: 'portal',
    ref: VIS_REFS[i],
    note: count == null
      ? "Bloxsmith's time limit ran out before Infoblox answered. Read it on the Portal: UDDI DDI: DNS Record Classifications."
      : '',
  })),
  charts: { assetTypes: [], cmdbMissingBySource: [], cmdbOrphanedByType: [], cloudProviders: [] },
  dnsPanelTotal: null,
  notes: [],
  via: {
    zombie: { mcp: 4, api: 0 },
    noncompliant: { mcp: 4, api: 0 },
    cmdb: { mcp: 2, api: 0 },
    dnsMissing: { mcp: 2, api: 0 },
    subnets: { mcp: 0, api: 3, why: "the MCP didn't answer" },
    dnsRisk: { mcp: 3, api: 2, why: "the MCP didn't answer" },
  },
  portal: 'https://csp.infoblox.com',
};

export const HEALTH_REPORT = {
  title: 'Health Check report', read_at: '2026-12-10T11:42:00Z', checks_status: 'ok',
  summary: { high: 1, medium: 1, low: 0, passed: 1, unknown: 1, grids: 1, members: 2, sentence: 'One high problem needs attention; one more needs review.' },
  checks: [
    { id: 'medium', severity: 'medium', status: 'problem', title: 'Zones need another name server', why: 'A single server can stop answering.', items: Array.from({ length: 63 }, (_, i) => ({ name: `zone-${i + 1}.example`, detail: 'One name server' })) },
    { id: 'high', severity: 'high', status: 'problem', title: 'The Grid has no standby for the Grid Master', why: 'If the Grid Master stops, changes must wait.', items: [{ name: 'corp-grid', detail: 'No candidate found' }] },
    { id: 'passed', severity: 'low', status: 'passed', title: 'Members have names and addresses', items: [] },
    { id: 'unknown', severity: 'low', status: 'unknown', title: 'Backup status', reason: 'The Portal did not report backups.', items: [] },
  ],
  grids: { status: 'ok', label: 'Read', data: [{ key: 'corp-grid|10.0.0.1', name: 'corp-grid', gridmaster_ip: '10.0.0.1', members: 2 }] },
  members: { status: 'ok', label: 'Read', data: [
    { id: 'gm', name: 'gm01.corp.example', role: 'Grid Master', status: 'online', version: '9.0.4', ip_address: '10.0.0.1', location: 'Chicago', grid: 'corp-grid', gridmaster_ip: '10.0.0.1' },
    { id: 'dns', name: 'dns01.corp.example', role: 'DNS and DHCP', status: 'offline', version: '9.0.1', ip_address: '10.0.0.2', location: { name: 'Dallas' }, grid: 'corp-grid', gridmaster_ip: '10.0.0.1' },
  ] },
  services: { status: 'ok', label: 'Read', data: [{ name: 'DNS', statusLabel: 'Healthy', meta: '2/2 online' }] },
  service_inventory: { status: 'ok', label: 'Read', data: { service_types: ['dns', 'dhcp'] } },
  portal_licences: { status: 'ok', label: 'Read', data: { licenses: [{ name: 'DDI licence', sku: 'DDI-100', state: 'active', packages: 'DNS, DHCP', quantity: 100, expiry: '2027-12-10' }] } },
  overlaps: { status: 'ok', label: 'Read', data: { groups: [{ range: '10.0.0.0/8', spaces: 2, members: [{ name: 'Production', prefixes: ['10.0.0.0/8'] }, { name: 'Lab', prefixes: ['10.1.0.0/16'] }] }] } },
  ip_space_utilization: { status: 'ok', label: 'Read', data: { rows: [{ label: 'Production', used: 0, total: 100, pct: 0 }] } },
  fullest_subnets: { status: 'ok', label: 'Read', data: [{ name: 'Office', addr: '10.1.0.0', cidr: 24, used: null, total: null, util: null }] },
  appendix: ['DDNS settings: completeness is not established.'],
};

// The practice examples, not set up yet on this account.
const DEMO_DATA: Handler = { method: 'GET', path: '/api/demo-data', body: { ok: true, who: 'jsmith', name: 'bloxsmith-demo-jsmith', ready: false, partial: false, space: null, block: null, view: null, zone: null, subnet: null } };

const PER_PAGE: Record<string, Handler[]> = {
  'health-report': [{ method: 'GET', path: '/api/health-report', body: HEALTH_REPORT, required: true }],
  changes: [
    { method: 'GET', path: '/api/csp-audit', body: CSP_AUDIT, required: true },
    // Bloxsmith's own record on this computer, read only for Yesterday.
    { method: 'GET', path: '/api/desk/runs', body: { tenant: '', runs: [] } },
  ],
  drift: [
    { method: 'GET', path: '/api/ipam/spaces', body: SPACES, required: true },
    { method: 'GET', path: '/api/templates', body: TEMPLATES, required: true },
  ],
  // Automate opens on Reserve an IP (2026-12-01): Reserve an IP,
  // Provision and the Editor are jobs on it now, and their addresses open it.
  automate: [
    // The wizard reads the IP spaces only when the Where step opens, so the first
    // screen (What do you want to do) does not ask for them.
    { method: 'GET', path: '/api/ipam/spaces', body: SPACES },
    { method: 'GET', path: '/api/desk/spaces', body: DESK_SPACES },
    // Its recorded jobs, for the made list under the form.
    { method: 'GET', path: '/api/desk/runs', body: { tenant: '', runs: [] }, required: true },
    // The other jobs' lists, read only once that job is opened.
    { method: 'GET', path: '/api/dns/zones', body: DNS_ZONES_PICKER },
    { method: 'GET', path: '/api/ipam/blocks', body: { blocks: [{ id: 'ipam/address_block/baseline-1', address: '10.10.0.0', cidr: 16, name: 'baseline-block' }] } },
    { method: 'GET', path: '/api/whoami', body: WHOAMI },
    { method: 'GET', path: '/api/templates', body: TEMPLATES },
    DEMO_DATA,
  ],
  overview: [
    { method: 'GET', path: '/api/csp-audit-count', body: CSP_AUDIT_COUNT, required: true },
    { method: 'GET', path: '/api/csp/dns-qps', body: DNS_QPS, required: true },
    { method: 'GET', path: '/api/csp/dns-health', body: DNS_HEALTH, required: true },
    { method: 'GET', path: '/api/csp/license-alerts', body: LICENSE_ALERTS, required: true },
    { method: 'GET', path: '/api/csp/licence-use', body: LICENCE_USE },
    // The threat and DNS day charts, read from the feeds the Security and DNS pages use.
    { method: 'GET', path: '/api/csp/threats', body: THREATS, required: true },
    { method: 'GET', path: '/api/dns-analytics', body: DNS_ANALYTICS, required: true },
    // The summary column beside the panels (Overview.jsx EstateRail).
    { method: 'GET', path: '/api/hub/security', body: HUB_SECURITY, required: true },
    { method: 'GET', path: '/api/hub/health', body: HUB_HEALTH, required: true },
    { method: 'GET', path: '/api/incidents', body: INCIDENTS, required: true },
    // Site lists' daily proposals waiting on the Security row (2026-11-13).
    { method: 'GET', path: '/api/lists/proposals', body: { ok: true, proposals: [] }, required: true },
  ],
  daily: [{ method: 'GET', path: '/api/hub/security', body: HUB_SECURITY, required: true }],
  'best-practices': [{ method: 'GET', path: '/api/best-practices', body: BEST_PRACTICES, required: true }],
  visibility: [
    { method: 'GET', path: '/api/visibility-counts', body: VISIBILITY, required: true },
    // Refresh asks the server to read Infoblox again, as the app's Refresh now does.
    { method: 'GET', path: '/api/cache-bust', body: { ok: true } },
  ],
  value: [
    { method: 'GET', path: '/api/audit/log', body: AUDIT_LOG, required: true },
    { method: 'GET', path: '/api/csp/value-security', body: VALUE_SECURITY, required: true },
    { method: 'GET', path: '/api/csp/value-platform', body: VALUE_PLATFORM, required: true },
    { method: 'GET', path: '/api/csp/value-daily', body: VALUE_DAILY, required: true },
    { method: 'GET', path: '/api/desk/runs', body: { tenant: '', runs: [] }, required: true },
  ],
  lists: [
    { method: 'GET', path: '/api/lists/targets', body: LIST_TARGETS, required: true },
    { method: 'GET', path: '/api/lists/never-add', body: { ok: true, sites: [] }, required: true },
    { method: 'GET', path: '/api/lists/watches', body: { ok: true, watches: {} }, required: true },
    { method: 'GET', path: '/api/lists/proposals', body: { ok: true, proposals: [] }, required: true },
  ],
  demo: [{ method: 'GET', path: '/api/demo/status', body: DEMO_STATUS, required: true }],
  network: [
    { method: 'GET', path: '/api/csp/dhcp-leases', body: DHCP_LEASES, required: true },
    { method: 'GET', path: '/api/csp/dhcp-requests', body: DHCP_REQUESTS, required: true },
    { method: 'GET', path: '/api/csp/ipam-util', body: IPAM_UTIL, required: true },
    { method: 'GET', path: '/api/ipam/overlaps', body: IPAM_OVERLAPS, required: true },
    // The plan picker's list; the report itself is read only once a space is picked.
    { method: 'GET', path: '/api/ipam/cloud-plan/spaces', body: { status: 'ok', spaces: [{ id: 'ipam/ip_space/plan', name: 'Plan' }] }, required: true },
    { method: 'GET', path: '/api/service-inventory', body: SERVICE_INVENTORY, required: true },
  ],
  dns: [
    { method: 'GET', path: '/api/csp/dns-qps', body: DNS_QPS, required: true },
    { method: 'GET', path: '/api/csp/dns-health', body: DNS_HEALTH, required: true },
    { method: 'GET', path: '/api/csp/dns-failures', body: DNS_FAILURES, required: true },
    { method: 'GET', path: '/api/csp/dns-services', body: DNS_SERVICES, required: true },
    { method: 'GET', path: '/api/csp/dnssec', body: DNSSEC, required: true },
    { method: 'GET', path: '/api/csp/dtc-lbdn', body: DTC_LBDN, required: true },
    { method: 'GET', path: '/api/csp/rpz', body: RPZ, required: true },
    { method: 'GET', path: '/api/dns-analytics', body: DNS_ANALYTICS, required: true },
    { method: 'GET', path: '/api/service-inventory', body: SERVICE_INVENTORY, required: true },
  ],
  security: [
    { method: 'GET', path: '/api/csp/asset-insights', body: ASSET_INSIGHTS, required: true },
    { method: 'GET', path: '/api/csp/asset-risk', body: EMPTY_DATA_OK, required: true },
    { method: 'GET', path: '/api/csp/ctem-assets', body: EMPTY_DATA_OK, required: true },
    { method: 'GET', path: '/api/csp/ctem-exposure', body: EMPTY_DATA_OK, required: true },
    { method: 'GET', path: '/api/csp/exposed-hostnames', body: EMPTY_EXPOSURE_OK, required: true },
    { method: 'GET', path: '/api/csp/exposed-ips', body: EMPTY_EXPOSURE_OK, required: true },
    { method: 'GET', path: '/api/csp/exposures', body: EMPTY_EXPOSURE_OK, required: true },
    { method: 'GET', path: '/api/csp/threats', body: THREATS, required: true },
    { method: 'GET', path: '/api/hub/domains', body: HUB_DOMAINS, required: true },
    { method: 'GET', path: '/api/hub/security', body: HUB_SECURITY, required: true },
    { method: 'GET', path: '/api/insights', body: INSIGHTS, required: true },
    { method: 'GET', path: '/api/axur', body: AXUR, required: true },
    { method: 'GET', path: '/api/lookalikes', body: LOOKALIKES, required: true },
    { method: 'GET', path: '/api/service-inventory', body: SERVICE_INVENTORY, required: true },
  ],
  infra: [
    { method: 'GET', path: '/api/csp/host-triage', body: { ...HOST_TRIAGE, rows: HOST_TRIAGE.rows.map((h) => ({ ...h, name: `baseline-${h.name}` })) }, required: true },
    { method: 'GET', path: '/api/csp/dfp', body: DFP, required: true },
    { method: 'GET', path: '/api/hub/health', body: HUB_HEALTH, required: true },
    // The Discovered devices tile reads the Assets page's own count (GUI audit R3-B3).
    { method: 'GET', path: '/api/csp/asset-filters', body: ASSET_FILTERS, required: true },
    { method: 'GET', path: '/api/csp/jobs', body: JOBS, required: true },
    { method: 'GET', path: '/api/csp/maintenance', body: MAINTENANCE, required: true },
    { method: 'GET', path: '/api/csp/onprem-hosts', body: ONPREM_HOSTS, required: true },
    { method: 'GET', path: '/api/csp/dns-health', body: DNS_HEALTH, required: true },
    { method: 'GET', path: '/api/host-metrics', body: HOST_METRICS, required: true },
  ],
  assets: [
    { method: 'GET', path: '/api/csp/ip-history', body: IP_HISTORY },
    { method: 'GET', path: '/api/csp/asset-detail', body: ASSET_DETAIL },
    { method: 'GET', path: '/api/csp/asset-filters', body: ASSET_FILTERS, required: true },
    { method: 'GET', path: '/api/csp/assets', body: ASSETS, required: true },
    { method: 'GET', path: '/api/csp/asset-coverage', body: ASSET_COVERAGE, required: true },
    { method: 'GET', path: '/api/csp/asset-connectors', body: ASSET_CONNECTORS, required: true },
  ],
  incidents: [
    { method: 'GET', path: '/api/actions', body: IQ_ACTIONS, required: true },
    { method: 'GET', path: '/api/incidents', body: INCIDENTS, required: true },
    // The detail drawer, fetched only when a row in the SOC Queue is clicked —
    // so it is NOT required: a page-load baseline never opens it. The response
    // is the single action wrapped in {action}, which is the shape
    // ActionDetailDrawer reads (`detail.data?.action || detail.data`).
    //
    // The ids carry NO SLASH, unlike the ipam/dns ids elsewhere in this file,
    // and that is deliberate. Incidents.jsx builds `/api/actions/${id}/status`,
    // so an id like `action/baseline-1` silently becomes a two-segment path —
    // which is legal, matches no `*` glob, and cost a confusing test failure
    // before it was noticed. Real ids are opaque strings; keeping them flat
    // keeps the URL one segment.
    { method: 'GET', path: '/api/actions/baseline-action-1', body: { action: IQ_ACTIONS.actions[0] } },
    { method: 'GET', path: '/api/actions/baseline-action-2', body: { action: IQ_ACTIONS.actions[1] } },
  ],
  audit: [
    { method: 'GET', path: '/api/audit/log', body: AUDIT_LOG, required: true },
    { method: 'GET', path: '/api/csp-audit', body: CSP_AUDIT, required: true },
  ],
  // The AI tab calls nothing of its own on load: /api/query is on submit. Measured by probe, and the opposite of
  // what a grep of Ai.jsx suggests.
  ai: [DEMO_DATA],
  // Build a chart: the menus on load, then one /api/chart per set of picks.
  // The body is the server's own options payload, kept in step by a Go test
  // (dashboard/chart_builder_test.go TestChartOptions_MatchesTheUIFixture).
  chart: [
    { method: 'GET', path: '/api/chart/options', body: CHART_OPTIONS, required: true },
    { method: 'GET', path: '/api/chart', body: CHART_RESULT, required: true },
  ],
  dossier: [
    { method: 'GET', path: '/api/dossier', body: DOSSIER, required: true },
    { method: 'GET', path: '/api/threat-lookup', body: { entities: [], availability: 'ok' }, required: true },
    { method: 'GET', path: '/api/search/dns', body: SEARCH_DNS, required: true },
    { method: 'GET', path: '/api/csp/assets', body: ASSETS, required: true },
    // Not required: the baseline query is a hostname, so the Kentik row is not
    // applicable and asks nothing. An IP query gets the e2e server's real
    // answer for a vault with no Kentik login saved.
    // Not required: an item page or an address asks these, the baseline
    // hostname search does not.
    { method: 'GET', path: '/api/item/network', body: ITEM_NETWORK },
    { method: 'GET', path: '/api/item/space', body: ITEM_SPACE },
    { method: 'GET', path: '/api/item/zone', body: ITEM_ZONE },
    { method: 'GET', path: '/api/item/site', body: ITEM_SITE },
    { method: 'GET', path: '/api/search/ipam', body: SEARCH_IPAM },
    { method: 'GET', path: '/api/search/subnet', body: SEARCH_SUBNET },
    { method: 'GET', path: '/api/csp/ip-history', body: IP_HISTORY },
    { method: 'GET', path: '/api/csp/asset-detail', body: ASSET_DETAIL },
    {
      method: 'GET',
      path: '/api/kentik/traffic',
      body: { availability: 'unsupported', configured: false, rows: [], reason: 'Kentik is not set up. Add the Kentik login email and API token in Settings, under Integrations.' },
    },
  ],
};

// Shell endpoints a given page legitimately does not call. Without this, the
// "required fixture never requested" check would fail every dossier run.
// Measured by probe: #dossier issues no /api/views request because it has no
// panel grid to arrange. The same holds for the four two-column form pages
// since 2026-11-11.
const SHELL_EXEMPT: Record<string, string[]> = {
  'health-report': ['GET /api/views'],
  dossier: ['GET /api/views'],
  // Automate's panel grid is only its made list, fetched once it scrolls into view.
  automate: ['GET /api/views'],
  // One table of changes: no grid to arrange.
  changes: ['GET /api/views'],
  drift: ['GET /api/views'],
  chart: ['GET /api/views'],
  // One chat, no panel grid to arrange.
  ai: ['GET /api/views'],
  // Site lists is a form page too: no panel grid to arrange.
  lists: ['GET /api/views'],
  // Visibility's panels sit under their categories in a fixed order: no grid to arrange.
  visibility: ['GET /api/views'],
};

export const HAS_FIXTURES = Object.keys(PER_PAGE);

export type FixtureSession = {
  /** Requests to /api/ that no handler claimed. Must be empty. */
  unmatched: () => string[];
  /** Handlers marked required that were never hit. Must be empty. */
  neverCalled: () => string[];
};

/**
 * Serve every /api/ request for `pageId` from the fixtures above.
 *
 * Dispatch is by METHOD + exact PATHNAME. A catch-all that answered anything
 * plausible would hide the bug this is meant to catch: a request to a misspelled
 * path, or with the wrong verb, would get a valid-looking body and the page
 * would render as though nothing were wrong. Unmatched requests are ABORTED and
 * recorded, and the caller asserts the record is empty.
 *
 * The reverse check matters just as much. If a page stops calling an endpoint —
 * because a panel was deleted — the snapshot might still look plausible, so
 * every required handler must also actually be hit.
 */
/**
 * Every page's handlers merged into one set, for specs that move BETWEEN tabs in
 * a single test — tests/tabs-smoke.spec.ts hops from each tab to the next, so
 * fixtures for one page alone would leave the next tab's calls unmatched and
 * aborted, which shows up as exactly the console errors that spec is watching for.
 *
 * Several endpoints appear under more than one page (`/api/csp-audit` under both
 * changes and audit, `/api/csp/assets` under assets and dossier, and so on). That
 * is fine ONLY while the bodies are identical, so this refuses to merge two
 * different bodies for the same method+path rather than silently letting one page
 * win and giving the other a body it never asked for.
 */
function mergedHandlers(): Handler[] {
  const byKey = new Map<string, Handler>();
  for (const [pageId, list] of Object.entries(PER_PAGE)) {
    for (const h of list) {
      const key = `${h.method} ${h.path}`;
      const seen = byKey.get(key);
      if (seen && JSON.stringify(seen.body) !== JSON.stringify(h.body)) {
        throw new Error(
          `page-fixtures: "${key}" is defined with two different bodies (last seen before "${pageId}"). ` +
            `Merge them into one shared constant, or the merged fixture set silently serves one page the other's data.`,
        );
      }
      if (!seen) byKey.set(key, h);
    }
  }
  return [...byKey.values()];
}

/** Pass this instead of a page id to serve every page's fixtures at once. */
export const ALL_PAGES = '*';

/**
 * Frozen clock plus every page's fixtures — the whole app, deterministic, with
 * no upstream. This is what took 7 spec files off playwright.config.ts's
 * LIVE_TENANT_SPECS list: they were excluded from CI because they assert on data
 * only a real tenant serves, and this IS a tenant, the same one on every machine.
 *
 * Install it in a `beforeEach`. A spec that needs one endpoint to behave
 * differently — tests/hub-security-availability.spec.ts fakes a DEAD feed on
 * purpose — just calls page.route for that path inside the test body; Playwright
 * matches handlers newest-first, so the specific one wins over this catch-all.
 */
export async function installBaselineWorld(page: Page): Promise<FixtureSession> {
  await page.clock.setFixedTime(FIXED_NOW);
  return installFixtures(page, ALL_PAGES);
}

// `via`, when given, is added as `_via` to every object reply, as the server adds
// it to replies that called Infoblox (tests/via-line.spec.ts).
export async function installFixtures(page: Page, pageId: string, { via }: { via?: unknown } = {}): Promise<FixtureSession> {
  const shell = pageId === 'health-report' ? SHELL.map(h => h.path === '/api/vault/write-target' ? { ...h, body: { ...(h.body as object), health_report: true } } : h) : SHELL;
  const handlers =
    pageId === ALL_PAGES ? [...shell, ...mergedHandlers()] : [...shell, ...(PER_PAGE[pageId] ?? [])];
  const unmatched: string[] = [];
  const hit = new Set<string>();

  await page.route('**/api/**', (route) => {
    const req = route.request();
    const pathname = new URL(req.url()).pathname;
    const key = `${req.method()} ${pathname}`;

    // Saved-view storage is REAL STATE and is passed through to the server, not
    // faked. tests/layout-drag.spec.ts and tests/layout-persist.spec.ts save a
    // layout and read it back — a round trip that only means something if it
    // reaches storage. Faking it made the save vanish and the read-back 404,
    // which is what kept layout-drag looking like a platform failure. Safe to
    // pass through: scripts/e2e.sh points VAULT_DIR at a temp dir, so the
    // server starts with no saved views and the operator's real ones are never
    // touched. The GET handler below still exists for pages that only READ the
    // list — it is simply never reached now, and is kept as documentation of
    // the shape.
    if (pathname === '/api/views' || pathname.startsWith('/api/views/')) {
      hit.add('GET /api/views');
      return route.fallback();
    }
    const h = handlers.find((x) => x.method === req.method() && x.path === pathname);
    if (!h) {
      unmatched.push(key);
      return route.abort('failed');
    }
    hit.add(`${h.method} ${h.path}`);
    if (via) {
      const body = h.body && typeof h.body === 'object' && !Array.isArray(h.body) ? { ...(h.body as object), _via: via } : h.body;
      return route.fulfill({
        status: h.status ?? 200,
        contentType: 'application/json',
        headers: { 'X-Bloxsmith-Via': JSON.stringify(via) },
        body: JSON.stringify(body),
      });
    }
    return json(route, h.body, h.status ?? 200);
  });

  const exempt = new Set(SHELL_EXEMPT[pageId] ?? []);
  return {
    unmatched: () => [...new Set(unmatched)].sort(),
    // Meaningless in merged mode and deliberately switched off there: a test that
    // visits two tabs cannot be expected to call all sixteen pages' endpoints, so
    // the check would fail every time and teach whoever hit it to ignore this
    // file. `unmatched` still applies in both modes and is the half that catches
    // a page asking for something new.
    neverCalled: () =>
      pageId === ALL_PAGES
        ? []
        : handlers
            .filter((h) => h.required && !hit.has(`${h.method} ${h.path}`) && !exempt.has(`${h.method} ${h.path}`))
            .map((h) => `${h.method} ${h.path}`),
  };
}

// Focused SelfService tests exercise the retained full forms (also used by
// Ask AI). The default five-step jobs are covered by wizard.spec.ts and
// automate-one-list.spec.ts. Keep this helper on the full-form address so a
// field/preview regression is still tested in its original shared component.
const TASK_JOB = {
  address: ['ip', 'Reserve an IP'],
  record: ['dns', 'Add a DNS record'],
  records: ['records', 'Edit DNS record'],
  addresses: ['giveback', 'Return an IP'],
} as const;
export async function openTask(page: Page, task: keyof typeof TASK_JOB) {
  const [job, title] = TASK_JOB[task];
  if (job === 'ip' || job === 'dns') {
    await page.evaluate((id) => {
      const given = new URLSearchParams(window.location.hash.split('?')[1]);
      const legacy = window.location.hash.startsWith('#selfservice') && (given.get('task') === 'record' ? id === 'dns' : id === 'ip');
      const params = given.get('job') === id || legacy ? given : new URLSearchParams();
      params.delete('task'); params.delete('step'); params.set('job', id); params.set('more', '1');
      window.location.hash = `automate?${params}`;
    }, job);
    const section = page.locator(`[data-automate-job="${job}"]:visible`);
    await section.getByRole('heading', { level: 2, name: title, exact: true }).waitFor();
    return section;
  }
  await openJob(page, title);
  return page.locator(`[data-automate-job="${job}"]`);
}

const QUICK_JOB: Record<string, string> = {
  'Reserve an IP': 'ip', 'Add a DNS record': 'dns', 'Create a network': 'network',
  'Build a site': 'branch', 'Build a demo': 'demo',
};

/** Picks a quick job and opens its first question, or opens one of the existing full forms. */
export async function openJob(page: Page, title: string) {
  const quick = QUICK_JOB[title];
  if (quick) {
    await page.evaluate((job) => { window.location.hash = `automate?job=${job}&step=1`; }, quick);
    const box = page.locator(`[data-wizard="job-${quick}"]:visible`);
    const first = { ip: 'Choose a network', network: 'Choose an address block', branch: 'Choose an IP space' }[quick];
    if (first) {
      await box.getByRole('heading', { name: first, exact: true }).waitFor();
      return page.locator(`[data-automate-job="${quick}"]:visible`);
    }
    await box.getByRole('heading', { name: 'What do you want to do', exact: true }).waitFor();
    await box.getByRole('radio', { name: title, exact: true }).check();
    await box.getByRole('button', { name: 'Next', exact: true }).click();
    await box.getByRole('heading', { name: 'Where', exact: true }).waitFor();
    return page.locator(`[data-automate-job="${quick}"]:visible`);
  }
  // Full forms still have their own links. They can also be opened from a
  // quick wizard via the same public job address used by the main side list.
  const full = { 'Describe a job': 'describe', 'Return an IP': 'giveback', 'Edit DNS record': 'records', 'Create or edit an item': 'edit' }[title];
  if (full) {
    await page.evaluate((job) => { window.location.hash = `automate?job=${job}${job === 'edit' ? '&step=1' : ''}`; }, full);
    const form = page.locator(`[data-automate-job="${full}"]:visible`);
    // Editor's old job heading and second job list are deliberately hidden.
    await form.getByRole('heading', { level: 2, name: full === 'edit' ? 'What kind of thing' : title, exact: true }).waitFor();
    return form;
  }
  const nav = page.getByRole('navigation', { name: 'Jobs' });
  // The page loads after the app shell, so wait for the list to exist. On a
  // phone it opens on request.
  await page.locator('#automate-jobs').waitFor({ state: 'attached' });
  if (!(await nav.isVisible())) await page.getByRole('button', { name: 'Pick another job' }).click();
  await nav.getByRole('link', { name: title, exact: true }).click();
  // Until the picked job shows, the job shown before it is still the visible one.
  await page.getByRole('heading', { level: 2, name: title, exact: true }).waitFor();
  return page.locator('[data-automate-job]:not([hidden])');
}

// Provision's three modes are the full forms under More options on three of
// Automate's jobs (2026-12-01).
// Opens a group of the side menu, and leaves one that is already open alone.
// On a first visit only the group you are in is open (2026-12-13).
export async function openMenuGroup(page: Page, name: string) {
  const button = page.locator('[data-job-rail]').getByRole('button', { name: `${name} pages`, exact: true });
  await expect(button).toBeVisible();
  if (await button.getAttribute('aria-expanded') === 'false') await button.click();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
}

const MODE_JOB = { Subnet: 'network', 'Full site': 'branch', 'Demo data': 'demo' } as const;
/** Opens the full form a Provision mode became, as a link would. */
export async function openMode(page: Page, mode: keyof typeof MODE_JOB) {
  const job = MODE_JOB[mode];
  await page.evaluate((h) => { window.location.hash = h; }, `#automate?job=${job}&more=1`);
  await page.locator(`[data-automate-job="${job}"] [data-provision-page]`).waitFor();
}

/** The job on screen now. */
export const shownJob = (page: Page) => page.locator('[data-automate-job]:not([hidden])');
