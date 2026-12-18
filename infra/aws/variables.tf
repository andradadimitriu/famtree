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
