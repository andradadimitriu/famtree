'use server'

// Mutations for the person detail panel. No auth — this assumes a single
// local user, per specs/persistence/spec.md. See specs/person-details/spec.md.
// Every mutation below is scoped to a `treeId` — see
// specs/multiple_trees/spec.md.

import { and, eq, or } from 'drizzle-orm'
import { revalidatePath } from 'next/cache'
import { db } from './client.js'
import { people, marriages, parentage, photos, trees } from './schema.js'
import { savePhotoFile, deletePhotoFile } from '../storage/photos.js'
import { parsePartialDate } from '../lib/partialDate.js'
import { getParentState, findMarriage, findIncompleteMarriage, marriageHasChildren } from '../lib/parentState.js'
import { getTreeData, getTree, CURRENT_ACCOUNT_ID } from './queries.js'

// Composite ids (`spouse1Id-spouse2Id`) match the sample data's own
// convention — see specs/people-and-relationships/spec.md. A collision
// (two different marriages that would compute the same base id) is an
// accepted rough edge elsewhere in this codebase; disambiguated here
// with a numeric suffix rather than left to silently clash. Shared by
// linkPerson and unlinkPerson — both create or reuse an incomplete
// marriage the same way.
function makeMarriageId(marriageRows, spouse1Id, spouse2Id) {
  const base = `${spouse1Id}-${spouse2Id ?? 'unknown'}`
  let id = base
  let suffix = 2
  while (marriageRows.some((m) => m.id === id)) {
    id = `${base}-${suffix}`
    suffix += 1
  }
  return id
}

function createMarriage(treeId, marriageRows, spouse1Id, spouse2Id) {
  const id = makeMarriageId(marriageRows, spouse1Id, spouse2Id)
  db.insert(marriages).values({ id, treeId, spouse1Id, spouse2Id: spouse2Id ?? null }).run()
  return id
}

function fillGap(treeId, marriageId, spouseId) {
  db.update(marriages)
    .set({ spouse2Id: spouseId })
    .where(and(eq(marriages.treeId, treeId), eq(marriages.id, marriageId)))
    .run()
}

// A person has at most one parentage row as a child (see
// specs/people-and-relationships/spec.md), so this is always either a
// fresh insert or a reassignment of that one existing row.
function setChildMarriage(treeId, parentageRows, childId, marriageId) {
  const hasExisting = parentageRows.some((p) => p.childId === childId)
  if (hasExisting) {
    db.update(parentage)
      .set({ marriageId })
      .where(and(eq(parentage.treeId, treeId), eq(parentage.childId, childId)))
      .run()
  } else {
    db.insert(parentage).values({ treeId, marriageId, childId }).run()
  }
}

export async function updatePersonBio(treeId, personId, _prevState, formData) {
  const bio = formData.get('bio')?.toString() ?? ''
  db.update(people)
    .set({ bio })
    .where(and(eq(people.treeId, treeId), eq(people.id, personId)))
    .run()
  revalidatePath(`/trees/${treeId}`)
  return { error: null }
}

// Name/born are also baked into FamilyTree.jsx's client-side hierarchy
// data, which this write alone doesn't reach — the caller patches that
// tree directly once this resolves. See specs/edit-identity/spec.md.
export async function updatePersonIdentity(treeId, personId, _prevState, formData) {
  const name = formData.get('name')?.toString().trim() ?? ''
  if (!name) {
    return { error: 'Name is required' }
  }

  const bornResult = parsePartialDate(formData.get('born'))
  if (bornResult.error) return { error: bornResult.error }

  const diedResult = parsePartialDate(formData.get('died'))
  if (diedResult.error) return { error: diedResult.error }

  db.update(people)
    .set({ name, born: bornResult.value, died: diedResult.value })
    .where(and(eq(people.treeId, treeId), eq(people.id, personId)))
    .run()
  revalidatePath(`/trees/${treeId}`)
  return { error: null }
}

