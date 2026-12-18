import { redirect } from 'next/navigation'
import FamilyTree from '../../../src/components/FamilyTree'
import { CURRENT_ACCOUNT_ID, getFamilyData, getTree } from '../../../src/db/queries'

// The DB is read fresh on every request rather than baked into a static
// build — relevant once there's an edit UI, but true from the start.
export const dynamic = 'force-dynamic'

// Overrides the layout's static "Family Tree" <title> with this tree's
// own name, same as TreeTitle.jsx does for the header's <h1>.
export async function generateMetadata({ params }) {
  const { treeId } = await params
  const tree = getTree(treeId)
  return { title: tree?.name ?? 'Family Tree' }
}

export default async function TreePage({ params }) {
  const { treeId } = await params
  const tree = getTree(treeId)
  if (!tree || tree.ownerId !== CURRENT_ACCOUNT_ID) {
    redirect('/')
  }

  const { people, marriages, parentage, rootId, peopleDetails } = getFamilyData(treeId)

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
