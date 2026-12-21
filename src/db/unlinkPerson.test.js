// Covers unlinkPerson's parents/children/spouse branches, especially the
// shared "detach child from parent, keep the other one if present"
// primitive and its reuse of the "never duplicate a marriage" rule — see
// specs/unlink-from/spec.md. Needs DynamoDB Local: `npm run db:up`, then
// `npm test`.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  allMarriages,
  getMarriage,
  getParentageFor,
  getPhotos,
  insertMarriage,
  insertParentage,
  insertPerson,
  insertPhoto,
  TREE_ID,
} from './test-support/database.js'

const { unlinkPerson } = await import('./actions.js')

function unlink(personId, fields) {
  const formData = new FormData()
  Object.entries(fields).forEach(([key, value]) => {
    if (Array.isArray(value)) {
      value.forEach((v) => formData.append(key, v))
    } else {
      formData.set(key, value)
    }
  })
  return unlinkPerson(TREE_ID, personId, null, formData)
}

// --- Parents --------------------------------------------------------------

test('parents, child has one known parent: removes the parentage row entirely', async () => {
  await insertPerson('kid')
  await insertPerson('mom')
  await insertMarriage('mom-unknown', 'mom')
  await insertParentage('mom-unknown', 'kid')

  const result = await unlink('kid', { category: 'parents', removeParentId: 'mom' })

  assert.equal(result.error, null)
  assert.equal(await getParentageFor('kid'), undefined)
  assert.ok(await getMarriage('mom-unknown'), 'the marriage itself is left alone')
})

test('parents, child has two parents, both removed: removes the parentage row entirely', async () => {
  await insertPerson('kid')
  await insertPerson('mom')
  await insertPerson('dad')
  await insertMarriage('mom-dad', 'mom', 'dad')
  await insertParentage('mom-dad', 'kid')

  const result = await unlink('kid', { category: 'parents', removeParentId: ['mom', 'dad'] })

  assert.equal(result.error, null)
  assert.equal(await getParentageFor('kid'), undefined)
})

test('parents, child has two parents, one removed: keeps the other via a reused/new incomplete marriage', async () => {
  await insertPerson('kid')
  await insertPerson('mom')
  await insertPerson('dad')
  await insertMarriage('mom-dad', 'mom', 'dad')
  await insertParentage('mom-dad', 'kid')

  const result = await unlink('kid', { category: 'parents', removeParentId: 'dad' })

  assert.equal(result.error, null)
  assert.ok(await getMarriage('mom-dad'), 'the original marriage is untouched')
  const newMarriageId = (await getParentageFor('kid')).marriageId
  assert.notEqual(newMarriageId, 'mom-dad')
  assert.deepEqual(await getMarriage(newMarriageId), { id: newMarriageId, spouse1Id: 'mom', spouse2Id: null })
})

test('parents, removing one parent reuses an existing incomplete marriage of the kept parent', async () => {
  await insertPerson('kid')
  await insertPerson('otherKid')
  await insertPerson('mom')
  await insertPerson('dad')
  await insertMarriage('mom-dad', 'mom', 'dad')
  await insertParentage('mom-dad', 'kid')
  await insertMarriage('mom-unknown', 'mom')
  await insertParentage('mom-unknown', 'otherKid')

  const result = await unlink('kid', { category: 'parents', removeParentId: 'dad' })

  assert.equal(result.error, null)
  assert.equal((await getParentageFor('kid')).marriageId, 'mom-unknown')
  assert.equal((await allMarriages()).length, 2, 'no duplicate incomplete marriage was created')
})

test('parents, unlinking a parent not actually on record is rejected', async () => {
  await insertPerson('kid')
  await insertPerson('mom')
  await insertPerson('stranger')
  await insertMarriage('mom-unknown', 'mom')
  await insertParentage('mom-unknown', 'kid')

  const result = await unlink('kid', { category: 'parents', removeParentId: 'stranger' })

  assert.ok(result.error)
  assert.ok(await getParentageFor('kid'), 'nothing was changed')
})

test('parents, person with no recorded parents is rejected', async () => {
  await insertPerson('kid')

  const result = await unlink('kid', { category: 'parents', removeParentId: 'kid' })

  assert.equal(result.error, 'kid has no recorded parents.')
})

// --- Children -------------------------------------------------------------

test('children, child has only this parent: removes the parentage row entirely', async () => {
  await insertPerson('parent')
  await insertPerson('kid')
  await insertMarriage('parent-unknown', 'parent')
  await insertParentage('parent-unknown', 'kid')

  const result = await unlink('parent', { category: 'children', childId: 'kid' })

  assert.equal(result.error, null)
  assert.equal(await getParentageFor('kid'), undefined)
})