// Accepts one or more `file` entries (the gallery form's input allows
// multi-select; the inline insert-image flow in the Markdown editor
// always sends exactly one). Returns the created photos, not just an
// error — the inline flow calls this directly (not through a <form>) and
// needs the URL back to splice into the editor. See
// specs/person-details/spec.md.
export async function uploadPersonPhoto(treeId, personId, _prevState, formData) {
  const files = formData.getAll('file').filter((file) => file instanceof File && file.size > 0)
  const caption = formData.get('caption')?.toString() || null

  if (files.length === 0) {
    return { error: 'No file provided', photos: [] }
  }

  const uploaded = []
  let error = null
  for (const file of files) {
    try {
      const filePath = await savePhotoFile(personId, file)
      const [photo] = db.insert(photos).values({ treeId, personId, filePath, caption }).returning().all()
      uploaded.push({ id: photo.id, url: `/photos/${photo.id}`, caption })
    } catch (err) {
      error =
        uploaded.length > 0
          ? `Uploaded ${uploaded.length} of ${files.length} — ${err.message}`
          : err.message
      break
    }
  }

  revalidatePath(`/trees/${treeId}`)
  return { error, photos: uploaded }
}

export async function deletePersonPhoto(treeId, photoId) {
  const photo = db
    .select()
    .from(photos)
    .where(and(eq(photos.treeId, treeId), eq(photos.id, photoId)))
    .get()
  if (!photo) return

  // Deleting a photo currently set as its person's profile photo would
  // otherwise leave `people.profilePhotoId` pointing at a row that no
  // longer exists — violating the FK (foreign_keys=ON) the moment the
  // row below is deleted. Clear it first. See specs/profile-photo/spec.md.
  if (photo.personId) {
    const person = db
      .select()
      .from(people)
      .where(and(eq(people.treeId, treeId), eq(people.id, photo.personId)))
      .get()
    if (person?.profilePhotoId === photoId) {
      db.update(people)
        .set({ profilePhotoId: null })
        .where(and(eq(people.treeId, treeId), eq(people.id, photo.personId)))
        .run()
    }
  }

  db.delete(photos).where(and(eq(photos.treeId, treeId), eq(photos.id, photoId))).run()
  await deletePhotoFile(photo.filePath)
  revalidatePath(`/trees/${treeId}`)
}

// Sets (or, with `photoId` null, clears) which of a person's own photos
// is their profile photo — the avatar shown on their tree card and panel
// heading. `photoId` must belong to this exact person (never a marriage
// photo or someone else's) — see specs/profile-photo/spec.md.
// `profilePhotoUrl` is also baked into FamilyTree.jsx's client-side
// hierarchy, which this write alone doesn't reach — the caller patches
// that tree directly once this resolves, same as updatePersonIdentity.
export async function setProfilePhoto(treeId, personId, photoId) {
  if (photoId == null) {
    db.update(people)
      .set({ profilePhotoId: null })
      .where(and(eq(people.treeId, treeId), eq(people.id, personId)))
      .run()
    revalidatePath(`/trees/${treeId}`)
    return { error: null, profilePhotoUrl: undefined }
  }

  const photo = db
    .select()
    .from(photos)
    .where(and(eq(photos.treeId, treeId), eq(photos.id, photoId)))
    .get()
  if (!photo || photo.personId !== personId) {
    return { error: 'Choose a photo already uploaded for this person.' }
  }

  db.update(people)
    .set({ profilePhotoId: photoId })
    .where(and(eq(people.treeId, treeId), eq(people.id, personId)))
    .run()
  revalidatePath(`/trees/${treeId}`)
  return { error: null, profilePhotoUrl: `/photos/${photoId}` }
}

