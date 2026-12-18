'use client'

// The header's title tracks whichever tree is currently open, falling
// back to the generic name when none matches (the brief moment on `/`
// before it resolves to a tree, or a stale/missing treeId). Shares the
// `useParams()` lookup pattern TreeSwitcher.jsx already uses.

import { useParams } from 'next/navigation'

export default function TreeTitle({ trees }) {
  const { treeId: currentTreeId } = useParams()
  const currentTree = trees.find((tree) => tree.id === currentTreeId)

  return <h1>{currentTree?.name ?? 'Family Tree'}</h1>
}
