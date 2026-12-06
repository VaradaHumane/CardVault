import { createContact } from '../../src/lib/contact'
import {
  getCustomDesignations,
  matchDesignationInLine,
  saveCustomDesignations,
} from '../../src/lib/designations'
import { findDuplicateContacts } from '../../src/lib/duplicates'
import { contactToVCard } from '../../src/lib/export/vcard'
import type { OcrLineInfo } from '../../src/lib/ocr'
import { parseContactText } from '../../src/lib/parseContact'
import { parseQrPayload, parseVcfText } from '../../src/lib/qr'
import {
  extractTitlesFromLine,
  getCustomCredentials,
  getCustomPrefixes,
  matchStandaloneCredentialsLine,
  saveCustomCredentials,
  saveCustomPrefixes,
} from '../../src/lib/titles'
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

  await run('cross-checks designations longest-first with abbreviations & OCR typos', () => {
    const asst = matchDesignationInLine('Asst. Manager - Operations')
    assertEqual(asst?.canonical, 'Assistant Manager', 'Asst. Manager -> Assistant Manager')

    const typo = matchDesignationInLine('Asistant Manager')
    assertEqual(typo?.canonical, 'Assistant Manager', '1-char OCR typo still matches')

    const dgm = matchDesignationInLine('Ramesh Patel - Dy. General Manager')
    assertEqual(dgm?.canonical, 'Deputy General Manager', 'Dy. General Manager wins over Manager')
    assertEqual(dgm?.remainder, 'Ramesh Patel', 'remainder preserves person name')

    const prev = getCustomDesignations()
    try {
      saveCustomDesignations(['Jewel Appraiser'])
      const { fields, matchedDesignation } = parseContactText(
        'Suresh Soni\nJewel Appraiser\nSoni Jewels\n+91 98290 12345',
      )
      assertEqual(fields.designation, 'Jewel Appraiser', 'custom designation detected')
      assertEqual(matchedDesignation, 'Jewel Appraiser', 'matchedDesignation reported')
      assertEqual(fields.fullName, 'Suresh Soni', 'name extracted')
      assertEqual(fields.company, 'Soni Jewels', 'company extracted')
    } finally {
      saveCustomDesignations(prev)
    }
  })

  await run('handles big-company/small-person AND big-person/bottom-company layouts', () => {
    // Layout 1: Huge company without Pvt Ltd at top, small person + designation below
    const layoutCompanyFirst: OcrLineInfo[] = [
      { text: 'Apex Realty', confidence: 92, x0: 40, y0: 40, x1: 400, y1: 100, height: 60, blockIndex: 0 },
      { text: 'Ramesh Kulkarni', confidence: 90, x0: 40, y0: 140, x1: 280, y1: 168, height: 28, blockIndex: 1 },
      { text: 'Assistant Manager', confidence: 91, x0: 40, y0: 175, x1: 260, y1: 199, height: 24, blockIndex: 1 },
      { text: 'ramesh@apexrealty.in', confidence: 94, x0: 40, y0: 220, x1: 300, y1: 242, height: 22, blockIndex: 2 },
      { text: '+91 98220 11223', confidence: 93, x0: 40, y0: 250, x1: 240, y1: 272, height: 22, blockIndex: 2 },
    ]
    const res1 = parseContactText(
      layoutCompanyFirst.map((l) => l.text).join('\n'),
      layoutCompanyFirst,
    )
    assertEqual(res1.fields.company, 'Apex Realty', 'company detected despite no suffix')
    assertEqual(res1.fields.fullName, 'Ramesh Kulkarni', 'person detected despite smaller font')
    assertEqual(res1.fields.designation, 'Assistant Manager', 'Assistant Manager detected')

    // Layout 2: Big person name at top, company at the bottom
    const layoutPersonFirst: OcrLineInfo[] = [
      { text: 'Ananya Verma', confidence: 94, x0: 40, y0: 30, x1: 380, y1: 86, height: 56, blockIndex: 0 },
      { text: 'Deputy General Manager', confidence: 92, x0: 40, y0: 95, x1: 340, y1: 121, height: 26, blockIndex: 0 },
      { text: 'ananya.verma@novatech.io', confidence: 95, x0: 40, y0: 160, x1: 320, y1: 182, height: 22, blockIndex: 1 },
      { text: '+91 98100 54321', confidence: 93, x0: 40, y0: 190, x1: 240, y1: 212, height: 22, blockIndex: 1 },
      { text: 'NovaTech', confidence: 91, x0: 40, y0: 260, x1: 220, y1: 302, height: 42, blockIndex: 2 },
    ]
    const res2 = parseContactText(
      layoutPersonFirst.map((l) => l.text).join('\n'),
      layoutPersonFirst,
    )
    assertEqual(res2.fields.fullName, 'Ananya Verma', 'big-font person at top')
    assertEqual(res2.fields.designation, 'Deputy General Manager', 'DGM designation')
    assertEqual(res2.fields.company, 'NovaTech', 'single-word company at bottom matched via domain')
  })

  await run('extracts prefixes, qualifications, and standalone degree lines + vCard mapping', () => {
    const inline = extractTitlesFromLine('Dr. Kavita Rao, PhD, MSc')
    assertEqual(inline.prefixes.join(' '), 'Dr.', 'Dr. prefix extracted')
    assertEqual(inline.credentials.join(', '), 'PhD, MSc', 'PhD and MSc extracted')
    assertEqual(inline.cleanName, 'Kavita Rao', 'clean person name left')

    const doctorate = extractTitlesFromLine('Prof. Vikram Menon, Doctorate')
    assertEqual(doctorate.prefixes.join(' '), 'Prof.', 'Prof. extracted')
    assertEqual(doctorate.credentials.join(', '), 'Doctorate', 'Doctorate extracted')
    assertEqual(doctorate.cleanName, 'Vikram Menon', 'clean professor name')

    const standalone1 = matchStandaloneCredentialsLine('MBBS, MD')
    assertEqual(standalone1?.join(', '), 'MBBS, MD', 'standalone MBBS, MD matched')

    const standalone2 = matchStandaloneCredentialsLine('M.Sc., Ph.D.')
    assertEqual(standalone2?.join(', '), 'MSc, PhD', 'standalone M.Sc., Ph.D. canonicalized')

    const prevPrefixes = getCustomPrefixes()
    const prevCreds = getCustomCredentials()
    try {
      saveCustomPrefixes(['Brig.'])
      saveCustomCredentials(['D.Phil.'])

      const customInline = extractTitlesFromLine('Brig. Arjun Singh, D.Phil.')
      assertEqual(customInline.prefixes.join(' '), 'Brig.', 'custom prefix extracted')
      assertEqual(customInline.credentials.join(', '), 'D.Phil.', 'custom credential extracted')
      assertEqual(customInline.cleanName, 'Arjun Singh', 'custom name cleaned')

      const parsed = parseContactText(
        [
          'Dr. Neha Kulkarni',
          'M.Sc., Ph.D.',
          'Associate Professor',
          'BioGenome Labs Pvt. Ltd.',
          '+91 98450 11223',
          'neha@biogenome.in',
        ].join('\n'),
      )
      assertEqual(parsed.fields.prefix, 'Dr.', 'parsed prefix')
      assertEqual(parsed.fields.fullName, 'Neha Kulkarni', 'parsed clean name')
      assertEqual(parsed.fields.credentials, 'MSc, PhD', 'parsed standalone credentials below name')
      assertEqual(parsed.matchedPrefix, 'Dr.', 'matchedPrefix reported')
      assertEqual(parsed.matchedCredentials, 'MSc, PhD', 'matchedCredentials reported')
      assertEqual(parsed.fields.designation, 'Associate Professor', 'designation intact')
      assertEqual(parsed.fields.company, 'BioGenome Labs Pvt. Ltd.', 'company intact')

      const contact = createContact({
        fields: parsed.fields,
        ocr: { rawText: '', confidence: null, processedAt: '' },
        sourceImage: null,
      })
      const vcard = contactToVCard(contact)
      assertTrue(
        vcard.includes('FN;CHARSET=UTF-8:Dr. Neha Kulkarni\\, MSc\\, PhD') ||
          vcard.includes('FN;CHARSET=UTF-8:Dr. Neha Kulkarni, MSc, PhD'),
        'vCard FN includes prefix and credentials',
      )
      assertTrue(
        vcard.includes('N;CHARSET=UTF-8:Kulkarni;Neha;;Dr.;MSc\\, PhD') ||
          vcard.includes('N;CHARSET=UTF-8:Kulkarni;Neha;;Dr.;MSc, PhD'),
        'vCard N places prefix and credentials in 4th and 5th components',
      )
    } finally {
      saveCustomPrefixes(prevPrefixes)
      saveCustomCredentials(prevCreds)
    }
  })
}
