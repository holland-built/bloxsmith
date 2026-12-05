// Reference data from DNS_Protected_Names_NIOS_Mitigations.xlsx, Protected Names!A2:K214.
// Keep source row numbers: mail and intranet each occur in two categories.
import names from '../../../go/internal/dashboard/protected_names.json' with { type: 'json' }
export const workbookNames = names

export function searchNames(query) {
  const needle = query.trim().toLowerCase()
  return workbookNames.filter(row => [row.name, row.category, row.risk, row.riskType, row.usedBy, row.mitigation]
    .some(value => value.toLowerCase().includes(needle)))
}

