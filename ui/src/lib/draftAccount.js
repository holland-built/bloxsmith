import { useApi } from './api.js'
import { quickJobAccount } from './wizardState.js'

// The account a job's drafts and its sent mark belong to, as AutomatePage reads it.
export function useDraftAccount() {
  const vault = useApi('/api/vault/status').data
  const runs = useApi(vault && !vault.active ? '/api/desk/runs' : null).data
  return quickJobAccount(vault, runs)
}
