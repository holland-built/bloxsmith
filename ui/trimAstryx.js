import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Astryx ships one style file for all its parts, and Bloxsmith uses about ten of
// them. This keeps the rules for those and drops the rest, so nobody downloads
// styles for a calendar or a chat window the app does not have.
//
// Every Astryx class is a generated name (x1v1du0q) written out in the part that
// uses it. So: start at the parts src imports, follow their imports inside the
// package, and collect every such name. A rule goes only when it names such
// classes and none of them was collected. Everything else stays.

const here = dirname(fileURLToPath(import.meta.url))
const CLASS = /\bx[0-9a-z]{4,8}\b/g
const IMPORT = /(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g

function sources(folder) {
  return readdirSync(folder, { withFileTypes: true, recursive: true })
    .filter((f) => f.isFile() && /\.jsx?$/.test(f.name) && !/\.test\.jsx?$/.test(f.name))
    .map((f) => join(f.parentPath, f.name))
}

// Astryx leaves ".js" off some of its own imports.
const onDisk = (path) => (/\.m?js$/.test(path) || !existsSync(`${path}.js`) ? path : `${path}.js`)

const COMMENT = /\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm
const imports = (code) => [...code.replace(COMMENT, '').matchAll(IMPORT)].map((m) => m[1])

export function usedClasses(src = join(here, 'src')) {
  const find = createRequire(join(here, 'package.json'))
  const own = sources(src).map((file) => readFileSync(file, 'utf8'))
  const queue = own.flatMap(imports).filter((name) => /^@astryxdesign\/[^/]+\/(?!.*\.css$)/.test(name)).map((name) => find.resolve(name))
  // A part of ours may name an Astryx class itself.
  const used = new Set(own.flatMap((code) => code.match(CLASS) ?? []))
  const seen = new Set()
  while (queue.length) {
    const file = queue.pop()
    if (seen.has(file)) continue
    seen.add(file)
    const code = readFileSync(file, 'utf8')
    for (const name of code.match(CLASS) ?? []) used.add(name)
    for (const name of imports(code)) {
      if (name.startsWith('.')) queue.push(onDisk(resolve(dirname(file), name)))
      else if (name.startsWith('@astryxdesign/') && !name.endsWith('.css')) queue.push(createRequire(file).resolve(name))
    }
  }
  return used
}

// The index just past the block that opens at `open`. Quoted text can hold braces.
function blockEnd(css, open) {
  let depth = 0
  for (let i = open; i < css.length; i++) {
    const c = css[i]
    if (c === '"' || c === "'") {
      for (i++; css[i] !== c; i++) if (css[i] === '\\') i++
    } else if (c === '{') depth++
    else if (c === '}' && --depth === 0) return i + 1
  }
  throw new Error('trimAstryx: a style block never closes')
}

export function trimAstryx(css, used) {
  const layer = /@layer astryx-base\s*\{/.exec(css)
  if (!layer) throw new Error('trimAstryx: no astryx-base layer, so Astryx changed how it ships its styles')
  const start = layer.index + layer[0].length
  const end = blockEnd(css, start - 1) - 1
  const kept = []
  for (let i = start; i < end;) {
    const open = css.indexOf('{', i)
    if (open < 0 || open >= end) { kept.push(css.slice(i, end)); break }
    const next = blockEnd(css, open)
    const rule = css.slice(i, next)
    const names = [...rule.matchAll(/\.(x[0-9a-z]{4,8})\b/g)].map((m) => m[1])
    if (names.length === 0 || names.some((name) => used.has(name))) kept.push(rule)
    i = next
  }
  return css.slice(0, start) + kept.join('') + css.slice(end)
}

// Every class Astryx ships a rule for that the built code names and the walk above missed.
export function missingClasses(built, used = usedClasses()) {
  const css = readFileSync(createRequire(join(here, 'package.json')).resolve('@astryxdesign/core/astryx.css'), 'utf8')
  const shipped = new Set([...css.matchAll(/\.(x[0-9a-z]{4,8})\b/g)].map((m) => m[1]))
  return [...new Set(built.flatMap((code) => code.match(CLASS) ?? []))].filter((name) => shipped.has(name) && !used.has(name))
}
