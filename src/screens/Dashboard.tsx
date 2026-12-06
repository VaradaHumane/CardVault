import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { useScreenFocus } from '../hooks/useScreenFocus'
import { Callout } from '../components/Callout'
import {
  CardIcon,
  ContactsIcon,
  ImageIcon,
  PhoneIcon,
  PlusIcon,
  RefreshIcon,
  ScanIcon,
  SearchIcon,
  StarIcon,
  TrashIcon,
} from '../components/Icon'
import { searchContacts } from '../lib/search'
import {
  contactDisplayDetail,
  contactDisplayName,
  contactDisplayRole,
  contactInitials,
} from '../types/contact'
import type { Contact } from '../types/contact'
import type { ContactsStatus } from '../hooks/useContacts'
import './screens.css'
import './Dashboard.css'

type SortMode = 'newest' | 'name' | 'company'

type DashboardProps = {
  deletedName?: string | null
  onDismissDeleted?: () => void
  active?: boolean
  contacts: Contact[]
  status: ContactsStatus
  error: string | null
  storageAvailable: boolean
  photoContactIds?: ReadonlySet<string>
  onRetry: () => void
  onOpenContact: (id: string) => void
  onStartScan: () => void
  onAddManual?: () => void
  onToggleFavorite?: (id: string) => void
  onDeleteContact: (id: string) => Promise<string | null>
}

const AVATAR_TONES = [
  'avatar--sage',
  'avatar--amber',
  'avatar--slate',
  'avatar--clay',
  'avatar--olive',
] as const

function avatarToneClass(id: string): string {
  let hash = 0
  for (let i = 0; i < id.length; i += 1) {
    hash = (hash * 31 + id.charCodeAt(i)) | 0
  }
  return AVATAR_TONES[Math.abs(hash) % AVATAR_TONES.length]
}

