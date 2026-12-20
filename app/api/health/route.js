// Checks that the deployed app has its settings and can read both DynamoDB
// tables with its own IAM role. A route rather than a page because the root
// layout still opens SQLite. See specs/todo/aws-app-code/spec.md.

import { QueryCommand } from '@aws-sdk/lib-dynamodb'
import { awsConfig } from '../../../src/aws/config'
import { dynamo } from '../../../src/aws/dynamo'

export const dynamic = 'force-dynamic'

// Looks up a key that never exists, so no data is read or returned.
function probe(TableName, keyName) {
  return dynamo().send(
    new QueryCommand({
      TableName,
      KeyConditionExpression: '#key = :key',
      ExpressionAttributeNames: { '#key': keyName },
      ExpressionAttributeValues: { ':key': 'health-check' },
      Limit: 1,
    }),
  )
}

export async function GET() {
  const headers = { 'Cache-Control': 'no-store' }
  try {
    const { environment, treeDataTable, treesTable } = awsConfig()
    await Promise.all([probe(treeDataTable, 'treeId'), probe(treesTable, 'ownerId')])
    return Response.json({ status: 'ok', environment }, { headers })
  } catch (err) {
    // Public endpoint: details go to the server log, not the response.
    console.error('Health check failed', err)
    return Response.json({ status: 'error', error: err.name }, { status: 503, headers })
  }
}
