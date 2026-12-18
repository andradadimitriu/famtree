# See specs/aws provisioning/aws provisioning — IAM.
#
# Trust policy: this role is assumed by Amplify's SSR compute, the only
# thing that needs to read/write DynamoDB and S3 or call Cognito. Note:
# wiring this role to an Amplify app's actual SSR compute execution
# isn't exposed as a plain Terraform attribute as of provider ~> 5.0 for
# every Amplify platform setting — confirm against the current
# `aws_amplify_app`/compute-role docs before relying on this being fully
# automated; it may need a one-time manual association in the Amplify
# console even with this role already provisioned by Terraform.
data "aws_iam_policy_document" "amplify_assume" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["amplify.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "amplify_ssr" {
  for_each = var.environments

  name               = "famtree-amplify-ssr-${each.key}"
  assume_role_policy = data.aws_iam_policy_document.amplify_assume.json
}

resource "aws_iam_role_policy" "amplify_ssr" {
  for_each = var.environments

  name = "famtree-amplify-ssr-${each.key}"
  role = aws_iam_role.amplify_ssr[each.key].id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "dynamodb:GetItem",
          "dynamodb:PutItem",
          "dynamodb:Query",
          "dynamodb:UpdateItem",
          "dynamodb:DeleteItem",
        ]
        Resource = [
          aws_dynamodb_table.tree_data[each.key].arn,
          aws_dynamodb_table.trees[each.key].arn,
        ]
      },
      {
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
        Resource = "${aws_s3_bucket.photos[each.key].arn}/*"
      },
      {
        Effect   = "Allow"
        Action   = ["cognito-idp:AdminGetUser", "cognito-idp:AdminInitiateAuth"]
        Resource = aws_cognito_user_pool.famtree[each.key].arn
      },
    ]
  })
}
