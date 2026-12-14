// Each Automate job's form, fetched when first shown. Automate and Ask AI both
// show these same forms, so Preview and the job's button go through one code
// path wherever the form is: the same confirm, the same read-only lock and the
// same account.
import { createElement, lazy } from 'react'
import JobForm from './JobForm.jsx'

const form = (load, name) => lazy(() => load().then((m) => ({ default: m[name] })))
// A form that makes something, and remembers what it sent (lib/sentMark.js).
const making = (load, name) => lazy(() => load().then((m) => ({ default: (props) => createElement(JobForm, { Form: m[name], ...props }) })))
const addressForms = () => import('../tabs/SelfService.jsx')
const buildForms = () => import('../tabs/Automate.jsx')

export const FORMS = {
  ip: making(addressForms, 'AllocatePanel'),
  dns: making(addressForms, 'DnsPanel'),
  network: making(buildForms, 'NetworkJob'),
  branch: making(buildForms, 'BranchJob'),
  demo: making(buildForms, 'DemoJob'),
  giveback: form(addressForms, 'ManageAddressesPanel'),
  records: form(addressForms, 'ManageRecordsPanel'),
  edit: lazy(() => import('../tabs/Editor.jsx')),
}

/** The jobs Ask AI can fill in: the ones Describe a job plans (go/internal/server/desk_plan.go). */
export const ASK_JOBS = ['ip', 'dns', 'network', 'branch', 'demo']
