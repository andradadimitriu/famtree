// Saves changes to a tree safely when several people, or several tabs,
// change it at once.

import { DeleteCommand, PutCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb'
import { setTimeout as sleep } from 'node:timers/promises'
import { awsConfig } from '../aws/config.js'
import { dynamo } from '../aws/dynamo.js'
import { UserError } from '../lib/userError.js'
import { deletePhotoFile } from '../storage/photos.js'
import { deleteRows, loadRows, marriageKey, parentageKey, personKey, photoKey, updateParams } from './items.js'
import { CURRENT_ACCOUNT_ID, requireTree, toTreeData } from './queries.js'

// DynamoDB's limit, less one for the tree's own version.
const MAX_WRITES = 100 - 1
const MAX_ATTEMPTS = 6

// Whether a write failed only because something else changed the same data
// first, so doing it again from a fresh read can work.
function isConflict(err) {
  switch (err.name) {
    case 'TransactionConflictException':
    case 'ConditionalCheckFailedException':
      return true
    case 'TransactionCanceledException': {
      // Reasons are in the order of the writes; the version comes first.
      const codes = (err.CancellationReasons ?? []).map((reason) => reason.Code)
      return codes[0] === 'ConditionalCheckFailed' || codes.includes('TransactionConflict')
    }
    default:
      return false
  }
}

async function retryConflicts(attemptWrite) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await attemptWrite()
    } catch (err) {
      if (!isConflict(err)) throw err
      if (attempt === MAX_ATTEMPTS) {
        throw new UserError('This tree is being changed by someone else. Please try again.')
      }
      await sleep(25 * 2 ** attempt * Math.random())
    }
  }
}

// The writes for one change from src/lib/treeChanges.js, other than
// `setRoot`, which is part of the tree's own item.
function writesFor(treeId, rows, change) {
  const TableName = awsConfig().treeDataTable
  const put = (sortKey, fields) => ({
    Put: {
      TableName,
      Item: { treeId, sortKey, ...fields },
      ConditionExpression: 'attribute_not_exists(treeId)',
    },
  })
  const update = (sortKey, fields) => ({ Update: updateParams(TableName, { treeId, sortKey }, fields) })
  const remove = (sortKey) => ({ Delete: { TableName, Key: { treeId, sortKey } } })

  const { type, ...fields } = change
  switch (type) {
    case 'createPerson':
      return [put(personKey(change.id), { ...fields, bio: null, profilePhotoId: null })]
    case 'deletePerson':
      return [remove(personKey(change.id))]
    case 'setProfilePhoto':
      return [update(personKey(change.personId), { profilePhotoId: change.photoId })]
    case 'createMarriage':
      return [put(marriageKey(change.id), fields)]
    case 'setSpouses':
      return [update(marriageKey(change.id), { spouse1Id: change.spouse1Id, spouse2Id: change.spouse2Id })]
    case 'deleteMarriage':
      return [remove(marriageKey(change.id))]
    case 'setParents': {
      // The marriage is part of the key, so moving a child is a delete and
      // a create. The child keeps its place among its siblings.
      const { childId, marriageId, previousMarriageId } = change
      const previous = rows.parentage.find((p) => p.childId === childId && p.marriageId === previousMarriageId)
      const addedAt = previous?.addedAt ?? new Date().toISOString()
      return [
        ...(previousMarriageId ? [remove(parentageKey(previousMarriageId, childId))] : []),
        put(parentageKey(marriageId, childId), { marriageId, childId, addedAt }),
      ]
    }
    case 'removeParents':
      return [remove(parentageKey(change.marriageId, change.childId))]
    case 'createPhoto':
      return [put(photoKey(change.id), fields)]
    case 'deletePhoto':
      return [remove(photoKey(change.id))]
    default:
      throw new Error(`Unknown change: ${type}`)
  }
}

