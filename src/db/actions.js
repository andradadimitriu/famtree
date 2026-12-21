'use server'

// Every change the app can make to a tree. No auth yet — see
// specs/todo/aws-app-code/spec.md "Later: login and access". Everything
// below is scoped to a `treeId` — see specs/multiple_trees/spec.md.
//
// The rules for what each edit changes live in src/lib/treeChanges.js, and
// saving it in src/db/changeTree.js.

import { revalidatePath } from 'next/cache'
import { savePhotoFile, deletePhotoFile } from '../storage/photos.js'
import { parsePartialDate } from '../lib/partialDate.js'
import { photoUrl } from '../lib/photoUrl.js'
import {
  planCreatePerson,
  planCreatePhoto,
  planDeletePerson,
  planDeletePhoto,
  planLink,
  planSetProfilePhoto,
  planUnlink,
} from '../lib/treeChanges.js'
import { UserError } from '../lib/userError.js'
import { changeTree, deleteWholeTree, insertTree, updatePerson, updateTree } from './changeTree.js'
import { getTreeData, requireTree } from './queries.js'

// Runs an action, passing problems the user can act on back to the form.
async function reportErrors(action) {
  try {
    return { error: null, ...(await action()) }
  } catch (err) {
    if (err instanceof UserError) return { error: err.message }
    throw err
  }
}

function readName(formData) {
  const name = formData.get('name')?.toString().trim() ?? ''
  if (!name) throw new UserError('Name is required')
  return name
}

function readDate(formData, field) {
  const { value, error } = parsePartialDate(formData.get(field))
  if (error) throw new UserError(error)
  return value
}

function readIdentity(formData) {
  return { name: readName(formData), born: readDate(formData, 'born'), died: readDate(formData, 'died') }
}

// Changes who is in the tree or how they're related, and returns the
// updated tree.
async function restructure(treeId, plan) {
  await changeTree(treeId, plan)
  revalidatePath(`/trees/${treeId}`)
  return getTreeData(treeId)
}

// DynamoDB items can be at most 400 KB, including everything else about the
// person.
const MAX_BIO_BYTES = 380 * 1024

export async function updatePersonBio(treeId, personId, _prevState, formData) {
  return reportErrors(async () => {
    const bio = formData.get('bio')?.toString() ?? ''
    if (Buffer.byteLength(bio) > MAX_BIO_BYTES) throw new UserError('This text is too long to save.')
    await updatePerson(treeId, personId, { bio })
    revalidatePath(`/trees/${treeId}`)
  })
}

// Name/born are also baked into FamilyTree.jsx's client-side hierarchy
// data, which this write alone doesn't reach — the caller patches that
// tree directly once this resolves. See specs/edit-identity/spec.md.
export async function updatePersonIdentity(treeId, personId, _prevState, formData) {
  return reportErrors(async () => {
    await updatePerson(treeId, personId, readIdentity(formData))
    revalidatePath(`/trees/${treeId}`)
  })
}

// Starts with the time, so that sorting by id is upload order.
function makePhotoId() {
  return `${Date.now().toString(36).padStart(9, '0')}-${crypto.randomUUID()}`
}

async function addPhoto(treeId, personId, file, caption) {
  const filePath = await savePhotoFile(personId, file)
  const id = makePhotoId()
  try {
    await changeTree(treeId, ({ people }) => planCreatePhoto(people, { id, personId, filePath, caption }))
  } catch (err) {
    // Only when it's certain nothing was saved: a leftover file is better
    // than a photo without one.
    if (err instanceof UserError) await deletePhotoFile(filePath)
    throw err
  }
  return { id, url: photoUrl(treeId, id), caption }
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
  const uploaded = []

  const { error } = await reportErrors(async () => {
    if (files.length === 0) throw new UserError('No file provided')
    await requireTree(treeId)
  })
  if (error) return { error, photos: uploaded }

  let uploadError = null
  for (const file of files) {
    try {
      uploaded.push(await addPhoto(treeId, personId, file, caption))
    } catch (err) {
      uploadError =
        uploaded.length > 0
          ? `Uploaded ${uploaded.length} of ${files.length} — ${err.message}`
          : err.message
      break
    }
  }

  revalidatePath(`/trees/${treeId}`)
  return { error: uploadError, photos: uploaded }
}

