import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { selectionCounts } from './assetManage.js'

describe('asset selection actions', () => {
  it('counts mixed selections by their current state', () => {
    assert.deepEqual(selectionCounts([{ managed: true }, { managed: false }, { managed: true }]),
      { manage: 1, unmanage: 2, unknown: 0 })
  })
  it('never treats an unreadable state as unmanaged', () => {
    assert.deepEqual(selectionCounts([{ managed: null }, {}, { managed: false }]),
      { manage: 1, unmanage: 0, unknown: 2 })
  })
  it('has no actions when selection is cleared', () => {
    assert.deepEqual(selectionCounts([]), { manage: 0, unmanage: 0, unknown: 0 })
  })
})