// Saves every change, or none, on condition that nothing has changed the
// tree since `tree` was read.
export async function applyChanges(tree, rows, changes) {
  const root = changes.find((change) => change.type === 'setRoot')
  const writes = changes
    .filter((change) => change.type !== 'setRoot')
    .flatMap((change) => writesFor(tree.id, rows, change))
  if (writes.length > MAX_WRITES) {
    throw new UserError('This changes too many records to save at once. Unlink some children or delete some photos first.')
  }

  const { ownerId, id, version } = tree
  const treeUpdate = updateParams(
    awsConfig().treesTable,
    { ownerId, id },
    { version: version + 1, ...(root && { rootPersonId: root.id }) },
  )
  treeUpdate.ConditionExpression = '#version = :version'
  treeUpdate.ExpressionAttributeNames['#version'] = 'version'
  treeUpdate.ExpressionAttributeValues[':version'] = version
  delete treeUpdate.ExpressionAttributeNames['#key'] // unused names are rejected

  await dynamo().send(new TransactWriteCommand({ TransactItems: [{ Update: treeUpdate }, ...writes] }))
}

// Changes a tree. `plan` is given the tree as it is now, as
// `{ tree, treeData, people, photos }`, and returns `{ error }` or
// `{ changes }`; see src/lib/treeChanges.js. It runs again on fresh data if
// the tree changes before the result is saved, so it must have no side
// effects.
export async function changeTree(treeId, plan) {
  const changes = await retryConflicts(async () => {
    // The tree is read first: a change made while its rows are loading then
    // makes the save fail and retry, rather than go unnoticed.
    const tree = await requireTree(treeId)
    const rows = await loadRows(treeId)
    const planned = plan({ tree, treeData: toTreeData(treeId, rows), people: rows.people, photos: rows.photos })
    if (planned.error) throw new UserError(planned.error)
    await applyChanges(tree, rows, planned.changes)
    return planned.changes
  })

  // Files go last: a failure then leaves an unused file, not a broken photo.
  for (const change of changes) {
    if (change.type === 'deletePhoto') await deletePhotoFile(change.filePath)
  }
}

// Sets a person's own details. These can't affect the rest of the tree, so
// the version is left alone.
export async function updatePerson(treeId, personId, fields) {
  await requireTree(treeId)
  const params = updateParams(awsConfig().treeDataTable, { treeId, sortKey: personKey(personId) }, fields)
  await retryConflicts(async () => {
    try {
      await dynamo().send(new UpdateCommand(params))
    } catch (err) {
      if (err.name === 'ConditionalCheckFailedException') throw new UserError('Person not found.')
      throw err
    }
  })
}

export async function insertTree(name) {
  const tree = {
    ownerId: CURRENT_ACCOUNT_ID,
    id: crypto.randomUUID(),
    name,
    rootPersonId: null,
    createdAt: new Date().toISOString(),
    version: 0,
  }
  await dynamo().send(new PutCommand({ TableName: awsConfig().treesTable, Item: tree }))
  return tree
}

export async function updateTree(treeId, fields) {
  await retryConflicts(async () => {
    const { ownerId, id } = await requireTree(treeId)
    await dynamo().send(new UpdateCommand(updateParams(awsConfig().treesTable, { ownerId, id }, fields)))
  })
}

// A tree can have more items than one transaction allows, so this isn't
// all-or-nothing. The tree itself goes last: if anything fails it's still
// listed, and can be deleted again. Anything added meanwhile changes the
// version, which makes this start over and remove that too.
export async function deleteWholeTree(treeId) {
  await retryConflicts(async () => {
    const { ownerId, id, version } = await requireTree(treeId)
    const rows = await loadRows(treeId)
    await deleteRows(rows)
    for (const photo of rows.photos) await deletePhotoFile(photo.filePath)
    await dynamo().send(
      new DeleteCommand({
        TableName: awsConfig().treesTable,
        Key: { ownerId, id },
        ConditionExpression: '#version = :version',
        ExpressionAttributeNames: { '#version': 'version' },
        ExpressionAttributeValues: { ':version': version },
      }),
    )
  })
}
