import { cache } from 'react'
import { redirect } from 'next/navigation'
import FamilyTree from '../../../src/components/FamilyTree'
import { getFamilyData, getTree } from '../../../src/db/queries'

// The DB is read fresh on every request rather than baked into a static
// build — relevant once there's an edit UI, but true from the start.
export const dynamic = 'force-dynamic'

// Both functions below need the tree; this reads it once per request.
const getCachedTree = cache(getTree)

// Overrides the layout's static "Family Tree" <title> with this tree's
// own name, same as TreeTitle.jsx does for the header's <h1>.
export async function generateMetadata({ params }) {
  const { treeId } = await params
  const tree = await getCachedTree(treeId)
  return { title: tree?.name ?? 'Family Tree' }
}

export default async function TreePage({ params }) {
  const { treeId } = await params
  const tree = await getCachedTree(treeId)
  if (!tree) {
    redirect('/')
  }

  const { people, marriages, parentage, rootId, peopleDetails } = await getFamilyData(treeId)

  return (
    <FamilyTree
      treeId={treeId}
      people={people}
      marriages={marriages}
      parentage={parentage}
      rootId={rootId}
      peopleDetails={peopleDetails}
    />
  )
}
