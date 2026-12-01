// "Run this from Ansible instead" and "Run this from Terraform instead", shown
// under a finished preview on Automate. Each is the same job written for
// Infoblox's own collection or provider (lib/ansible.js, lib/terraform.js).
import { useEffect, useState } from 'react'
import { COLORS } from './ui.jsx'
import { playbookFor } from '../lib/ansible.js'

export default function CopyRecipe({ job, input }) {
  return (
    <>
      <CopyBox text={playbookFor(job, input)} kind="ansible" tool="Ansible" label="Copy as Ansible playbook" file="a .yml file" what="playbook" />
      <CopyTerraform job={job} input={input} />
    </>
  )
}

// Loaded only once a preview is shown.
function CopyTerraform({ job, input }) {
  const [text, setText] = useState('')
  const key = JSON.stringify(input)
  useEffect(() => {
    let live = true
    import('../lib/terraform.js').then((m) => live && setText(m.terraformFor(job, JSON.parse(key)))).catch(() => {})
    return () => { live = false }
  }, [job, key])
  return <CopyBox text={text} kind="terraform" tool="Terraform" label="Copy as Terraform" file="a main.tf file" what="Terraform" />
}

function CopyBox({ text, kind, tool, label, file, what }) {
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
        <button type="button" onClick={copy} className="self-start text-note font-medium underline underline-offset-2"
          style={{ color: COLORS.link }}>
          {label}
        </button>
        {copied && <p role="status" className="text-muted">{copied}</p>}
        <pre className="rounded-control border border-border bg-field px-3 py-2 overflow-x-auto text-note">{text}</pre>
      </div>
    </details>
  )
}
