// "Run this from Ansible instead" and "Run this from Terraform instead", shown
// under a finished preview on Automate. Each is the same job written for
// Infoblox's own collection or provider (lib/ansible.js, lib/terraform.js).
import { useEffect, useState } from 'react'
import { COLORS } from './ui.jsx'
import { playbookFor } from '../lib/ansible.js'
import { runScriptFor } from '../lib/runScript.js'
import { SHARE_PICKER, useApi } from '../lib/api.js'

export default function CopyRecipe({ job, input }) {
  // The Infoblox Portal this Bloxsmith talks to (INFOBLOX_URL), for the
  // downloaded script. The server sends it with the chart options.
  // Download waits until that read has settled, so a tenant on another region
  // never gets a script pointed at the US portal.
  const options = useApi('/api/chart/options', SHARE_PICKER)
  const portal = options.loading ? null : { url: options.data?.portal }
  return (
    <>
      <CopyBox text={playbookFor(job, input)} kind="ansible" tool="Ansible" label="Copy as Ansible playbook" file="a .yml file" what="playbook"
        job={job} portal={portal} />
      <CopyTerraform job={job} input={input} portal={portal} />
    </>
  )
}

// Loaded only once a preview is shown.
function CopyTerraform({ job, input, portal }) {
  const [text, setText] = useState('')
  const key = JSON.stringify(input)
  useEffect(() => {
    let live = true
    import('../lib/terraform.js').then((m) => live && setText(m.terraformFor(job, JSON.parse(key)))).catch(() => {})
    return () => { live = false }
  }, [job, key])
  return <CopyBox text={text} kind="terraform" tool="Terraform" label="Copy as Terraform" file="a main.tf file" what="Terraform"
    job={job} portal={portal} />
}

// One file, run-terraform.sh or run-ansible.sh, that writes the code into a
// new folder and runs it (lib/runScript.js).
function download(kind, job, text, portalUrl) {
  const { filename, text: script, fallback } = runScriptFor(kind, job, text, portalUrl)
  const url = URL.createObjectURL(new Blob([script], { type: 'text/x-sh' }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  const done = `Downloaded ${filename}. In Terminal, go to its folder and type: sh ${filename}`
  return fallback
    ? `${done} Couldn't read your portal address, so the script uses https://csp.infoblox.com. Set INFOBLOX_PORTAL_URL first if yours is different.`
    : done
}

function CopyBox({ text, kind, tool, label, file, what, job, portal }) {
  const [copied, setCopied] = useState(null)
  if (!text) return null
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(`Copied. Paste it into ${file}.`)
    } catch {
      setCopied(`Could not copy. Select the ${what} below and copy it by hand.`)
    }
  }
  return (
    <details {...{ [`data-${kind}`]: '' }} className="text-note">
      <summary className="cursor-pointer text-txt">Run this from {tool} instead</summary>
      <div className="flex flex-col gap-2 mt-2">
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          <button type="button" onClick={copy} className="text-note font-medium underline underline-offset-2"
            style={{ color: COLORS.link }}>
            {label}
          </button>
          <button type="button" disabled={!portal} onClick={() => setCopied(download(kind, job, text, portal.url))}
            className="text-note font-medium underline underline-offset-2 disabled:opacity-50 disabled:cursor-not-allowed"
            style={{ color: COLORS.link }}>
            Download ready to run
          </button>
        </div>
        {copied && <p role="status" className="text-muted">{copied}</p>}
        <pre className="rounded-control border border-border bg-field px-3 py-2 overflow-x-auto text-note">{text}</pre>
      </div>
    </details>
  )
}
