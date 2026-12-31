# Login and tree access

Status: to do.

## Goal

Let people sign in and control who can see and edit each tree. A tree is
private, shared with chosen people, or public.

Until this is done, anyone who can open the deployed site can see, change
and delete everything on it (see
[aws-app-code](../../aws-app-code/spec.md)). This is required before real
family data goes online.

Related specs:

- [aws-app-code](../../aws-app-code/spec.md): "Later: login and access"
  lists points this spec picks up.
- [aws provisioning](../../aws%20provisioning/aws%20provisioning): the
  Cognito user pool and DynamoDB tables this changes.
- [photo-access](../photo-access/spec.md): its check becomes
  `requireTree(treeId, 'view')` from this spec.
- [accounts-and-trees](../../accounts-and-trees/spec.md): the earlier SQL
  and Auth.js design. Its roles and invite ideas carry over; its tables
  don't.

## Decisions

| Topic | Choice | Why |
|---|---|---|
| Sign-in | Cognito (already provisioned): email and password, plus Google | No second user store to run |
| Who can see a tree | Two separate settings: visibility (`private` or `public`) and a member list with roles | They combine: a public tree can have editors, and a private tree can have viewers only |
| "Shared" | A private tree with members other than the owner | Not a third visibility value |
| Roles | `owner`, `editor`, `viewer` | Enough for families; no custom permissions |
| Owner | Stored as a member row with role `owner`, not as a field on the tree | One lookup answers "what is this user's role?", and "my trees" plus "shared with me" is one query |
| Owners per tree | Exactly one | Simplest rule; transferring ownership is later |
| No access | Respond "not found", never "forbidden" | A private tree's existence isn't revealed |
| Public trees | Show everything; warn before making a tree public | Public is meant for trees of public knowledge, not private families |
| Creating a tree | Requires signing in, for now | Guest users come later (see "Later: guest users") |

## Who can do what

| | Not a member | viewer | editor | owner |
|---|---|---|---|---|
| View a private tree | ✗ | ✓ | ✓ | ✓ |
| View a public tree | ✓ | ✓ | ✓ | ✓ |
| Edit people, marriages, photos, bios | ✗ | ✗ | ✓ | ✓ |
| Leave the tree | – | ✓ | ✓ | ✗ |
| Change visibility, invite, change roles, remove members, rename, delete | ✗ | ✗ | ✗ | ✓ |

"Not a member" covers both signed-out visitors and signed-in users with no
role on the tree. Every check runs on the server, on every request. Server
actions can be called directly, so hiding a button isn't protection.

## Data model

User ids are Cognito `sub`s.

**`trees`**: partition key `id`. Today the key is (`ownerId`, `id`).

- `name`, `rootPersonId`, `visibility` (`private` or `public`),
  `version`, `createdAt`
- No `ownerId`: the owner is a `tree-members` row.

**`tree-members`** (new): partition key `treeId`, sort key `memberKey`.

| Item | `memberKey` | Fields |
|---|---|---|
| Member | `USER#{sub}` | `userId`, `role`, `addedAt` |
| Pending invite | `INVITE#{email}` | `inviteEmail`, `role`, `invitedBy`, `addedAt` |

- Index `byUser`: partition key `userId`, sort key `treeId`. Only member
  items have `userId`, so invites aren't in it.
- Index `byEmail`: partition key `inviteEmail`, sort key `treeId`. Only
  invites have it.

**`tree-data`**: unchanged.

| Need | How |
|---|---|
| Check access to a tree | `GetItem trees {id}` and `GetItem tree-members {treeId, USER#sub}`, in parallel |
| My trees and shared with me | Query `byUser`, then `BatchGetItem` the trees; split by role in code |
| A tree's members and invites | Query `tree-members` on `treeId` |
| Invites waiting for a user | Query `byEmail` with their verified email |
| Load a tree | Unchanged: one query on `tree-data` |

## 1. Sign-in

- [ ] Decide on email as the sign-in name before there are real users.
  Cognito can't change this on an existing user pool; changing it later
  replaces the pool and its users.
- [ ] Require a verified email. Invites are matched by email, so an
  unverified address could claim someone else's invite. Google addresses
  count as verified.
- [ ] Keep sign-up open, since anyone may start a tree, and set a Cognito
  limit on sign-up attempts.
- [ ] Add Google as an identity provider in `cognito.tf`, with its client
  secret in SSM next to the existing one.
- [ ] Give a person who uses both Google and a password with the same email
  a single `sub`. By default Cognito creates two users, and the second one
  would see none of the first one's trees. Link them at sign-up with a
  pre-sign-up trigger that calls `AdminLinkProviderForUser`.
- [ ] Replace the placeholder `domains` (`famtree.example.com`) used for
  login redirects.
- [ ] Add `getCurrentUser()`, which returns `{ id, email }` for the
  signed-in user, or `null`. It is the only code that reads the session.
  Check the authentication guide in `node_modules/next/dist/docs/` before
  writing it.
- [ ] Header: "Sign in" when signed out; the user's email and "Sign out"
  when signed in.

## 2. Tables

- [ ] Change the `trees` key to `id` in `dynamodb.tf`. DynamoDB can't
  change a table's key, so Terraform replaces the table. Deployed data is
  sample only (see aws-app-code), so it is dropped, not moved.
