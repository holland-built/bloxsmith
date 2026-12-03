// The AI answer, as blocks for the chat box in tabs/Ai.jsx.
//
// The model writes markdown (rule 12 in go/internal/ai/schema.go): a bold first
// line, a table, a couple of bullets. lib/markdown.js reads that, with one
// difference for chat. Markdown joins lines that have no blank line between
// them into one paragraph, but the model uses a single line break to mean a new
// line, as the old plain-text box showed it. So every plain line here is its
// own paragraph. Older answers wrote "• " bullets; those become "- " so they
// still show as a list.
import { parseBlocks, parseInline } from './markdown.js'
import { toCsv } from './chartBuilder.js'

const KEEP_TOGETHER = /^\s*(\||[-*]\s|\d+\.\s)/

export function answerBlocks(text) {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n')
    .map((l) => l.replace(/^(\s*)•\s*/, '$1- '))
  const out = []
  for (const l of lines) {
    out.push(l)
    if (!KEEP_TOGETHER.test(l)) out.push('')
  }
  return parseBlocks(out.join('\n'))
}

// A table from the answer as files to save: CSV, and JSON as one object per
// row keyed by the column names. Cells keep the words the screen shows
// ("1,607+", "Couldn't check"), with the markdown behind them removed.
const words = (cell) => parseInline(String(cell ?? '')).map((t) => t.text).join('').trim()

export function tableExport(table) {
  // As many columns as the widest row, so no cell the screen shows is lost.
  const width = Math.max(table.head.length, ...table.body.map((r) => r.length))
  const shown = Array.from({ length: width }, (_, i) => words(table.head[i]))
  const rows = table.body.map((r) => shown.map((_, i) => words(r[i])))
  // JSON keys must be unique: a blank heading becomes "Column N", a repeat
  // gets " (2)". The CSV keeps the headings as shown.
  const used = new Set()
  const keys = shown.map((name, i) => {
    const base = name || `Column ${i + 1}`
    let key = base
    for (let n = 2; used.has(key); n++) key = `${base} (${n})`
    used.add(key)
    return key
  })
  // Written out by hand, because a JS object would move "2025" before "2026".
  const object = (r) => `  {\n${keys.map((k, i) => `    ${JSON.stringify(k)}: ${JSON.stringify(r[i])}`).join(',\n')}\n  }`
  return {
    csv: toCsv({ headers: shown, rows }),
    json: rows.length ? `[\n${rows.map(object).join(',\n')}\n]` : '[]',
  }
}
