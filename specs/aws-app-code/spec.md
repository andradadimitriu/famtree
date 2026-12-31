# Run the app on AWS

Status: to do.

## Goal

Move the app from SQLite and local disk to DynamoDB and S3, so it can run
on Amplify. The tree and person panel keep working as they do today, apart
from how photos upload.

This can't be skipped for a deployed site, because Amplify doesn't keep
files written to local disk.

**Users and access are deferred** (see "Later: login and access"). Until
then the app keeps its single hard-coded account, so anyone who can open
the deployed site can see, change and delete everything on it. Use only
sample data there.

Related specs:

- [aws provisioning](../aws%20provisioning/aws%20provisioning): the AWS
  resources and DynamoDB data model this builds on.
- [photo-access](../aaatodo/photo-access/spec.md): deferred with
  login. This spec only prepares the photo URL and the shared check.
- [accounts-and-trees](../accounts-and-trees/spec.md): its Auth.js and
  SQL tables would be replaced by Cognito. Future work.

## Decisions

| Topic | Choice | Why |
|---|---|---|
| Database code | DynamoDB everywhere; remove SQLite and Drizzle | One implementation to maintain and test |
| Local development | DynamoDB Local and an S3-compatible server, run with Docker Compose | Works offline and is free; same code path as AWS |
| Photo uploads | Browser uploads straight to S3 | Amplify limits requests to 6 MB; photos can be 15 MB |
| Existing data | Not moved; AWS starts empty | The current local data doesn't need keeping on AWS |
| Users and access | Later; keep the single hard-coded account for now | Lets storage move first |

## 1. Deployment basics

Prove the plumbing with a small page before converting anything.

- [x] Pass each branch its settings as environment variables, set in
  `hosting.tf` and read in `src/aws/config.js`. `amplify.yml` saves them for
  the running server. Add the bucket with the photos work.
- [x] Attach each environment's `amplify_ssr` role to its branch. The AWS
  provider can't do this per branch, even in its latest version, so
  Terraform calls the AWS CLI. One role for the whole app would give dev
  access to prod data.
- [x] Add the DynamoDB permissions the code below needs: `ConditionCheckItem`
  and `BatchWriteItem`.
- [x] Add `/api/health`, which reads both tables and returns the environment
  name.
- [x] Apply the Terraform, deploy dev, and check that `/api/health` returns
  `{"status":"ok","environment":"dev"}`. This proves the role and settings
  work on Amplify, with no access keys in the app.
  Confirmed on 2026-12-20.
- [ ] Get server logs into CloudWatch. No log group existed for the app
  after the first deploy, so errors on the deployed site can't be seen yet.

Until the photos work is done, photos can't be uploaded on the deployed
site.

AWS's current documentation describes a newer version of Amplify whose
roles and settings differ from the app Terraform creates. Check which one a
page describes before following it.

## 2. Database

`src/db/queries.js` and `src/db/actions.js` keep their exported names and
return shapes, but reads become async. Callers to update: `app/layout.js`,
`app/page.js`, `app/trees/[treeId]/page.js` and the photo route.

`trees` items use `CURRENT_ACCOUNT_ID` as their `ownerId` for now.

- [x] Look trees up for the current account only, in one place: `getTree` in
  `src/db/queries.js`, or `requireTree`, which fails if there is no such
  tree. The tree page, its `generateMetadata`, every action that takes a
  `treeId` and the photo route use one of them. Adding login later then
  changes one function instead of every caller.

### Reading

- [x] Load a tree with one `Query` on `treeId`, split by sort key prefix.
- [x] Follow `LastEvaluatedKey` until there are no more pages. A query
  returns at most 1 MB, so a tree with long bios would otherwise silently
  lose people.
- [x] Use consistent reads, because actions return the tree straight after
  changing it.
- [x] Return siblings in the order they were added, as SQLite did. Sort keys
  would put them in id order, so parentage items have an `addedAt`, which a
  child keeps when moved to another marriage.
- [x] Sort `listTrees` by `createdAt` in code; its sort key is `id`.

### Writing

SQLite enforced rules that DynamoDB doesn't:

- [x] Write changes that touch several items with `TransactWriteItems`, so a
  failure can't leave a tree half changed. This covers `createPerson`,
  `deletePerson`, `linkPerson` and `unlinkPerson`.
- [x] Add a `version` number to each `trees` item. Structural changes read
  it, then increase it in the same transaction on condition that it hasn't
  changed, and retry if it has. This stops two simultaneous edits giving a
  child two sets of parents or linking to someone just deleted.
