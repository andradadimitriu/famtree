// Decides what an edit to a tree changes, without touching the database.
// Each `plan*` function takes the tree as it is now and returns either
// `{ error }` or `{ changes }`, a list to be saved all-or-nothing by
// `changeTree` in src/db/changeTree.js. See specs/todo/aws-app-code/spec.md.
//
// `tree` is the `{ people, marriages, parentage }` shape from queries.js's
// getTreeData(), where `marriages` are `{ id, spouses }`. `people` and
// `photos` are the tree's stored items.
//
// Changes, each carrying everything needed to apply it:
//   { type: 'createMarriage', id, spouse1Id, spouse2Id }
//   { type: 'setSpouses', id, spouse1Id, spouse2Id }
//   { type: 'deleteMarriage', id }
//   { type: 'setParents', childId, marriageId, previousMarriageId }
//   { type: 'removeParents', childId, marriageId }
//   { type: 'createPhoto', id, personId, filePath, caption }
//   { type: 'deletePhoto', id, filePath }
//   { type: 'setProfilePhoto', personId, photoId }
//   { type: 'createPerson', id, name, born, died }
//   { type: 'deletePerson', id }
//   { type: 'setRoot', id }
// `spouse2Id`, `previousMarriageId`, `photoId`, `caption`, `born` and `died`
// are null when there is none.

import { getParentState, findMarriage, findIncompleteMarriage, marriageHasChildren } from './parentState.js'

// Composite ids (`spouse1Id-spouse2Id`) match the sample data's own
// convention — see specs/people-and-relationships/spec.md. A collision
// (two different marriages that would compute the same base id) is an
// accepted rough edge elsewhere in this codebase; disambiguated here
// with a numeric suffix rather than left to silently clash.
function makeMarriageId(marriages, spouse1Id, spouse2Id) {
  const base = `${spouse1Id}-${spouse2Id ?? 'unknown'}`
  let id = base
  let suffix = 2
  while (marriages.some((m) => m.id === id)) {
    id = `${base}-${suffix}`
    suffix += 1
  }
  return id
}

function createMarriage(tree, spouse1Id, spouse2Id) {
  return { type: 'createMarriage', id: makeMarriageId(tree.marriages, spouse1Id, spouse2Id), spouse1Id, spouse2Id }
}

// A person has at most one parentage row as a child (see
// specs/people-and-relationships/spec.md), so this either adds that row or
// replaces it.
function setParents(tree, childId, marriageId) {
  const previous = tree.parentage.find((p) => p.childId === childId)
  return { type: 'setParents', childId, marriageId, previousMarriageId: previous?.marriageId ?? null }
}

function removeParents({ childId, marriageId }) {
  return { type: 'removeParents', childId, marriageId }
}

// Puts `childIds` under the marriage recording only `parentId`, reusing one
// if it exists.
function moveToSingleParent(tree, childIds, parentId) {
  const existing = findIncompleteMarriage(tree.marriages, parentId)
  const created = existing ? null : createMarriage(tree, parentId, null)
  const marriageId = existing ? existing.id : created.id
  return [...(created ? [created] : []), ...childIds.map((childId) => setParents(tree, childId, marriageId))]
}

// Puts `childId` under the marriage of exactly these two parents, reusing
// one if it exists.
function moveToCouple(tree, childId, parent1Id, parent2Id) {
  const existing = findMarriage(tree.marriages, parent1Id, parent2Id)
  if (existing) return [setParents(tree, childId, existing.id)]
  const created = createMarriage(tree, parent1Id, parent2Id)
  return [created, setParents(tree, childId, created.id)]
}

// `state` is the child's getParentState() with one known parent. Fills that
// marriage's empty slot only if no sibling would silently gain a parent
// too, and the couple isn't already recorded.
function addSecondParent(tree, childId, state, newParentId) {
  const { marriageId, knownParentId } = state
  if (
    !findMarriage(tree.marriages, knownParentId, newParentId) &&
    !marriageHasChildren(marriageId, tree.parentage, childId)
  ) {
    return [{ type: 'setSpouses', id: marriageId, spouse1Id: knownParentId, spouse2Id: newParentId }]
  }
  return moveToCouple(tree, childId, knownParentId, newParentId)
}

