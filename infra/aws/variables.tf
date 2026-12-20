# See specs/aws provisioning/aws provisioning — Environments: dev and
# prod are fully separate resources (tables, user pools, buckets), not
# one set of resources split logically. Modeled here as a `for_each`
# over `var.environments` within a single `terraform apply`, rather than
# two separate applies against separate state — that avoids trying to
# recreate the single shared Amplify app/branches (below) a second time.

variable "aws_region" {
  description = "AWS region to provision into."
  type        = string
  default     = "eu-north-1"
}

variable "environments" {
  description = "Environments to provision separate backend resources for."
  type        = set(string)
  default     = ["dev", "prod"]
}

variable "domains" {
  description = "Domain the app is served from per environment, used for Cognito callback/logout URLs. Keys must match var.environments."
  type        = map(string)
  default = {
    dev  = "dev.famtree.example.com"
    prod = "famtree.example.com"
  }
}

variable "github_repository" {
  description = "GitHub repo URL Amplify Hosting builds from."
  type        = string
  default     = "https://github.com/andradadimitriu/famtree"
}

variable "github_access_token" {
  description = "GitHub personal access token (classic, admin:repo_hook scope) Amplify uses to connect the repo. Set via TF_VAR_github_access_token, never commit it."
  type        = string
  sensitive   = true
}

variable "monthly_budget_usd" {
  description = "Monthly spend, for the whole AWS account, that the budget alert is based on."
  type        = string
  default     = "5"
}

variable "budget_alert_email" {
  description = "Address that receives budget alerts. Set via TF_VAR_budget_alert_email, never commit it."
  type        = string
}
