export function editorFindNeeds({ type, editId, creating, fields = {} }) {
  // Tags changes one address block: its IP space and the block itself.
  if (type === 'tags') return fields.ip_space && fields.address ? [] : ['pick an IP space and an address block']
  if (type === 'subnet') return editId?.trim() ? [] : ['find and pick a network']
  return editId || creating ? [] : ['find and pick an item, or choose Make a new one']
}
