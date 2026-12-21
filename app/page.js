import { redirect } from 'next/navigation'
import CreateFirstTreeForm from '../src/components/CreateFirstTreeForm'
import { listTrees } from '../src/db/queries'

// Resolver — see specs/multiple_trees/spec.md "Routing". Redirects to the
// account's most-recently-*created* tree, or prompts to create the first
// one if there are none yet.
export const dynamic = 'force-dynamic'

export default async function Home() {
  const trees = await listTrees()
  if (trees.length > 0) {
    redirect(`/trees/${trees[0].id}`)
  }

  return <CreateFirstTreeForm />
}
