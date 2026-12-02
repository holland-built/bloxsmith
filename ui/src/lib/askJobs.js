// The Do a job examples on the Ask AI page (mockup actions.html, C 1). A click
// opens the job's form in the chat, filled from the values here, without the
// AI, so they work with no AI key. Nothing is written until the person presses
// Preview and then the job's button.
//
// Demo asks only in demo mode with the demo data all there, filled from it
// (lib/demoExamples.js), so they can only act inside it. Otherwise generic asks
// that fill no IP space, network or zone: the person picks those in the form.
import { examplesFor } from './demoExamples.js'

const GENERIC = [
  { ask: 'Get an IP address for printer-02', job: 'ip', answers: { name: 'printer-02' } },
  { ask: 'Make a network for 14 devices called lab-cameras', job: 'network', answers: { cidr: '28', name: 'lab-cameras' } },
]

/** The Do a job examples: [{ ask, job, answers }]. */
export function jobExamples(demo, data) {
  if (!demo) return GENERIC
  const ip = examplesFor('ip', data).find((e) => e.name === 'voip-desk-7')
  const www = examplesFor('dns', data).find((e) => e.name === 'www')
  if (!ip || !www) return GENERIC
  // The Automate example's own answers, so the ask fills the same form: the
  // desk phone's MAC lock and its DNS name come with it, not just the name.
  return [
    { ask: 'Give voip-desk-7 an address in my demo subnet', job: 'ip', answers: ip.answers },
    { ask: `Add www pointing to ${www.answers.value}`, job: 'dns', answers: www.answers },
  ]
}
