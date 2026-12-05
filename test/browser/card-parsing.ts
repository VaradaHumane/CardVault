import { createContact } from '../../src/lib/contact'
import { findDuplicateContacts } from '../../src/lib/duplicates'
import { parseContactText } from '../../src/lib/parseContact'
import { parseQrPayload, parseVcfText } from '../../src/lib/qr'
import { emptyContactFields, suggestWebsiteFromEmail } from '../../src/types/contact'
import { assertEqual, assertTrue, run } from '../helpers/harness'

export default async function runCardParsingSuite(): Promise<void> {
  await run('parses an Indian business card and ignores GSTIN as a phone', () => {
    const raw = [
      'SHREE BALAJI TRADERS PVT. LTD.',
      'CA Rajesh Sharma',
      'Managing Director',
      'Mob: +91 98765 43210 | Off: 080-23456789',
      'rajesh@balajitraders.co.in',
      'www.balajitraders.co.in',
      'Plot No 42, MG Road, Indiranagar',
      'Bengaluru, Karnataka - 560 001',
      'GSTIN: 29ABCDE1234F1Z5',
    ].join('\n')

    const { fields } = parseContactText(raw)

    assertEqual(fields.fullName, 'Rajesh Sharma', 'Indian honorific stripped from name')
    assertEqual(fields.company, 'SHREE BALAJI TRADERS PVT. LTD.', 'company extracted')
    assertEqual(fields.designation, 'Managing Director', 'designation extracted')
    assertEqual(fields.phone, '+91 98765 43210', 'mobile number extracted')
    assertEqual(fields.alternatePhone, '080-23456789', 'landline extracted')
    assertEqual(fields.email, 'rajesh@balajitraders.co.in', 'email extracted')
    assertEqual(fields.website, 'https://www.balajitraders.co.in', 'co.in URL extracted')
    assertEqual(fields.city, 'Bengaluru', 'Indian city extracted')
    assertEqual(fields.state, 'Karnataka', 'Indian state extracted')
    assertTrue(fields.address.includes('Plot No 42'), 'address contains street')
    assertTrue(fields.address.includes('560 001'), 'address contains spaced PIN code')
    assertTrue(fields.notes.includes('29ABCDE1234F1Z5'), 'GSTIN preserved in notes')
  })

  await run('prioritizes mobile over office/fax even when office appears first', () => {
    const raw = [
      'Priya Nair',
      'Acme Exports LLP',
      'F: +91 22 2654 3210',
      'M: +919820012345',
      'priya@acmeexports.in',
    ].join('\n')

    const { fields } = parseContactText(raw)

    assertEqual(fields.phone, '+919820012345', 'mobile promoted to primary phone')
    assertEqual(fields.alternatePhone, '+91 22 2654 3210', 'fax moved to alternatePhone')
  })

  await run('parses Unicode names, credentials, modern TLDs, and inline pipes', () => {
    const raw = [
      'Dr. José García, PhD | Principal Architect',
      'Atelier Lumière Studio',
      'jose@lumiere.studio • +33 1 42 68 55 00',
      'lumiere.studio',
    ].join('\n')

    const { fields } = parseContactText(raw)

    assertEqual(fields.fullName, 'José García', 'accented name preserved without PhD')
    assertEqual(fields.designation, 'Principal Architect', 'inline role extracted')
    assertEqual(fields.company, 'Atelier Lumière Studio', 'company extracted')
    assertEqual(fields.email, 'jose@lumiere.studio', 'email extracted')
    assertEqual(fields.phone, '+33 1 42 68 55 00', 'phone extracted')
    assertEqual(fields.website, 'https://lumiere.studio', 'modern .studio domain extracted')
  })

  await run('parses French labelled business cards', () => {
    const raw = [
      'Nom: Claire Moreau',
      'Société: Horizon Conseil',
      'Téléphone: +33 6 12 34 56 78',
      'Courriel: claire@horizon.fr',
      'Ville: Lyon',
      'Pays: France',
    ].join('\n')

    const { fields } = parseContactText(raw)

    assertEqual(fields.fullName, 'Claire Moreau', 'Nom parsed')
    assertEqual(fields.company, 'Horizon Conseil', 'Société parsed')
    assertEqual(fields.phone, '+33 6 12 34 56 78', 'Téléphone parsed')
    assertEqual(fields.email, 'claire@horizon.fr', 'Courriel parsed')
    assertEqual(fields.city, 'Lyon', 'Ville parsed')
    assertEqual(fields.country, 'France', 'Pays parsed')
  })

  await run('parses vCard and MECARD QR payloads', () => {
    const vcard = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      'FN:Anita Deshmukh',
      'ORG:Sahyadri Foods;Sales',
      'TITLE:Head of Distribution',
      'TEL;TYPE=CELL:+91 98111 22334',
      'EMAIL:anita@sahyadrifoods.in',
      'URL:https://sahyadrifoods.in',
      'ADR;TYPE=WORK:;;14 FC Road;Pune;Maharashtra;411004;India',
      'END:VCARD',
    ].join('\r\n')

    const qr = parseQrPayload(vcard)
    assertTrue(qr !== null, 'vCard QR parsed')
    assertEqual(qr?.fields.fullName, 'Anita Deshmukh', 'vCard FN')
    assertEqual(qr?.fields.company, 'Sahyadri Foods', 'vCard ORG')
    assertEqual(qr?.fields.department, 'Sales', 'vCard dept')
    assertEqual(qr?.fields.phone, '+91 98111 22334', 'vCard TEL')
    assertEqual(qr?.fields.city, 'Pune', 'vCard city')
    assertEqual(qr?.fields.state, 'Maharashtra', 'vCard state')

    const vcfList = parseVcfText(vcard)
    assertEqual(vcfList.length, 1, 'parseVcfText returns 1 record')
    assertEqual(vcfList[0].email, 'anita@sahyadrifoods.in', 'parseVcfText email')

    const mecard = parseQrPayload(
      'MECARD:N:Verma,Vikram;ORG:Metro Tech;TEL:9876543210;EMAIL:vikram@metrotech.io;;',
    )
    assertTrue(mecard !== null, 'MECARD QR parsed')
    assertEqual(mecard?.fields.fullName, 'Vikram Verma', 'MECARD name')
    assertEqual(mecard?.fields.phone, '9876543210', 'MECARD tel')
  })

  await run('detects duplicate contacts by normalized phone tail or email', () => {
    const existing = [
      createContact({
        id: 'c1',
        fields: {
          ...emptyContactFields(),
          fullName: 'Rajesh Sharma',
          phone: '+91 98765 43210',
          email: 'Rajesh@Acme.in',
        },
        ocr: { rawText: '', confidence: null, processedAt: '' },
        sourceImage: null,
      }),
    ]

    const byPhone = findDuplicateContacts(
      { ...emptyContactFields(), fullName: 'R. Sharma', phone: '9876543210' },
      existing,
    )
    assertEqual(byPhone.length, 1, 'matches +91 phone against 10-digit phone')

    const byEmail = findDuplicateContacts(
      { ...emptyContactFields(), fullName: 'Someone', email: 'rajesh@acme.in' },
      existing,
    )
    assertEqual(byEmail.length, 1, 'matches email case-insensitively')

    const distinct = findDuplicateContacts(
      {
        ...emptyContactFields(),
        fullName: 'Other Person',
        phone: '9111122222',
        email: 'other@acme.in',
      },
      existing,
    )
    assertEqual(distinct.length, 0, 'unrelated contact is not flagged')
  })

  await run('suggestWebsiteFromEmail skips webmail and suggests work domain', () => {
    assertEqual(suggestWebsiteFromEmail('dad@gmail.com'), null, 'gmail skipped')
    assertEqual(
      suggestWebsiteFromEmail('info@balajitraders.co.in'),
      'https://balajitraders.co.in',
      'company domain suggested',
    )
  })
}
