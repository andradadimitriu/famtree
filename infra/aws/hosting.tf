# See specs/aws provisioning/aws provisioning — Hosting. One Amplify
# app shared across environments, with one branch per environment —
# unlike every other resource in this config, this isn't `for_each`'d
# per environment, since it's a single app with multiple branches, not
# multiple apps.
resource "aws_amplify_app" "famtree" {
  name       = "famtree"
  repository = var.github_repository
  platform   = "WEB_COMPUTE" # Next.js SSR
}

resource "aws_amplify_branch" "prod" {
  app_id      = aws_amplify_app.famtree.id
  branch_name = "main"
  stage       = "PRODUCTION"
}

resource "aws_amplify_branch" "dev" {
  app_id      = aws_amplify_app.famtree.id
  branch_name = "dev"
  stage       = "DEVELOPMENT"
}
