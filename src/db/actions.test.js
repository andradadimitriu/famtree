// Covers deletePerson's unlink-not-cascade semantics (see
// specs/add-remove-people/spec.md). Needs DynamoDB Local: `npm run db:up`,
// then `npm test`.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  allMarriages,
  allParentage,
  getMarriage,
  getParentageFor,
  getPerson,
  getPhotos,
  insertMarriage,
  insertParentage,
  insertPerson,
  insertPhoto,
  setProfilePhotoId,
  setRoot,
  TREE_ID,
} from './test-support/database.js'

const { deletePerson } = await import('./actions.js')
const { changeTree } = await import('./changeTree.js')

test('blocks deleting the root person', async () => {
  await insertPerson('root')
  await setRoot('root')

  const result = await deletePerson(TREE_ID, 'root')
  assert.deepEqual(result, { error: 'Cannot delete the root person.' })
})

test('errors on an unknown person', async () => {
  const result = await deletePerson(TREE_ID, 'nobody')
  assert.equal(result.error, 'Person not found.')
})

test('deletes a standalone person with no relationships', async () => {
  await insertPerson('lone')

  const result = await deletePerson(TREE_ID, 'lone')

  assert.equal(result.error, null)
  assert.equal(await getPerson('lone'), undefined)
  assert.ok(!('lone' in result.people))
})

test('deleting the sole recorded spouse unlinks (not deletes) their children and drops the marriage', async () => {
  await insertPerson('solo-parent')
  await insertPerson('kid')
  await insertMarriage('solo-marriage', 'solo-parent')
  await insertParentage('solo-marriage', 'kid')
  await insertPhoto({ personId: 'solo-parent' })
  await insertPhoto({ marriageId: 'solo-marriage' })

  const result = await deletePerson(TREE_ID, 'solo-parent')

  assert.equal(result.error, null)
  assert.equal(await getPerson('solo-parent'), undefined)
  assert.ok(await getPerson('kid'), 'the child should still exist')
  assert.equal(await getMarriage('solo-marriage'), undefined)
  assert.equal(
    await getParentageFor('kid'),
    undefined,
    'the child loses its link to this parent, but is not deleted',
  )
  assert.equal(
    (await getPhotos()).length,
    0,
    'own and marriage photos are cleaned up',
  )
})

test('deleting one spouse of a two-spouse marriage promotes the other into spouse1Id', async () => {
  await insertPerson('spouse-a')
  await insertPerson('spouse-b')
  await insertPerson('kid')
  await insertMarriage('ab', 'spouse-a', 'spouse-b')
  await insertParentage('ab', 'kid')

  const result = await deletePerson(TREE_ID, 'spouse-a')

  assert.equal(result.error, null)
  assert.ok(await getPerson('spouse-b'), 'the remaining spouse is not deleted')
  assert.deepEqual(await getMarriage('ab'), { id: 'ab', spouse1Id: 'spouse-b', spouse2Id: null })
  assert.ok(
    (await allParentage()).some((p) => p.marriageId === 'ab'),
    'the child stays linked to the surviving parent',
  )
})

test('deleting spouse2 of a two-spouse marriage just clears that slot', async () => {
  await insertPerson('spouse-a')
  await insertPerson('spouse-b')
  await insertMarriage('ab', 'spouse-a', 'spouse-b')

  const result = await deletePerson(TREE_ID, 'spouse-b')

  assert.equal(result.error, null)
  assert.deepEqual(await getMarriage('ab'), { id: 'ab', spouse1Id: 'spouse-a', spouse2Id: null })
})

test('deleting a person unlinks them from their own recorded parents', async () => {
  await insertPerson('parent')
  await insertPerson('child')
  await insertMarriage('p', 'parent')
  await insertParentage('p', 'child')

  const result = await deletePerson(TREE_ID, 'child')

  assert.equal(result.error, null)
  assert.ok(await getPerson('parent'), 'the parent is untouched')
  assert.ok(await getMarriage('p'), 'the parent marriage survives with no children')
  assert.equal(
    await getParentageFor('child'),
    undefined,
  )
})

test('returned tree data reflects the post-delete state', async () => {
  await insertPerson('spouse-a')
  await insertPerson('spouse-b')
  await insertMarriage('ab', 'spouse-a', 'spouse-b')

  const result = await deletePerson(TREE_ID, 'spouse-b')

  assert.ok('spouse-a' in result.people)
  assert.ok(!('spouse-b' in result.people))
  assert.deepEqual(
    result.marriages.find((m) => m.id === 'ab'),
    { id: 'ab', spouses: ['spouse-a'] },
  )
})

test('deletes a person who has a profile photo', async () => {
  await insertPerson('pictured')
  await setProfilePhotoId('pictured', await insertPhoto({ personId: 'pictured' }))

  const result = await deletePerson(TREE_ID, 'pictured')

  assert.equal(result.error, null)
  assert.equal(await getPerson('pictured'), undefined)
})

test('a change that fails partway leaves the tree as it was', async () => {
  await insertPerson('kept')

  await assert.rejects(
    changeTree(TREE_ID, () => ({
      changes: [
        { type: 'deletePerson', id: 'kept' },
        { type: 'createMarriage', id: 'new', spouse1Id: 'kept', spouse2Id: null },
        { type: 'setSpouses', id: 'missing', spouse1Id: 'kept', spouse2Id: null },
      ],
    })),
  )

  assert.ok(await getPerson('kept'))
  assert.deepEqual(await allMarriages(), [])
})
