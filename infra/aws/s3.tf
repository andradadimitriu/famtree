# See specs/aws provisioning/aws provisioning — Photo storage.
#
# Private: app/photos/[id]/route.js fetches server-side (today via
# fs.readFile, would become an S3 GetObject) and streams the response —
# same pattern as today, no public bucket access needed.
resource "aws_s3_bucket" "photos" {
  for_each = var.environments

  bucket = "famtree-photos-${each.key}"
}

resource "aws_s3_bucket_public_access_block" "photos" {
  for_each = var.environments

  bucket                  = aws_s3_bucket.photos[each.key].id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}
