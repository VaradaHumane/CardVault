import { useMemo, useState } from 'react'
import {
  getCustomCredentials,
  getCustomPrefixes,
  PREDEFINED_CREDENTIALS,
  PREDEFINED_PREFIXES,
  saveCustomCredentials,
  saveCustomPrefixes,
} from '../lib/titles'

function normalizeValue(value: string): string {
  return value.trim().replace(/\s+/g, ' ')
}

/**
 * Settings widget for viewing predefined card prefixes and academic/professional
 * qualifications and adding or removing custom entries used by OCR matching and autocomplete.
 */
export function TitlesManager() {
  const [customPrefixes, setCustomPrefixes] = useState<string[]>(() => getCustomPrefixes())
  const [customCredentials, setCustomCredentials] = useState<string[]>(() =>
    getCustomCredentials(),
  )
  const [prefixInput, setPrefixInput] = useState('')
  const [credentialInput, setCredentialInput] = useState('')
  const [prefixError, setPrefixError] = useState<string | null>(null)
  const [credentialError, setCredentialError] = useState<string | null>(null)
  const [libraryFilter, setLibraryFilter] = useState('')
  const [showLibrary, setShowLibrary] = useState(false)

  const filteredPrefixes = useMemo(() => {
    const query = libraryFilter.trim().toLowerCase()
    if (query === '') return PREDEFINED_PREFIXES
    return PREDEFINED_PREFIXES.filter((item) => item.toLowerCase().includes(query))
  }, [libraryFilter])

  const filteredCredentials = useMemo(() => {
    const query = libraryFilter.trim().toLowerCase()
    if (query === '') return PREDEFINED_CREDENTIALS
    return PREDEFINED_CREDENTIALS.filter((item) => item.toLowerCase().includes(query))
  }, [libraryFilter])

  const handleAddPrefix = (e: React.FormEvent) => {
    e.preventDefault()
    const clean = normalizeValue(prefixInput)
    if (clean === '') {
      setPrefixError('Enter a prefix first (for example: Brig., Hakim, Er.).')
      return
    }
    const lower = clean.toLowerCase()
    const existsPredefined = PREDEFINED_PREFIXES.some((item) => item.toLowerCase() === lower)
    const existsCustom = customPrefixes.some((item) => item.toLowerCase() === lower)
    if (existsPredefined || existsCustom) {
      setPrefixError(`“${clean}” is already in your prefixes list.`)
      return
    }
    const next = saveCustomPrefixes([...customPrefixes, clean])
    setCustomPrefixes(next)
    setPrefixInput('')
    setPrefixError(null)
  }

  const handleRemovePrefix = (item: string) => {
    const next = saveCustomPrefixes(customPrefixes.filter((entry) => entry !== item))
    setCustomPrefixes(next)
  }

  const handleAddCredential = (e: React.FormEvent) => {
    e.preventDefault()
    const clean = normalizeValue(credentialInput)
    if (clean === '') {
      setCredentialError('Enter a qualification first (for example: MDS, BAMS, D.Phil.).')
      return
    }
    const lower = clean.toLowerCase()
    const existsPredefined = PREDEFINED_CREDENTIALS.some((item) => item.toLowerCase() === lower)
    const existsCustom = customCredentials.some((item) => item.toLowerCase() === lower)
    if (existsPredefined || existsCustom) {
      setCredentialError(`“${clean}” is already in your qualifications list.`)
      return
    }
    const next = saveCustomCredentials([...customCredentials, clean])
    setCustomCredentials(next)
    setCredentialInput('')
    setCredentialError(null)
  }

  const handleRemoveCredential = (item: string) => {
    const next = saveCustomCredentials(customCredentials.filter((entry) => entry !== item))
    setCustomCredentials(next)
  }

  return (
    <div className="designations-mgr">
      <p className="note">
        CardVault automatically checks scanned cards against {PREDEFINED_PREFIXES.length}{' '}
        built-in prefixes and {PREDEFINED_CREDENTIALS.length} qualifications/degrees (like{' '}
        <em>Dr.</em>, <em>Prof.</em>, <em>PhD</em>, <em>Doctorate</em>, and <em>MSc</em>) to keep
        person names clean.
      </p>

      <form className="tag-picker__add" onSubmit={handleAddPrefix}>
        <label className="visually-hidden" htmlFor="custom-prefix-input">
          Add a custom prefix
        </label>
        <input
          id="custom-prefix-input"
          type="text"
          className="field__control"
          placeholder="Add custom prefix (e.g. Hakim, Brig., Acharya)"
          value={prefixInput}
          onChange={(e) => {
            setPrefixInput(e.target.value)
            if (prefixError !== null) setPrefixError(null)
          }}
        />
        <button type="submit" className="button button--secondary">
          Add prefix
        </button>
      </form>
      {prefixError !== null && (
        <p className="note note--error" role="alert">
          {prefixError}
        </p>
      )}

      {customPrefixes.length > 0 && (
        <div className="designations-mgr__custom">
          <h3 className="designations-mgr__subhead">Your custom prefixes</h3>
          <ul className="designations-mgr__chips">
            {customPrefixes.map((item) => (
              <li key={item} className="designation-pill designation-pill--custom">
                <span>{item}</span>
                <button
                  type="button"
                  className="designation-pill__remove"
                  aria-label={`Remove ${item}`}
                  onClick={() => handleRemovePrefix(item)}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <form className="tag-picker__add" onSubmit={handleAddCredential}>
        <label className="visually-hidden" htmlFor="custom-credential-input">
          Add a custom qualification or degree
        </label>
        <input
          id="custom-credential-input"
          type="text"
          className="field__control"
          placeholder="Add custom qualification (e.g. MDS, BAMS, D.Phil.)"
          value={credentialInput}
          onChange={(e) => {
            setCredentialInput(e.target.value)
            if (credentialError !== null) setCredentialError(null)
          }}
        />
        <button type="submit" className="button button--secondary">
          Add degree
        </button>
      </form>
      {credentialError !== null && (
        <p className="note note--error" role="alert">
          {credentialError}
        </p>
      )}

      {customCredentials.length > 0 && (
        <div className="designations-mgr__custom">
          <h3 className="designations-mgr__subhead">Your custom qualifications</h3>
          <ul className="designations-mgr__chips">
            {customCredentials.map((item) => (
              <li key={item} className="designation-pill designation-pill--custom">
                <span>{item}</span>
                <button
                  type="button"
                  className="designation-pill__remove"
                  aria-label={`Remove ${item}`}
                  onClick={() => handleRemoveCredential(item)}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="designations-mgr__header">
        <button
          type="button"
          className="button button--ghost designations-mgr__toggle"
          aria-expanded={showLibrary}
          onClick={() => setShowLibrary((v) => !v)}
        >
          {showLibrary
            ? 'Hide built-in prefixes & degrees'
            : `View built-in prefixes (${PREDEFINED_PREFIXES.length}) & degrees (${PREDEFINED_CREDENTIALS.length})`}
        </button>
      </div>

      {showLibrary && (
        <div className="designations-mgr__library">
          <label className="visually-hidden" htmlFor="titles-filter">
            Filter built-in prefixes and degrees
          </label>
          <input
            id="titles-filter"
            type="search"
            className="field__control"
            placeholder="Filter built-in prefixes & degrees (e.g. PhD, Dr., MSc)…"
            value={libraryFilter}
            onChange={(e) => setLibraryFilter(e.target.value)}
          />

          <h3 className="designations-mgr__subhead">Built-in prefixes</h3>
          <ul className="designations-mgr__chips">
            {filteredPrefixes.map((item) => (
              <li key={item} className="designation-pill">
                {item}
              </li>
            ))}
          </ul>
          {filteredPrefixes.length === 0 && (
            <p className="note designations-mgr__empty">
              No built-in prefix matches “{libraryFilter}”.
            </p>
          )}

          <h3 className="designations-mgr__subhead">Built-in qualifications & degrees</h3>
          <ul className="designations-mgr__chips">
            {filteredCredentials.map((item) => (
              <li key={item} className="designation-pill">
                {item}
              </li>
            ))}
          </ul>
          {filteredCredentials.length === 0 && (
            <p className="note designations-mgr__empty">
              No built-in qualification matches “{libraryFilter}”.
            </p>
          )}
        </div>
      )}
    </div>
  )
}