- [ ] Add `tree-members` with the `byUser` and `byEmail` indexes, with
  point-in-time recovery on prod like the other tables.
- [ ] Give the Amplify role access to the new table and to both tables'
  indexes (`.../index/*`).
- [ ] Pass the table name to the app as `FAMTREE_TREE_MEMBERS_TABLE` and
  read it in `src/aws/config.js`.
- [ ] Update `src/db/localTables.js` and `/api/health` for the new keys
  and table.
- [ ] Update the data model comment at the top of `src/db/items.js`.

## 3. Access checks

- [ ] `requireTree(treeId, need)`, where `need` is `view`, `edit` or
  `manage`, returns `{ tree, role }`. It throws the same "Tree not found."
  error whether the tree doesn't exist or the user may not do this.
  `getTree` returns `undefined` in the same cases. Signed-out visitors get
  the role `public` on public trees and no role otherwise.
- [ ] Every action in `src/db/actions.js` and `src/db/changeTree.js`
  states what it needs: reads `view`, edits `edit`, settings and members
  `manage`.
- [ ] The photo route uses `requireTree(treeId, 'view')`, and photo upload
  URLs are only issued with `edit`.
- [ ] `createTree` writes the `trees` item and the owner's `tree-members`
  row in one transaction, as `private`.
- [ ] `deleteTree` deletes `tree-data`, then `tree-members`, then the
  `trees` item last, so a delete that fails partway leaves the tree still
  listed for its owner to retry.
- [ ] `listTrees` queries `byUser` and returns each tree with the user's
  role. Keep sorting by `createdAt` in code.
- [ ] Look roles up on every request, never from the session, so removing
  a member takes effect immediately.
- [ ] Tests: for each role (owner, editor, viewer, signed-in non-member,
  signed out) and each visibility, call every action and the photo route
  directly and check the result matches "Who can do what". Include a tree
  id that doesn't exist and check its error matches a private tree's.

## 4. Visibility

- [ ] The owner switches a tree between private and public from the tree
  page. A badge shows the current visibility to members.
- [ ] Members and non-members see a read-only tree when they may not edit:
  no edit controls in the tree or the person panel.
- [ ] **Warning before going public.** Before a tree is made public, show
  a confirmation that anyone on the internet will see everything in it,
  including names, dates, bios and photos of living people. Say that public
  trees are for families whose history is already public knowledge, such as
  the British royal family, and not for your own family: share those with
  members instead. The tree only becomes public once the owner confirms.
- [ ] **Photo caching.** Public trees' photos may be cached by browsers and
  the CDN with `Cache-Control: public` and a short `max-age` (an hour).
  Private trees' photos use `Cache-Control: private`. After a tree becomes
  private, copies already cached publicly may be served until `max-age`
  runs out, which is why it stays short.

## 5. Sharing

- [ ] A members panel, for the owner only: list members and pending
  invites, invite by email with a role, change a role, remove a member or
  cancel an invite.
- [ ] An invite is always stored as a pending `INVITE#{email}` item, even
  if that person already has an account. This avoids looking users up in
  Cognito.
- [ ] Claim invites when a signed-in user loads their tree list: query
  `byEmail` with their verified email, and for each invite, delete it and
  add their `USER#{sub}` row in one transaction. If they are already a
  member, keep the higher role.
- [ ] No email is sent; the owner tells the person. The tree appears in
  their "Shared with me" list the next time they open the app signed in.
- [ ] Editors and viewers can leave a tree. The owner can't leave, be
  removed or be demoted.
- [ ] Header tree switcher: two groups, "My trees" and "Shared with me".

## Done when

- [ ] Signing in works with email and password and with Google, and both
  ways into the same email give the same trees.
- [ ] Every action and photo is refused for a user without the role it
  needs, shown by tests that call them directly.
- [ ] A public tree opens signed out, read-only, and making a tree public
  first shows the warning.
- [ ] An invited person sees the shared tree after signing in with the
  invited email, with the role they were given.

## Later: guest users

Visitors who haven't signed in creating trees. The data model above works
for them unchanged: a guest is a user id with a `USER#{id}` owner row like
anyone else. What they would add:

- **Ids.** Guest ids are made by the app and kept in a signed, httpOnly
  cookie. Cognito chooses each `sub` itself, so the guest id can't become
  the user's id at sign-in. Instead, signing in moves the guest's member
  rows to the real `sub`: for each tree, delete the guest row and add the
  real one in one transaction.
- **A guests table** with an expiry time, and an index on it containing
  only guests.
- **Cleanup.** A scheduled job deletes expired guests' trees, using the
  same batched delete as `deleteTree`. DynamoDB's automatic expiry doesn't
  fit: every `tree-data` item would need its own expiry time, updated on
  each edit.
- **Limits.** Guests may only have private trees and can't share them, and
  have a cap on trees and photo storage.
- **Prompt.** A guest who loses the cookie loses the tree, so prompt them
  to sign in after their first edit.

## Out of scope

- Guest users (see above).
- Sending invite emails, and share links that grant a role.
- Transferring ownership, or more than one owner.
- A page listing public trees.
- Moving data from the current single hard-coded account.
- Facebook or other sign-in providers.
