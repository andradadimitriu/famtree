// Covers linkPerson's child-of/parent-of/spouse-of branches, especially the
// "never duplicate a marriage" rule (reuse an existing/matching marriage
// instead of creating or gap-filling a new one) — see
// specs/link-relationships/spec.md. Needs DynamoDB Local: `npm run db:up`,
// then `npm test`.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  allMarriages,
  getMarriage,
  getParentageFor,
  insertMarriage,
  insertParentage,
  insertPerson,
  TREE_ID,
} from './test-support/database.js'

const { linkPerson } = await import('./actions.js')

function link(personId, fields) {
  const formData = new FormData()
  Object.entries(fields).forEach(([key, value]) => formData.set(key, value))
  return linkPerson(TREE_ID, personId, null, formData)
}

// --- Child of -------------------------------------------------------------

test('child-of, no existing parents, both parents given: creates a new marriage', async () => {
  await insertPerson('kid')
  await insertPerson('mom')
  await insertPerson('dad')

  const result = await link('kid', { relationship: 'child-of', parent1Id: 'mom', parent2Id: 'dad' })

  assert.equal(result.error, null)
  const row = await getParentageFor('kid')
  assert.ok(row)
  const marriage = await getMarriage(row.marriageId)
  assert.deepEqual([marriage.spouse1Id, marriage.spouse2Id].sort(), ['dad', 'mom'])
})

test('child-of, no existing parents, both given: reuses an existing marriage between them', async () => {
  await insertPerson('kid')
  await insertPerson('mom')
  await insertPerson('dad')
  await insertPerson('sibling')
  await insertMarriage('mom-dad', 'mom', 'dad')
  await insertParentage('mom-dad', 'sibling')

  const result = await link('kid', { relationship: 'child-of', parent1Id: 'mom', parent2Id: 'dad' })

  assert.equal(result.error, null)
  assert.deepEqual(await getParentageFor('kid'), { marriageId: 'mom-dad', childId: 'kid' })
  assert.equal((await allMarriages()).length, 1, 'no duplicate marriage was created')
})

test('child-of, no existing parents, parent 2 left unknown: creates an incomplete marriage', async () => {
  await insertPerson('kid')
  await insertPerson('mom')

  const result = await link('kid', { relationship: 'child-of', parent1Id: 'mom' })

  assert.equal(result.error, null)
  const row = await getParentageFor('kid')
  const marriage = await getMarriage(row.marriageId)
  assert.deepEqual(marriage, { id: marriage.id, spouse1Id: 'mom', spouse2Id: null })
})

test('child-of, parent 2 left unknown: reuses an existing incomplete marriage of parent 1', async () => {
  await insertPerson('kid')
  await insertPerson('mom')
  await insertPerson('sibling')
  await insertMarriage('mom-unknown', 'mom')
  await insertParentage('mom-unknown', 'sibling')

  const result = await link('kid', { relationship: 'child-of', parent1Id: 'mom' })

  assert.equal(result.error, null)
  assert.equal((await getParentageFor('kid')).marriageId, 'mom-unknown')
  assert.equal((await allMarriages()).length, 1, 'no duplicate incomplete marriage was created')
})

test('child-of, one known parent, no other children on that marriage: fills the gap', async () => {
  await insertPerson('kid')
  await insertPerson('mom')
  await insertPerson('dad')
  await insertMarriage('mom-unknown', 'mom')
  await insertParentage('mom-unknown', 'kid')

  const result = await link('kid', { relationship: 'child-of', otherParentId: 'dad' })

  assert.equal(result.error, null)
  assert.deepEqual(await getMarriage('mom-unknown'), { id: 'mom-unknown', spouse1Id: 'mom', spouse2Id: 'dad' })
  assert.equal((await getParentageFor('kid')).marriageId, 'mom-unknown')
})

