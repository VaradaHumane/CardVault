import { useMemo, useState } from 'react'
import {
  PREDEFINED_DESIGNATIONS,
  getCustomDesignations,
  saveCustomDesignations,
} from '../lib/designations'
import { PlusIcon, SearchIcon, TrashIcon } from './Icon'

export function DesignationsManager() {
  const [customList, setCustomList] = useState<string[]>(getCustomDesignations)
  const [newTitle, setNewTitle] = useState('')
  const [filter, setFilter] = useState('')
  const [showAll, setShowAll] = useState(false)

  const handleAdd = () => {
    const cleaned = newTitle.trim()
    if (cleaned === '') return
    const next = saveCustomDesignations([cleaned, ...customList])
    setCustomList(next)
    setNewTitle('')
  }

  const handleRemove = (target: string) => {
    const next = saveCustomDesignations(
      customList.filter((item) => item.toLowerCase() !== target.toLowerCase()),
    )
    setCustomList(next)
  }

  const filteredBuiltIn = useMemo(() => {
    const needle = filter.trim().toLowerCase()
    if (needle === '') return PREDEFINED_DESIGNATIONS
    return PREDEFINED_DESIGNATIONS.filter((item) =>
      item.toLowerCase().includes(needle),
    )
  }, [filter])

  const visibleBuiltIn =
    showAll || filter.trim() !== ''
      ? filteredBuiltIn
      : filteredBuiltIn.slice(0, 18)

  return (
    <div className="designations-mgr">
      <p className="note">
        When you scan a card, CardVault checks every line against{' '}
        <strong>{PREDEFINED_DESIGNATIONS.length + customList.length}</strong>{' '}
        designations (longest match first, so <em>Assistant Manager</em> wins
        over <em>Manager</em>). Add any job titles specific to your industry below.
      </p>

      <div className="tag-picker__custom">
        <input
          type="text"
          className="field__control tag-picker__input"
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              handleAdd()
            }
          }}
          placeholder="Add custom designation (e.g. Plant Head)"
          maxLength={48}
          aria-label="Add custom designation"
        />
        <button
          type="button"
          className="button-secondary tag-picker__add"
          onClick={handleAdd}
          disabled={newTitle.trim() === ''}
        >
          <PlusIcon className="button__icon" />
          Add
        </button>
      </div>

      {customList.length > 0 && (
        <div className="designations-mgr__custom">
          <p className="designations-mgr__subhead">Your custom designations</p>
          <div className="designations-mgr__chips">
            {customList.map((item) => (
              <span key={item} className="designation-pill designation-pill--custom">
                <span>{item}</span>
                <button
                  type="button"
                  className="designation-pill__remove"
                  onClick={() => handleRemove(item)}
                  aria-label={`Remove ${item}`}
                  title={`Remove ${item}`}
                >
                  <TrashIcon />
                </button>
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="designations-mgr__library">
        <div className="designations-mgr__header">
          <p className="designations-mgr__subhead">
            Predefined designations ({PREDEFINED_DESIGNATIONS.length})
          </p>
          <button
            type="button"
            className="button-ghost designations-mgr__toggle"
            onClick={() => setShowAll((v) => !v)}
          >
            {showAll ? 'Show fewer' : 'Browse all'}
          </button>
        </div>

        <div className="search-field__control">
          <span className="search-field__icon" aria-hidden="true">
            <SearchIcon />
          </span>
          <input
            type="search"
            className="search-field__input"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Search predefined designations (e.g. manager)"
            aria-label="Search predefined designations"
          />
        </div>

        <div className="designations-mgr__chips">
          {visibleBuiltIn.map((item) => (
            <span key={item} className="designation-pill">
              {item}
            </span>
          ))}
          {visibleBuiltIn.length === 0 && (
            <p className="designations-mgr__empty">
              No built-in designation matches &ldquo;{filter.trim()}&rdquo;. You can
              add it above as a custom designation.
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
