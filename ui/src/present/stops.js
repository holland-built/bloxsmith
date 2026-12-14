import { FailedLookups, Networks, Overview, Results, SecurityEvents, Servers, SitePreview } from './bodies.jsx'

/** The presentation, in order. To add a stop: one entry here, its Body, its
 *  rows in lib/samples.js, and its place in PLAN and CHECKS there. The menu, the count,
 *  the progress lines and readiness all follow this list.
 *  nav: the menu item it belongs to. from/to: planned seconds.
 *  opens: a phone starts on the picked row's detail. */
export const STOPS = [
  { id: 'overview', nav: 'overview', title: 'Overview', from: 0, to: 60, sample: '6 problems', Body: Overview,
    say: 'We can see what needs attention and which checks are still missing.' },
  { id: 'network', nav: 'investigate', title: 'Networks and DHCP', from: 60, to: 150, sample: '10.30.0.0/24, 5 free addresses', opens: true, Body: Networks,
    say: 'This branch has five addresses left. We can plan more room before the next rollout.' },
  { id: 'servers', nav: 'investigate', title: 'Servers and services', from: 150, to: 225, sample: '3 offline', Body: Servers,
    say: 'Several hosts at one site need attention, so I’d check the shared connection first.' },
  { id: 'dns', nav: 'investigate', title: 'DNS', from: 225, to: 315, sample: '1,290 failures', opens: true, Body: FailedLookups,
    say: 'Of 1,290 failed lookups today, 1,200 came back as name not found. These are the names I’d investigate first.' },
  { id: 'security', nav: 'investigate', title: 'Security events', from: 315, to: 405, sample: '12 blocked and 8 logged', Body: SecurityEvents,
    say: 'Twelve requests were stopped and eight went through but were recorded. We can see the difference before changing policy.' },
  { id: 'site', nav: 'change', title: 'Build a site', from: 405, to: 525, sample: 'Branch preview', Body: SitePreview,
    say: 'Here are the networks, names and address ranges we’d create. We can review them together without applying anything.' },
  { id: 'results', nav: 'reports', title: 'Monthly results', from: 525, to: 600, sample: '48,210 blocked lookups', Body: Results,
    say: 'This sample month shows 48,210 blocked lookups. The report gives you the period and the numbers behind that result.' },
]