test('children, child has two parents: keeps the other parent via a reused/new incomplete marriage', async () => {
  await insertPerson('mom')
  await insertPerson('dad')
  await insertPerson('kid')
  await insertMarriage('mom-dad', 'mom', 'dad')
  await insertParentage('mom-dad', 'kid')

  const result = await unlink('dad', { category: 'children', childId: 'kid' })

  assert.equal(result.error, null)
  assert.ok(await getMarriage('mom-dad'), 'the original marriage is untouched')
  const newMarriageId = (await getParentageFor('kid')).marriageId
  assert.notEqual(newMarriageId, 'mom-dad')
  assert.deepEqual(await getMarriage(newMarriageId), { id: newMarriageId, spouse1Id: 'mom', spouse2Id: null })
})

test('children, a child not actually linked to this parent is rejected', async () => {
  await insertPerson('parent')
  await insertPerson('unrelatedKid')

  const result = await unlink('parent', { category: 'children', childId: 'unrelatedKid' })

  assert.equal(result.error, 'Choose a valid child.')
})

// --- Spouse -----------------------------------------------------------

test('spouse, no children on the marriage: deletes the marriage outright', async () => {
  await insertPerson('a')
  await insertPerson('b')
  await insertMarriage('a-b', 'a', 'b')

  const result = await unlink('a', { category: 'spouse', spouseId: 'b' })

  assert.equal(result.error, null)
  assert.equal(await getMarriage('a-b'), undefined)
})

test('spouse, marriage has children, the unlinking person keeps them', async () => {
  await insertPerson('a')
  await insertPerson('b')
  await insertPerson('kid1')
  await insertPerson('kid2')
  await insertMarriage('a-b', 'a', 'b')
  await insertParentage('a-b', 'kid1')
  await insertParentage('a-b', 'kid2')

  const result = await unlink('a', { category: 'spouse', spouseId: 'b', keepParentId: 'a' })

  assert.equal(result.error, null)
  assert.equal(await getMarriage('a-b'), undefined)
  const kid1MarriageId = (await getParentageFor('kid1')).marriageId
  const kid2MarriageId = (await getParentageFor('kid2')).marriageId
  assert.equal(kid1MarriageId, kid2MarriageId, 'both children end up on the same new marriage')
  assert.deepEqual(await getMarriage(kid1MarriageId), { id: kid1MarriageId, spouse1Id: 'a', spouse2Id: null })
})

test('spouse, marriage has children, the other spouse keeps them', async () => {
  await insertPerson('a')
  await insertPerson('b')
  await insertPerson('kid')
  await insertMarriage('a-b', 'a', 'b')
  await insertParentage('a-b', 'kid')

  const result = await unlink('a', { category: 'spouse', spouseId: 'b', keepParentId: 'b' })

  assert.equal(result.error, null)
  const newMarriageId = (await getParentageFor('kid')).marriageId
  assert.deepEqual(await getMarriage(newMarriageId), { id: newMarriageId, spouse1Id: 'b', spouse2Id: null })
})

test('spouse, marriage has children but no keepParentId given: rejected', async () => {
  await insertPerson('a')
  await insertPerson('b')
  await insertPerson('kid')
  await insertMarriage('a-b', 'a', 'b')
  await insertParentage('a-b', 'kid')

  const result = await unlink('a', { category: 'spouse', spouseId: 'b' })

  assert.ok(result.error)
  assert.ok(await getMarriage('a-b'), 'nothing was changed')
})

test('spouse, an incomplete marriage (Unknown placeholder) is not a valid unlink target', async () => {
  await insertPerson('a')
  await insertMarriage('a-unknown', 'a')

  const result = await unlink('a', { category: 'spouse', spouseId: '' })

  assert.equal(result.error, 'Choose a valid spouse.')
  assert.ok(await getMarriage('a-unknown'), 'nothing was changed')
})

test('spouse unlink cleans up marriage-linked photos', async () => {
  await insertPerson('a')
  await insertPerson('b')
  await insertMarriage('a-b', 'a', 'b')
  await insertPhoto({ marriageId: 'a-b' })

  const result = await unlink('a', { category: 'spouse', spouseId: 'b' })

  assert.equal(result.error, null)
  assert.equal((await getPhotos()).length, 0)
})

// --- General ------------------------------------------------------------

test('errors on an unknown person', async () => {
  const result = await unlink('nobody', { category: 'spouse', spouseId: 'alsoNobody' })
  assert.equal(result.error, 'Person not found.')
})

test('rejects an unrecognized category', async () => {
  await insertPerson('a')
  const result = await unlink('a', { category: 'bogus' })
  assert.equal(result.error, 'Choose what to unlink.')
})

test('returned tree data reflects the post-unlink state', async () => {
  await insertPerson('a')
  await insertPerson('b')
  await insertMarriage('a-b', 'a', 'b')

  const result = await unlink('a', { category: 'spouse', spouseId: 'b' })

  assert.ok(!result.marriages.some((m) => m.id === 'a-b'))
})
