// Covers what SQLite used to guarantee and DynamoDB doesn't, plus the
// actions no other file covers. See specs/todo/aws-app-code/spec.md. Needs
// DynamoDB Local: `npm run db:up`, then `npm test`.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  allMarriages,
  allParentage,
  getParentageFor,
  getPeople,
  getPerson,
  getPhotos,
  getTreeRow,
  insertMarriage,
  insertParentage,
  insertPerson,
  insertPhoto,
  setRoot,
  TREE_ID,
} from './test-support/database.js'

const actions = await import('./actions.js')
const { batchWrite, personKey } = await import('./items.js')
const { getFamilyData, getTree, listTrees } = await import('./queries.js')

function form(fields) {
  const formData = new FormData()
  for (const [key, value] of Object.entries(fields)) {
    for (const item of [value].flat()) formData.append(key, item)
  }
  return formData
}

const image = (name = 'photo.png') => new File(['not really an image'], name, { type: 'image/png' })
const create = (name) => actions.createPerson(TREE_ID, null, form({ name }))
const link = (personId, fields) => actions.linkPerson(TREE_ID, personId, null, form(fields))
const upload = (personId, ...files) => actions.uploadPersonPhoto(TREE_ID, personId, null, form({ file: files }))
const uploadedFiles = () => fs.readdirSync(process.env.FAMTREE_UPLOADS_DIR)

// --- Missing trees and people -------------------------------------------

test('every action reports a missing tree, and creates nothing', async () => {
  const id = 'no-such-tree'
  const results = {
    updatePersonBio: await actions.updatePersonBio(id, 'a', null, form({ bio: 'x' })),
    updatePersonIdentity: await actions.updatePersonIdentity(id, 'a', null, form({ name: 'x' })),
    uploadPersonPhoto: await actions.uploadPersonPhoto(id, 'a', null, form({ file: image() })),
    deletePersonPhoto: await actions.deletePersonPhoto(id, 'photo'),
    setProfilePhoto: await actions.setProfilePhoto(id, 'a', 'photo'),
    createPerson: await actions.createPerson(id, null, form({ name: 'x' })),
    deletePerson: await actions.deletePerson(id, 'a'),
    linkPerson: await actions.linkPerson(id, 'a', null, form({ relationship: 'spouse-of', spouseId: 'b' })),
    unlinkPerson: await actions.unlinkPerson(id, 'a', null, form({ category: 'spouse', spouseId: 'b' })),
    renameTree: await actions.renameTree(id, null, form({ name: 'x' })),
    deleteTree: await actions.deleteTree(id),
  }
  // A new action must be added above.
  assert.deepEqual(Object.keys(results).sort(), Object.keys(actions).filter((name) => name !== 'createTree').sort())
  for (const [name, result] of Object.entries(results)) assert.equal(result.error, 'Tree not found.', name)
  assert.equal(await getTree(id), undefined)
  assert.deepEqual((await getFamilyData(id)).people, {})
  assert.deepEqual(uploadedFiles(), [])
})

test('editing a deleted person does not bring them back', async () => {
  const bio = await actions.updatePersonBio(TREE_ID, 'gone', null, form({ bio: 'x' }))
  const identity = await actions.updatePersonIdentity(TREE_ID, 'gone', null, form({ name: 'x' }))
  const photo = await actions.setProfilePhoto(TREE_ID, 'gone', null)

  for (const result of [bio, identity, photo]) assert.equal(result.error, 'Person not found.')
  assert.deepEqual(await getPeople(), [])
})

// --- Simultaneous edits -------------------------------------------------

test('two people giving a child parents at once: only one succeeds', async () => {
  for (const id of ['kid', 'a', 'b', 'c', 'd']) await insertPerson(id)

  const results = await Promise.all([
    link('kid', { relationship: 'child-of', parent1Id: 'a', parent2Id: 'b' }),
    link('kid', { relationship: 'child-of', parent1Id: 'c', parent2Id: 'd' }),
  ])

  assert.deepEqual(results.map((r) => r.error).sort(), ['kid already has two parents.', null].sort())
  assert.equal((await allParentage()).length, 1)
  assert.equal((await allMarriages()).length, 1)
})

test('linking to someone while they are deleted leaves no broken link', async () => {
  await insertPerson('a')
  await insertPerson('b')

  await Promise.all([link('a', { relationship: 'spouse-of', spouseId: 'b' }), actions.deletePerson(TREE_ID, 'b')])

  assert.equal(await getPerson('b'), undefined)
  assert.ok((await allMarriages()).every((m) => m.spouse1Id !== 'b' && m.spouse2Id !== 'b'))
})

test('people added at once are all kept, and one is the root', async () => {
  const results = await Promise.all(['One', 'Two', 'Three'].map(create))

  assert.deepEqual(results.map((r) => r.error), [null, null, null])
  const ids = (await getPeople()).map((p) => p.id)
  assert.equal(ids.length, 3)
  assert.ok(ids.includes((await getTreeRow()).rootPersonId))
})

test('nothing added while a tree is being deleted is left behind', async () => {
  await create('Existing')

  const [deleted] = await Promise.all([actions.deleteTree(TREE_ID), create('Late')])

  assert.equal(deleted.error, null)
  assert.equal(await getTreeRow(), undefined)
  assert.deepEqual(await getPeople(), [])
})

// --- Size limits --------------------------------------------------------

