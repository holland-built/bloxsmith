// The kinds Bloxsmith can delete, with the word people know them by. Its own
// file so a short made list needs these words without the delete code.
export const KIND_WORDS = {
  dns_record: 'DNS name',
  address: 'IP address',
  fixed_address: 'DHCP reservation',
  subnet: 'network',
  address_block: 'address block',
  ip_space: 'IP space',
  dns_view: 'DNS view',
  dns_zone: 'DNS zone',
  host: 'host',
  dhcp_range: 'DHCP range',
  custom_list: 'custom list',
  policy_rule: 'policy rule',
  list_item: 'site in a list',
}

export const canDelete = (kind) => Object.hasOwn(KIND_WORDS, kind)
