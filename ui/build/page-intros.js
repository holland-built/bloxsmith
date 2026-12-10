import { readFileSync } from 'node:fs'
import { pageAbout } from '../src/lib/pageAbout.js'

// Page introductions need only three lines; the full guide loads with Help.
// Both still come from the same document, so editing it updates both views.
export default function pageIntros() {
  return {
    name: 'page-intros',
    load(id) {
      if (!id.endsWith('/docs/TABS.md?intros')) return
      const file = id.slice(0, -'?intros'.length)
      this.addWatchFile(file)
      const markdown = readFileSync(file, 'utf8')
      const entries = [...markdown.matchAll(/^## (.+)$/gm)]
        .map(([, page]) => [page, pageAbout(markdown, page)])
      return `export default ${JSON.stringify(Object.fromEntries(entries))}`
    },
  }
}
