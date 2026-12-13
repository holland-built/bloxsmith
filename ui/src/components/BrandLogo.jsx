import { useEffect, useState , useRef} from 'react'

/* IB_LOGO — Infoblox mark, base64 (verbatim, ported from src/50.routing-vault.jsx) */
export const IB_LOGO = "data:image/png;base64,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";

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
