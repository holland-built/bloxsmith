// Each Automate job's form, fetched when first shown. Automate and Ask AI both
// show these same forms, so Preview and the job's button go through one code
// path wherever the form is: the same confirm, the same read-only lock and the
// same account.
import { lazy } from 'react'

const form = (load, name) => lazy(() => load().then((m) => ({ default: m[name] })))
const addressForms = () => import('../tabs/SelfService.jsx')
const buildForms = () => import('../tabs/Automate.jsx')

export const FORMS = {
  ip: form(addressForms, 'AllocatePanel'),
  dns: form(addressForms, 'DnsPanel'),
  network: form(buildForms, 'NetworkJob'),
  branch: form(buildForms, 'BranchJob'),
  demo: form(buildForms, 'DemoJob'),
  giveback: form(addressForms, 'ManageAddressesPanel'),
  records: form(addressForms, 'ManageRecordsPanel'),
  edit: lazy(() => import('../tabs/Editor.jsx')),
}

/** The jobs Ask AI can fill in: the ones Describe a job plans (go/internal/server/desk_plan.go). */
export const ASK_JOBS = ['ip', 'dns', 'network', 'branch', 'demo']
