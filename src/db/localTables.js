// Creates and deletes the two tables in DynamoDB Local, for development and
// tests. On AWS, infra/aws/dynamodb.tf does this; keep the keys the same.

import { CreateTableCommand, DeleteTableCommand } from '@aws-sdk/client-dynamodb'
import { awsConfig } from '../aws/config.js'
import { dynamo } from '../aws/dynamo.js'

function localTables() {
  const { dynamoEndpoint, treeDataTable, treesTable } = awsConfig()
  if (!dynamoEndpoint) throw new Error('Refusing to manage tables on AWS: FAMTREE_DYNAMODB_ENDPOINT is not set')
  return [
    { TableName: treeDataTable, partitionKey: 'treeId', sortKey: 'sortKey' },
    { TableName: treesTable, partitionKey: 'ownerId', sortKey: 'id' },
  ]
}

export async function createLocalTables() {
  for (const { TableName, partitionKey, sortKey } of localTables()) {
    try {
      await dynamo().send(
        new CreateTableCommand({
          TableName,
          BillingMode: 'PAY_PER_REQUEST',
          KeySchema: [
            { AttributeName: partitionKey, KeyType: 'HASH' },
            { AttributeName: sortKey, KeyType: 'RANGE' },
          ],
          AttributeDefinitions: [partitionKey, sortKey].map((AttributeName) => ({ AttributeName, AttributeType: 'S' })),
        }),
      )
    } catch (err) {
      if (err.name !== 'ResourceInUseException') throw err // already exists
    }
  }
}

export async function deleteLocalTables() {
  for (const { TableName } of localTables()) await dynamo().send(new DeleteTableCommand({ TableName }))
}
