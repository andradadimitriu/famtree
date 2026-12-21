// Checks the exact changes decided for the cases where reuse, ordering or
// an unneeded write matters. The end results are covered through the
// database by linkPerson/unlinkPerson/actions.test.js in src/db.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planDeletePerson, planLink, planUnlink } from './treeChanges.js'

function makeTree({ people, marriages = {}, parentage = {} }) {
  return {
    people: Object.fromEntries(people.map((id) => [id, { name: id }])),
    marriages: Object.entries(marriages).map(([id, spouses]) => ({ id, spouses })),
    parentage: Object.entries(parentage).map(([childId, marriageId]) => ({ childId, marriageId })),
  }
}

test('planning leaves the tree it was given untouched', () => {
  const tree = makeTree({ people: ['a', 'b', 'kid'], marriages: { ab: ['a', 'b'] }, parentage: { kid: 'ab' } })
  const before = structuredClone(tree)
  planLink(tree, 'a', { relationship: 'child-of', parent1Id: 'b', parent2Id: '' })
  planUnlink(tree, [], 'a', { category: 'spouse', spouseId: 'b', keepParentId: 'a' })
  planDeletePerson(tree, [], null, 'a')
  assert.deepEqual(tree, before)
})

test('moving a child names the marriage it leaves', () => {
  const tree = makeTree({
    people: ['a', 'b', 'kid', 'sibling'],
    marriages: { 'a-unknown': ['a'] },
    parentage: { kid: 'a-unknown', sibling: 'a-unknown' },
  })
  assert.deepEqual(planLink(tree, 'kid', { relationship: 'child-of', otherParentId: 'b' }).changes, [
    { type: 'createMarriage', id: 'a-b', spouse1Id: 'a', spouse2Id: 'b' },
    { type: 'setParents', childId: 'kid', marriageId: 'a-b', previousMarriageId: 'a-unknown' },
  ])
})

test('a new marriage never reuses an id already taken', () => {
  const tree = makeTree({ people: ['a', 'b', 'c'], marriages: { 'a-b': ['a', 'c'] } })
  const { changes } = planLink(tree, 'a', { relationship: 'spouse-of', spouseId: 'b' })
  assert.equal(changes[0].id, 'a-b-2')
})

test('unlinking a spouse moves every child to one shared marriage', () => {
  const tree = makeTree({
    people: ['a', 'b', 'kid1', 'kid2'],
    marriages: { ab: ['a', 'b'] },
    parentage: { kid1: 'ab', kid2: 'ab' },
  })
  const photos = [{ id: 1, marriageId: 'ab', filePath: 'wedding.jpg' }]
  assert.deepEqual(planUnlink(tree, photos, 'a', { category: 'spouse', spouseId: 'b', keepParentId: 'b' }).changes, [
    { type: 'createMarriage', id: 'b-unknown', spouse1Id: 'b', spouse2Id: null },
    { type: 'setParents', childId: 'kid1', marriageId: 'b-unknown', previousMarriageId: 'ab' },
    { type: 'setParents', childId: 'kid2', marriageId: 'b-unknown', previousMarriageId: 'ab' },
    { type: 'deletePhoto', id: 1, filePath: 'wedding.jpg' },
    { type: 'deleteMarriage', id: 'ab' },
  ])
})

test('deleting a person removes only their own photos and links', () => {
  const tree = makeTree({
    people: ['root', 'a', 'b', 'kid'],
    marriages: { ab: ['a', 'b'], 'root-unknown': ['root'] },
    parentage: { a: 'root-unknown', kid: 'ab' },
  })
  const photos = [
    { id: 1, personId: 'a', filePath: 'a.jpg' },
    { id: 2, personId: 'b', filePath: 'b.jpg' },
    { id: 3, marriageId: 'ab', filePath: 'ab.jpg' },
  ]
  assert.deepEqual(planDeletePerson(tree, photos, 'root', 'a').changes, [
    { type: 'deletePhoto', id: 1, filePath: 'a.jpg' },
    { type: 'removeParents', childId: 'a', marriageId: 'root-unknown' },
    { type: 'setSpouses', id: 'ab', spouse1Id: 'b', spouse2Id: null },
    { type: 'deletePerson', id: 'a' },
  ])
})
