# Built from AWS's documented default-domain pattern
# (`{branch}.{app-id}.amplifyapp.com`) rather than an exported attribute —
# `aws_amplify_app` doesn't reliably expose one across provider versions;
# confirm against the actual app in the console if this ever drifts.
output "amplify_default_domains" {
  description = "Amplify's own default domain per branch (before any custom domain is attached)."
  value = {
    prod = "${aws_amplify_branch.prod.branch_name}.${aws_amplify_app.famtree.id}.amplifyapp.com"
    dev  = "${aws_amplify_branch.dev.branch_name}.${aws_amplify_app.famtree.id}.amplifyapp.com"
  }
}

output "cognito_user_pool_client_ids" {
  description = "App Client id per environment, for the app's auth config (not sensitive — pairs with the secret in SSM Parameter Store)."
  value       = { for env, client in aws_cognito_user_pool_client.web : env => client.id }
}

output "dynamodb_table_names" {
  description = "Table names per environment, for the app's runtime config."
  value = {
    for env in var.environments : env => {
      tree_data = aws_dynamodb_table.tree_data[env].name
      trees     = aws_dynamodb_table.trees[env].name
    }
  }
}

output "photos_bucket_names" {
  description = "S3 bucket name per environment."
  value       = { for env, bucket in aws_s3_bucket.photos : env => bucket.id }
}
