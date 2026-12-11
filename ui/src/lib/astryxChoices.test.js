import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

// Every native checkbox and radio carries the ax-choice class (ax/choices.css),
// so ticked boxes use the house accent and keyboard focus gets the Astryx ring.
// The scan reads each <input ...> tag whole, across lines, skipping braces.
function inputTags(code) {
  const tags = []
  let at = code.indexOf('<input')
  while (at !== -1) {
    let depth = 0
    let end = at
    for (; end < code.length; end++) {
      const ch = code[end]
      if (ch === '{') depth++
      else if (ch === '}') depth--
      else if (ch === '>' && depth === 0) break
    }
    tags.push(code.slice(at, end + 1))
    at = code.indexOf('<input', end)
  }
  return tags
}

test('every native checkbox and radio outside ax/ has the ax-choice class', () => {
  const src = new URL('../', import.meta.url)
  const misses = []
  for (const file of readdirSync(src, { recursive: true })) {
    if (!/\.jsx$/.test(file) || file.startsWith('components/ax/')) continue
    const code = readFileSync(new URL(file, src), 'utf8')
    for (const tag of inputTags(code)) {
      if (!/\btype=["'{`]*(checkbox|radio)\b/.test(tag)) continue
      if (!/\bax-choice\b/.test(tag)) misses.push(`${file}: ${tag.slice(0, 80).replace(/\s+/g, ' ')}`)
    }
  }
  assert.deepEqual(misses, [])
})

test('every file using ax-choice imports ax/choices.css', () => {
  const src = new URL('../', import.meta.url)
  const missing = readdirSync(src, { recursive: true })
    .filter(file => /\.jsx$/.test(file) && !file.startsWith('components/ax/'))
    .filter(file => {
      const code = readFileSync(new URL(file, src), 'utf8')
      return /\bax-choice\b/.test(code) && !/choices\.css/.test(code)
    })
  assert.deepEqual(missing, [])
})
