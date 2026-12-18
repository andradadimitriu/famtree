# See specs/aws provisioning/aws provisioning — Auth.
resource "aws_cognito_user_pool" "famtree" {
  for_each = var.environments

  name = "famtree-users-${each.key}"

  password_policy {
    # Cognito enforces 6-99 — 5 isn't accepted by the API, so this is the
    # floor closest to the originally-chosen value.
    minimum_length = 6
  }
}

# Required for the authorization-code OAuth flow below (`allowed_oauth_flows`)
# to actually serve a hosted login page at all — not mentioned in the
# spec's illustrative HCL, but without a domain the user pool client's
# OAuth settings have nothing to redirect to.
resource "aws_cognito_user_pool_domain" "famtree" {
  for_each = var.environments

  domain       = "famtree-${each.key}"
  user_pool_id = aws_cognito_user_pool.famtree[each.key].id
}

resource "aws_cognito_user_pool_client" "web" {
  for_each = var.environments

  name         = "famtree-web"
  user_pool_id = aws_cognito_user_pool.famtree[each.key].id

  # Confidential client — Amplify's SSR functions hold the secret
  # server-side, exchanging it for tokens rather than a browser doing so
  # directly.
  generate_secret = true

  explicit_auth_flows = [
    "ALLOW_USER_PASSWORD_AUTH",
    "ALLOW_USER_SRP_AUTH",
    "ALLOW_REFRESH_TOKEN_AUTH",
  ]

  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = ["code"]
  allowed_oauth_scopes                 = ["openid", "email", "profile"]
  callback_urls                        = ["https://${var.domains[each.key]}/auth/callback"]
  logout_urls                          = ["https://${var.domains[each.key]}/"]
  supported_identity_providers         = ["COGNITO"]
}
