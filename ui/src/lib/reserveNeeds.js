// What Reserve an IP still needs before its preview: the device and the DNS name.
export function reserveNeeds(a, zone) {
  const macOk = /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i.test(a.mac.trim())
  return [
    a.device && !macOk && 'enter the device’s MAC address',
    a.dnsOn && (!a.name.trim() || !zone) && 'type a name and pick its DNS zone',
  ]
}
