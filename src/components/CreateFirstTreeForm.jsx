'use client'

// Shown at `/` when the account has no trees yet — see
// specs/multiple_trees/spec.md "Routing". Name only, same validation and
// call pattern as the header's "+ New tree" form (TreeSwitcher.jsx).

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { createTree } from '../db/actions'
import './CreateFirstTreeForm.css'

export default function CreateFirstTreeForm() {
  const router = useRouter()
  const [name, setName] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState(null)

  async function handleSubmit(event) {
    event.preventDefault()
    setPending(true)
    setError(null)
    const formData = new FormData()
    formData.set('name', name)
    const result = await createTree(null, formData)
    setPending(false)
    if (result.error) {
      setError(result.error)
      return
    }
    router.push(`/trees/${result.tree.id}`)
    router.refresh()
  }

  return (
    <div className="create-first-tree">
      <p>Welcome! Create your first family tree to get started.</p>
      <form onSubmit={handleSubmit}>
        <input
          type="text"
          placeholder="Tree name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          required
          autoFocus
        />
        <button type="submit" disabled={pending}>
          {pending ? 'Creating…' : 'Create tree'}
        </button>
        {error && <p className="create-first-tree__error">{error}</p>}
      </form>
    </div>
  )
}