test('child-of, one known parent, marriage already has another child: creates a new marriage instead of filling the gap', async () => {
  await insertPerson('kid')
  await insertPerson('sibling')
  await insertPerson('mom')
  await insertPerson('dad')
  await insertMarriage('mom-unknown', 'mom')
  await insertParentage('mom-unknown', 'sibling')
  await insertParentage('mom-unknown', 'kid')

  const result = await link('kid', { relationship: 'child-of', otherParentId: 'dad' })

  assert.equal(result.error, null)
  assert.deepEqual(await getMarriage('mom-unknown'), { id: 'mom-unknown', spouse1Id: 'mom', spouse2Id: null })
  assert.equal((await getParentageFor('sibling')).marriageId, 'mom-unknown', 'sibling keeps its original parent')
  const kidMarriageId = (await getParentageFor('kid')).marriageId
  assert.notEqual(kidMarriageId, 'mom-unknown')
  assert.deepEqual([(await getMarriage(kidMarriageId)).spouse1Id, (await getMarriage(kidMarriageId)).spouse2Id].sort(), [
    'dad',
    'mom',
  ])
})

test('child-of, one known parent, chosen other parent already married to the known parent: reassigns to that existing marriage', async () => {
  await insertPerson('kid')
  await insertPerson('mom')
  await insertPerson('dad')
  await insertMarriage('mom-unknown', 'mom')
  await insertParentage('mom-unknown', 'kid')
  await insertMarriage('mom-dad', 'mom', 'dad')

  const result = await link('kid', { relationship: 'child-of', otherParentId: 'dad' })

  assert.equal(result.error, null)
  assert.equal((await getParentageFor('kid')).marriageId, 'mom-dad')
  assert.deepEqual(await getMarriage('mom-unknown'), { id: 'mom-unknown', spouse1Id: 'mom', spouse2Id: null })
  assert.equal((await allMarriages()).length, 2, 'no new marriage was created')
})

test('child-of is rejected once two parents are already recorded', async () => {
  await insertPerson('kid')
  await insertPerson('mom')
  await insertPerson('dad')
  await insertPerson('other')
  await insertMarriage('mom-dad', 'mom', 'dad')
  await insertParentage('mom-dad', 'kid')

  const result = await link('kid', { relationship: 'child-of', otherParentId: 'other' })

  assert.equal(result.error, 'kid already has two parents.')
})

// --- Parent of --------------------------------------------------------------

test('parent-of, child has no parents: creates an incomplete marriage for the new parent', async () => {
  await insertPerson('parent')
  await insertPerson('kid')

  const result = await link('parent', { relationship: 'parent-of', childId: 'kid' })

  assert.equal(result.error, null)
  const marriage = await getMarriage((await getParentageFor('kid')).marriageId)
  assert.deepEqual(marriage, { id: marriage.id, spouse1Id: 'parent', spouse2Id: null })
})

test('parent-of, child has no parents: reuses the parent\'s existing incomplete marriage', async () => {
  await insertPerson('parent')
  await insertPerson('kid')
  await insertPerson('otherKid')
  await insertMarriage('parent-unknown', 'parent')
  await insertParentage('parent-unknown', 'otherKid')

  const result = await link('parent', { relationship: 'parent-of', childId: 'kid' })

  assert.equal(result.error, null)
  assert.equal((await getParentageFor('kid')).marriageId, 'parent-unknown')
  assert.equal((await allMarriages()).length, 1)
})

test('parent-of, child has one known parent, no other children: fills the gap', async () => {
  await insertPerson('newParent')
  await insertPerson('kid')
  await insertPerson('knownParent')
  await insertMarriage('known-unknown', 'knownParent')
  await insertParentage('known-unknown', 'kid')

  const result = await link('newParent', { relationship: 'parent-of', childId: 'kid' })

  assert.equal(result.error, null)
  assert.deepEqual(await getMarriage('known-unknown'), {
    id: 'known-unknown',
    spouse1Id: 'knownParent',
    spouse2Id: 'newParent',
  })
})

