// Names of the AWS resources for the environment this app runs in. Set per
// Amplify branch in infra/aws/hosting.tf, and in .env.development locally.
// Read when used, not on import, so the app still builds without them.
export function awsConfig() {
  const read = (name) => {
    const value = process.env[name]
    if (!value) throw new Error(`Missing environment variable ${name}`)
    return value
  }
  return {
    environment: read('FAMTREE_ENV'),
    region: read('FAMTREE_AWS_REGION'),
    treeDataTable: read('FAMTREE_TREE_DATA_TABLE'),
    treesTable: read('FAMTREE_TREES_TABLE'),
    // Only set when using DynamoDB Local instead of AWS.
    dynamoEndpoint: process.env.FAMTREE_DYNAMODB_ENDPOINT || undefined,
  }
}