// Inserts a standalone person with no marriages/parentage — the family
// tree renders anyone not reachable from the root as their own small tree
// below everyone else (see `findDisconnectedGroups`), so a brand-new
// person shows up immediately without needing to be linked to anyone
// first. See specs/add-remove-people/spec.md. If this tree has no root
// yet (a brand-new, empty tree — see specs/multiple_trees/spec.md "Empty
// trees"), this first person becomes it.
export async function createPerson(treeId, _prevState, formData) {
  const name = formData.get('name')?.toString().trim() ?? ''
  if (!name) {
    return { error: 'Name is required' }
  }

  const bornResult = parsePartialDate(formData.get('born'))
  if (bornResult.error) return { error: bornResult.error }

  const diedResult = parsePartialDate(formData.get('died'))
  if (diedResult.error) return { error: diedResult.error }

  const id = crypto.randomUUID()
  db.insert(people).values({ id, treeId, name, born: bornResult.value, died: diedResult.value }).run()

  const tree = getTree(treeId)
  const rootPersonId = tree && tree.rootPersonId !== null ? tree.rootPersonId : id
  if (tree && tree.rootPersonId === null) {
    db.update(trees).set({ rootPersonId: id }).where(eq(trees.id, treeId)).run()
  }

  revalidatePath(`/trees/${treeId}`)
  return { error: null, rootId: rootPersonId, ...getTreeData(treeId) }
}

// Deletes a person, unlinking (not cascading into) anyone they were
// related to — their spouse, children, and parents all remain in the
// tree, only the connections to this person are removed. See
// specs/add-remove-people/spec.md.
export async function deletePerson(treeId, personId) {
  const tree = getTree(treeId)
  if (personId === tree?.rootPersonId) {
    return { error: 'Cannot delete the root person.' }
  }

  const person = db
    .select()
    .from(people)
    .where(and(eq(people.treeId, treeId), eq(people.id, personId)))
    .get()
  if (!person) {
    return { error: 'Person not found.' }
  }

  // Clear the person's own profilePhotoId before their photos are
  // deleted below — otherwise deleting whichever photo it points at
  // violates the FK (foreign_keys=ON) before the person row itself goes.
  // See specs/profile-photo/spec.md.
  if (person.profilePhotoId) {
    db.update(people)
      .set({ profilePhotoId: null })
      .where(and(eq(people.treeId, treeId), eq(people.id, personId)))
      .run()
  }

  const ownPhotos = db
    .select()
    .from(photos)
    .where(and(eq(photos.treeId, treeId), eq(photos.personId, personId)))
    .all()
  for (const photo of ownPhotos) {
    await deletePhotoFile(photo.filePath)
  }
  db.delete(photos).where(and(eq(photos.treeId, treeId), eq(photos.personId, personId))).run()

  // Unlinks this person from their own parents — harmless on its own,
  // doesn't touch the parents or any siblings.
  db.delete(parentage).where(and(eq(parentage.treeId, treeId), eq(parentage.childId, personId))).run()

  const ownMarriages = db
    .select()
    .from(marriages)
    .where(
      and(eq(marriages.treeId, treeId), or(eq(marriages.spouse1Id, personId), eq(marriages.spouse2Id, personId))),
    )
    .all()

  for (const marriage of ownMarriages) {
    const isSpouse1 = marriage.spouse1Id === personId
    const otherSpouseId = isSpouse1 ? marriage.spouse2Id : marriage.spouse1Id

    if (otherSpouseId) {
      // The marriage (and any children from it) survive with just the
      // remaining spouse — promote them into spouse1Id if that's the slot
      // being vacated, since spouse1Id can't be null.
      const update = isSpouse1 ? { spouse1Id: otherSpouseId, spouse2Id: null } : { spouse2Id: null }
      db.update(marriages)
        .set(update)
        .where(and(eq(marriages.treeId, treeId), eq(marriages.id, marriage.id)))
        .run()
    } else {
      // This person was the only recorded spouse — nothing else can anchor
      // the marriage once they're gone. Any children lose their link to
      // this parent (the children themselves aren't deleted).
      const marriagePhotos = db
        .select()
        .from(photos)
        .where(and(eq(photos.treeId, treeId), eq(photos.marriageId, marriage.id)))
        .all()
      for (const photo of marriagePhotos) {
        await deletePhotoFile(photo.filePath)
      }
      db.delete(photos).where(and(eq(photos.treeId, treeId), eq(photos.marriageId, marriage.id))).run()
      db.delete(parentage).where(and(eq(parentage.treeId, treeId), eq(parentage.marriageId, marriage.id))).run()
      db.delete(marriages).where(and(eq(marriages.treeId, treeId), eq(marriages.id, marriage.id))).run()
    }
  }

  db.delete(people).where(and(eq(people.treeId, treeId), eq(people.id, personId))).run()

  revalidatePath(`/trees/${treeId}`)
  return { error: null, ...getTreeData(treeId) }
}

