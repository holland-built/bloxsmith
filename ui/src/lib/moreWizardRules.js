import { MAX_SITES } from './siteList.js'

export function siteListNeeds({ source, choose = false, domains = [], left = [], listMode, listName = '', listId, policyId, policy, position, policiesFailed }) {
  return [
    [!domains.length && (choose ? 'pick which of the top websites go in' : left.length ? 'every website is on the never-add list' : source === 'top' ? 'press Get both lists' : source === 'csv' ? 'choose a CSV file' : 'paste some websites'), domains.length > MAX_SITES && `use at most ${MAX_SITES.toLocaleString('en-US')} websites`].filter(Boolean),
    [listMode === 'new' ? !listName.trim() && 'name the new list' : !listId && 'pick a list'].filter(Boolean),
    [(!policyId || !policy) && (policiesFailed ? 'wait for the security policies to load' : 'pick a policy'), (!Number.isInteger(Number(position)) || Number(position) < 0 || Number(position) > (policy?.rules?.length ?? 0)) && 'pick where the rule goes'].filter(Boolean),
  ]
}

export function editorFindNeeds({ type, editId, creating }) {
  if (type === 'tags') return []
  return editId || creating ? [] : ['find and pick an item, or choose Make a new one']
}
