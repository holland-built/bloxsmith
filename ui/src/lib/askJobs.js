// The Do a job examples on the Ask AI page (mockup actions.html, C 1). A click
// opens the job's form in the chat, filled from the values here, without the
// AI, so they work with no AI key. Nothing is written until the person presses
// Preview and then the job's button.
export const jobExamples = [
  { ask: 'Get an IP address for printer-02', job: 'ip', answers: { name: 'printer-02' } },
  { ask: 'Make a network for 14 devices called lab-cameras', job: 'network', answers: { cidr: '28', name: 'lab-cameras' } },
]
