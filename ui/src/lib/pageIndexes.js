import { PRESENT, READINESS } from './presentLink.js'

// Kept out of pageNames.js, which every page downloads first: only the index
// pages need these.
// What each page is for, in one line or one question, on the index pages.
export const PAGE_LINES = {
  network: 'Which networks are almost full?',
  dns: 'Why is a name failing?',
  assets: 'Who had this address?',
  infra: 'Which servers are offline?',
  security: 'Which requests were blocked?',
  incidents: 'What needs a decision?',
  'protected-names': 'Which names could cause problems?',
  'protected-demo': 'Practise fixing a name conflict with samples only.',
  'demo-data': 'Prepare example sites across several regions.',
  demo: 'Set up and test a DNS server in a separate demo account.',
  'demo-ready': 'Prepare one scenario for a later presentation.',
  lab: 'Build a matching practice network on site and in the cloud.',
  'best-practices': 'Find setup problems and see how to fix them.',
  'health-report': 'Document the health of a group of servers.',
  value: 'Show the results for the last 30 days.',
  drift: 'Find differences between a site and its original plan.',
  visibility: 'Find missing records and devices that need attention.',
  chart: 'Turn a question into a chart and save it to a page.',
}

// The two columns of each index page, with the pages under them. Page names come from PAGE_NAMES.
export const PAGE_INDEXES = {
  investigate: [
    { heading: 'Network and names', pages: ['network', 'dns', 'assets'] },
    { heading: 'Health and security', pages: ['infra', 'security', 'incidents', 'protected-names'] },
  ],
  demos: [
    {
      heading: 'Samples only', pages: ['protected-demo'],
      // Links out of the app, to the customer demo's own page.
      links: [{ ...PRESENT, line: 'Lead a 10-minute customer demo.' }, { ...READINESS, line: 'Check the sample data before a call.' }],
    },
    { heading: 'Prepare a demo account', real: true, pages: ['demo-data', 'demo', 'demo-ready', 'lab'],
      // Rows that open a part of this page, not a page in the menu (DemoViews.jsx).
      before: [{ id: 'examples', url: '#demos?show=examples', label: 'Personal examples', line: 'Prepare your own practice examples.' }],
      after: [{ id: 'runs', url: '#demos?show=runs', label: 'Runs and teardown', line: 'Review a past demo and check what can be removed.' }] },
  ],
  reports: [
    { heading: 'Check your setup', pages: ['best-practices', 'health-report'] },
    { heading: 'Results and comparisons', pages: ['value', 'drift', 'visibility', 'chart'] },
  ],
}
