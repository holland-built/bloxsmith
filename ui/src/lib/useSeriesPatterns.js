import { useTheme } from './theme.jsx'

export function useSeriesPatterns(count) {
  const { effective } = useTheme()
  return count > (effective === 'light' ? 4 : 6)
}