export function Dashboard({
  active = true,
  deletedName = null,
  onDismissDeleted,
  contacts,
  status,
  error,
  storageAvailable,
  photoContactIds,
  onRetry,
  onOpenContact,
  onStartScan,
  onAddManual,
  onToggleFavorite,
  onDeleteContact,
}: DashboardProps) {
  const headingRef = useScreenFocus<HTMLHeadingElement>(active)
  const searchId = useId()
  const [query, setQuery] = useState('')
  const [filterMode, setFilterMode] = useState<'all' | 'starred' | string>('all')
  const [sortMode, setSortMode] = useState<SortMode>('newest')
  const [confirmingId, setConfirmingId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const isLoading = status === 'loading'
  const hasStoredContacts = contacts.length > 0

  const availableTags = useMemo(() => {
    const seen = new Map<string, string>()
    for (const c of contacts) {
      for (const t of c.tags ?? []) {
        const key = t.trim().toLowerCase()
        if (key && !seen.has(key)) seen.set(key, t.trim())
      }
    }
    return [...seen.values()].slice(0, 8)
  }, [contacts])

  const starredCount = useMemo(
    () => contacts.filter((c) => c.favorite === true).length,
    [contacts],
  )

  const results = useMemo(() => {
    let list = searchContacts(contacts, query)

    if (filterMode === 'starred') {
      list = list.filter((c) => c.favorite === true)
    } else if (filterMode !== 'all') {
      const target = filterMode.toLowerCase()
      list = list.filter((c) =>
        (c.tags ?? []).some((t) => t.toLowerCase() === target),
      )
    }

    if (sortMode === 'name') {
      list = [...list].sort((a, b) =>
        contactDisplayName(a.fields).localeCompare(contactDisplayName(b.fields)),
      )
    } else if (sortMode === 'company') {
      list = [...list].sort((a, b) => {
        const compA = a.fields.company.trim() || '~~~'
        const compB = b.fields.company.trim() || '~~~'
        const byComp = compA.localeCompare(compB)
        return byComp !== 0
          ? byComp
          : contactDisplayName(a.fields).localeCompare(contactDisplayName(b.fields))
      })
    }

    return list
  }, [contacts, filterMode, query, sortMode])

  const isFiltered = query.trim() !== '' || filterMode !== 'all'

  const requestDelete = useCallback((id: string) => {
    setConfirmingId(id)
    setDeleteError(null)
  }, [])

  const cancelDelete = useCallback(() => {
    setConfirmingId(null)
    setDeleteError(null)
  }, [])

  const confirmDelete = useCallback(
    async (id: string) => {
      if (deletingId !== null) return

      setDeletingId(id)
      const err = await onDeleteContact(id)
      setDeletingId(null)

      if (err !== null) {
        setDeleteError(err)
        return
      }

      setConfirmingId(null)
      setDeleteError(null)
    },
    [deletingId, onDeleteContact],
  )

  useEffect(() => {
    if (confirmingId === null) return

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      cancelDelete()
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [cancelDelete, confirmingId])

  return (
    <div className="screen">
      <header className="dashboard__header">
        <span className="dashboard__mark" aria-hidden="true">
          <CardIcon />
        </span>
        <div>
          <h1 className="screen__heading" ref={headingRef} tabIndex={-1}>
            CardVault
          </h1>
          <p className="screen__lede">
            Private business card wallet on your device.
          </p>
        </div>
      </header>

      {deletedName !== null && deletedName !== '' && (
        <Callout tone="success" title="Contact deleted" politeness="polite">
          <p>
            {deletedName} was removed from this device. This cannot be undone.
          </p>
          <button type="button" className="button-secondary" onClick={onDismissDeleted}>
            Dismiss
          </button>
        </Callout>
      )}

      {!storageAvailable && (
        <Callout tone="error" title="This browser cannot save contacts" live>
          <p>
            Device storage is unavailable, so anything you scan will be lost when
            you close the tab. Try a normal browsing window instead of private
            browsing.
          </p>
        </Callout>
      )}

      {status === 'error' && error !== null && (
        <Callout tone="error" title="Your contacts could not be opened" live>
          <p>{error}</p>
          <button
            type="button"
            className="button-secondary"
            onClick={onRetry}
          >
            <RefreshIcon />
            Try again
          </button>
        </Callout>
      )}

      <div className="dashboard__grid">
        <section className="dashboard__action" aria-labelledby="scan-heading">
          <h2 className="section-title" id="scan-heading">
            Add a card
          </h2>

          <button
            type="button"
            className="scan-cta"
            onClick={onStartScan}
            aria-label="Scan business card"
          >
            <span className="scan-cta__icon" aria-hidden="true">
              <ScanIcon />
            </span>
            <span className="scan-cta__text">
              <span className="scan-cta__title">Scan Business Card</span>
              <span className="scan-cta__hint">
                Photo, gallery, dark cards & QR codes
              </span>
            </span>
          </button>

          {onAddManual && (
            <button
              type="button"
              className="button-secondary dashboard__manual-btn"
              onClick={onAddManual}
            >
              <PlusIcon className="button__icon" />
              Enter contact manually
            </button>
          )}
        </section>

        <section className="panel" aria-labelledby="contacts-heading">
          <h2 className="section-title" id="contacts-heading">
            Contacts
            <span className="section-title__meta">
              {isLoading
                ? 'Loading…'
                : isFiltered
                  ? `${results.length} of ${contacts.length}`
                  : `${contacts.length} saved`}
            </span>
          </h2>

          {isLoading ? (
            <ul className="contact-list" aria-hidden="true">
              {[0, 1, 2].map((row) => (
                <li className="contact-list__item" key={row}>
                  <span className="contact-list__badge contact-list__badge--muted">
                    <ContactsIcon />
                  </span>
                  <div className="contact-list__body">
                    <span className="skeleton skeleton--title" />
                    <span className="skeleton skeleton--line" />
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <>
              {hasStoredContacts && (
                <>
                  <div className="search-field">
                    <label className="search-field__label" htmlFor={searchId}>
                      Search contacts
                    </label>
                    <div className="search-field__control">
                      <span className="search-field__icon" aria-hidden="true">
                        <SearchIcon />
                      </span>
                      <input
                        id={searchId}
                        className="search-field__input"
                        type="search"
                        value={query}
                        placeholder="Name, company, city, tag or phone"
                        autoComplete="off"
                        onChange={(event) => setQuery(event.target.value)}
                      />
                    </div>
                  </div>

                  <div className="dashboard__controls">
                    <div
                      className="filter-strip"
                      role="group"
                      aria-label="Filter contacts"
                    >
                      <button
                        type="button"
                        className={`filter-chip ${filterMode === 'all' ? 'filter-chip--active' : ''}`}
                        onClick={() => setFilterMode('all')}
                      >
                        All ({contacts.length})
                      </button>
                      {starredCount > 0 && (
                        <button
                          type="button"
                          className={`filter-chip ${filterMode === 'starred' ? 'filter-chip--active' : ''}`}
                          onClick={() =>
                            setFilterMode((m) => (m === 'starred' ? 'all' : 'starred'))
                          }
                        >
                          <StarIcon className="filter-chip__icon" filled />
                          Starred ({starredCount})
                        </button>
                      )}
                      {availableTags.map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          className={`filter-chip ${
                            filterMode.toLowerCase() === tag.toLowerCase()
                              ? 'filter-chip--active'
                              : ''
                          }`}
                          onClick={() =>
                            setFilterMode((m) =>
                              m.toLowerCase() === tag.toLowerCase() ? 'all' : tag,
                            )
                          }
                        >
                          {tag}
                        </button>
                      ))}
                    </div>

                    <label className="sort-select">
                      <span className="visually-hidden">Sort contacts</span>
                      <select
                        value={sortMode}
                        onChange={(e) => setSortMode(e.target.value as SortMode)}
                        aria-label="Sort contacts"
                      >
                        <option value="newest">Newest first</option>
                        <option value="name">Name (A–Z)</option>
                        <option value="company">Company (A–Z)</option>
                      </select>
                    </label>
                  </div>
                </>
              )}

              {!hasStoredContacts ? (
                <div className="empty-state">
                  <span className="empty-state__badge" aria-hidden="true">
                    <ContactsIcon />
                  </span>
                  <p className="empty-state__title">No contacts yet</p>
                  <p className="empty-state__body">
                    Cards you scan are saved privately on this device and work even
                    without internet.
                  </p>
                </div>
              ) : results.length === 0 ? (
                <div className="empty-state empty-state--compact">
                  <p className="empty-state__title">No matches</p>
                  <p className="empty-state__body">
                    {query.trim() !== ''
                      ? `Nothing matches “${query.trim()}”.`
                      : 'No contacts in this filter yet.'}
                  </p>
                  <button
                    type="button"
                    className="button-secondary"
                    onClick={() => {
                      setQuery('')
                      setFilterMode('all')
                    }}
                  >
                    Show all contacts
                  </button>
                </div>
              ) : (
                <ul className="contact-list">
                  {results.map((contact) => {
                    const name = contactDisplayName(contact.fields)
                    const prefix = (contact.fields.prefix ?? '').trim()
                    const credentials = (contact.fields.credentials ?? '').trim()
                    const role = contactDisplayRole(contact.fields)
                    const company = contact.fields.company.trim()
                    const subtitle = [role, company !== '' && company !== name ? company : '']
                      .filter(Boolean)
                      .join(' · ')
                    const detail = contactDisplayDetail(contact.fields)
                    const label = name === '' ? 'Unnamed contact' : name
                    const displayName =
                      name === ''
                        ? 'Unnamed contact'
                        : `${[prefix, name].filter(Boolean).join(' ')}${credentials !== '' ? `, ${credentials}` : ''}`
                    const initials = contactInitials(contact.fields)
                    const isConfirming = confirmingId === contact.id
                    const isDeleting = deletingId === contact.id
                    const isFav = contact.favorite === true
                    const hasPhoto = photoContactIds?.has(contact.id) ?? false
                    const primaryPhone = contact.fields.phone.trim()
                    const telHref = primaryPhone.replace(/[^\d+]/g, '')

                    return (
                      <li className="contact-list__item" key={contact.id}>
                        <div className="contact-list__row">
                          <button
                            type="button"
                            className="contact-list__button"
                            onClick={() => onOpenContact(contact.id)}
                            aria-label={`Open ${label}`}
                          >
                            <span
                              className={`contact-list__badge ${avatarToneClass(contact.id)}`}
                              aria-hidden="true"
                            >
                              {initials}
                            </span>
                            <span className="contact-list__body">
                              <span className="contact-list__title-line">
                                <span className="contact-list__name">{displayName}</span>
                                {isFav && (
                                  <span
                                    className="contact-list__star-badge"
                                    aria-label="Starred"
                                  >
                                    <StarIcon className="contact-list__mini-icon" filled />
                                  </span>
                                )}
                                {hasPhoto && (
                                  <span
                                    className="contact-list__photo-badge"
                                    title="Card photo saved"
                                  >
                                    <ImageIcon className="contact-list__mini-icon" />
                                  </span>
                                )}
                              </span>
                              {subtitle !== '' && (
                                <span className="contact-list__role">{subtitle}</span>
                              )}
                              {detail !== '' && (
                                <span className="contact-list__detail">
                                  {detail}
                                </span>
                              )}
                              {(contact.tags ?? []).length > 0 && (
                                <span className="contact-list__tags">
                                  {(contact.tags ?? []).slice(0, 3).map((tag) => (
                                    <span key={tag} className="contact-tag-pill">
                                      {tag}
                                    </span>
                                  ))}
                                </span>
                              )}
                            </span>
                          </button>

                          <div className="contact-list__actions">
                            {telHref !== '' && (
                              <a
                                className="contact-list__quick-btn"
                                href={`tel:${telHref}`}
                                aria-label={`Call ${label}`}
                                title={`Call ${primaryPhone}`}
                              >
                                <PhoneIcon />
                              </a>
                            )}
                            {onToggleFavorite && (
                              <button
                                type="button"
                                className={`contact-list__quick-btn ${
                                  isFav ? 'contact-list__quick-btn--starred' : ''
                                }`}
                                onClick={() => onToggleFavorite(contact.id)}
                                aria-label={isFav ? `Unstar ${label}` : `Star ${label}`}
                                aria-pressed={isFav}
                              >
                                <StarIcon filled={isFav} />
                              </button>
                            )}
                            <button
                              type="button"
                              className="contact-list__delete"
                              onClick={() => requestDelete(contact.id)}
                              disabled={deletingId !== null}
                              aria-label={`Delete ${label}`}
                            >
                              <TrashIcon />
                            </button>
                          </div>
                        </div>

                        {isConfirming && (
                          <div
                            className="confirm contact-list__confirm"
                            role="group"
                            aria-label={`Delete ${label}`}
                          >
                            <p className="confirm__title">Delete {label}?</p>
                            <p className="confirm__body">
                              This contact and its saved card photo are removed
                              from this device. This cannot be undone.
                            </p>

                            {deleteError !== null && (
                              <p className="confirm__body" role="alert">
                                {deleteError}
                              </p>
                            )}

                            <div className="confirm__actions">
                              <button
                                type="button"
                                className="button-secondary"
                                onClick={cancelDelete}
                                disabled={isDeleting}
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                className="button-danger"
                                onClick={() => void confirmDelete(contact.id)}
                                disabled={isDeleting}
                              >
                                {isDeleting ? 'Deleting…' : 'Delete'}
                              </button>
                            </div>
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}

              {hasStoredContacts && (
                <p className="dashboard__footnote">
                  Saved privately in this device&apos;s storage.
                </p>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  )
}
