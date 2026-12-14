import { MAX_SITES } from './siteList.js'

export const DEMO_STEPS = [
  { title: 'Your Proxmox host', short: 'Host', keys: ['pve', 'pveName', 'pveIp', 'pool'] },
  { title: 'The demo network', short: 'Network', keys: ['bridge', 'subnet', 'gateway'] },
  { title: 'Image, sign-up code and size', short: 'Server', keys: ['image', 'joinToken', 'ram', 'cores', 'disk'] },
]

const ipv4 = (v) => /^\d{1,3}(\.\d{1,3}){3}$/.test(v) && v.split('.').every(n => Number(n) <= 255)
export function demoErrors(form = {}, token = '') {
  const errors = {}
  for (const key of DEMO_STEPS.flatMap(s => s.keys)) {
    const value = String(form[key] ?? '').trim()
    if (key === 'joinToken') {
      if (!token.trim() && !form.hasJoinToken) errors[key] = 'Paste the server sign-up code.'
    } else if (!value) errors[key] = 'Fill in this field.'
    else if (key === 'pve' && !/^[^\s@]+@[^\s@]+$/.test(value)) errors[key] = 'Use your login followed by @ and the host address.'
    else if (['pveIp', 'gateway'].includes(key) && !ipv4(value)) errors[key] = 'Enter an address such as 10.0.0.2.'
    else if (key === 'subnet') {
      const [address, size, extra] = value.split('/')
      if (!ipv4(address) || !/^\d+$/.test(size || '') || Number(size) > 30 || extra !== undefined) errors[key] = 'Enter a network such as 10.99.0.0/24, with room for the gateway and server.'
    } else if (['ram', 'cores', 'disk'].includes(key) && !/^[1-9]\d*$/.test(key === 'disk' ? value.replace(/G$/i, '') : value)) errors[key] = 'Enter a whole number greater than zero.'
  }
  return errors
}
export const demoNeeds = (errors, index) => DEMO_STEPS[index].keys.filter(k => errors[k]).map(k => errors[k])
export function demoPreviewNeed(errors) {
  const index = DEMO_STEPS.findIndex(s => s.keys.some(k => errors[k]))
  return index < 0 ? '' : `finish step ${index + 1}: ${DEMO_STEPS[index].title}`
}

export function siteListNeeds({ source, choose = false, domains = [], left = [], listMode, listName = '', listId, policyId, policy, position, policiesFailed }) {
  return [
    [!domains.length && (choose ? 'pick which of the top websites go in' : left.length ? 'every website is on the never-add list' : source === 'top' ? 'press Get both lists' : source === 'csv' ? 'choose a CSV file' : 'paste some websites'), domains.length > MAX_SITES && `use at most ${MAX_SITES.toLocaleString('en-US')} websites`].filter(Boolean),
    [listMode === 'new' ? !listName.trim() && 'name the new list' : !listId && 'pick a list'].filter(Boolean),
    [(!policyId || !policy) && (policiesFailed ? 'wait for the security policies to load' : 'pick a loaded policy'), (!Number.isInteger(Number(position)) || Number(position) < 0 || Number(position) > (policy?.rules?.length ?? 0)) && 'pick where the rule goes'].filter(Boolean),
  ]
}

export function editorFindNeeds({ type, editId, creating }) {
  if (type === 'tags') return []
  return editId || creating ? [] : ['find and pick an item, or choose Make a new one']
}
