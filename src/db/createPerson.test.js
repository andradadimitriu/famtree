// Covers createPerson — inserting a standalone person with no
// relationships, and the "first person becomes root" rule for a brand-new
// tree. See specs/add-remove-people/spec.md and specs/multiple_trees/
// spec.md ("Empty trees"). Needs DynamoDB Local: `npm run db:up`, then `npm
// test`.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  allMarriages,
  allParentage,
  getPeople,
  getTreeRow,
  TREE_ID,
} from './test-support/database.js'

const { createPerson } = await import('./actions.js')

function create(fields) {
  const formData = new FormData()
  Object.entries(fields).forEach(([key, value]) => formData.set(key, value))
  return createPerson(TREE_ID, null, formData)
}

test('creates a standalone person with no relationships', async () => {
  const result = await create({ name: 'New Person', born: '1990', died: '' })

  assert.equal(result.error, null)
  const rows = await getPeople()
  assert.equal(rows.length, 1)
  assert.equal(rows[0].name, 'New Person')
  assert.equal(rows[0].born, '1990')
  assert.equal(rows[0].died, null)
  assert.equal((await allMarriages()).length, 0)
  assert.equal((await allParentage()).length, 0)
})

test('name is required', async () => {
  const result = await create({ name: '  ', born: '', died: '' })

  assert.equal(result.error, 'Name is required')
  assert.equal((await getPeople()).length, 0)
})

test('rejects a malformed born/died date', async () => {
  const result = await create({ name: 'Someone', born: 'not-a-date', died: '' })

  assert.ok(result.error)
  assert.equal((await getPeople()).length, 0)
})

test('born and died are both optional', async () => {
  const result = await create({ name: 'No Dates', born: '', died: '' })

  assert.equal(result.error, null)
  const [row] = await getPeople()
  assert.equal(row.born, null)
  assert.equal(row.died, null)
})

test('returned tree data includes the newly created person', async () => {
  const result = await create({ name: 'Fresh Face', born: '', died: '' })

  const [row] = await getPeople()
  assert.ok(row.id in result.people)
  assert.equal(result.people[row.id].name, 'Fresh Face')
})

test('the first person created in an empty tree becomes its root', async () => {
  const result = await create({ name: 'First', born: '', died: '' })

  const [row] = await getPeople()
  assert.equal(result.rootId, row.id)
  assert.equal((await getTreeRow()).rootPersonId, row.id)
})

test('a later person created in a tree that already has a root does not replace it', async () => {
  await create({ name: 'First', born: '', died: '' })
  const [firstRow] = await getPeople()

  const result = await create({ name: 'Second', born: '', died: '' })

  assert.equal(result.rootId, firstRow.id)
  assert.equal((await getTreeRow()).rootPersonId, firstRow.id)
})
