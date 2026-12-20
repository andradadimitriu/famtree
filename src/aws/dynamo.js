import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb'
import { awsConfig } from './config.js'

let client

// Credentials are found by the AWS SDK: the branch's IAM role on Amplify,
// or your AWS profile locally. Never pass keys in here.
export function dynamo() {
  client ??= DynamoDBDocumentClient.from(new DynamoDBClient({ region: awsConfig().region }))
  return client
}
