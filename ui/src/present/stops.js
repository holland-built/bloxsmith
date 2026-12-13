import { Networks, Overview, Servers } from './bodies.jsx'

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
]
