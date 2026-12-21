import { useEffect, useState , useRef} from 'react'
import { IB_LOGO } from '../lib/ibLogo.js'

// Ordered logo sources tried by BrandLogoImg — browser <img> sends Referer so Brandfetch works
function buildLogoSources(domain, bust) {
  return [
    '/api/logo' + (bust ? `?v=${bust}` : ''),
    `https://cdn.brandfetch.io/${domain}/w/128/h/128`,
    `https://www.google.com/s2/favicons?domain=${domain}&sz=128`,
    `https://icons.duckduckgo.com/ip3/${domain}.ico`,
  ]
}

// BrandLogoImg — tries sources in order via onError waterfall, falls back to IB_LOGO
export function BrandLogoImg({ domain, className, style, onClick, title, onSrcChange, bust }) {
  const sources = domain ? buildLogoSources(domain, bust) : []
  const [idx, setIdx] = useState(0)
  useEffect(() => { setIdx(0) }, [domain, bust])
  const src = idx < sources.length ? sources[idx] : IB_LOGO
  // The callback lives in a ref so the dependency list can be honest. Adding
  // `onSrcChange` to the deps directly would refire this on every render where
  // the parent passes an inline arrow — which is every render, for the usual
  // `onSrcChange={(s) => setX(s)}` call — turning a notify-on-change into a
  // notify-always. The ref keeps the effect keyed on `src` alone, which is what
  // it was always meant to be, while always calling the LATEST callback rather
  // than one captured on first render.
  const onSrcChangeRef = useRef(onSrcChange)
  useEffect(() => { onSrcChangeRef.current = onSrcChange })
  useEffect(() => { onSrcChangeRef.current?.(src) }, [src])
  return (
    <img
      className={className}
      src={src}
      alt={title || 'logo'}
      style={style}
      title={title}
      onClick={onClick}
      referrerPolicy="no-referrer-when-downgrade"
      onError={() => setIdx((i) => i + 1)}
    />
  )
}
