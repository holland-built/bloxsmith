// What Reserve an IP still needs before its preview: the count first, then the
// device and the DNS name, which only one address can have.
export function reserveNeeds(a, zone) {
  const single = Number(a.count) === 1
  const macOk = /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i.test(a.mac.trim())
  return [
    (!Number.isInteger(Number(a.count)) || Number(a.count) < 1) && 'enter a whole number of addresses',
    single && a.device && !macOk && 'enter the device’s MAC address',
    single && a.dnsOn && (!a.name.trim() || !zone) && 'type a name and pick its DNS zone',
  ]
}
