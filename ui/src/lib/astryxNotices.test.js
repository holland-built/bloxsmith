import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

const notice = readFileSync(new URL('../../../NOTICE.md', import.meta.url), 'utf8')
const normalize = text => text.replace(/\s+/g, ' ').trim()

for (const name of ['lucide-react', 'styleq']) {
  test(`NOTICE includes ${name}'s installed version and complete licence`, () => {
    const base = new URL(`../../node_modules/${name}/`, import.meta.url)
    const { version, license } = JSON.parse(readFileSync(new URL('package.json', base), 'utf8'))
    assert.ok(notice.includes(`${name}\` ${version}`), `${name} ${version} is missing`)
    assert.ok(notice.includes(license), `${license} is missing`)
    const text = readFileSync(new URL('LICENSE', base), 'utf8')
    assert.ok(normalize(notice).includes(normalize(text)), `${name}'s licence is incomplete`)
  })
}

test("NOTICE includes the Google Apache licence for Astryx's bundled HCT port", () => {
  const hct = readFileSync(new URL('../../node_modules/@astryxdesign/core/dist/theme/hct.js', import.meta.url), 'utf8')
  assert.match(hct, /Ported from Google's material-color-utilities \(Apache-2\.0\)/)
  // Whitespace-normalized SHA-256 of upstream LICENSE, retrieved 2026-12-10:
  // https://github.com/material-foundation/material-color-utilities/blob/main/LICENSE
  const blocks = [...notice.matchAll(/```text\n([\s\S]*?)\n```/g)].map(match => normalize(match[1]))
  assert.ok(blocks.some(block => createHash('sha256').update(block).digest('hex') === '181ddfd14937d4a9c5b7c0e1786ebec50038753bdac211606334698f54bf610c'),
    'the complete Material Color Utilities Apache licence and Google copyright are missing')
})
