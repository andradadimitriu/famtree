# See specs/aws provisioning/aws provisioning — Secrets. Just the one
# value: the Cognito App Client's generated secret, never the DB
# (DynamoDB access is IAM-based, not password/connection-string driven).
# A standard-tier SSM parameter is free, unlike Secrets Manager.
# Encrypted with the AWS-managed `aws/ssm` key (the default).
resource "aws_ssm_parameter" "cognito_client_secret" {
  for_each = var.environments

  name  = "/famtree/${each.key}/cognito-client-secret"
  type  = "SecureString"
  tier  = "Standard"
  value = aws_cognito_user_pool_client.web[each.key].client_secret
}
