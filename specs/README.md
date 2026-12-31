# Specs

One folder per feature: `specs/<feature-name>/spec.md`. Add design notes,
diagrams, or other supporting docs alongside `spec.md` in the same folder
as a feature grows.

## Index

- [family-tree-view](family-tree-view/spec.md) — simple React app showing a family tree with D3.js, collapsible nodes
- [marriages_data](marriages_data/spec.md) — spouses as separate cards joined by a marriage node (data shape superseded by people-and-relationships)
- [ancestors](ancestors/spec.md) — spouses (and the root) can show their own ancestry above their card
- [people-and-relationships](people-and-relationships/spec.md) — normalized `people`/`marriages`/`parentage` store, replacing the nested tree literal
- [collapse-parents](collapse-parents/spec.md) — every node with a parent gets a toggle to collapse that parent generation, not just spouses/root
- [persistence](persistence/spec.md) — move from the static `familyData.js` module to a local SQLite database (Drizzle) behind Next.js, plus file storage for scanned photos
- [person-details](person-details/spec.md) — clickable name opens a slide-in panel with an editable Markdown bio and a photo gallery, including inline image upload into the Markdown
- [bio-editor](bio-editor/spec.md) — replace the raw-Markdown textarea with MDXEditor, a WYSIWYG editor, for the bio edit mode
- [accounts-and-trees](accounts-and-trees/spec.md) — user accounts (email+password, Google, silent upgradeable guests) and multi-tree support with owner/editor/viewer sharing (multi-tree data model superseded by multiple_trees; auth/sharing still future work)
- [edit-identity](edit-identity/spec.md) — edit a person's name, birth year, and death year from the panel, patching the already-rendered tree since it isn't deduped by person id
- [link-relationships](link-relationships/spec.md) — "Link to" control in the panel's Actions section to connect two existing people as child-of/parent-of/spouse-of
- [unlink-from](unlink-from/spec.md) — "Unlink from" control beside "Link to" to remove a parent/child/spouse relationship without deleting either person
- [multiple_trees](multiple_trees/spec.md) — an account can own more than one tree, with a header switcher + create/rename/delete, no auth yet
- [profile-photo](profile-photo/spec.md) — a designated profile photo per person (upload new or pick from their existing gallery), shown as an avatar on tree cards and the panel header
- [vercel provisioning](vercel/vercel%20provisioning) — Terraform-managed Vercel project (dev/prod envs, Blob for photos, Supabase for DB + auth), staying on the Hobby plan
- [cost-saving](cost-saving/spec.md) — to-dos for keeping the AWS bill low: budget alert, photo thumbnails and caching, optional dev auto-build off, plus prod database recovery
- [photo-access](aaatodo/photo-access/spec.md) — to-do before going online: check that the signed-in user may see a photo before serving it
- [aws-app-code](aws-app-code/spec.md) — to-do: move the app from SQLite and local disk to DynamoDB and S3 so it can run on Amplify (login deferred)
- [login](aaatodo/login/spec.md) — to-do: Cognito sign-in (email and Google) and private, shared or public trees with owner/editor/viewer roles; guest users later