// Connects two existing people as child-of/parent-of/spouse-of, applying
// the "never create a marriage duplicating one that already exists" rule
// from specs/link-relationships/spec.md before creating or filling one.
// `formData` always carries `relationship`, plus fields specific to it:
// `parent1Id`/`parent2Id` (child-of, no recorded parent yet),
// `otherParentId` (child-of, one recorded parent), `childId` (parent-of),
// or `spouseId` (spouse-of).
export async function linkPerson(treeId, personId, _prevState, formData) {
  const relationship = formData.get('relationship')?.toString() ?? ''

  const person = db
    .select()
    .from(people)
    .where(and(eq(people.treeId, treeId), eq(people.id, personId)))
    .get()
  if (!person) return { error: 'Person not found.' }

  const treeData = getTreeData(treeId)
  const { marriages: marriageRows, parentage: parentageRows } = treeData

  const personExists = (id) => Boolean(id) && id in treeData.people

  if (relationship === 'child-of') {
    const state = getParentState(personId, marriageRows, parentageRows)
    if (state.state === 'two') {
      return { error: `${person.name} already has two parents.` }
    }

    if (state.state === 'none') {
      const parent1Id = formData.get('parent1Id')?.toString() ?? ''
      const parent2Id = formData.get('parent2Id')?.toString() || null
      if (!personExists(parent1Id) || parent1Id === personId) {
        return { error: 'Choose a valid first parent.' }
      }
      if (parent2Id && (!personExists(parent2Id) || parent2Id === personId || parent2Id === parent1Id)) {
        return { error: 'Choose a valid second parent.' }
      }

      let marriageId
      if (parent2Id) {
        const existing = findMarriage(marriageRows, parent1Id, parent2Id)
        marriageId = existing ? existing.id : createMarriage(treeId, marriageRows, parent1Id, parent2Id)
      } else {
        const existing = findIncompleteMarriage(marriageRows, parent1Id)
        marriageId = existing ? existing.id : createMarriage(treeId, marriageRows, parent1Id, null)
      }
      setChildMarriage(treeId, parentageRows, personId, marriageId)
    } else {
      const otherParentId = formData.get('otherParentId')?.toString() ?? ''
      const knownParentId = state.knownParentId
      if (!personExists(otherParentId) || otherParentId === personId || otherParentId === knownParentId) {
        return { error: 'Choose a valid other parent.' }
      }

      const existingPair = findMarriage(marriageRows, knownParentId, otherParentId)
      if (existingPair) {
        setChildMarriage(treeId, parentageRows, personId, existingPair.id)
      } else if (!marriageHasChildren(state.marriageId, parentageRows, personId)) {
        fillGap(treeId, state.marriageId, otherParentId)
      } else {
        setChildMarriage(
          treeId,
          parentageRows,
          personId,
          createMarriage(treeId, marriageRows, knownParentId, otherParentId),
        )
      }
    }
  } else if (relationship === 'parent-of') {
    const childId = formData.get('childId')?.toString() ?? ''
    if (!personExists(childId) || childId === personId) {
      return { error: 'Choose a valid child.' }
    }

    const state = getParentState(childId, marriageRows, parentageRows)
    if (state.state === 'two') {
      return { error: 'That person already has two parents.' }
    }

    if (state.state === 'none') {
      const existing = findIncompleteMarriage(marriageRows, personId)
      setChildMarriage(
        treeId,
        parentageRows,
        childId,
        existing ? existing.id : createMarriage(treeId, marriageRows, personId, null),
      )
    } else {
      const knownParentId = state.knownParentId
      if (knownParentId === personId) {
        return { error: `${person.name} is already a parent of that person.` }
      }

      const existingPair = findMarriage(marriageRows, knownParentId, personId)
      if (existingPair) {
        setChildMarriage(treeId, parentageRows, childId, existingPair.id)
      } else if (!marriageHasChildren(state.marriageId, parentageRows, childId)) {
        fillGap(treeId, state.marriageId, personId)
      } else {
        setChildMarriage(
          treeId,
          parentageRows,
          childId,
          createMarriage(treeId, marriageRows, knownParentId, personId),
        )
      }
    }
  } else if (relationship === 'spouse-of') {
    const spouseId = formData.get('spouseId')?.toString() ?? ''
    if (!personExists(spouseId) || spouseId === personId) {
      return { error: 'Choose a valid spouse.' }
    }
    if (findMarriage(marriageRows, personId, spouseId)) {
      return { error: `${person.name} is already married to that person.` }
    }

    const existing = findIncompleteMarriage(marriageRows, personId)
    if (existing && !marriageHasChildren(existing.id, parentageRows, null)) {
      fillGap(treeId, existing.id, spouseId)
    } else {
      createMarriage(treeId, marriageRows, personId, spouseId)
    }
  } else {
    return { error: 'Choose a relationship.' }
  }

  revalidatePath(`/trees/${treeId}`)
  return { error: null, ...getTreeData(treeId) }
}