- [x] Moving a child to another marriage deletes one parentage item and
  creates another, because `marriageId` is part of the key. It can't be an
  update as it is today.
- [x] Make updates conditional on the item existing. DynamoDB otherwise
  creates it, so editing a deleted person would bring back a broken one.
- [x] Separate decisions from writes. `src/lib/treeChanges.js` decides what
  `linkPerson`, `unlinkPerson` and `deletePerson` change and returns a list;
  `src/db/changeTree.js` saves it in one transaction. Its
  `setParents` change carries the old `marriageId`, needed to delete the
  old item.
- [x] Handle a transaction's limit of 100 items. Return a clear error rather
  than splitting a change that must be all-or-nothing.
- [x] `deleteTree` can exceed that limit, so delete in batches and remove
  the `trees` item last. If it fails partway, the tree is still listed and
  can be deleted again.

## 3. Photos

### Uploading

1. The browser asks a server action for permission to upload. The action
   checks `requireTree` and that the person exists, then returns a presigned
   S3 upload limited to 15 MB, one image type, one key and a few minutes.
2. The browser uploads the file straight to S3.
3. The browser calls a second action. It checks the uploaded file really is
   an image, creates the smaller versions, and only then saves the photo
   item.

- [ ] Build this for all three places that use `uploadPersonPhoto`: the
  gallery, the profile photo and images inserted in a bio.
- [ ] Use a presigned POST, which lets S3 enforce the size limit.
- [ ] Allow the app's own domains to upload in the bucket's CORS settings.
- [ ] Put `treeId` in the S3 key, and only accept keys the server issued.
- [ ] Delete uploads that were never finished, using an S3 lifecycle rule on
  a temporary prefix.
- [ ] Remove the 50 MB `bodySizeLimit` from `next.config.js`.

### Viewing

- [ ] Create two versions on upload: today's thumbnail, and a display
  version of about 1600px that is comfortably under 6 MB. Keep the original.
- [ ] Serve both versions through the app at `/photos/{treeId}/{id}`, after
  `requireTree`, so the browser caching from
  [cost-saving](../cost-saving/spec.md) keeps working.
- [ ] Never serve originals through the app. If a download is wanted later,
  redirect to a short-lived S3 link.
- [x] Give photos generated ids that sort by upload time, instead of
  counting up. Done with the database, as was moving the URL to
  `/photos/{treeId}/{id}`.

Deleting a photo removes its database item first, then its files. A failure
then leaves an unused file rather than a broken photo.

## 4. Local development and tests

- [x] Add a Docker Compose file for DynamoDB Local, and a script that creates
  the tables (`npm run db:up`).
- [ ] Add the S3-compatible server and its bucket, with the photos work.
- [x] Convert `db:seed`, and remove `db:generate` and `db:migrate`.
- [x] Move the existing database tests to DynamoDB Local, using a new
  `treeId` per test. Keep what they check unchanged: they show the
  conversion didn't alter behaviour.
- [x] Add tests for a missing tree on every action, two simultaneous edits, a failed transaction, and a tree larger than 1 MB.

## Order of work

Each step can be merged on its own.

1. **Deployment basics** (section 1; done except server logs).
2. **Separate decisions from writes** (done) in `linkPerson`, `unlinkPerson` and
   `deletePerson`, still on SQLite and checked by the existing tests. This
   is the riskiest logic, so change it while everything else is familiar.
3. **Database** (done; still to be checked on the deployed dev site), with
   local development and tests.
4. **Photos.**

## Done when

- [ ] The app runs on Amplify with no SQLite and no local file storage.
- [ ] A 15 MB phone photo uploads on the deployed site.
- [ ] Data survives a new deployment.

## Later: login and access

Required before real family data goes online. To be planned separately;
these are the points to carry over:

- **Open sign-up:** Cognito lets anyone create an account by default, and
  the Terraform doesn't turn that off.
- **Email as username** can't be set on an existing user pool, so decide it
  before there are real users. Changing it replaces the pool.
- **Tree ownership:** `ownerId` is the key of `trees` and can't be edited.
  Moving to real users means copying each `trees` item to its new owner and
  deleting the old one. `tree-data` isn't affected.
- **Checks:** make `requireTree` use the signed-in user, and test every
  action and photo against another user's tree. Server actions can be
  called directly, so hiding a button isn't protection.
- **Settings:** replace the placeholder `domains`
  (`famtree.example.com`) used for login redirects.

## Out of scope

- Moving existing SQLite data and photos to AWS.
- Users, login and access control (see above).
- Sharing trees, guest accounts and Google sign-in.
- A custom domain.
- Offline use or live collaborative editing.
