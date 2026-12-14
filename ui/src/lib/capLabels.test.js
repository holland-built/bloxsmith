// Run with: npm test  (node --test, no test framework dependency)
//
// ---------------------------------------------------------------------------
// A CAP THAT NOTHING CAN LABEL.
//
// DataTable prints "showing N of M — filter to narrow" when it is handed more
// rows than its rowCap. That footer is the repo's answer to a truncated table,
// and it has one blind spot that is invisible from inside DataTable: it can
// only count the rows it is GIVEN. Slice the list before handing it over and
// DataTable sees a short list, correctly reports no truncation, and the rows
// that were dropped upstream leave no trace anywhere on the page.
//
// That is what ui/src/tabs/Network.jsx did until 2026-08-19. "Which Subnets Run
// Out First?" ran `sorted.slice(0, 20)` and passed the 20 on to a DataTable
// whose rowCap was 150, so the footer could never fire. Measured against the
// live tenant on the day this test was written: 487 subnets loaded, 460 after
// the panel's own /29-/32 exclusion, 20 drawn, nothing on screen saying so —
// under a filter box and a site selector whose whole purpose is to narrow a set
// the user cannot see the size of. "IPAM Spaces — Top Used" had the same shape:
// 31 ranked, 12 drawn, and a right-hand label reading only "addresses used".
//
// ---------------------------------------------------------------------------
// WHAT THIS TEST PROVES, AND WHAT IT DOES NOT.
//
// It is a SOURCE-SHAPE test, like layoutChrome.test.js and panelHelpTruth.test.js
// — it reads the file as text. It cannot render, so it cannot prove the footer
// appears; tests/ has the browser half of that. What it CAN prove is the thing
// the browser half kept missing, because a capped table and an uncapped one look
// identical once the cap is upstream: that neither panel drops rows in a place
// nothing is able to count them.
//
// It is deliberately NOT a general "no .slice() near a DataTable" scan. A cap
// applied upstream is legitimate whenever the panel states its own denominator
// — Overview's "top 12 of N subnets" does exactly that — so a blanket rule would
// fire on correct code. These two panels are named because these two were wrong.
// A third panel with this defect will not be caught here.

import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const NETWORK = fs.readFileSync(path.join(HERE, '..', 'tabs', 'Network.jsx'), 'utf8')

test('the fullest-networks list is handed every matching row, so its count line is the true one', () => {
  // The shared list (EvidenceList.jsx) shows 25 and says "25 of N" over the
  // rows it is GIVEN, so a cut on the way to it is one nothing can label.
  assert.match(NETWORK, /const rows = useMemo\(\(\) => networkRows\(filtered, /, 'the rows are every filtered network')
  assert.match(NETWORK, /\n {10}rows=\{unused \? rows\.map\([^\n]*\) : rows\}/, 'and the list gets all of them')
  // An assignment or a call, not the bare word: prose about the old code may quote it.
  assert.doesNotMatch(NETWORK, /=\s*(?:filtered|base|subnets)\.slice\(/, 'nothing may cut the rows before the list counts them')
  assert.doesNotMatch(NETWORK, /EXHAUSTION_CAP/, 'the old 150-row cut is gone')
})

test('the IPAM spaces panel states the denominator its top-12 was taken from', () => {
  // This panel keeps its upstream cap: it is a bar list, not a DataTable, so
  // there is no footer to inherit. It owes a label instead, and the label has
  // to count what was actually ranked rather than the raw feed length.
  assert.match(NETWORK, /const IPAM_SPACES_CAP = 12/, 'the cap is a named constant, not a bare 12 in a chain')
  assert.match(
    NETWORK,
    /const rows = eligible\.slice\(0, IPAM_SPACES_CAP\)/,
    'the ranked set and the drawn set must be separate bindings, or there is nothing left to count against',
  )
  assert.match(
    NETWORK,
    /: eligible\.length > rows\.length \? `top \$\{rows\.length\} of \$\{eligible\.length\.toLocaleString\(\)\}` : null/,
    'the label is "top N of M" over the ELIGIBLE rows — the denominator has to be a number this code counted',
  )
  // ...unless the server's one read came back full (2026-10-04). Then M would
  // claim a ranking over every space when only the first 500 were read, so the
  // label names the read instead, from the limit the server reports.
  assert.match(
    NETWORK,
    /const capLabel = atLimit\n\s+\? `top \$\{rows\.length\} of the first \$\{ipam\.data\.limit\.toLocaleString\(\)\} read`/,
    'a read that came back full must be labelled as the first N read, not as "of M"',
  )
  assert.match(
    NETWORK,
    /const atLimit = ipam\.data\?\.atLimit === true && Number\.isFinite\(ipam\.data\?\.limit\)/,
    'atLimit is taken from the feed, with the limit it names',
  )
  assert.match(
    NETWORK,
    /addresses used\{capLabel \? ` · \$\{capLabel\}` : ''\}/,
    'and it has to actually be rendered — a computed label nothing prints is worse than no label, because the code reads as fixed',
  )
})
