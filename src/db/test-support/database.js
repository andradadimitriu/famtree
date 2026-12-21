// Gives a database test file its own empty tables in DynamoDB Local, deleted
// afterwards, and a new tree for every test. Never touches AWS or the
// development tables. Import this before actions.js.

import { after, before, beforeEach } from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { register } from 'node:module'

const run = crypto.randomUUID()
const uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'famtree-test-'))
Object.assign(process.env, {
  FAMTREE_ENV: 'test',
  FAMTREE_AWS_REGION: 'eu-north-1',
  FAMTREE_TREE_DATA_TABLE: `famtree-test-tree-data-${run}`,
  FAMTREE_TREES_TABLE: `famtree-test-trees-${run}`,
  FAMTREE_DYNAMODB_ENDPOINT: 'http://localhost:8000',
  FAMTREE_UPLOADS_DIR: uploadsDir,
})

// See stub-next-cache.loader.js — must be registered before anything
// imports actions.js, which imports `next/cache`.
register('./stub-next-cache.loader.js', import.meta.url)

const { createLocalTables, deleteLocalTables } = await import('../localTables.js')
const { batchWrite, loadRows, marriageKey, parentageKey, personKey, photoKey } = await import('../items.js')
const { insertTree, updatePerson, updateTree } = await import('../changeTree.js')
const { getTree } = await import('../queries.js')

// The current test's tree.
export let TREE_ID

before(async () => {
  try {
    await createLocalTables()
  } catch (err) {
    if (err.code === 'ECONNREFUSED') throw new Error('DynamoDB Local is not running. Start it with `npm run db:up`.')
    throw err
  }
})

after(async () => {
  fs.rmSync(uploadsDir, { recursive: true, force: true })
  await deleteLocalTables()
})

beforeEach(async () => {
  TREE_ID = (await insertTree('Test tree')).id
})

let added = 0

function insert(sortKey, fields) {
  return batchWrite([{ PutRequest: { Item: { treeId: TREE_ID, sortKey, ...fields } } }])
}

export function insertPerson(id, name = id) {
  return insert(personKey(id), { id, name, born: null, died: null, bio: null, profilePhotoId: null })
}

export function insertMarriage(id, spouse1Id, spouse2Id = null) {
  return insert(marriageKey(id), { id, spouse1Id, spouse2Id })
}

export function insertParentage(marriageId, childId) {
  added += 1
  return insert(parentageKey(marriageId, childId), { marriageId, childId, addedAt: new Date(added).toISOString() })
}

export async function insertPhoto({ id = crypto.randomUUID(), personId = null, marriageId = null }) {
  await insert(photoKey(id), { id, personId, marriageId, filePath: 'does-not-exist.jpg', caption: null })
  return id
}

export function setRoot(id) {
  return updateTree(TREE_ID, { rootPersonId: id })
}

export function setProfilePhotoId(personId, photoId) {
  return updatePerson(TREE_ID, personId, { profilePhotoId: photoId })
}

export function getTreeRow() {
  return getTree(TREE_ID)
}

export async function getPeople() {
  return (await loadRows(TREE_ID)).people
}

export async function getPerson(id) {
  return (await getPeople()).find((p) => p.id === id)
}

export async function allMarriages() {
  return (await loadRows(TREE_ID)).marriages.map(({ id, spouse1Id, spouse2Id }) => ({ id, spouse1Id, spouse2Id }))
}

export async function getMarriage(id) {
  return (await allMarriages()).find((m) => m.id === id)
}

export async function allParentage() {
  return (await loadRows(TREE_ID)).parentage.map(({ marriageId, childId }) => ({ marriageId, childId }))
}

export async function getParentageFor(childId) {
  return (await allParentage()).find((p) => p.childId === childId)
}

export async function getPhotos() {
  return (await loadRows(TREE_ID)).photos
}