// Removes a parent/child/spouse relationship `personId` has, without
// deleting either person — the undo path specs/link-relationships/spec.md
// deliberately left out ("Child of" disables once two parents are
// recorded, with no way back short of deleting someone). Every branch
// reduces to one primitive: detach a child from one of its (up to two)
// parents, keeping the other parent (if any) by reusing or creating an
// incomplete marriage for them — see specs/unlink-from/spec.md. `formData`
// always carries `category` (`'parents' | 'children' | 'spouse'`), plus
// `removeParentId` (parents, one or two values), `childId` (children), or
// `spouseId` plus an optional `keepParentId` (spouse, required only when
// that marriage has children).
export async function unlinkPerson(treeId, personId, _prevState, formData) {
  const category = formData.get('category')?.toString() ?? ''

  const person = db
    .select()
    .from(people)
    .where(and(eq(people.treeId, treeId), eq(people.id, personId)))
    .get()
  if (!person) return { error: 'Person not found.' }

  const treeData = getTreeData(treeId)
  const { marriages: marriageRows, parentage: parentageRows } = treeData

  // The shared primitive: child `childId` was on `marriageId`; `keptParentId`
  // is the other spouse on that marriage, if any. Reassigns the child to a
  // reused/new incomplete marriage for the kept parent, or — if there was
  // no other parent — just drops the child's parentage row entirely.
  function detachChildFromParent(childId, keptParentId) {
    if (keptParentId) {
      const existing = findIncompleteMarriage(marriageRows, keptParentId)
      const newMarriageId = existing ? existing.id : createMarriage(treeId, marriageRows, keptParentId, null)
      setChildMarriage(treeId, parentageRows, childId, newMarriageId)
    } else {
      db.delete(parentage).where(and(eq(parentage.treeId, treeId), eq(parentage.childId, childId))).run()
    }
  }

  if (category === 'parents') {
    const row = parentageRows.find((p) => p.childId === personId)
    if (!row) return { error: `${person.name} has no recorded parents.` }
    const marriage = marriageRows.find((m) => m.id === row.marriageId)

    const removeIds = [...new Set(formData.getAll('removeParentId').map(String))]
    if (removeIds.length === 0 || !removeIds.every((id) => marriage.spouses.includes(id))) {
      return { error: 'Choose at least one recorded parent to unlink.' }
    }

    if (removeIds.length === marriage.spouses.length) {
      db.delete(parentage).where(and(eq(parentage.treeId, treeId), eq(parentage.childId, personId))).run()
    } else {
      const keptId = marriage.spouses.find((id) => id !== removeIds[0])
      detachChildFromParent(personId, keptId)
    }
  } else if (category === 'children') {
    const childId = formData.get('childId')?.toString() ?? ''
    const row = parentageRows.find((p) => p.childId === childId)
    const childMarriage = row && marriageRows.find((m) => m.id === row.marriageId)
    if (!childMarriage || !childMarriage.spouses.includes(personId)) {
      return { error: 'Choose a valid child.' }
    }

    const otherParentId = childMarriage.spouses.find((id) => id !== personId)
    detachChildFromParent(childId, otherParentId)
  } else if (category === 'spouse') {
    const spouseId = formData.get('spouseId')?.toString() ?? ''
    const marriage = findMarriage(marriageRows, personId, spouseId)
    if (!marriage || marriage.spouses.length !== 2) {
      return { error: 'Choose a valid spouse.' }
    }

    const children = parentageRows.filter((p) => p.marriageId === marriage.id)
    if (children.length > 0) {
      const keepParentId = formData.get('keepParentId')?.toString() ?? ''
      if (keepParentId !== personId && keepParentId !== spouseId) {
        return { error: 'Choose which parent keeps the children.' }
      }
      const existing = findIncompleteMarriage(marriageRows, keepParentId)
      const newMarriageId = existing ? existing.id : createMarriage(treeId, marriageRows, keepParentId, null)
      children.forEach((row) => setChildMarriage(treeId, parentageRows, row.childId, newMarriageId))
    }

    const marriagePhotos = db
      .select()
      .from(photos)
      .where(and(eq(photos.treeId, treeId), eq(photos.marriageId, marriage.id)))
      .all()
    for (const photo of marriagePhotos) {
      await deletePhotoFile(photo.filePath)
    }
    db.delete(photos).where(and(eq(photos.treeId, treeId), eq(photos.marriageId, marriage.id))).run()
    db.delete(parentage).where(and(eq(parentage.treeId, treeId), eq(parentage.marriageId, marriage.id))).run()
    db.delete(marriages).where(and(eq(marriages.treeId, treeId), eq(marriages.id, marriage.id))).run()
  } else {
    return { error: 'Choose what to unlink.' }
  }

  revalidatePath(`/trees/${treeId}`)
  return { error: null, ...getTreeData(treeId) }
}

