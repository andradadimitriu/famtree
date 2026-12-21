import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb'
import { awsConfig } from './config.js'

let client

// On AWS, the SDK finds the credentials itself: the branch's IAM role on
// Amplify. Never pass real keys in here. DynamoDB Local accepts any, but
// the SDK won't send a request without some.
export function dynamo() {
  if (!client) {
    const { region, dynamoEndpoint: endpoint } = awsConfig()
    const local = endpoint && { endpoint, credentials: { accessKeyId: 'local', secretAccessKey: 'local' } }
    client = DynamoDBDocumentClient.from(new DynamoDBClient({ region, ...local }))
  }
  return client
}
