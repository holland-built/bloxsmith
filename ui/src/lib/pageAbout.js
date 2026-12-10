// The page and its Help panel read the same opening lines in docs/TABS.md.
export function pageAbout(markdown, page) {
  const section = markdown.split(`\n## ${page}\n`)[1]?.split('\n## ')[0]
  if (!section) return null
  const labels = ['What it is for', 'When to use it', 'What it can change']
  const lines = section.trimStart().split('\n').slice(0, 3)
  if (!labels.every((label, i) => lines[i]?.startsWith(`${label}: `))) return null
  return labels.map((label, i) => ({ label, text: lines[i].slice(label.length + 2) }))
}

