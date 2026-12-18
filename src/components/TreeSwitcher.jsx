'use client'

// Header tree switcher + "+ New tree" — see specs/multiple_trees/spec.md
// "Header UI". Calls the tree Server Actions directly (same pattern
// FamilyTree.jsx already uses for createPerson: `await action(...)` in an
// event handler, no useActionState) and follows up with `router.refresh()`
// so the tree list — read by the server-rendered layout — stays in sync
// regardless of which route is currently open.

import { useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { createTree, renameTree, deleteTree } from '../db/actions'
import './TreeSwitcher.css'

export default function TreeSwitcher({ trees }) {
  const router = useRouter()
  const { treeId: currentTreeId } = useParams()

  const [isOpen, setIsOpen] = useState(false)

  const [isCreating, setIsCreating] = useState(false)
  const [createPending, setCreatePending] = useState(false)
  const [createError, setCreateError] = useState(null)
  const [newTreeName, setNewTreeName] = useState('')

  const [editingTreeId, setEditingTreeId] = useState(null)
  const [renameValue, setRenameValue] = useState('')
  const [renamePending, setRenamePending] = useState(false)
  const [renameError, setRenameError] = useState(null)

  const [confirmingDeleteId, setConfirmingDeleteId] = useState(null)
  const [deletePending, setDeletePending] = useState(false)
  const [deleteError, setDeleteError] = useState(null)

  const currentTree = trees.find((tree) => tree.id === currentTreeId)

  function closeMenu() {
    setIsOpen(false)
    setIsCreating(false)
    setEditingTreeId(null)
    setConfirmingDeleteId(null)
  }

  async function handleCreate(event) {
    event.preventDefault()
    setCreatePending(true)
    setCreateError(null)
    const formData = new FormData()
    formData.set('name', newTreeName)
    const result = await createTree(null, formData)
    setCreatePending(false)
    if (result.error) {
      setCreateError(result.error)
      return
    }
    setNewTreeName('')
    closeMenu()
    router.push(`/trees/${result.tree.id}`)
    router.refresh()
  }

  function startRenaming(tree) {
    setConfirmingDeleteId(null)
    setEditingTreeId(tree.id)
    setRenameValue(tree.name)
    setRenameError(null)
  }

  async function handleRename(event, treeId) {
    event.preventDefault()
    setRenamePending(true)
    setRenameError(null)
    const formData = new FormData()
    formData.set('name', renameValue)
    const result = await renameTree(treeId, null, formData)
    setRenamePending(false)
    if (result.error) {
      setRenameError(result.error)
      return
    }
    setEditingTreeId(null)
    router.refresh()
  }

  async function handleDelete(treeId) {
    setDeletePending(true)
    setDeleteError(null)
    const result = await deleteTree(treeId)
    setDeletePending(false)
    if (result.error) {
      setDeleteError(result.error)
      return
    }
    closeMenu()
    router.refresh()
    if (treeId === currentTreeId) {
      router.push('/')
    }
  }

  return (
    <div className="tree-switcher">
      <button type="button" className="tree-switcher__trigger" onClick={() => setIsOpen((open) => !open)}>
        {currentTree ? currentTree.name : 'My Trees'} ▾
      </button>
      {isOpen && (
        <div className="tree-switcher__menu">
          {trees.map((tree) => (
            <div className="tree-switcher__row" key={tree.id}>
              {editingTreeId === tree.id ? (
                <form className="tree-switcher__inline-form" onSubmit={(event) => handleRename(event, tree.id)}>
                  <input
                    type="text"
                    value={renameValue}
                    onChange={(event) => setRenameValue(event.target.value)}
                    required
                    autoFocus
                  />
                  <button type="button" onClick={() => setEditingTreeId(null)} disabled={renamePending}>
                    Cancel
                  </button>
                  <button type="submit" disabled={renamePending}>
                    {renamePending ? 'Saving…' : 'Save'}
                  </button>
                  {renameError && <p className="tree-switcher__error">{renameError}</p>}
                </form>
              ) : confirmingDeleteId === tree.id ? (
                <div className="tree-switcher__delete-confirm">
                  <p>
                    Delete &ldquo;{tree.name}&rdquo;? This can&apos;t be undone.
                  </p>
                  {deleteError && <p className="tree-switcher__error">{deleteError}</p>}
                  <div className="tree-switcher__inline-form">
                    <button type="button" onClick={() => setConfirmingDeleteId(null)} disabled={deletePending}>
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="tree-switcher__danger-button"
                      onClick={() => handleDelete(tree.id)}
                      disabled={deletePending}
                    >
                      {deletePending ? 'Deleting…' : 'Confirm delete'}
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    className={
                      tree.id === currentTreeId ? 'tree-switcher__item tree-switcher__item--active' : 'tree-switcher__item'
                    }
                    onClick={() => {
                      closeMenu()
                      router.push(`/trees/${tree.id}`)
                    }}
                  >
                    {tree.id === currentTreeId ? '✓ ' : ''}
                    {tree.name}
                  </button>
                  <button
                    type="button"
                    className="tree-switcher__icon-button"
                    onClick={() => startRenaming(tree)}
                    aria-label={`Rename ${tree.name}`}
                  >
                    ✎
                  </button>
                  <button
                    type="button"
                    className="tree-switcher__icon-button"
                    onClick={() => {
                      setEditingTreeId(null)
                      setConfirmingDeleteId(tree.id)
                    }}
                    aria-label={`Delete ${tree.name}`}
                  >
                    ×
                  </button>
                </>
              )}
            </div>
          ))}
        </div>
      )}
      {isCreating ? (
        <form className="tree-switcher__create-form" onSubmit={handleCreate}>
          <input
            type="text"
            placeholder="Tree name"
            value={newTreeName}
            onChange={(event) => setNewTreeName(event.target.value)}
            required
            autoFocus
          />
          <button type="button" onClick={() => setIsCreating(false)} disabled={createPending}>
            Cancel
          </button>
          <button type="submit" disabled={createPending}>
            {createPending ? 'Creating…' : 'Create'}
          </button>
          {createError && <p className="tree-switcher__error">{createError}</p>}
        </form>
      ) : (
        <button type="button" className="tree-switcher__new-button" onClick={() => setIsCreating(true)}>
          + New tree
        </button>
      )}
    </div>
  )
}
