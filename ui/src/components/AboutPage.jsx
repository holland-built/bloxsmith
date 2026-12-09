import pages from '../../../docs/TABS.md?raw'
import { pageAbout } from '../lib/panelHelp.js'
import { PageTitle } from './kit.jsx'

export default function AboutPage({ page, title = false }) {
  const lines = pageAbout(pages, page)
  if (!lines) return null
  const changes = lines[2].text.startsWith('Changes your Infoblox.')
  const marker = changes ? 'Changes your Infoblox' : 'Read only'
  return (
    <>
      {title && <PageTitle>{page}</PageTitle>}
      <dl data-about-page={page} className="mt-[14px] mb-4 rounded-[12px] border border-card-border bg-card px-[14px] py-[6px] text-copy">
        {lines.map(({ label, text }, i) => (
          <div key={label} className="grid grid-cols-1 sm:grid-cols-[9.5em_minmax(0,1fr)] gap-x-4 gap-y-1 py-2 border-b border-card-border last:border-b-0">
            <dt className="text-muted">{label}</dt>
            <dd className="m-0 min-w-0">
              {i === 2 ? <>
                <span className={`inline-flex items-center whitespace-nowrap gap-[6px] rounded-[6px] px-2 py-0.5 mr-2 text-[14px] ${changes ? 'border-[1.5px] border-txt font-semibold' : 'border border-field-border'}`}>
                  <svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                    {changes ? <path d="M8 2 14 13H2zM8 6v3M8 11h.01" /> : <><rect x="3" y="7" width="10" height="7" rx="1" /><path d="M5 7V5a3 3 0 0 1 6 0v2" /></>}
                  </svg>
                  {marker}
                </span>
                {text.slice(marker.length + 1).trim()}
              </> : text}
            </dd>
          </div>
        ))}
      </dl>
    </>
  )
}
