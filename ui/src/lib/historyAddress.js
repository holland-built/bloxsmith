// The search panel accepts complete addresses, never a name, MAC, or prefix.
export function historyAddress(input) {
  const value = input.trim()
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(value)) {
    return value.split('.').every(part => Number(part) <= 255 && String(Number(part)) === part) ? value : ''
  }
  if (!/^[\da-f:.]+$/i.test(value) || !value.includes(':')) return ''
  try {
    const address = new URL(`http://[${value}]/`).hostname.slice(1, -1)
    // Go netip.String keeps mapped IPv4 in dotted decimal, unlike URL.
    const mapped = /^::ffff:([\da-f]+):([\da-f]+)$/.exec(address)
    if (mapped) {
      const high = parseInt(mapped[1], 16), low = parseInt(mapped[2], 16)
      return `::ffff:${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`
    }
    return address
  } catch {
    return ''
  }
}

// One spelling for a full address however it was typed, so every source is
// asked about the same one: 2001:DB8:0:0::1 and 2001:db8::1, and an IPv4 address
// written inside an IPv6 one as that IPv4 address. Empty for anything else.
export function searchAddress(input) {
  return historyAddress(input).replace(/^::ffff:(?=\d+\.)/, '')
}
