import { useCallback, useEffect, useRef, useState } from 'react'
import { BottomNav } from './components/BottomNav'
import type { TabId } from './components/BottomNav'
import { UpdateNotice } from './components/UpdateNotice'
import { useContacts } from './hooks/useContacts'
import { usePwaUpdate } from './hooks/usePwaUpdate'
import { ContactDetailScreen } from './screens/ContactDetailScreen'
import { Dashboard } from './screens/Dashboard'
import { ExportCenter } from './screens/ExportCenter'
import { ScanScreen } from './screens/ScanScreen'
import { SettingsScreen } from './screens/SettingsScreen'
import type { Contact, ContactFields } from './types/contact'
import { contactDisplayName } from './types/contact'
import './App.css'

const TAB_NAMES: Record<TabId, string> = {
  contacts: 'Contacts',
  scan: 'Scan',
  settings: 'Settings',
}

function App() {
  const [activeTab, setActiveTab] = useState<TabId>('contacts')
  const vault = useContacts()
  const pwa = usePwaUpdate()
  const [openContactId, setOpenContactId] = useState<string | null>(null)
  const [showExport, setShowExport] = useState(false)
  const [deletedName, setDeletedName] = useState<string | null>(null)
  const [manualRequestId, setManualRequestId] = useState(0)
  const [announcement, setAnnouncement] = useState('')

  const announce = useCallback((message: string) => {
    setAnnouncement((previous) => (previous === message ? `${message}\u200b` : message))
  }, [])

  const openContact = vault.getContact(openContactId)

  const handleSelectTab = useCallback(
    (tab: TabId) => {
      setActiveTab(tab)

      if (tab !== 'contacts') setOpenContactId(null)
      setShowExport(false)
      announce(`${TAB_NAMES[tab]} screen`)
    },
    [announce],
  )

  const mainRef = useRef<HTMLElement>(null)

  useEffect(() => {
    if (deletedName !== null) mainRef.current?.focus()
  }, [deletedName])

  const handleSaveContact = useCallback(
    async (contact: Contact, photo: Blob | null) => {
      const result = await vault.addContact(contact, photo)

      return result.ok ? null : result.error
    },
    [vault],
  )

  const handleUpdateContact = useCallback(
    async (
      fields: ContactFields,
      meta?: { favorite?: boolean; tags?: string[] },
    ) => {
      if (openContactId === null) return 'This contact is no longer open.'

      const existing = vault.getContact(openContactId)

      if (existing === null) return 'This contact no longer exists.'

      const result = await vault.updateContact({
        ...existing,
        fields,
        favorite: meta?.favorite ?? existing.favorite,
        tags: meta?.tags ?? existing.tags,
      })

      return result.ok ? null : result.error
    },
    [openContactId, vault],
  )

  const handleUpdateExistingFromScan = useCallback(
    async (
      existingId: string,
      fields: ContactFields,
      meta: { favorite: boolean; tags: string[] },
    ) => {
      const existing = vault.getContact(existingId)
      if (existing === null) return 'That contact no longer exists.'

      const mergedTags = [...new Set([...(existing.tags ?? []), ...meta.tags])]
      const result = await vault.updateContact({
        ...existing,
        fields,
        favorite: meta.favorite || existing.favorite,
        tags: mergedTags,
      })

      return result.ok ? null : result.error
    },
    [vault],
  )

  const deleteContactById = useCallback(
    async (id: string) => {
      const existing = vault.getContact(id)
      const result = await vault.deleteContact(id)

      if (!result.ok) return result.error

      const removedName = existing === null ? '' : contactDisplayName(existing.fields)

      setOpenContactId((current) => (current === id ? null : current))
      setDeletedName(removedName === '' ? 'Unnamed contact' : removedName)

      return null
    },
    [vault],
  )

  const handleDeleteContact = useCallback(async () => {
    if (openContactId === null) return 'This contact is no longer open.'

    return deleteContactById(openContactId)
  }, [deleteContactById, openContactId])

  const handleFetchForExport = useCallback(
    async (ids: string[] | null) =>
      ids === null ? vault.contacts : vault.getSelectedContacts(ids),
    [vault],
  )

  return (
    <div className="app">
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>

      <div className="app__frame">
        <UpdateNotice
          updateReady={pwa.updateReady}
          offlineReady={pwa.offlineReady}
          onApplyUpdate={pwa.applyUpdate}
          onDismissUpdate={pwa.dismissUpdate}
          onDismissOfflineReady={pwa.dismissOfflineReady}
        />

        <p aria-live="polite" role="status" className="visually-hidden">
          {announcement}
        </p>

        <main className="app__main" id="main-content" ref={mainRef} tabIndex={-1}>
          <div className="app__panel" hidden={activeTab !== 'contacts'}>
            {openContact !== null ? (
              <ContactDetailScreen
                key={openContact.id}
                active={activeTab === 'contacts'}
                contact={openContact}
                onBack={() => setOpenContactId(null)}
                onSave={handleUpdateContact}
                onToggleFavorite={() => void vault.toggleFavorite(openContact.id)}
                onDelete={handleDeleteContact}
                onLoadPhoto={vault.getContactImage}
                onSetPhoto={async (id, blob) => {
                  const result = await vault.setContactImage(id, blob)

                  return result.ok ? null : result.error
                }}
              />
            ) : (
              <Dashboard
                active={activeTab === 'contacts'}
                deletedName={deletedName}
                onDismissDeleted={() => setDeletedName(null)}
                contacts={vault.contacts}
                status={vault.status}
                error={vault.error}
                storageAvailable={vault.storageAvailable}
                photoContactIds={vault.photoContactIds}
                onRetry={() => void vault.reload()}
                onOpenContact={setOpenContactId}
                onStartScan={() => handleSelectTab('scan')}
                onAddManual={() => {
                  setManualRequestId((n) => n + 1)
                  handleSelectTab('scan')
                }}
                onToggleFavorite={(id) => void vault.toggleFavorite(id)}
                onDeleteContact={deleteContactById}
              />
            )}
          </div>

          <div className="app__panel" hidden={activeTab !== 'scan'}>
            <ScanScreen
              active={activeTab === 'scan'}
              existingContacts={vault.contacts}
              manualRequestId={manualRequestId}
              onSaveContact={handleSaveContact}
              onUpdateExistingContact={handleUpdateExistingFromScan}
              onOpenContact={(id) => {
                setOpenContactId(id)
                setActiveTab('contacts')
              }}
              onViewContacts={() => handleSelectTab('contacts')}
            />
          </div>

          <div className="app__panel" hidden={activeTab !== 'settings'}>
            {showExport ? (
              <ExportCenter
                active={activeTab === 'settings'}
                contacts={vault.contacts}
                onFetchForExport={handleFetchForExport}
                onBack={() => setShowExport(false)}
                onStartScan={() => handleSelectTab('scan')}
              />
            ) : (
              <SettingsScreen
                active={activeTab === 'settings'}
                contacts={vault.contacts}
                contactCount={vault.count}
                storedCount={vault.storedCount}
                storageAvailable={vault.storageAvailable}
                onOpenExport={() => setShowExport(true)}
                onImportContacts={vault.importContacts}
              />
            )}
          </div>
        </main>

        <BottomNav activeTab={activeTab} onSelect={handleSelectTab} />
      </div>
    </div>
  )
}

export default App
