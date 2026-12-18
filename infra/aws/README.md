# famtree AWS infrastructure

Terraform for [specs/aws provisioning/aws provisioning](../../specs/aws%20provisioning/aws%20provisioning)
— the AWS-native alternative to the Vercel+Supabase plan. One shared
Amplify app/branches, plus `dev`/`prod` copies of everything else
(DynamoDB tables, Cognito, S3, IAM, Secrets) via `for_each`.

## Prerequisites (manual, one-time — Terraform can't do these)

- An AWS account with credentials available to Terraform (e.g.
  `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`, or an SSO profile).
- The GitHub repo authorized with Amplify's GitHub integration, so
  `aws_amplify_app`'s `repository` can actually be connected.

## Usage

```sh
terraform init
terraform plan   -var 'github_repository=https://github.com/<you>/famtree'
terraform apply  -var 'github_repository=https://github.com/<you>/famtree'
```

Override `domains` (see `variables.tf`) once real domains exist for each
environment — the defaults are placeholders.

## Known gaps

- Wiring the `amplify_ssr` IAM role to Amplify's actual SSR compute
  execution isn't confirmed as a plain Terraform attribute on
  `aws_amplify_app` — see the comment in `iam.tf`. May need a manual
  check/association in the Amplify console after applying.
- Migrating existing data into these tables is a separate script, not
  part of this config — see
  [specs/aws provisioning/data migration](../../specs/aws%20provisioning/data%20migration).
- No custom domain (`aws_amplify_domain_association`) — out of scope per
  the spec, add later if needed.
