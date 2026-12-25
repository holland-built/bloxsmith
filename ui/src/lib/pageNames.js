// What each page is called, in the one place every screen reads it: the menu,
// the tab title, the search and the chart builder's page list.
export const PAGE_NAMES = {
  overview: 'Overview',
  reports: 'Reports',
  daily: 'Morning review',
  'best-practices': 'Setup check',
  'health-report': 'Grid health',
  value: 'Results',
  visibility: 'Coverage gaps',
  network: 'Networks',
  dns: 'DNS',
  security: 'Security',
  infra: 'Servers',
  assets: 'Devices',
  incidents: 'Incidents',
  history: 'History',
  automate: 'Make a change',
  selfservice: 'Reserve an IP',
  provision: 'Create a network',
  editor: 'Create or edit an item',
  drift: 'Compare a site',
  lists: 'Block or allow websites',
  'protected-names': 'Risky names',
  'protected-demo': 'Practice with a risky name',
  made: 'Made in Bloxsmith',
  ai: 'Ask AI',
  chart: 'Charts',
}

// The names pages and jobs used to have, and other words people try. Cmd+K
// matches these as well as today's name, so someone who learned the old name
// still finds the page. Old Help headings are kept as anchors in docs/TABS.md.
// A job's names are on the page that holds the row it starts from: search
// opens pages, never a job form (lib/searchRows.js).
export const PAGE_WORDS = {
  overview: 'dashboard\nhome\ninbox',
  reports: 'reports',
  daily: 'daily report\nmorning check',
  ai: 'ask ai\nassistant\nchat',
  network: 'networks\nnetworks and dhcp\nipam\nsubnet\nleases\nreserve an ip\nreturn an ip\nget an ip address\nget an address\nself-service\nallocate\ngive back an address\nrelease an address\ncreate a network\nmake a new network\nbuild a network\nprovision',
  dns: 'zones\nfailed lookups\nadd a dns record\nedit dns record\nadd a dns name\nchange a dns record',
  assets: 'devices and ip history\nassets\nasset inventory',
  infra: 'servers and services\ninfrastructure\nhosts',
  security: 'security events\nthreats',
  incidents: 'issues',
  'protected-names': 'check risky names\nprotected names',
  automate: 'quick jobs\nautomate\ndesk',
  lists: 'block or allow sites\nsite lists\nblock domain\nblock websites',
  history: 'all changes by item\nwhat changed\nactivity log',
  made: 'undo a job\nundo and history\nmade with bloxsmith\nrestore',
  'protected-demo': 'practice\ndemo sandbox',
  'best-practices': 'check setup\nhealth check\nbest practices',
  'health-report': 'grid health report\nhealth check report',
  value: 'monthly results\nresults\nvalue',
  drift: 'compare to template\ndrift',
  chart: 'build a chart\ncharts\nchart builder\ngraph',
  visibility: 'visibility\nassessment',
}
