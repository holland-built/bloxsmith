export function quickDetailsNeeds(a) {
  return [!a.value.trim() && 'type the value', a.ttl !== '' && (!Number.isInteger(Number(a.ttl)) || Number(a.ttl) < 0) && 'enter a whole number for the lifetime']
}
export const sizeNeeds = (a) => [!a.cidr && 'enter how many devices need an address']
