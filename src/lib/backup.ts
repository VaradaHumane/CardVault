import type { Contact, ContactFields } from '../types/contact'
import { emptyContactFields } from '../types/contact'
import { createContact } from './contact'
import { buildDownloadFileName, downloadBlob } from './download'
import type { ExportDelivery } from './download'
import { createId } from './id'
import { parseVcfText } from './qr'
import { asText } from './text'

export interface VaultBackupPayload {
  app: 'CardVault'
  version: 1
  exportedAt: string
  contacts: Contact[]
}

function sanitizeFields(raw: unknown): ContactFields {
  const base = emptyContactFields()
  if (typeof raw !== 'object' || raw === null) return base

  const record = raw as Record<string, unknown>
  for (const key of Object.keys(base) as Array<keyof ContactFields>) {
    base[key] = asText(record[key])
  }
  return base
}

function sanitizeContact(raw: unknown): Contact | null {
  if (typeof raw !== 'object' || raw === null) return null
  const candidate = raw as Partial<Contact>
  if (typeof candidate.fields !== 'object' || candidate.fields === null) return null

  const fields = sanitizeFields(candidate.fields)
  const hasAny =
    fields.fullName.trim() !== '' ||
    fields.company.trim() !== '' ||
    fields.email.trim() !== '' ||
    fields.phone.trim() !== ''
  if (!hasAny) return null

  const now = new Date().toISOString()

  return {
    id: typeof candidate.id === 'string' && candidate.id.trim() !== '' ? candidate.id : createId(),
    fields,
    ocr: {
      rawText: asText(candidate.ocr?.rawText),
      confidence:
        typeof candidate.ocr?.confidence === 'number' && Number.isFinite(candidate.ocr.confidence)
          ? candidate.ocr.confidence
          : null,
      processedAt:
        typeof candidate.ocr?.processedAt === 'string' ? candidate.ocr.processedAt : '',
    },
    sourceImage: candidate.sourceImage ?? null,
    ...(candidate.favorite === true ? { favorite: true } : {}),
    ...(Array.isArray(candidate.tags)
      ? {
          tags: candidate.tags
            .filter((t): t is string => typeof t === 'string' && t.trim() !== '')
            .map((t) => t.trim()),
        }
      : {}),
    createdAt: typeof candidate.createdAt === 'string' && candidate.createdAt !== '' ? candidate.createdAt : now,
    updatedAt: typeof candidate.updatedAt === 'string' && candidate.updatedAt !== '' ? candidate.updatedAt : now,
  }
}

export async function exportVaultBackup(
  contacts: Contact[],
  now = new Date(),
): Promise<{ fileName: string; count: number; delivery: ExportDelivery }> {
  const payload: VaultBackupPayload = {
    app: 'CardVault',
    version: 1,
    exportedAt: now.toISOString(),
    contacts,
  }

  const fileName = buildDownloadFileName('CardVault-Backup', 'json', now)
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  })

  const delivery = await downloadBlob(fileName, blob)
  return { fileName, count: contacts.length, delivery }
}

/**
 * Parses either a CardVault JSON backup or a `.vcf` vCard file into
 * ready-to-import Contact records.
 */
export async function parseVaultImportFile(file: File): Promise<Contact[]> {
  const text = await file.text()
  const trimmed = text.trim()

  if (trimmed === '') {
    throw new Error('That file is empty.')
  }

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      throw new Error('This JSON file could not be read. Make sure it is a CardVault backup.')
    }

    const rawList = Array.isArray(parsed)
      ? parsed
      : typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { contacts?: unknown }).contacts)
        ? (parsed as { contacts: unknown[] }).contacts
        : null

    if (rawList === null) {
      throw new Error('This file does not look like a CardVault backup.')
    }

    const contacts = rawList
      .map(sanitizeContact)
      .filter((item): item is Contact => item !== null)

    if (contacts.length === 0) {
      throw new Error('No valid contacts were found in that backup.')
    }

    return contacts
  }

  if (/BEGIN:VCARD/i.test(trimmed)) {
    const fieldRecords = parseVcfText(trimmed)
    if (fieldRecords.length === 0) {
      throw new Error('No readable contacts were found in that vCard file.')
    }

    return fieldRecords.map((fields) =>
      createContact({
        fields,
        ocr: { rawText: '', confidence: null, processedAt: '' },
        sourceImage: null,
      }),
    )
  }

  throw new Error('Choose a CardVault .json backup or a .vcf contact file.')
}
