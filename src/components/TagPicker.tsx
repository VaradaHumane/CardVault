import { useState } from 'react'
import { PRESET_TAGS } from '../types/contact'
import { PlusIcon, TagIcon } from './Icon'

type TagPickerProps = {
  tags: string[]
  onChange: (next: string[]) => void
}

export function TagPicker({ tags, onChange }: TagPickerProps) {
  const [draft, setDraft] = useState('')

  const toggleTag = (tag: string) => {
    const exists = tags.some((t) => t.toLowerCase() === tag.toLowerCase())
    if (exists) {
      onChange(tags.filter((t) => t.toLowerCase() !== tag.toLowerCase()))
    } else {
      onChange([...tags, tag])
    }
  }

  const addCustomTag = () => {
    const cleaned = draft.trim()
    if (cleaned === '') return
    if (!tags.some((t) => t.toLowerCase() === cleaned.toLowerCase())) {
      onChange([...tags, cleaned])
    }
    setDraft('')
  }

  const allSuggestions = [
    ...PRESET_TAGS,
    ...tags.filter(
      (t) =>
        !(PRESET_TAGS as readonly string[]).some(
          (p) => p.toLowerCase() === t.toLowerCase(),
        ),
    ),
  ]

  return (
    <div className="tag-picker">
      <div className="tag-picker__chips" role="group" aria-label="Contact tags">
        {allSuggestions.map((tag) => {
          const active = tags.some((t) => t.toLowerCase() === tag.toLowerCase())
          return (
            <button
              key={tag}
              type="button"
              className={`tag-chip ${active ? 'tag-chip--active' : ''}`}
              aria-pressed={active}
              onClick={() => toggleTag(tag)}
            >
              <TagIcon className="tag-chip__icon" />
              {tag}
            </button>
          )
        })}
      </div>

      <div className="tag-picker__custom">
        <input
          type="text"
          className="field__control tag-picker__input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              addCustomTag()
            }
          }}
          placeholder="Add custom tag (e.g. Mumbai)"
          maxLength={24}
          aria-label="Add custom tag"
        />
        <button
          type="button"
          className="button-secondary tag-picker__add"
          onClick={addCustomTag}
          disabled={draft.trim() === ''}
        >
          <PlusIcon className="button__icon" />
          Add
        </button>
      </div>
    </div>
  )
}
