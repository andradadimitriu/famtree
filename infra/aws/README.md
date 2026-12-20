# famtree AWS infrastructure

Terraform for [specs/aws provisioning/aws provisioning](../../specs/aws%20provisioning/aws%20provisioning)
— the AWS-native alternative to the Vercel+Supabase plan. One shared
Amplify app/branches, plus `dev`/`prod` copies of everything else
(DynamoDB tables, Cognito, S3, IAM, Secrets) via `for_each`.

## Prerequisites (manual, one-time — Terraform can't do these)

- An AWS account with credentials available to Terraform (e.g.
  `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`, or an SSO profile).
- The AWS CLI installed, as Terraform calls it for one step.
- The Amplify GitHub App for your region installed on the repo:
  `https://github.com/apps/aws-amplify-<region>/installations/new`
  (the default region is `eu-north-1`).
- A GitHub personal access token (classic) with the `admin:repo_hook`
  scope, passed as `TF_VAR_github_access_token`. Never commit it.

## Usage

```sh
terraform init
read -rs TF_VAR_github_access_token && export TF_VAR_github_access_token # paste token, press Enter
export TF_VAR_budget_alert_email=<you@example.com>
terraform plan   -var 'github_repository=https://github.com/<you>/famtree'
terraform apply  -var 'github_repository=https://github.com/<you>/famtree'
```

Override `domains` (see `variables.tf`) once real domains exist for each
environment — the defaults are placeholders.

## Known gaps

- The AWS provider can't set a role per Amplify branch, so `hosting.tf`
  does it with the AWS CLI. If a branch's role is changed by hand, run
  `terraform apply -replace='terraform_data.branch_compute_role["dev"]'`
  (or `["prod"]`) to restore it.
- Migrating existing data into these tables is a separate script, not
  part of this config — see
  [specs/aws provisioning/data migration](../../specs/aws%20provisioning/data%20migration).
- No custom domain (`aws_amplify_domain_association`) — out of scope per
  the spec, add later if needed.
