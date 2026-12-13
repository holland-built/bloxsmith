// What Create a network, Build a site and Build a demo offer, the same in the
// step-by-step jobs and the one-page forms.
// Site and customer names become a DNS label, so the box lowercases as you type.
export const siteText = (v) => v.toLowerCase().replace(/[^a-z0-9-]/g, '-')

// The Create a network job offers /24 (254 devices) down to /29 (6 devices).
export const SIZE_MIN = 24
export const SIZE_MAX = 29

// "This network is for": a cloud keeps a few addresses of every network for
// itself, and Build holds them back so nobody hands one out by mistake.
// AWS allows no network smaller than /28.
export const CLOUDS = [
  { value: '', label: 'None' },
  { value: 'aws', label: 'AWS', name: 'AWS', maxPrefix: 28, held: 3 },
  { value: 'azure', label: 'Azure', name: 'Azure', held: 3 },
  { value: 'gcp', label: 'Google Cloud', name: 'Google Cloud', held: 2 },
]