// Deletes a marriage with the photos and parentage rows that point at it.
// Children in `movedChildIds` already have a new marriage.
function deleteMarriage(tree, photos, marriageId, movedChildIds = []) {
  return [
    ...photos.filter((photo) => photo.marriageId === marriageId).map(deletePhoto),
    ...tree.parentage
      .filter((p) => p.marriageId === marriageId && !movedChildIds.includes(p.childId))
      .map(removeParents),
    { type: 'deleteMarriage', id: marriageId },
  ]
}

function deletePhoto({ id, filePath }) {
  return { type: 'deletePhoto', id, filePath }
}

// Connects two existing people, applying the "never create a marriage
// duplicating one that already exists" rule from
// specs/link-relationships/spec.md. `input` carries `relationship`, plus
// `parent1Id`/`parent2Id` (child-of, no recorded parent yet),
// `otherParentId` (child-of, one recorded parent), `childId` (parent-of),
// or `spouseId` (spouse-of).
export function planLink(tree, personId, input) {
  const exists = (id) => Boolean(id) && Object.hasOwn(tree.people, id)
  if (!exists(personId)) return { error: 'Person not found.' }
  const { name } = tree.people[personId]

  if (input.relationship === 'child-of') {
    const state = getParentState(personId, tree.marriages, tree.parentage)
    if (state.state === 'two') {
      return { error: `${name} already has two parents.` }
    }

    if (state.state === 'one') {
      const { otherParentId } = input
      if (!exists(otherParentId) || otherParentId === personId || otherParentId === state.knownParentId) {
        return { error: 'Choose a valid other parent.' }
      }
      return { changes: addSecondParent(tree, personId, state, otherParentId) }
    }

    const { parent1Id, parent2Id } = input
    if (!exists(parent1Id) || parent1Id === personId) {
      return { error: 'Choose a valid first parent.' }
    }
    if (parent2Id && (!exists(parent2Id) || parent2Id === personId || parent2Id === parent1Id)) {
      return { error: 'Choose a valid second parent.' }
    }
    return {
      changes: parent2Id
        ? moveToCouple(tree, personId, parent1Id, parent2Id)
        : moveToSingleParent(tree, [personId], parent1Id),
    }
  }

  if (input.relationship === 'parent-of') {
    const { childId } = input
    if (!exists(childId) || childId === personId) {
      return { error: 'Choose a valid child.' }
    }

    const state = getParentState(childId, tree.marriages, tree.parentage)
    if (state.state === 'two') {
      return { error: 'That person already has two parents.' }
    }
    if (state.state === 'none') {
      return { changes: moveToSingleParent(tree, [childId], personId) }
    }
    if (state.knownParentId === personId) {
      return { error: `${name} is already a parent of that person.` }
    }
    return { changes: addSecondParent(tree, childId, state, personId) }
  }

  if (input.relationship === 'spouse-of') {
    const { spouseId } = input
    if (!exists(spouseId) || spouseId === personId) {
      return { error: 'Choose a valid spouse.' }
    }
    if (findMarriage(tree.marriages, personId, spouseId)) {
      return { error: `${name} is already married to that person.` }
    }

    const existing = findIncompleteMarriage(tree.marriages, personId)
    if (existing && !marriageHasChildren(existing.id, tree.parentage, null)) {
      return { changes: [{ type: 'setSpouses', id: existing.id, spouse1Id: personId, spouse2Id: spouseId }] }
    }
    return { changes: [createMarriage(tree, personId, spouseId)] }
  }

  return { error: 'Choose a relationship.' }
}

