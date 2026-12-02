// The small line under each panel and write button that says which way
// Bloxsmith went: through the Infoblox MCP, or straight to the Infoblox API and
// why. The owner's pick B1 in mockups/actions.html. The words are in lib/via.js.
import { viaSentence } from '../lib/via.js'

/** One line, or nothing. `text` overrides the sentence (a write before it runs). */
export default function ViaLine({ via, text, className = '' }) {
  const line = text || viaSentence(via)
  if (!line) return null
  return (
    <p data-via="" className={`text-note text-muted mt-2 ${className}`}>
      {line}
    </p>
  )
}
