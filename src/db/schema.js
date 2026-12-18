// Drizzle schema for the SQLite store. Mirrors the normalized
// people/marriages/parentage shape from specs/people-and-relationships,
// plus a `photos` table for scanned images. See specs/persistence/spec.md.
// Multi-tree support (accounts/trees, treeId on every table) added per
// specs/multiple_trees/spec.md.

import { sqliteTable, text, integer, primaryKey, foreignKey } from 'drizzle-orm/sqlite-core'

// Minimal stand-in for a signed-in user. No email, password, or auth
// fields here: this table only exists so `trees.ownerId` has something to
// point at. accounts-and-trees' auth work, when it lands, extends this
// table rather than replacing it.
export const accounts = sqliteTable('accounts', {
  id: text('id').primaryKey(),
  name: text('name'),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
})

export const trees = sqliteTable('trees', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  ownerId: text('owner_id')
    .notNull()
    .references(() => accounts.id),
  // Null until the tree's first person is added — see specs/multiple_trees
  // "Empty trees".
  rootPersonId: text('root_person_id'),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
})

// Ids are hand-picked slugs (`eleanor-whitfield`) for seeded/edited data,
// so they only need to be unique *within* a tree, not globally — two
// different trees can each have their own `john-smith`. That makes
// `(treeId, id)` the primary key, not `id` alone.
export const people = sqliteTable(
  'people',
  {
    id: text('id').notNull(),
    treeId: text('tree_id')
      .notNull()
      .references(() => trees.id),
    name: text('name').notNull(),
    // Partial-precision dates — "1930", "1930-06", or "1930-06-15" — see
    // src/lib/partialDate.js.
    born: text('born'),
    died: text('died'),
    bio: text('bio'), // Markdown source — see specs/person-details/spec.md
    // Which of this person's own `photos` rows (personId must match) is
    // shown as their avatar — see specs/profile-photo/spec.md. References
    // the bare `photos.id` (not a composite treeId+id pair) since that
    // stays a plain globally-unique autoincrement column — see `photos`
    // below.
    profilePhotoId: integer('profile_photo_id').references(() => photos.id),
  },
  (t) => ({ pk: primaryKey({ columns: [t.treeId, t.id] }) }),
)

// Because people ids are no longer globally unique, a bare
// spouse1Id/spouse2Id can't be resolved to one row without also knowing
// which tree it's in, so treeId is carried here directly (and on
// parentage/photos below) rather than left implicit.
export const marriages = sqliteTable(
  'marriages',
  {
    id: text('id').notNull(),
    treeId: text('tree_id')
      .notNull()
      .references(() => trees.id),
    spouse1Id: text('spouse1_id').notNull(),
    // Null when the other spouse is unknown/unrecorded.
    spouse2Id: text('spouse2_id'),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.treeId, t.id] }),
    spouse1Fk: foreignKey({
      columns: [t.treeId, t.spouse1Id],
      foreignColumns: [people.treeId, people.id],
    }),
    spouse2Fk: foreignKey({
      columns: [t.treeId, t.spouse2Id],
      foreignColumns: [people.treeId, people.id],
    }),
  }),
)

export const parentage = sqliteTable(
  'parentage',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    treeId: text('tree_id')
      .notNull()
      .references(() => trees.id),
    marriageId: text('marriage_id').notNull(),
    childId: text('child_id').notNull(),
  },
  (t) => ({
    marriageFk: foreignKey({
      columns: [t.treeId, t.marriageId],
      foreignColumns: [marriages.treeId, marriages.id],
    }),
    childFk: foreignKey({
      columns: [t.treeId, t.childId],
      foreignColumns: [people.treeId, people.id],
    }),
  }),
)

// `id` stays a plain globally-unique autoincrement column (not part of a
// composite key) — nothing elsewhere needs to resolve a photo by
// personId/marriageId alone across trees, only by its own id (see
// app/photos/[id]/route.js). treeId is still needed so the personId/
// marriageId columns below can be composite-FK'd, since those two IDs
// alone aren't globally unique.
// Exactly one of personId/marriageId is set per photo (a photo of a
// person, or of a couple) — enforced in application code, not here.
export const photos = sqliteTable(
  'photos',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    treeId: text('tree_id')
      .notNull()
      .references(() => trees.id),
    personId: text('person_id'),
    marriageId: text('marriage_id'),
    filePath: text('file_path').notNull(),
    caption: text('caption'),
    takenYear: integer('taken_year'),
  },
  (t) => ({
    personFk: foreignKey({
      columns: [t.treeId, t.personId],
      foreignColumns: [people.treeId, people.id],
    }),
    marriageFk: foreignKey({
      columns: [t.treeId, t.marriageId],
      foreignColumns: [marriages.treeId, marriages.id],
    }),
  }),
)
