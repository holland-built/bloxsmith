// The search panel accepts complete addresses, never a name, MAC, or prefix.
export function historyAddress(input) {
  const value = input.trim()
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(value)) {
    return value.split('.').every(part => Number(part) <= 255 && String(Number(part)) === part) ? value : ''
  }
  if (!/^[\da-f:.]+$/i.test(value) || !value.includes(':')) return ''
  try {
    return new URL(`http://[${value}]/`).hostname.slice(1, -1)
  } catch {
    return ''
  }
}
