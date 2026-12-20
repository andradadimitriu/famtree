# See specs/aws provisioning/aws provisioning — Data model (DynamoDB).
#
# `tree_data`: single-table design for the four treeId-scoped entities
# (people/marriages/parentage/photos). Partition key `treeId`, sort key
# a type-prefixed string built in application code
# (PERSON#{id} / MARRIAGE#{id} / PARENTAGE#{marriageId}#{childId} /
# PHOTO#{id}) — DynamoDB only needs to know the sort key's *name* here,
# not its format.
resource "aws_dynamodb_table" "tree_data" {
  for_each = var.environments

  name         = "famtree-tree-data-${each.key}"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "treeId"
  range_key    = "sortKey"

  # Lets prod be restored to any point in the last 35 days.
  point_in_time_recovery {
    enabled = each.key == "prod"
  }

  attribute {
    name = "treeId"
    type = "S"
  }

  attribute {
    name = "sortKey"
    type = "S"
  }
}

# `trees`: kept separate — its access patterns (list-by-owner,
# fetch-by-id-scoped-to-owner) don't share `treeId` as a key at all.
# Partition key `ownerId` (a Cognito `sub`), sort key `id`. No GSI: both
# real access patterns are covered by this base key (see the spec for
# why fetch-by-id-scoped-to-owner doesn't need a secondary index).
resource "aws_dynamodb_table" "trees" {
  for_each = var.environments

  name         = "famtree-trees-${each.key}"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "ownerId"
  range_key    = "id"

  # Lets prod be restored to any point in the last 35 days.
  point_in_time_recovery {
    enabled = each.key == "prod"
  }

  attribute {
    name = "ownerId"
    type = "S"
  }

  attribute {
    name = "id"
    type = "S"
  }
}
