# Photo access control

Status: to do. **Must be done before real family photos go online.**

## Problem

`app/photos/[id]/route.js` looks a photo up by `id` and returns the file
without checking who is asking. Photo ids are autoincrement integers, so
anyone who can reach the app can view every photo in every tree by trying
`/photos/1`, `/photos/2`, and so on.

This is harmless while the app only runs locally. The private S3 bucket in
[aws provisioning](../../aws%20provisioning/aws%20provisioning) doesn't fix
it: the app reads the bucket on the visitor's behalf, so the check has to
be in the route.

### The wider gap

There is no login yet. `CURRENT_ACCOUNT_ID` in `src/db/queries.js` is
hard-coded, so every visitor is treated as the same account:

- `page.js`, `renameTree` and `deleteTree` check the tree's owner, but
  against that constant, so the check passes for everyone.
- The other server actions that take a `treeId` (editing, linking and
  deleting people, uploading and deleting photos) have no owner check.

Fixing only the photo route would therefore not make the app safe to put
online. This spec covers photos; login and the checks on actions belong to
[accounts-and-trees](../../accounts-and-trees/spec.md), which this depends
on for a real signed-in user.

## To do

- [ ] Get the signed-in user from the session on the server, replacing
  `CURRENT_ACCOUNT_ID`. Never take it from the URL or request body.
- [ ] In the photo route, load the photo's tree and check the user owns it
  before reading the file. Once sharing exists, any member of the tree may
  view, including viewers.
- [ ] Return the same 404 for "no such photo" and "not allowed", so ids
  can't be probed.
- [ ] Put the access check in one shared helper, so the server actions can
  use it too.
- [ ] Put `treeId` in the photo URL (`/photos/{treeId}/{id}`) as part of
  the DynamoDB move, where photos are keyed by `treeId`. Check access to
  that tree, and look the photo up within it.
- [ ] Send `Cache-Control: private`, so shared caches and CDNs never store
  a photo. Coordinate with the caching item in
  [cost-saving](../../cost-saving/spec.md).

Hard-to-guess ids (the ULIDs planned for DynamoDB) help, but don't replace
the check: a leaked or shared link would still work for anyone.

## Done when

Covered by automated tests:

- [ ] The owner can view a photo in their own tree.
- [ ] A signed-in user without access to the tree gets a 404.
- [ ] A signed-out visitor gets a 404.
- [ ] A photo id from one tree requested through another tree's URL gets a
  404 (once `treeId` is in the URL).

## Until then

Don't upload real family photos to a deployed environment. If one has to
be online earlier, put the whole site behind a password, for example with
Amplify's branch access control.