// Removes a parent/child/spouse relationship without deleting either
// person — see specs/unlink-from/spec.md. A child detached from one of two
// parents keeps the other. `input` carries `category` (`'parents' |
// 'children' | 'spouse'`), plus `removeParentIds` (parents, one or two),
// `childId` (children), or `spouseId` and, only when that marriage has
// children, `keepParentId` (spouse).
export function planUnlink(tree, photos, personId, input) {
  if (!Object.hasOwn(tree.people, personId)) return { error: 'Person not found.' }
  const { name } = tree.people[personId]

  if (input.category === 'parents') {
    const row = tree.parentage.find((p) => p.childId === personId)
    if (!row) return { error: `${name} has no recorded parents.` }

    const { spouses } = tree.marriages.find((m) => m.id === row.marriageId)
    const removeIds = [...new Set(input.removeParentIds)]
    if (removeIds.length === 0 || !removeIds.every((id) => spouses.includes(id))) {
      return { error: 'Choose at least one recorded parent to unlink.' }
    }

    const keptId = spouses.find((id) => !removeIds.includes(id))
    return { changes: keptId ? moveToSingleParent(tree, [personId], keptId) : [removeParents(row)] }
  }

  if (input.category === 'children') {
    const row = tree.parentage.find((p) => p.childId === input.childId)
    const marriage = row && tree.marriages.find((m) => m.id === row.marriageId)
    if (!marriage || !marriage.spouses.includes(personId)) {
      return { error: 'Choose a valid child.' }
    }

    const keptId = marriage.spouses.find((id) => id !== personId)
    return { changes: keptId ? moveToSingleParent(tree, [row.childId], keptId) : [removeParents(row)] }
  }

  if (input.category === 'spouse') {
    const { spouseId, keepParentId } = input
    const marriage = findMarriage(tree.marriages, personId, spouseId)
    if (!marriage || marriage.spouses.length !== 2) {
      return { error: 'Choose a valid spouse.' }
    }

    const childIds = tree.parentage.filter((p) => p.marriageId === marriage.id).map((p) => p.childId)
    if (childIds.length > 0 && !marriage.spouses.includes(keepParentId)) {
      return { error: 'Choose which parent keeps the children.' }
    }
    return {
      changes: [
        ...(childIds.length > 0 ? moveToSingleParent(tree, childIds, keepParentId) : []),
        ...deleteMarriage(tree, photos, marriage.id, childIds),
      ],
    }
  }

  return { error: 'Choose what to unlink.' }
}

// Deletes a person, unlinking (not cascading into) anyone they were related
// to — their spouse, children and parents all stay in the tree. See
// specs/add-remove-people/spec.md.
export function planDeletePerson(tree, photos, rootPersonId, personId) {
  if (personId === rootPersonId) return { error: 'Cannot delete the root person.' }
  if (!Object.hasOwn(tree.people, personId)) return { error: 'Person not found.' }

  const marriageChanges = tree.marriages
    .filter((m) => m.spouses.includes(personId))
    .flatMap((marriage) => {
      // The marriage, and any children from it, survive with the remaining
      // spouse, who always takes the first slot since that can't be empty.
      // With nobody left to anchor it, the marriage goes too.
      const remainingId = marriage.spouses.find((id) => id !== personId)
      return remainingId
        ? [{ type: 'setSpouses', id: marriage.id, spouse1Id: remainingId, spouse2Id: null }]
        : deleteMarriage(tree, photos, marriage.id, [personId])
    })

  return {
    changes: [
      ...photos.filter((photo) => photo.personId === personId).map(deletePhoto),
      ...tree.parentage.filter((p) => p.childId === personId).map(removeParents),
      ...marriageChanges,
      { type: 'deletePerson', id: personId },
    ],
  }
}

// `person` is `{ id, name, born, died }`. The first person in a tree becomes
// its root — see specs/multiple_trees/spec.md "Empty trees".
export function planCreatePerson(rootPersonId, person) {
  return {
    changes: [
      { type: 'createPerson', ...person },
      ...(rootPersonId === null ? [{ type: 'setRoot', id: person.id }] : []),
    ],
  }
}

// `photo` is `{ id, personId, filePath, caption }`.
export function planCreatePhoto(people, photo) {
  if (!people.some((p) => p.id === photo.personId)) return { error: 'Person not found.' }
  return { changes: [{ type: 'createPhoto', ...photo }] }
}

export function planDeletePhoto(people, photos, photoId) {
  const photo = photos.find((p) => p.id === photoId)
  if (!photo) return { error: 'Photo not found.' }
  return {
    changes: [
      ...people
        .filter((p) => p.profilePhotoId === photoId)
        .map((p) => ({ type: 'setProfilePhoto', personId: p.id, photoId: null })),
      deletePhoto(photo),
    ],
  }
}

// `photoId` null clears the profile photo. Otherwise it must belong to this
// exact person — see specs/profile-photo/spec.md.
export function planSetProfilePhoto(people, photos, personId, photoId) {
  if (!people.some((p) => p.id === personId)) return { error: 'Person not found.' }
  if (photoId !== null && !photos.some((p) => p.id === photoId && p.personId === personId)) {
    return { error: 'Choose a photo already uploaded for this person.' }
  }
  return { changes: [{ type: 'setProfilePhoto', personId, photoId }] }
}