// --- Tree-level mutations — see specs/multiple_trees/spec.md "Mutations" ---

export async function createTree(_prevState, formData) {
  const name = formData.get('name')?.toString().trim() ?? ''
  if (!name) {
    return { error: 'Name is required', tree: null }
  }

  const id = crypto.randomUUID()
  db.insert(trees).values({ id, name, ownerId: CURRENT_ACCOUNT_ID, rootPersonId: null, createdAt: new Date() }).run()
  revalidatePath('/')
  return { error: null, tree: { id, name } }
}

export async function renameTree(treeId, _prevState, formData) {
  const name = formData.get('name')?.toString().trim() ?? ''
  if (!name) {
    return { error: 'Name is required' }
  }

  const tree = getTree(treeId)
  if (!tree || tree.ownerId !== CURRENT_ACCOUNT_ID) {
    return { error: 'Tree not found.' }
  }

  db.update(trees).set({ name }).where(eq(trees.id, treeId)).run()
  revalidatePath('/')
  return { error: null }
}

export async function deleteTree(treeId) {
  const tree = getTree(treeId)
  if (!tree || tree.ownerId !== CURRENT_ACCOUNT_ID) {
    return { error: 'Tree not found.' }
  }

  // Clear every person's profilePhotoId before their photos are deleted
  // below — same FK-ordering reason deletePerson/deletePersonPhoto already
  // guard against (foreign_keys=ON): dropping a photos row that's still
  // someone's profile photo would violate the FK. See
  // specs/profile-photo/spec.md and specs/multiple_trees/spec.md.
  db.update(people).set({ profilePhotoId: null }).where(eq(people.treeId, treeId)).run()

  const treePhotos = db.select().from(photos).where(eq(photos.treeId, treeId)).all()
  for (const photo of treePhotos) {
    await deletePhotoFile(photo.filePath)
  }
  db.delete(photos).where(eq(photos.treeId, treeId)).run()
  db.delete(parentage).where(eq(parentage.treeId, treeId)).run()
  db.delete(marriages).where(eq(marriages.treeId, treeId)).run()
  db.delete(people).where(eq(people.treeId, treeId)).run()
  db.delete(trees).where(eq(trees.id, treeId)).run()

  revalidatePath('/')
  return { error: null }
}
