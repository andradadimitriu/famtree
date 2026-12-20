# See specs/aws provisioning/aws provisioning — Photo storage.
#
# Private: app/photos/[id]/route.js fetches server-side (today via
# fs.readFile, would become an S3 GetObject) and streams the response —
# same pattern as today, no public bucket access needed.
#
# Bucket names are shared across all AWS customers, so the account id is
# appended to avoid clashing with someone else's bucket.
data "aws_caller_identity" "current" {}

resource "aws_s3_bucket" "photos" {
  for_each = var.environments

  bucket = "famtree-photos-${each.key}-${data.aws_caller_identity.current.account_id}"
}

resource "aws_s3_bucket_public_access_block" "photos" {
  for_each = var.environments

  bucket                  = aws_s3_bucket.photos[each.key].id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}
