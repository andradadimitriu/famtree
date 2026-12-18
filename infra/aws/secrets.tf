# See specs/aws provisioning/aws provisioning — Secrets. Just the one
# value: the Cognito App Client's generated secret, never the DB
# (DynamoDB access is IAM-based, not password/connection-string driven).
resource "aws_secretsmanager_secret" "cognito_client_secret" {
  for_each = var.environments

  name = "famtree/${each.key}/cognito-client-secret"
}

resource "aws_secretsmanager_secret_version" "cognito_client_secret" {
  for_each = var.environments

  secret_id     = aws_secretsmanager_secret.cognito_client_secret[each.key].id
  secret_string = aws_cognito_user_pool_client.web[each.key].client_secret
}