test('parent-of, child has one known parent with another child already attached: creates a new marriage', async () => {
  await insertPerson('newParent')
  await insertPerson('kid')
  await insertPerson('sibling')
  await insertPerson('knownParent')
  await insertMarriage('known-unknown', 'knownParent')
  await insertParentage('known-unknown', 'sibling')
  await insertParentage('known-unknown', 'kid')

  const result = await link('newParent', { relationship: 'parent-of', childId: 'kid' })

  assert.equal(result.error, null)
  assert.deepEqual(await getMarriage('known-unknown'), {
    id: 'known-unknown',
    spouse1Id: 'knownParent',
    spouse2Id: null,
  })
  assert.notEqual((await getParentageFor('kid')).marriageId, 'known-unknown')
})

test('parent-of is rejected for a child who already has two parents', async () => {
  await insertPerson('newParent')
  await insertPerson('kid')
  await insertPerson('mom')
  await insertPerson('dad')
  await insertMarriage('mom-dad', 'mom', 'dad')
  await insertParentage('mom-dad', 'kid')

  const result = await link('newParent', { relationship: 'parent-of', childId: 'kid' })

  assert.equal(result.error, 'That person already has two parents.')
})

// --- Spouse of ----------------------------------------------------------

test('spouse-of, no existing marriage: creates a new one', async () => {
  await insertPerson('a')
  await insertPerson('b')

  const result = await link('a', { relationship: 'spouse-of', spouseId: 'b' })

  assert.equal(result.error, null)
  const marriage = (await allMarriages()).find((m) => m.spouse1Id === 'a' || m.spouse2Id === 'a')
  assert.deepEqual([marriage.spouse1Id, marriage.spouse2Id].sort(), ['a', 'b'])
})

test('spouse-of, existing incomplete marriage with no children: fills the gap', async () => {
  await insertPerson('a')
  await insertPerson('b')
  await insertMarriage('a-unknown', 'a')

  const result = await link('a', { relationship: 'spouse-of', spouseId: 'b' })

  assert.equal(result.error, null)
  assert.deepEqual(await getMarriage('a-unknown'), { id: 'a-unknown', spouse1Id: 'a', spouse2Id: 'b' })
  assert.equal((await allMarriages()).length, 1)
})

test('spouse-of, existing incomplete marriage already has children: creates a separate new marriage', async () => {
  await insertPerson('a')
  await insertPerson('b')
  await insertPerson('kid')
  await insertMarriage('a-unknown', 'a')
  await insertParentage('a-unknown', 'kid')

  const result = await link('a', { relationship: 'spouse-of', spouseId: 'b' })

  assert.equal(result.error, null)
  assert.deepEqual(await getMarriage('a-unknown'), { id: 'a-unknown', spouse1Id: 'a', spouse2Id: null })
  assert.equal((await allMarriages()).length, 2)
})

test('spouse-of is rejected when already married to that person', async () => {
  await insertPerson('a')
  await insertPerson('b')
  await insertMarriage('a-b', 'a', 'b')

  const result = await link('a', { relationship: 'spouse-of', spouseId: 'b' })

  assert.equal(result.error, 'a is already married to that person.')
})

test('spouse-of is rejected when linking to a nonexistent person', async () => {
  await insertPerson('a')

  const result = await link('a', { relationship: 'spouse-of', spouseId: 'nobody' })

  assert.equal(result.error, 'Choose a valid spouse.')
})

test('errors on an unknown person', async () => {
  const result = await link('nobody', { relationship: 'spouse-of', spouseId: 'alsoNobody' })
  assert.equal(result.error, 'Person not found.')
})

test('returned tree data reflects the post-link state', async () => {
  await insertPerson('a')
  await insertPerson('b')

  const result = await link('a', { relationship: 'spouse-of', spouseId: 'b' })

  assert.ok('a' in result.people)
  assert.ok('b' in result.people)
  const marriage = result.marriages.find((m) => m.spouses.includes('a') && m.spouses.includes('b'))
  assert.ok(marriage)
})
