// Covers deletePerson's unlink-not-cascade semantics (see
// specs/add-remove-people/spec.md) against a disposable temp SQLite
// database — never the real dev data/famtree.db. Run with `npm test`.

import { test, before, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { register } from 'node:module'

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'famtree-test-'))
process.env.FAMTREE_DB_PATH = path.join(tmpDir, 'test.db')

// See stub-next-cache.loader.js — must be registered before anything below
// transitively imports actions.js, which imports `next/cache`.
register('./test-support/stub-next-cache.loader.js', import.meta.url)

const { migrate } = await import('drizzle-orm/better-sqlite3/migrator')
const { and, eq } = await import('drizzle-orm')
const { db } = await import('./client.js')
const { accounts, people, marriages, parentage, photos, trees } = await import('./schema.js')
const { deletePerson } = await import('./actions.js')

const migrationsFolder = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations')

// One stable account/tree for the whole file — see specs/multiple_trees/
// spec.md. Only the per-tree tables get cleared between tests.
const ACCOUNT_ID = 'test-account'
const TREE_ID = 'test-tree'

before(() => {
  migrate(db, { migrationsFolder })
  db.insert(accounts).values({ id: ACCOUNT_ID, name: null, createdAt: new Date() }).run()
  db.insert(trees)
    .values({ id: TREE_ID, name: 'Test tree', ownerId: ACCOUNT_ID, rootPersonId: null, createdAt: new Date() })
    .run()
})

after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true })
})

// Each test starts from an empty tree and inserts exactly the rows it
// needs, rather than sharing a seeded fixture — keeps every case
// self-contained.
beforeEach(() => {
  db.delete(photos).where(eq(photos.treeId, TREE_ID)).run()
  db.delete(parentage).where(eq(parentage.treeId, TREE_ID)).run()
  db.delete(marriages).where(eq(marriages.treeId, TREE_ID)).run()
  db.delete(people).where(eq(people.treeId, TREE_ID)).run()
  db.update(trees).set({ rootPersonId: null }).where(eq(trees.id, TREE_ID)).run()
})

function insertPerson(id, name = id) {
  db.insert(people).values({ id, treeId: TREE_ID, name }).run()
}

function insertMarriage(id, spouse1Id, spouse2Id = null) {
  db.insert(marriages).values({ id, treeId: TREE_ID, spouse1Id, spouse2Id }).run()
}

function insertParentage(marriageId, childId) {
  db.insert(parentage).values({ treeId: TREE_ID, marriageId, childId }).run()
}

function insertPhoto({ personId = null, marriageId = null }) {
  db.insert(photos).values({ treeId: TREE_ID, personId, marriageId, filePath: 'does-not-exist.jpg' }).run()
}

function setRoot(id) {
  db.update(trees).set({ rootPersonId: id }).where(eq(trees.id, TREE_ID)).run()
}

function getPerson(id) {
  return db
    .select()
    .from(people)
    .where(and(eq(people.treeId, TREE_ID), eq(people.id, id)))
    .get()
}

function getMarriage(id) {
  return db
    .select()
    .from(marriages)
    .where(and(eq(marriages.treeId, TREE_ID), eq(marriages.id, id)))
    .get()
}

test('blocks deleting the root person', async () => {
  insertPerson('root')
  setRoot('root')

  const result = await deletePerson(TREE_ID, 'root')
  assert.deepEqual(result, { error: 'Cannot delete the root person.' })
})

test('errors on an unknown person', async () => {
  const result = await deletePerson(TREE_ID, 'nobody')
  assert.equal(result.error, 'Person not found.')
})

test('deletes a standalone person with no relationships', async () => {
  insertPerson('lone')

  const result = await deletePerson(TREE_ID, 'lone')

  assert.equal(result.error, null)
  assert.equal(getPerson('lone'), undefined)
  assert.ok(!('lone' in result.people))
})

test('deleting the sole recorded spouse unlinks (not deletes) their children and drops the marriage', async () => {
  insertPerson('solo-parent')
  insertPerson('kid')
  insertMarriage('solo-marriage', 'solo-parent')
  insertParentage('solo-marriage', 'kid')
  insertPhoto({ personId: 'solo-parent' })
  insertPhoto({ marriageId: 'solo-marriage' })

  const result = await deletePerson(TREE_ID, 'solo-parent')

  assert.equal(result.error, null)
  assert.equal(getPerson('solo-parent'), undefined)
  assert.ok(getPerson('kid'), 'the child should still exist')
  assert.equal(getMarriage('solo-marriage'), undefined)
  assert.equal(
    db.select().from(parentage).where(and(eq(parentage.treeId, TREE_ID), eq(parentage.childId, 'kid'))).get(),
    undefined,
    'the child loses its link to this parent, but is not deleted',
  )
  assert.equal(
    db.select().from(photos).where(eq(photos.treeId, TREE_ID)).all().length,
    0,
    'own and marriage photos are cleaned up',
  )
})

test('deleting one spouse of a two-spouse marriage promotes the other into spouse1Id', async () => {
  insertPerson('spouse-a')
  insertPerson('spouse-b')
  insertPerson('kid')
  insertMarriage('ab', 'spouse-a', 'spouse-b')
  insertParentage('ab', 'kid')

  const result = await deletePerson(TREE_ID, 'spouse-a')

  assert.equal(result.error, null)
  assert.ok(getPerson('spouse-b'), 'the remaining spouse is not deleted')
  assert.deepEqual(getMarriage('ab'), { id: 'ab', treeId: TREE_ID, spouse1Id: 'spouse-b', spouse2Id: null })
  assert.ok(
    db.select().from(parentage).where(and(eq(parentage.treeId, TREE_ID), eq(parentage.marriageId, 'ab'))).get(),
    'the child stays linked to the surviving parent',
  )
})

test('deleting spouse2 of a two-spouse marriage just clears that slot', async () => {
  insertPerson('spouse-a')
  insertPerson('spouse-b')
  insertMarriage('ab', 'spouse-a', 'spouse-b')

  const result = await deletePerson(TREE_ID, 'spouse-b')

  assert.equal(result.error, null)
  assert.deepEqual(getMarriage('ab'), { id: 'ab', treeId: TREE_ID, spouse1Id: 'spouse-a', spouse2Id: null })
})

test('deleting a person unlinks them from their own recorded parents', async () => {
  insertPerson('parent')
  insertPerson('child')
  insertMarriage('p', 'parent')
  insertParentage('p', 'child')

  const result = await deletePerson(TREE_ID, 'child')

  assert.equal(result.error, null)
  assert.ok(getPerson('parent'), 'the parent is untouched')
  assert.ok(getMarriage('p'), 'the parent marriage survives with no children')
  assert.equal(
    db.select().from(parentage).where(and(eq(parentage.treeId, TREE_ID), eq(parentage.childId, 'child'))).get(),
    undefined,
  )
})

test('returned tree data reflects the post-delete state', async () => {
  insertPerson('spouse-a')
  insertPerson('spouse-b')
  insertMarriage('ab', 'spouse-a', 'spouse-b')

  const result = await deletePerson(TREE_ID, 'spouse-b')

  assert.ok('spouse-a' in result.people)
  assert.ok(!('spouse-b' in result.people))
  assert.deepEqual(
    result.marriages.find((m) => m.id === 'ab'),
    { id: 'ab', spouses: ['spouse-a'] },
  )
})
