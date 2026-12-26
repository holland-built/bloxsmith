// A DNS name in pieces that each end at a dot, so a narrow column can wrap it
// between its labels before it breaks inside one (UX round 3).

/** "_ldap._tcp.dc" -> ["_ldap.", "_tcp.", "dc"]. */
export function dotParts(name) {
  return String(name ?? '').match(/[^.]*\.|[^.]+$/g)?.filter(Boolean) ?? []
}
