// What each page is called, in the one place every screen reads it: the menu,
// the tab title, the search and the chart builder's page list.
export const PAGE_NAMES = {
  overview: 'Overview',
  daily: 'Morning review',
  'best-practices': 'Check setup',
  'health-report': 'Grid health report',
  value: 'Monthly results',
  visibility: 'Coverage gaps',
  network: 'Networks and DHCP',
  dns: 'DNS',
  security: 'Security events',
  infra: 'Servers and services',
  assets: 'Devices and IP history',
  incidents: 'Incidents',
  audit: 'Activity',
  changes: 'Changes by item',
  automate: 'Make a change',
  selfservice: 'Reserve an IP',
  provision: 'Create a network',
  editor: 'Create or edit an item',
  'demo-data': 'Regional sites',
  'demo-ready': 'Build a demo',
  drift: 'Compare a site',
  lists: 'Block or allow websites',
  'protected-names': 'Check risky names',
  'protected-demo': 'Practise with a risky name',
  made: 'Undo a job',
  demo: 'Demo server',
  lab: 'Build a lab',
  ai: 'Ask AI',
  chart: 'Build a chart',
}

// The names pages and jobs used to have, and other words people try. Cmd+K
// matches these as well as today's name, so someone who learned the old name
// still finds the page. Old Help headings are kept as anchors in docs/TABS.md.
export const PAGE_WORDS = {
  overview: 'dashboard\nhome\ninbox',
  daily: 'daily report\nmorning check',
  ai: 'ask ai\nassistant\nchat',
  network: 'ipam\nsubnet\nleases',
  dns: 'zones\nfailed lookups',
  assets: 'assets\nasset inventory',
  infra: 'infrastructure\nhosts',
  security: 'threats',
  incidents: 'issues',
  'protected-names': 'protected names',
  automate: 'quick jobs\nautomate\ndesk',
  selfservice: 'get an address\nget an ip address\nself-service\nallocate',
  provision: 'build a network or site\nprovision',
  editor: 'edit one item\nedit anything else\neditor',
  lists: 'block or allow sites\nsite lists\nblock domain',
  changes: 'what changed',
  audit: 'activity log\naudit log',
  made: 'undo and history\nmade with bloxsmith\nrestore',
  'demo-ready': 'get a demo ready\nprepare a demo account',
  demo: 'prepare a demo account',
  'demo-data': 'demo data\nseed demo\nprepare a demo account',
  lab: 'prepare a demo account',
  'protected-demo': 'demo sandbox',
  'best-practices': 'health check\nbest practices',
  'health-report': 'health check report',
  value: 'results\nvalue',
  drift: 'compare to template\ndrift',
  chart: 'charts\nchart builder\ngraph',
  visibility: 'visibility\nassessment',
}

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

// The menu groups that have a page of their own, at #<group id>: its two
// columns, each with the pages under it. Page names come from the App's TABS.
export const PAGE_INDEXES = {
  investigate: [
    { heading: 'Network and names', pages: ['network', 'dns', 'assets'] },
    { heading: 'Health and security', pages: ['infra', 'security', 'incidents', 'protected-names'] },
  ],
  demos: [
    { heading: 'Samples only', pages: ['protected-demo'] },
    { heading: 'Prepare a demo account', real: true, pages: ['demo-data', 'demo', 'demo-ready', 'lab'] },
  ],
  reports: [
    { heading: 'Check your setup', pages: ['best-practices', 'health-report'] },
    { heading: 'Results and comparisons', pages: ['value', 'drift', 'visibility', 'chart'] },
  ],
}

export const JOB_WORDS = {
  describe: 'plan it',
  ip: PAGE_WORDS.selfservice,
  dns: 'add a dns name',
  network: 'make a new network\nprovision',
  branch: 'set up a branch office\nbuild a network or site\nprovision',
  demo: `${PAGE_WORDS['demo-ready']}\nprovision`,
  giveback: 'give back an address\nrelease an address',
  records: 'change a dns record',
  edit: PAGE_WORDS.editor,
}
