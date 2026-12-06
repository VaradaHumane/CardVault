import { useRef, useState } from 'react'
import { Callout } from '../components/Callout'
import { DesignationsManager } from '../components/DesignationsManager'
import { TitlesManager } from '../components/TitlesManager'
import { DownloadIcon, UploadIcon } from '../components/Icon'
import { InstallGuide } from '../components/InstallGuide'
import { OfflineOcrStatus } from '../components/OfflineOcrStatus'
import type { StorageResult } from '../hooks/useContacts'
import { useScreenFocus } from '../hooks/useScreenFocus'
import { exportVaultBackup, parseVaultImportFile } from '../lib/backup'
import { applyTheme, getSavedTheme, type ThemeMode } from '../lib/theme'
import type { Contact } from '../types/contact'
import './screens.css'

type SettingsScreenProps = {
  active?: boolean
  contacts?: Contact[]
  contactCount: number
  storedCount: number
  storageAvailable: boolean
  onOpenExport: () => void
  onImportContacts?: (
    contacts: Contact[],
  ) => Promise<StorageResult<{ added: number; skipped: number }>>
}

export function SettingsScreen({
  active = true,
  contacts = [],
  contactCount,
  storedCount,
  storageAvailable,
  onOpenExport,
  onImportContacts,
}: SettingsScreenProps) {
  const headingRef = useScreenFocus<HTMLHeadingElement>(active)
  const [theme, setTheme] = useState<ThemeMode>(getSavedTheme)
  const [backupStatus, setBackupStatus] = useState<{
    kind: 'success' | 'error'
    message: string
  } | null>(null)
  const [busyBackup, setBusyBackup] = useState(false)
  const restoreInputRef = useRef<HTMLInputElement>(null)

  const storageLabel = storageAvailable
    ? 'On this device (IndexedDB)'
    : 'Unavailable in this browser'

  const handleThemeChange = (next: ThemeMode) => {
    setTheme(next)
    applyTheme(next)
  }

  const handleBackupExport = async () => {
    setBusyBackup(true)
    setBackupStatus(null)
    try {
      const result = await exportVaultBackup(contacts)
      setBackupStatus({
        kind: 'success',
        message:
          result.delivery === 'cancelled'
            ? 'Backup cancelled — nothing was saved.'
            : result.delivery === 'shared'
              ? `Shared ${result.count} contacts as ${result.fileName}. Save it to Files or iCloud.`
              : `Downloaded ${result.fileName} (${result.count} contacts).`,
      })
    } catch (cause) {
      setBackupStatus({
        kind: 'error',
        message:
          cause instanceof Error && cause.message !== ''
            ? cause.message
            : 'Could not create backup file.',
      })
    } finally {
      setBusyBackup(false)
    }
  }

  const handleRestoreFile = async (file: File | null) => {
    if (file === null || !onImportContacts) return
    setBusyBackup(true)
    setBackupStatus(null)
    try {
      const parsed = await parseVaultImportFile(file)
      const outcome = await onImportContacts(parsed)
      if (!outcome.ok) {
        setBackupStatus({ kind: 'error', message: outcome.error })
        return
      }

      const { added, skipped } = outcome.value
      setBackupStatus({
        kind: 'success',
        message:
          added === 0
            ? `All ${skipped} contacts in that file are already in your vault.`
            : skipped > 0
              ? `Imported ${added} new ${added === 1 ? 'contact' : 'contacts'} (${skipped} already present).`
              : `Imported ${added} ${added === 1 ? 'contact' : 'contacts'} into your vault.`,
      })
    } catch (cause) {
      setBackupStatus({
        kind: 'error',
        message:
          cause instanceof Error && cause.message !== ''
            ? cause.message
            : 'That file could not be imported.',
      })
    } finally {
      setBusyBackup(false)
    }
  }

  return (
    <div className="screen">
      <header>
        <h1 className="screen__heading" ref={headingRef} tabIndex={-1}>
          Settings
        </h1>
        <p className="screen__lede">
          Preferences, offline OCR, backups and iPhone install guide.
        </p>
      </header>

      <section className="panel" aria-labelledby="app-settings-heading">
        <h2 className="section-title" id="app-settings-heading">
          App &amp; Appearance
        </h2>

        <dl className="detail-list">
          <div className="detail-list__row">
            <dt className="detail-list__term">Storage</dt>
            <dd className="detail-list__value">{storageLabel}</dd>
          </div>
          <div className="detail-list__row">
            <dt className="detail-list__term">Contacts saved</dt>
            <dd className="detail-list__value">{contactCount}</dd>
          </div>
          <div className="detail-list__row">
            <dt className="detail-list__term">Records in database</dt>
            <dd className="detail-list__value">{storedCount}</dd>
          </div>
        </dl>

        <div className="theme-switcher" role="group" aria-label="Theme">
          {(
            [
              ['system', 'Auto (iPhone)'],
              ['light', 'Light'],
              ['dark', 'Dark'],
            ] as const
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              className={`pill-option ${theme === mode ? 'pill-option--active' : ''}`}
              aria-pressed={theme === mode}
              onClick={() => handleThemeChange(mode)}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      <section className="panel" aria-labelledby="designations-heading">
        <h2 className="section-title" id="designations-heading">
          Designations list
        </h2>
        <DesignationsManager />
      </section>

      <section className="panel" aria-labelledby="titles-heading">
        <h2 className="section-title" id="titles-heading">
          Prefixes & qualifications
        </h2>
        <TitlesManager />
      </section>

      <section className="panel" aria-labelledby="install-heading">
        <h2 className="section-title" id="install-heading">
          Add CardVault to your Home Screen
        </h2>
        <p className="note">
          Installed, CardVault opens full-screen like a normal app and works
          offline from your Home Screen.
        </p>
        <InstallGuide />
      </section>

      <section className="panel" aria-labelledby="offline-heading">
        <h2 className="section-title" id="offline-heading">
          Working offline
        </h2>
        <p className="note">
          Once opened once, browsing, searching, editing and exporting all work
          without internet. Prepare the recognition engine below for offline scanning.
        </p>
        <OfflineOcrStatus />
      </section>

      <section className="panel" aria-labelledby="export-heading">
        <h2 className="section-title" id="export-heading">
          Export &amp; Backup
        </h2>
        <p className="note">
          Export to Excel (`.xlsx`) or vCard (`.vcf`), or save/restore a JSON
          backup to move contacts between phones.
        </p>

        <div className="export-actions">
          <button
            type="button"
            className="button-primary"
            onClick={onOpenExport}
            disabled={contactCount === 0}
          >
            Open export centre
          </button>

          <button
            type="button"
            className="button-secondary"
            onClick={() => void handleBackupExport()}
            disabled={contactCount === 0 || busyBackup}
          >
            <DownloadIcon className="button__icon" />
            Save vault backup (.json)
          </button>

          {onImportContacts && (
            <>
              <input
                ref={restoreInputRef}
                type="file"
                accept=".json,.vcf,application/json,text/vcard,text/x-vcard"
                className="visually-hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null
                  e.target.value = ''
                  void handleRestoreFile(f)
                }}
              />
              <button
                type="button"
                className="button-secondary"
                onClick={() => restoreInputRef.current?.click()}
                disabled={busyBackup}
              >
                <UploadIcon className="button__icon" />
                Restore backup or import .vcf
              </button>
            </>
          )}
        </div>

        {backupStatus !== null && (
          <div style={{ marginTop: '0.75rem' }}>
            <Callout
              tone={backupStatus.kind === 'success' ? 'success' : 'error'}
              title={backupStatus.kind === 'success' ? 'Done' : 'Import failed'}
              live
            >
              <p>{backupStatus.message}</p>
            </Callout>
          </div>
        )}
      </section>

      <Callout tone="info" title="Where your contacts live">
        <p>
          Everything stays in IndexedDB on this device—no server, account, or
          tracking. On iPhone, always open CardVault from the Home Screen icon
          and save a backup file every now and then.
        </p>
      </Callout>
    </div>
  )
}
