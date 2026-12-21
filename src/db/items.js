// How trees are stored in DynamoDB, and the reads and writes everything
// else in src/db is built from. See "Data model" in
// specs/aws provisioning/aws provisioning.
//
// `trees` table, one item per tree:
//   ownerId, id, name, rootPersonId (null while empty), createdAt, version
// `tree-data` table, everything in a tree, under these sort keys:
//   PERSON#{id}                         id, name, born, died, bio, profilePhotoId
//   MARRIAGE#{id}                       id, spouse1Id, spouse2Id
//   PARENTAGE#{marriageId}#{childId}    marriageId, childId, addedAt
//   PHOTO#{id}                          id, personId or marriageId, filePath, caption
// Fields with no value are null. Times are ISO strings.

import { BatchWriteCommand, paginateQuery } from '@aws-sdk/lib-dynamodb'
import { setTimeout as sleep } from 'node:timers/promises'
import { awsConfig } from '../aws/config.js'
import { dynamo } from '../aws/dynamo.js'

export const personKey = (id) => `PERSON#${id}`
export const marriageKey = (id) => `MARRIAGE#${id}`
export const parentageKey = (marriageId, childId) => `PARENTAGE#${marriageId}#${childId}`
export const photoKey = (id) => `PHOTO#${id}`

// Every item under one partition key. Follows every page, since DynamoDB
// returns at most 1 MB at a time, and sees every write made so far.
export async function queryAll(TableName, keyName, value) {
  const pages = paginateQuery(
    { client: dynamo() },
    {
      TableName,
      ConsistentRead: true,
      KeyConditionExpression: '#key = :value',
      ExpressionAttributeNames: { '#key': keyName },
      ExpressionAttributeValues: { ':value': value },
    },
  )
  const items = []
  for await (const page of pages) items.push(...page.Items)
  return items
}

// Everything in a tree, split by type. All but `parentage` are ordered by
// id. Parentage is in the order it was added, because that's the order
// siblings are drawn in.
export async function loadRows(treeId) {
  const items = await queryAll(awsConfig().treeDataTable, 'treeId', treeId)
  const ofType = (prefix) => items.filter((item) => item.sortKey.startsWith(prefix))
  return {
    people: ofType('PERSON#'),
    marriages: ofType('MARRIAGE#'),
    parentage: ofType('PARENTAGE#').sort((a, b) => a.addedAt.localeCompare(b.addedAt)),
    photos: ofType('PHOTO#'),
  }
}

// Parameters for setting some fields of an item, on its own or in a
// transaction. Fails if the item doesn't exist; DynamoDB would otherwise
// create it, bringing back something just deleted.
export function updateParams(TableName, Key, fields) {
  const names = Object.keys(fields)
  return {
    TableName,
    Key,
    UpdateExpression: `SET ${names.map((_, i) => `#f${i} = :f${i}`).join(', ')}`,
    ConditionExpression: 'attribute_exists(#key)',
    ExpressionAttributeNames: {
      '#key': Object.keys(Key)[0],
      ...Object.fromEntries(names.map((name, i) => [`#f${i}`, name])),
    },
    ExpressionAttributeValues: Object.fromEntries(names.map((name, i) => [`:f${i}`, fields[name]])),
  }
}

const BATCH_SIZE = 25 // DynamoDB's limit
const MAX_BATCH_ATTEMPTS = 8

// Writes any number of `{ PutRequest }`/`{ DeleteRequest }`s to `tree-data`
// in order, in batches. Not all-or-nothing: a failure leaves the batches
// already written.
export async function batchWrite(requests) {
  const { treeDataTable } = awsConfig()
  for (let start = 0; start < requests.length; start += BATCH_SIZE) {
    let remaining = requests.slice(start, start + BATCH_SIZE)
    for (let attempt = 1; remaining.length > 0; attempt += 1) {
      const result = await dynamo().send(new BatchWriteCommand({ RequestItems: { [treeDataTable]: remaining } }))
      // DynamoDB can accept only part of a batch when it's busy.
      remaining = result.UnprocessedItems?.[treeDataTable] ?? []
      if (remaining.length > 0) {
        if (attempt === MAX_BATCH_ATTEMPTS) throw new Error('DynamoDB did not accept every item in a batch')
        await sleep(50 * 2 ** attempt * Math.random())
      }
    }
  }
}

// Removes everything in `rows`. Links go before what they point at, so a
// tree left half deleted by a failure can still be opened.
export function deleteRows({ parentage, marriages, photos, people }) {
  return batchWrite(
    [...parentage, ...marriages, ...photos, ...people].map(({ treeId, sortKey }) => ({
      DeleteRequest: { Key: { treeId, sortKey } },
    })),
  )
}
