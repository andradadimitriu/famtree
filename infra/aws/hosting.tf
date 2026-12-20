# See specs/aws provisioning/aws provisioning — Hosting. One Amplify
# app shared across environments, with one branch per environment —
# unlike every other resource in this config, this isn't `for_each`'d
# per environment, since it's a single app with multiple branches, not
# multiple apps.
resource "aws_amplify_app" "famtree" {
  name         = "famtree"
  repository   = var.github_repository
  access_token = var.github_access_token
  platform     = "WEB_COMPUTE" # Next.js SSR
}

# Settings the app reads in src/aws/config.js, passed on by amplify.yml.
# Not for secrets: these are visible in the Amplify console.
locals {
  app_environment = {
    for env in var.environments : env => {
      FAMTREE_ENV             = env
      FAMTREE_AWS_REGION      = var.aws_region
      FAMTREE_TREE_DATA_TABLE = aws_dynamodb_table.tree_data[env].name
      FAMTREE_TREES_TABLE     = aws_dynamodb_table.trees[env].name
    }
  }
}

resource "aws_amplify_branch" "prod" {
  app_id      = aws_amplify_app.famtree.id
  branch_name = "main"
  stage       = "PRODUCTION"
  framework   = "Next.js - SSR"

  environment_variables = local.app_environment["prod"]
}

resource "aws_amplify_branch" "dev" {
  app_id      = aws_amplify_app.famtree.id
  branch_name = "dev"
  stage       = "DEVELOPMENT"
  framework   = "Next.js - SSR"

  environment_variables = local.app_environment["dev"]

  # Pushes to dev don't deploy; start a build from the Amplify console.
  # See specs/todo/cost-saving/spec.md.
  enable_auto_build = false
}

# Lets each branch's server code use its own environment's role. The AWS
# provider can only set one role for the whole app, which would give dev
# access to prod data, so this uses the AWS CLI (with the same credentials
# as Terraform). Reruns when the branch or role changes; it won't notice a
# role changed by hand in the console.
resource "terraform_data" "branch_compute_role" {
  for_each = {
    prod = aws_amplify_branch.prod
    dev  = aws_amplify_branch.dev
  }

  triggers_replace = [each.value.arn, aws_iam_role.amplify_ssr[each.key].arn]

  provisioner "local-exec" {
    command = "aws amplify update-branch --region \"$REGION\" --app-id \"$APP_ID\" --branch-name \"$BRANCH\" --compute-role-arn \"$ROLE_ARN\" > /dev/null"
    environment = {
      REGION   = var.aws_region
      APP_ID   = each.value.app_id
      BRANCH   = each.value.branch_name
      ROLE_ARN = aws_iam_role.amplify_ssr[each.key].arn
    }
  }

  depends_on = [aws_iam_role_policy.amplify_ssr]
}
