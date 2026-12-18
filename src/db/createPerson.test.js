// Covers createPerson — inserting a standalone person with no
// relationships, and the "first person becomes root" rule for a brand-new
// tree. See specs/add-remove-people/spec.md and specs/multiple_trees/
// spec.md ("Empty trees"). Against a disposable temp SQLite database —
// never the real dev data/famtree.db. Run with `npm test`.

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
const { eq } = await import('drizzle-orm')
const { db } = await import('./client.js')
const { accounts, people, marriages, parentage, photos, trees } = await import('./schema.js')
const { createPerson } = await import('./actions.js')

const migrationsFolder = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations')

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

beforeEach(() => {
  db.delete(photos).where(eq(photos.treeId, TREE_ID)).run()
  db.delete(parentage).where(eq(parentage.treeId, TREE_ID)).run()
  db.delete(marriages).where(eq(marriages.treeId, TREE_ID)).run()
  db.delete(people).where(eq(people.treeId, TREE_ID)).run()
  db.update(trees).set({ rootPersonId: null }).where(eq(trees.id, TREE_ID)).run()
})

function create(fields) {
  const formData = new FormData()
  Object.entries(fields).forEach(([key, value]) => formData.set(key, value))
  return createPerson(TREE_ID, null, formData)
}

function getPeopleRows() {
  return db.select().from(people).where(eq(people.treeId, TREE_ID)).all()
}

function getTreeRow() {
  return db.select().from(trees).where(eq(trees.id, TREE_ID)).get()
}

test('creates a standalone person with no relationships', async () => {
  const result = await create({ name: 'New Person', born: '1990', died: '' })

  assert.equal(result.error, null)
  const rows = getPeopleRows()
  assert.equal(rows.length, 1)
  assert.equal(rows[0].name, 'New Person')
  assert.equal(rows[0].born, '1990')
  assert.equal(rows[0].died, null)
  assert.equal(db.select().from(marriages).where(eq(marriages.treeId, TREE_ID)).all().length, 0)
  assert.equal(db.select().from(parentage).where(eq(parentage.treeId, TREE_ID)).all().length, 0)
})

test('name is required', async () => {
  const result = await create({ name: '  ', born: '', died: '' })

  assert.equal(result.error, 'Name is required')
  assert.equal(getPeopleRows().length, 0)
})

test('rejects a malformed born/died date', async () => {
  const result = await create({ name: 'Someone', born: 'not-a-date', died: '' })

  assert.ok(result.error)
  assert.equal(getPeopleRows().length, 0)
})

test('born and died are both optional', async () => {
  const result = await create({ name: 'No Dates', born: '', died: '' })

  assert.equal(result.error, null)
  const [row] = getPeopleRows()
  assert.equal(row.born, null)
  assert.equal(row.died, null)
})

test('returned tree data includes the newly created person', async () => {
  const result = await create({ name: 'Fresh Face', born: '', died: '' })

  const [row] = getPeopleRows()
  assert.ok(row.id in result.people)
  assert.equal(result.people[row.id].name, 'Fresh Face')
})

test('the first person created in an empty tree becomes its root', async () => {
  const result = await create({ name: 'First', born: '', died: '' })

  const [row] = getPeopleRows()
  assert.equal(result.rootId, row.id)
  assert.equal(getTreeRow().rootPersonId, row.id)
})

test('a later person created in a tree that already has a root does not replace it', async () => {
  await create({ name: 'First', born: '', died: '' })
  const [firstRow] = getPeopleRows()

  const result = await create({ name: 'Second', born: '', died: '' })

  assert.equal(result.rootId, firstRow.id)
  assert.equal(getTreeRow().rootPersonId, firstRow.id)
})
