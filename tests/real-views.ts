import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test as base } from './fixtures';

// Saved charts and layouts are real state on the one test server. A spec that
// makes or deletes them takes turns with the others here, so a run with several
// workers never has one test delete another's chart.
export { expect } from './fixtures';
export type { APIRequestContext, Page } from './fixtures';

// Every worker of one run has the same parent process, and other runs do not.
const TURN = path.join(os.tmpdir(), `bloxsmith-real-views-${process.ppid}`);

function take() {
  try {
    fs.writeFileSync(TURN, String(process.pid), { flag: 'wx' });
    return true;
  } catch { /* someone has it */ }
  try {
    process.kill(Number(fs.readFileSync(TURN, 'utf8')), 0);
  } catch (e) {
    // Its worker died without giving the turn back.
    if ((e as NodeJS.ErrnoException).code === 'ESRCH') fs.rmSync(TURN, { force: true });
  }
  return false;
}

export const test = base.extend<{ viewsTurn: void }>({
  // Its own time limit, so waiting is not taken from the test's.
  viewsTurn: [async ({}, use) => {
    while (!take()) await new Promise((r) => setTimeout(r, 100));
    try { await use(); } finally { fs.rmSync(TURN, { force: true }); }
  }, { auto: true, timeout: 300_000 }],
});
