# Cost saving

Status: implemented, except where unticked. Terraform changes take effect
on the next `terraform apply`. Follow-ups to
[aws provisioning](../../aws%20provisioning/aws%20provisioning) that keep
the AWS bill low, plus two cheap safeguards.

The setup has no always-on compute, so at family-app traffic the expected
total is around a couple of dollars a month at most. Prices here are
approximate and from memory; check AWS's pricing pages before relying on
them.

## Done

- [x] Store the Cognito client secret in SSM Parameter Store instead of
  Secrets Manager (free vs about $0.80/month for dev and prod). Changed in
  Terraform; takes effect on the next `terraform apply`.

## Terraform

### Budget alert

Doesn't cut costs, but catches surprises early.

- [x] Add a $5 monthly `aws_budgets_budget`, one for the whole account.
  It also counts any other projects there; raise `monthly_budget_usd` if
  they already spend close to $5.
- [x] Email on actual spend over 80% and forecast spend over 100%.
- [x] Take the email address from a variable with no default, so it isn't
  committed.

### Point-in-time recovery for prod

A safeguard, not a saving: costs a few cents a month and allows restoring
the family data after an accidental deletion.

- [x] Enable `point_in_time_recovery` on the `tree_data` and `trees`
  tables for `prod` only.

## App code

### Photo thumbnails

Uploads can be up to 15 MB, and used to be served at full size even for
the small profile pictures in the tree. Amplify charges about $0.15
per GB transferred, so a tree with 30 photos of 5 MB costs about 2 cents
per uncached view. Loading speed is the bigger reason to fix it.

- [x] Create a small WebP thumbnail on upload (480px on the short side)
  and store it next to the original.
- [x] Use the thumbnail (`/photos/{id}?size=thumb`) in the tree, avatars
  and gallery grids. The panel's large profile photo and images in bios use
  the original.
- [x] Create missing thumbnails for existing photos on first view.
- [ ] Keep all of this when `src/storage/photos.js` moves to S3, where it
  still reads and writes local disk today.

### Browser caching for photos

`app/photos/[id]/route.js` used to send no `Cache-Control` header.

- [x] Send a long-lived `Cache-Control` header. A photo's file never
  changes for a given id, so it is safe to cache. (If you reset the local
  database, ids start again, so clear the browser cache too.)
- [x] Mark it `private`, so shared caches and CDNs don't store family
  photos.

## Optional

- [x] Turn off auto-build for the `dev` Amplify branch
  (`enable_auto_build = false`). Builds cost about $0.01 a minute; `dev`
  now needs deploying manually from the Amplify console. Turn it back on
  once the app runs on DynamoDB and S3 and the dev site is used for testing.

## Decided against

- **Removing the dev environment:** costs almost nothing when idle, and
  keeps testing away from real family data.
- **Replacing Amplify with Lambda (OpenNext):** could approach $0, but
  saves only a dollar or two a month for a more complex setup.
- **ECS containers:** often $25+/month, since they run even with no
  visitors.
- **Building in GitHub Actions to save money:** Amplify would still run
  the build, so the cost is the same.
