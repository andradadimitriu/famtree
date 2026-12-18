// Reads the SQLite tables back into the normalized
// people/marriages/parentage shape familyGraph.js's buildFamilyTree
// expects — the same shape familyData.js used to export directly.
// See specs/persistence/spec.md. Every read below is scoped to one tree —
// see specs/multiple_trees/spec.md.

import { and, desc, eq, isNotNull } from 'drizzle-orm'
import { db } from './client.js'
import { people, marriages, parentage, photos, trees } from './schema.js'

// No auth yet — a single hardcoded account every tree belongs to, same
// spirit as the old hardcoded `rootId` constant it replaces. See
// specs/multiple_trees/spec.md.
export const CURRENT_ACCOUNT_ID = '0ff98d92-3c25-44c2-b4b1-31ccaa1de738'

export function listTrees() {
  return db
    .select({ id: trees.id, name: trees.name, createdAt: trees.createdAt })
    .from(trees)
    .where(eq(trees.ownerId, CURRENT_ACCOUNT_ID))
    .orderBy(desc(trees.createdAt))
    .all()
}

export function getTree(treeId) {
  return db.select().from(trees).where(eq(trees.id, treeId)).get()
}

// The people/marriages/parentage shape `buildFamilyTree` consumes — pulled
// out so mutations in actions.js can hand the client the same shape back
// after a structural edit (add/delete a person), without waiting on props
// to refresh via Next's own revalidation. See specs/add-remove-people/spec.md.
export function getTreeData(treeId) {
  const peopleRows = db.select().from(people).where(eq(people.treeId, treeId)).all()
  const marriageRows = db.select().from(marriages).where(eq(marriages.treeId, treeId)).all()
  const parentageRows = db.select().from(parentage).where(eq(parentage.treeId, treeId)).all()

  return {
    people: Object.fromEntries(
      peopleRows.map((p) => [
        p.id,
        {
          name: p.name,
          born: p.born ?? undefined,
          profilePhotoUrl: p.profilePhotoId ? `/photos/${p.profilePhotoId}` : undefined,
        },
      ]),
    ),
    marriages: marriageRows.map((m) => ({
      id: m.id,
      spouses: [m.spouse1Id, m.spouse2Id].filter(Boolean),
    })),
    parentage: parentageRows.map((p) => ({
      marriageId: p.marriageId,
      childId: p.childId,
    })),
  }
}

export function getFamilyData(treeId) {
  const tree = getTree(treeId)
  const peopleRows = db.select().from(people).where(eq(people.treeId, treeId)).all()

  return {
    ...getTreeData(treeId),
    rootId: tree?.rootPersonId ?? null,
    peopleDetails: getPeopleDetails(treeId, peopleRows),
  }
}

// Flat, id-keyed bio/photo data — kept separate from the nested tree
// `buildFamilyTree` produces, since that tree isn't deduped by person id
// and is only ever built once client-side. See specs/person-details/spec.md.
function getPeopleDetails(treeId, peopleRows) {
  const photoRows = db
    .select()
    .from(photos)
    .where(and(eq(photos.treeId, treeId), isNotNull(photos.personId)))
    .all()

  const photosByPerson = {}
  photoRows.forEach((photo) => {
    ;(photosByPerson[photo.personId] ??= []).push({
      id: photo.id,
      url: `/photos/${photo.id}`,
      caption: photo.caption ?? undefined,
    })
  })

  return Object.fromEntries(
    peopleRows.map((p) => [
      p.id,
      {
        name: p.name,
        born: p.born ?? undefined,
        died: p.died ?? undefined,
        bio: p.bio ?? '',
        photos: photosByPerson[p.id] ?? [],
        profilePhotoId: p.profilePhotoId ?? undefined,
        profilePhotoUrl: p.profilePhotoId ? `/photos/${p.profilePhotoId}` : undefined,
      },
    ]),
  )
}
