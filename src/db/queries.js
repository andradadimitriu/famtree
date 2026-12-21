// Reads trees back into the normalized people/marriages/parentage shape
// familyGraph.js's buildFamilyTree expects. Every read is scoped to one
// tree — see specs/multiple_trees/spec.md.

import { GetCommand } from '@aws-sdk/lib-dynamodb'
import { awsConfig } from '../aws/config.js'
import { dynamo } from '../aws/dynamo.js'
import { photoUrl } from '../lib/photoUrl.js'
import { UserError } from '../lib/userError.js'
import { loadRows, photoKey, queryAll } from './items.js'

// No auth yet — a single hardcoded account every tree belongs to, same
// spirit as the old hardcoded `rootId` constant it replaces. See
// specs/multiple_trees/spec.md.
export const CURRENT_ACCOUNT_ID = '0ff98d92-3c25-44c2-b4b1-31ccaa1de738'

// The account's trees, newest first.
export async function listTrees() {
  const items = await queryAll(awsConfig().treesTable, 'ownerId', CURRENT_ACCOUNT_ID)
  return items
    .map(({ id, name, createdAt }) => ({ id, name, createdAt: new Date(createdAt) }))
    .sort((a, b) => b.createdAt - a.createdAt)
}

// The current account's tree with this id, or undefined, whether it doesn't
// exist or belongs to someone else. Every way into a tree goes through here
// or `requireTree`, so this is where login will take effect.
export async function getTree(treeId) {
  const { Item } = await dynamo().send(
    new GetCommand({
      TableName: awsConfig().treesTable,
      Key: { ownerId: CURRENT_ACCOUNT_ID, id: treeId },
      ConsistentRead: true,
    }),
  )
  return Item
}

export async function requireTree(treeId) {
  const tree = await getTree(treeId)
  if (!tree) throw new UserError('Tree not found.')
  return tree
}

// Null while nobody is set as the root, or if a tree was only half deleted
// and that person is already gone.
function getRootId(tree, people) {
  return people.some((p) => p.id === tree?.rootPersonId) ? tree.rootPersonId : null
}

function getProfilePhotoUrl(treeId, person) {
  return person.profilePhotoId ? photoUrl(treeId, person.profilePhotoId) : undefined
}

export function toTreeData(treeId, { people, marriages, parentage }) {
  return {
    people: Object.fromEntries(
      people.map((p) => [
        p.id,
        { name: p.name, born: p.born ?? undefined, profilePhotoUrl: getProfilePhotoUrl(treeId, p) },
      ]),
    ),
    marriages: marriages.map((m) => ({ id: m.id, spouses: [m.spouse1Id, m.spouse2Id].filter(Boolean) })),
    parentage: parentage.map(({ marriageId, childId }) => ({ marriageId, childId })),
  }
}

// The people/marriages/parentage shape `buildFamilyTree` consumes — pulled
// out so mutations in actions.js can hand the client the same shape back
// after a structural edit (add/delete a person), without waiting on props
// to refresh via Next's own revalidation. See specs/add-remove-people/spec.md.
export async function getTreeData(treeId) {
  return toTreeData(treeId, await loadRows(treeId))
}

export async function getFamilyData(treeId) {
  const [tree, rows] = await Promise.all([getTree(treeId), loadRows(treeId)])
  return {
    ...toTreeData(treeId, rows),
    rootId: getRootId(tree, rows.people),
    peopleDetails: getPeopleDetails(treeId, rows),
  }
}

export async function getPhoto(treeId, photoId) {
  const { Item } = await dynamo().send(
    new GetCommand({
      TableName: awsConfig().treeDataTable,
      Key: { treeId, sortKey: photoKey(photoId) },
      ConsistentRead: true,
    }),
  )
  return Item
}

// Flat, id-keyed bio/photo data — kept separate from the nested tree
// `buildFamilyTree` produces, since that tree isn't deduped by person id
// and is only ever built once client-side. See specs/person-details/spec.md.
function getPeopleDetails(treeId, { people, photos }) {
  const photosByPerson = {}
  photos.forEach((photo) => {
    if (!photo.personId) return
    ;(photosByPerson[photo.personId] ??= []).push({
      id: photo.id,
      url: photoUrl(treeId, photo.id),
      caption: photo.caption ?? undefined,
    })
  })

  return Object.fromEntries(
    people.map((p) => [
      p.id,
      {
        name: p.name,
        born: p.born ?? undefined,
        died: p.died ?? undefined,
        bio: p.bio ?? '',
        photos: photosByPerson[p.id] ?? [],
        profilePhotoId: p.profilePhotoId ?? undefined,
        profilePhotoUrl: getProfilePhotoUrl(treeId, p),
      },
    ]),
  )
}