export async function deletePersonPhoto(treeId, photoId) {
  return reportErrors(async () => {
    await changeTree(treeId, ({ people, photos }) => planDeletePhoto(people, photos, photoId))
    revalidatePath(`/trees/${treeId}`)
  })
}

// Sets (or, with `photoId` null, clears) which of a person's own photos
// is their profile photo — the avatar shown on their tree card and panel
// heading. See specs/profile-photo/spec.md.
// `profilePhotoUrl` is also baked into FamilyTree.jsx's client-side
// hierarchy, which this write alone doesn't reach — the caller patches
// that tree directly once this resolves, same as updatePersonIdentity.
export async function setProfilePhoto(treeId, personId, photoId) {
  return reportErrors(async () => {
    await changeTree(treeId, ({ people, photos }) => planSetProfilePhoto(people, photos, personId, photoId ?? null))
    revalidatePath(`/trees/${treeId}`)
    return { profilePhotoUrl: photoId ? photoUrl(treeId, photoId) : undefined }
  })
}

// Inserts a standalone person with no marriages/parentage — the family
// tree renders anyone not reachable from the root as their own small tree
// below everyone else (see `findDisconnectedGroups`), so a brand-new
// person shows up immediately without needing to be linked to anyone
// first. See specs/add-remove-people/spec.md.
export async function createPerson(treeId, _prevState, formData) {
  return reportErrors(async () => {
    const person = { id: crypto.randomUUID(), ...readIdentity(formData) }
    let rootId
    const treeData = await restructure(treeId, ({ tree }) => {
      rootId = tree.rootPersonId ?? person.id
      return planCreatePerson(tree.rootPersonId, person)
    })
    return { rootId, ...treeData }
  })
}

export async function deletePerson(treeId, personId) {
  return reportErrors(() =>
    restructure(treeId, ({ tree, treeData, photos }) => planDeletePerson(treeData, photos, tree.rootPersonId, personId)),
  )
}

export async function linkPerson(treeId, personId, _prevState, formData) {
  const field = (name) => formData.get(name)?.toString() ?? ''
  const input = {
    relationship: field('relationship'),
    parent1Id: field('parent1Id'),
    parent2Id: field('parent2Id'),
    otherParentId: field('otherParentId'),
    childId: field('childId'),
    spouseId: field('spouseId'),
  }
  return reportErrors(() => restructure(treeId, ({ treeData }) => planLink(treeData, personId, input)))
}

export async function unlinkPerson(treeId, personId, _prevState, formData) {
  const field = (name) => formData.get(name)?.toString() ?? ''
  const input = {
    category: field('category'),
    removeParentIds: formData.getAll('removeParentId').map(String),
    childId: field('childId'),
    spouseId: field('spouseId'),
    keepParentId: field('keepParentId'),
  }
  return reportErrors(() =>
    restructure(treeId, ({ treeData, photos }) => planUnlink(treeData, photos, personId, input)),
  )
}

// --- Tree-level mutations — see specs/multiple_trees/spec.md "Mutations" ---

export async function createTree(_prevState, formData) {
  return reportErrors(async () => {
    const { id, name } = await insertTree(readName(formData))
    revalidatePath('/')
    return { tree: { id, name } }
  })
}

export async function renameTree(treeId, _prevState, formData) {
  return reportErrors(async () => {
    await updateTree(treeId, { name: readName(formData) })
    revalidatePath('/')
  })
}

export async function deleteTree(treeId) {
  return reportErrors(async () => {
    await deleteWholeTree(treeId)
    revalidatePath('/')
  })
}
