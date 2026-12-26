import assert from 'node:assert/strict'
import test from 'node:test'
import { recordsTitle } from './automateJobs.js'

// UX round 3, item 11: looking at a zone's records is not an edit. The page
// says Records in the zone until a record's Edit is pressed.
test("the records page is titled for the zone until a record's edit starts", () => {
  assert.equal(recordsTitle({ zone: 'acme.corp' }), 'Records in acme.corp')
  assert.equal(recordsTitle({ zone: 'acme.corp.' }), 'Records in acme.corp')
  assert.equal(recordsTitle({ zone: 'acme.corp', editing: true }), 'Edit DNS record')
  // Opened by its name from the list of jobs, it keeps that name.
  assert.equal(recordsTitle({}), 'Edit DNS record')
})