test('reads and deletes a tree larger than one page of results', async () => {
  const people = Array.from({ length: 130 }, (_, i) => `person-${i}`)
  await batchWrite(
    people.map((id) => ({
      PutRequest: { Item: { treeId: TREE_ID, sortKey: personKey(id), id, name: id, bio: 'x'.repeat(20_000) } },
    })),
  )

  assert.equal(Object.keys((await getFamilyData(TREE_ID)).peopleDetails).length, 130)

  assert.equal((await actions.deleteTree(TREE_ID)).error, null)
  assert.deepEqual(await getPeople(), [])
  assert.equal(await getTreeRow(), undefined)
})

test('a change too big to save at once is refused, leaving the tree as it was', async () => {
  await insertPerson('pictured')
  for (let i = 0; i < 99; i += 1) await insertPhoto({ personId: 'pictured' })

  assert.match((await actions.deletePerson(TREE_ID, 'pictured')).error, /too many records/)
  assert.equal((await getPhotos()).length, 99)

  await actions.deletePersonPhoto(TREE_ID, (await getPhotos())[0].id)
  assert.equal((await actions.deletePerson(TREE_ID, 'pictured')).error, null)
  assert.deepEqual(await getPhotos(), [])
})

test('a bio too long to store is refused', async () => {
  await insertPerson('a')
  const result = await actions.updatePersonBio(TREE_ID, 'a', null, form({ bio: 'é'.repeat(200_000) }))
  assert.equal(result.error, 'This text is too long to save.')
})

// --- Order --------------------------------------------------------------

test('siblings stay in the order they were added, even after moving', async () => {
  for (const id of ['mom', 'dad', 'z-eldest', 'm-middle', 'a-youngest']) await insertPerson(id)
  await insertMarriage('mom-dad', 'mom', 'dad')
  for (const id of ['z-eldest', 'm-middle', 'a-youngest']) await insertParentage('mom-dad', id)

  const result = await actions.unlinkPerson(
    TREE_ID,
    'mom',
    null,
    form({ category: 'spouse', spouseId: 'dad', keepParentId: 'mom' }),
  )

  assert.deepEqual(result.parentage.map((p) => p.childId), ['z-eldest', 'm-middle', 'a-youngest'])
  assert.ok(result.parentage.every((p) => p.marriageId === 'mom-unknown'))
})

// --- Details and photos -------------------------------------------------

test('saves a bio and identity without touching other details', async () => {
  await insertPerson('a')
  await actions.updatePersonBio(TREE_ID, 'a', null, form({ bio: '**Hello**' }))
  await actions.updatePersonIdentity(TREE_ID, 'a', null, form({ name: 'New', born: '1930-06', died: '' }))

  const { name, born, died, bio } = (await getFamilyData(TREE_ID)).peopleDetails.a
  assert.deepEqual({ name, born, died, bio }, { name: 'New', born: '1930-06', died: undefined, bio: '**Hello**' })
})

test('uploads, chooses and deletes a profile photo', async (t) => {
  t.mock.method(console, 'error', () => {}) // no thumbnail for a fake image
  await insertPerson('a')
  await insertPerson('b')

  const { error, photos } = await upload('a', image('1.png'), image('2.png'))
  assert.equal(error, null)
  const [{ id, url }] = photos
  assert.equal(url, `/photos/${TREE_ID}/${id}`)
  assert.deepEqual((await getPhotos()).map((p) => p.id), photos.map((p) => p.id), 'in upload order')

  assert.match((await actions.setProfilePhoto(TREE_ID, 'b', id)).error, /already uploaded for this person/)
  assert.deepEqual(await actions.setProfilePhoto(TREE_ID, 'a', id), { error: null, profilePhotoUrl: url })
  assert.equal((await getFamilyData(TREE_ID)).people.a.profilePhotoUrl, url)

  await actions.deletePersonPhoto(TREE_ID, id)
  assert.equal((await getPerson('a')).profilePhotoId, null)
  assert.equal((await getPhotos()).length, 1)
  assert.equal(uploadedFiles().length, 1)
})

test('a photo for a missing person leaves no file behind', async (t) => {
  t.mock.method(console, 'error', () => {})
  const before = uploadedFiles()
  assert.deepEqual(await upload('nobody', image()), { error: 'Person not found.', photos: [] })
  assert.deepEqual(uploadedFiles(), before)
})

// --- Trees --------------------------------------------------------------

test('lists trees newest first, and renames one', async () => {
  const { tree } = await actions.createTree(null, form({ name: 'Newest' }))
  assert.equal((await listTrees())[0].id, tree.id)
  assert.ok((await listTrees())[0].createdAt instanceof Date)

  await setRoot('someone')
  assert.equal((await actions.renameTree(TREE_ID, null, form({ name: 'Renamed' }))).error, null)
  assert.equal((await getTreeRow()).name, 'Renamed')
  assert.equal((await getTreeRow()).rootPersonId, 'someone')
})

test('deleting someone moves nobody else', async () => {
  for (const id of ['mom', 'dad', 'kid']) await insertPerson(id)
  await insertMarriage('mom-dad', 'mom', 'dad')
  await insertParentage('mom-dad', 'kid')

  await actions.deletePerson(TREE_ID, 'dad')

  assert.deepEqual(await getParentageFor('kid'), { marriageId: 'mom-dad', childId: 'kid' })
})
