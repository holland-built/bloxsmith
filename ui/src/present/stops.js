import { partOf } from '../lib/parts.js'
import { FailedLookups, Networks, Overview, OverviewAnswer, PrintReport, Results, SecurityEvents, Servers, SitePreview } from './bodies.jsx'

/** What the app calls a page, from the list its own tabs are drawn from. */
const named = (page) => partOf(page).pages.find(([id]) => id === page)[1]

/** The presentation, in order. To add a stop: one entry here, its Body, its
 *  rows in lib/samples.js, and its place in PLAN and CHECKS there. The tabs, the count,
 *  the progress lines and readiness all follow this list.
 *  page: the app's page it shows, which says what tabs are lit. from/to: planned seconds.
 *  End: what stands at the right end of the title line.
 *  opens: a zoomed-in window starts on the picked row's detail. */
export const STOPS = [
  { id: 'overview', page: 'overview', title: named('overview'), from: 0, to: 60, sample: '6 problems', Body: Overview, End: OverviewAnswer,
    say: 'We can see what needs attention and which checks are still missing.' },
  { id: 'network', page: 'network', title: named('network'), from: 60, to: 150, sample: '10.30.0.0/24, 5 free addresses', opens: true, Body: Networks,
    say: 'This branch has five addresses left. We can plan more room before the next rollout.' },
  { id: 'servers', page: 'infra', title: named('infra'), from: 150, to: 225, sample: '3 offline', Body: Servers,
    say: 'Several hosts at one site need attention, so I’d check the shared connection first.' },
  { id: 'dns', page: 'dns', title: named('dns'), from: 225, to: 315, sample: '1,290 failures', opens: true, Body: FailedLookups,
    say: 'Of 1,290 failed lookups today, 1,200 came back as name not found. These are the names I’d investigate first.' },
  { id: 'security', page: 'security', title: named('security'), from: 315, to: 405, sample: '12 blocked and 8 logged', Body: SecurityEvents,
    say: 'Twelve requests were stopped and eight went through but were recorded. We can see the difference before changing policy.' },
  { id: 'site', page: 'automate', title: 'Build a site', from: 405, to: 525, sample: 'Branch preview', Body: SitePreview,
    say: 'Here are the networks, names and address ranges we’d create. We can review them together without applying anything.' },
  { id: 'results', page: 'value', title: named('value'), from: 525, to: 600, sample: '48,210 blocked lookups', Body: Results, End: PrintReport,
    say: 'This sample month shows 48,210 blocked lookups. The report gives you the period and the numbers behind that result.' },
]
