import type { ContactFields, ContactTextField } from '../types/contact'
import { emptyContactFields } from '../types/contact'
import { getAllDesignations, matchDesignationInLine } from './designations'
import type { OcrLineInfo } from './ocr'
import { asText, truncateToCodePoints } from './text'
import {
  extractTitlesFromLine,
  getAllCredentials,
  getAllPrefixes,
  matchStandaloneCredentialsLine,
} from './titles'

/**
 * Layout-aware deterministic OCR text parser.
 *
 * Combines:
 * - Predefined + custom designation cross-checking (`designations.ts`)
 * - Font height & block geometry from Tesseract (`OcrLineInfo[]`)
 * - Email local-part <-> Person Name & Email/Website domain <-> Company Name matching
 * - Indian, Western, and multilingual card formats
 */

export interface ParsedContact {
  fields: ContactFields
  /** Short statements about what was *not* found, shown on the review screen. */
  diagnostics: string[]
  /** Canonical designation matched from the predefined/custom designations list, if any. */
  matchedDesignation?: string | null
  /** Canonical prefix matched from the predefined/custom prefixes list, if any. */
  matchedPrefix?: string | null
  /** Canonical qualifications matched from the predefined/custom credentials list, if any. */
  matchedCredentials?: string | null
}

const EMAIL_PATTERN =
  /[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,24}/gi

const LINKEDIN_PATTERN =
  /(?:https?:\/\/)?(?:[\w-]+\.)?linkedin\.com\/(?:in|pub|company|profile)\/[A-Za-z0-9_%.-]+/i

const BARE_DOMAIN_PATTERN =
  '(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.)+(?:co\\.in|org\\.in|net\\.in|ac\\.in|gov\\.in|co\\.uk|org\\.uk|com\\.au|com\\.sg|co\\.nz|co\\.za|co\\.jp|com|net|org|io|co|dev|ai|app|tech|cloud|studio|design|agency|digital|consulting|solutions|services|media|biz|info|me|xyz|pro|law|health|care|edu|gov|uk|de|fr|au|ca|jp|sg|za|us|in|nl|se|no|es|it|ae|ch|hk|nz|pk|bd|lk|my|id|th|vn|ph|br|mx|il|tr|pl|pt|be|at|dk|fi|ie)'

const URL_PATTERN = new RegExp(
  `(?:https?:\\/\\/|www\\.)[^\\s]+|${BARE_DOMAIN_PATTERN}(?:[/?#][^\\s]*)?`,
  'gi',
)

const PHONE_PATTERN =
  /(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,5}\)[\s.-]?)?(?:\d{1,5}(?:[\s.-]\d{2,5}){1,5}|\d{10,13})(?:\s?(?:ext|extn|x)\.?\s?\d{1,6})?/g

const DATE_LIKE_PATTERN = /^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/

const NON_PHONE_ID_PREFIX =
  /\b(?:gst|gstin|cin|pan|fssai|udyam|tin|tan|iso|vat|ifsc|pin|pincode|zip)\s*[:-]?\s*$/i
const GSTIN_PATTERN = /\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/i
const CIN_PATTERN = /\b[LU]\d{5}[A-Z]{2}\d{4}[A-Z]{3}\d{6}\b/i

const MAX_NOTES_LENGTH = 600

const LABEL_LINE_PATTERN =
  /^([\p{L}][\p{L}\s&/.-]{0,24}?)\s*:\s*(.+)$/u

const SPACED_LABEL_PATTERN =
  /^([\p{L}][\p{L}\s&/.-]{0,24}?)\s{1,4}(\S.*)$/u

const SHORT_PHONE_LABEL_PATTERN =
  /^(mob|mobile|cell|ph|phone|tel|wa|whatsapp|off|office|res|dir|direct|fax|[mtodfpcw])\s*[:.-]\s*(.+)$/i

const FIELD_LABELS: Record<string, ContactTextField> = {
  name: 'fullName',
  fullname: 'fullName',
  contactname: 'fullName',
  prefix: 'prefix',
  salutation: 'prefix',
  'title prefix': 'prefix',
  qualifications: 'credentials',
  qualification: 'credentials',
  credentials: 'credentials',
  credential: 'credentials',
  degree: 'credentials',
  degrees: 'credentials',
  nom: 'fullName',
  nombre: 'fullName',
  nome: 'fullName',
  firstname: 'firstName',
  'first name': 'firstName',
  givenname: 'firstName',
  prénom: 'firstName',
  prenom: 'firstName',
  lastname: 'lastName',
  'last name': 'lastName',
  surname: 'lastName',
  company: 'company',
  organisation: 'company',
  organization: 'company',
  employer: 'company',
  firm: 'company',
  firma: 'company',
  société: 'company',
  societe: 'company',
  entreprise: 'company',
  empresa: 'company',
  title: 'designation',
  designation: 'designation',
  role: 'designation',
  position: 'designation',
  jobtitle: 'designation',
  fonction: 'designation',
  poste: 'designation',
  cargo: 'designation',
  department: 'department',
  dept: 'department',
  division: 'department',
  team: 'department',
  abteilung: 'department',
  phone: 'phone',
  ph: 'phone',
  tel: 'phone',
  telephone: 'phone',
  téléphone: 'phone',
  tél: 'phone',
  telefon: 'phone',
  teléfono: 'phone',
  telefono: 'phone',
  telefone: 'phone',
  mobile: 'phone',
  mob: 'phone',
  cell: 'phone',
  cellphone: 'phone',
  portable: 'phone',
  móvil: 'phone',
  movil: 'phone',
  mobil: 'phone',
  handy: 'phone',
  whatsapp: 'phone',
  wa: 'phone',
  altphone: 'alternatePhone',
  'alt phone': 'alternatePhone',
  alternatephone: 'alternatePhone',
  'alternate phone': 'alternatePhone',
  office: 'alternatePhone',
  off: 'alternatePhone',
  res: 'alternatePhone',
  residence: 'alternatePhone',
  landline: 'alternatePhone',
  fax: 'alternatePhone',
  direct: 'alternatePhone',
  email: 'email',
  'e-mail': 'email',
  emailaddress: 'email',
  mail: 'email',
  courriel: 'email',
  correo: 'email',
  website: 'website',
  web: 'website',
  url: 'website',
  site: 'website',
  homepage: 'website',
  webseite: 'website',
  linkedin: 'linkedin',
  address: 'address',
  addr: 'address',
  street: 'address',
  adresse: 'address',
  dirección: 'address',
  direccion: 'address',
  endereço: 'address',
  endereco: 'address',
  straße: 'address',
  strasse: 'address',
  city: 'city',
  town: 'city',
  ville: 'city',
  ciudad: 'city',
  cidade: 'city',
  stadt: 'city',
  state: 'state',
  province: 'state',
  region: 'state',
  country: 'country',
  pays: 'country',
  país: 'country',
  pais: 'country',
  land: 'country',
  notes: 'notes',
  note: 'notes',
}

const PRIMARY_PHONE_SHORT_LABELS = new Set([
  'm', 'mob', 'mobile', 'c', 'cell', 'p', 'ph', 'phone', 't', 'tel', 'w', 'wa', 'whatsapp',
])

const ALTERNATE_PHONE_SHORT_LABELS = new Set([
  'o', 'off', 'office', 'f', 'fax', 'd', 'dir', 'direct', 'res',
])

const HONORIFICS = new Set([
  'mr', 'mrs', 'ms', 'miss', 'mx', 'dr', 'prof', 'sir', 'madam',
  'shri', 'smt', 'kumari', 'adv', 'er', 'ar', 'ca', 'cs',
])

/** Strong legal/corporate suffixes. */
const COMPANY_LEGAL_TOKENS = new Set([
  'inc', 'llc', 'llp', 'ltd', 'limited', 'corp', 'corporation', 'co', 'company',
  'gmbh', 'pvt', 'private', 'plc', 'pte', 'srl', 'oy', 'ab', 'as', 'kk',
  'holdings', 'group', 'enterprises', 'enterprise', 'industries', 'associates',
  'consultancy', 'ventures', 'partners', 'co-op',
])

/** Industry / business nouns commonly part of company names without "Pvt Ltd". */
const COMPANY_INDUSTRY_TOKENS = new Set([
  'technologies', 'technology', 'tech', 'solutions', 'systems', 'services',
  'labs', 'laboratories', 'studio', 'studios', 'agency', 'agencies',
  'consulting', 'consultants', 'capital', 'media', 'digital', 'networks',
  'software', 'international', 'global', 'bank', 'university', 'institute',
  'hospital', 'clinic', 'foundation', 'trust', 'resorts', 'hotels', 'logistics',
  'traders', 'trading', 'exports', 'imports', 'jewellers', 'jewelers',
  'jewels', 'jewellery', 'jewelry', 'gems', 'diamonds',
  'builders', 'developers', 'infra', 'infrastructure', 'pharma', 'pharmaceuticals',
  'textiles', 'constructions', 'chemicals', 'motors', 'automobiles',
  'electronics', 'optics', 'hospitality', 'foods', 'garments', 'fabrics',
  'handicrafts', 'steels', 'alloys', 'plastics', 'machinery', 'hardware',
  'emporium', 'printers', 'packaging', 'realty', 'properties', 'estates',
  'engineering', 'manufacturing', 'dental', 'optical', 'academy', 'school',
  'college', 'travels', 'tours', 'holidays', 'healthcare', 'diagnostics',
  'communications', 'advertising', 'creations', 'designs', 'interiors',
  'stores', 'mart', 'catering', 'events', 'pharmacy', 'collections',
  'india', 'bharat', 'overseas', 'worldwide',
])

const ALL_COMPANY_TOKENS = new Set([
  ...COMPANY_LEGAL_TOKENS,
  ...COMPANY_INDUSTRY_TOKENS,
])

const TAGLINE_TOKENS = new Set([
  'your', 'our', 'we', 'you', 'trusted', 'quality', 'excellence', 'best',
  'leading', 'delivering', 'serving', 'committed', 'passion', 'since',
  'established', 'estd', 'certified', 'specialist', 'specialists', 'all',
  'kinds', 'deals', 'dealing', 'wholesale', 'retail', 'manufacturers',
  'suppliers', 'importers', 'exporters', 'one-stop', 'complete',
])

const DEPARTMENT_TOKENS = new Set([
  'sales', 'marketing', 'engineering', 'finance', 'accounts', 'accounting',
  'hr', 'human', 'resources', 'operations', 'it', 'legal', 'compliance',
  'design', 'product', 'customer', 'success', 'business', 'development',
  'procurement', 'supply', 'chain', 'quality', 'assurance', 'research',
  'training', 'administration', 'relations', 'communications', 'tax', 'audit',
  'risk', 'security', 'and', 'of', 'the', 'department', 'dept', 'division',
  'team', 'group',
])

const FREE_WEBMAIL_DOMAINS = new Set([
  'gmail', 'googlemail', 'yahoo', 'ymail', 'outlook', 'hotmail', 'live',
  'msn', 'icloud', 'me', 'mac', 'rediffmail', 'proton', 'protonmail', 'aol',
  'zoho',
])

const COUNTRY_NAMES = [
  'united states of america',
  'united states',
  'united kingdom',
  'new zealand',
  'south africa',
  'saudi arabia',
  'united arab emirates',
  'czech republic',
  'sri lanka',
  'costa rica',
  'south korea',
  'hong kong',
  'india', 'usa', 'canada', 'australia', 'ireland', 'england', 'scotland',
  'wales', 'france', 'germany', 'italy', 'spain', 'portugal', 'belgium',
  'switzerland', 'austria', 'sweden', 'norway', 'denmark', 'finland', 'poland',
  'greece', 'turkey', 'russia', 'ukraine', 'israel', 'egypt', 'morocco',
  'nigeria', 'kenya', 'ghana', 'brazil', 'mexico', 'argentina', 'chile',
  'colombia', 'peru', 'singapore', 'malaysia', 'indonesia', 'thailand',
  'vietnam', 'philippines', 'china', 'japan', 'taiwan', 'pakistan',
  'bangladesh', 'nepal', 'qatar', 'kuwait', 'oman', 'bahrain', 'jordan',
  'lebanon', 'iran', 'iraq',
]

const COUNTRY_CODES = new Set([
  'US', 'UK', 'UAE', 'IN', 'DE', 'FR', 'IT', 'ES', 'NL', 'SE', 'NO',
  'CA', 'AU', 'NZ', 'JP', 'CN', 'SG', 'ZA', 'BR', 'MX', 'IE', 'CH',
  'AT', 'BE', 'DK', 'FI', 'PL', 'PT', 'GR', 'TR', 'AE', 'IL',
])

const US_STATE_CODES = new Set([
  'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'FL', 'GA', 'HI', 'ID',
  'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS',
  'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK',
  'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV',
  'WI', 'WY', 'DC',
])

const REGION_NAMES = [
  'andhra pradesh', 'himachal pradesh', 'uttar pradesh', 'madhya pradesh',
  'arunachal pradesh', 'tamil nadu', 'west bengal', 'jammu and kashmir',
  'jammu & kashmir', 'dadra and nagar haveli', 'daman and diu',
  'new south wales', 'western australia', 'south australia', 'british columbia',
  'newfoundland', 'nova scotia', 'ontario', 'quebec', 'alberta',
  'assam', 'bihar', 'chhattisgarh', 'delhi', 'new delhi', 'goa', 'gujarat',
  'haryana', 'jharkhand', 'karnataka', 'kerala', 'ladakh', 'maharashtra',
  'manipur', 'meghalaya', 'mizoram', 'nagaland', 'odisha', 'orissa', 'punjab',
  'rajasthan', 'sikkim', 'telangana', 'tripura', 'uttarakhand', 'uttaranchal',
  'andaman', 'lakshadweep', 'puducherry', 'pondicherry', 'chandigarh',
  'alabama', 'arizona', 'arkansas', 'california', 'colorado', 'connecticut',
  'delaware', 'florida', 'georgia', 'hawaii', 'idaho', 'illinois', 'indiana',
  'iowa', 'kansas', 'kentucky', 'louisiana', 'maine', 'maryland',
  'massachusetts', 'michigan', 'minnesota', 'mississippi', 'missouri',
  'montana', 'nebraska', 'nevada', 'ohio', 'oklahoma', 'oregon',
  'pennsylvania', 'tennessee', 'texas', 'utah', 'vermont', 'virginia',
  'washington', 'wisconsin', 'wyoming',
]

const MAJOR_CITIES = [
  'bengaluru', 'bangalore', 'mumbai', 'new delhi', 'delhi', 'chennai', 'madras',
  'kolkata', 'calcutta', 'hyderabad', 'pune', 'ahmedabad', 'surat', 'jaipur',
  'lucknow', 'kanpur', 'nagpur', 'indore', 'thane', 'bhopal', 'visakhapatnam',
  'patna', 'vadodara', 'ghaziabad', 'ludhiana', 'agra', 'nashik', 'faridabad',
  'meerut', 'rajkot', 'varanasi', 'srinagar', 'aurangabad', 'dhanbad',
  'amritsar', 'navi mumbai', 'prayagraj', 'allahabad', 'ranchi', 'howrah',
  'coimbatore', 'jabalpur', 'gwalior', 'vijayawada', 'jodhpur', 'madurai',
  'raipur', 'kota', 'chandigarh', 'guwahati', 'solapur', 'hubballi', 'hubli',
  'mysuru', 'mysore', 'tiruchirappalli', 'tiruppur', 'gurugram', 'gurgaon',
  'noida', 'greater noida', 'kochi', 'cochin', 'thiruvananthapuram',
  'trivandrum', 'bhubaneswar', 'dehradun', 'udaipur', 'mangalore', 'mangaluru',
  'london', 'new york', 'san francisco', 'singapore', 'dubai', 'toronto',
  'sydney', 'melbourne', 'tokyo', 'paris', 'berlin', 'munich', 'amsterdam',
]

const STREET_TOKENS = [
  'street', 'st', 'road', 'rd', 'avenue', 'ave', 'lane', 'ln', 'drive', 'dr',
  'boulevard', 'blvd', 'suite', 'ste', 'floor', 'fl', 'block', 'plot', 'tower',
  'building', 'bldg', 'apartment', 'apt', 'marg', 'highway', 'hwy', 'park',
  'plaza', 'square', 'court', 'ct', 'place', 'pl', 'via', 'viale', 'corso',
  'rue', 'avenida', 'calle', 'platz', 'gasse', 'weg', 'straat',
  'flat', 'survey', 'door', 'shop', 'sco', 'scf', 'sector', 'phase', 'stage',
  'cross', 'main', 'nagar', 'colony', 'vihar', 'enclave', 'layout', 'extn',
  'extension', 'chowk', 'bazaar', 'bazar', 'puram', 'puri', 'ganj', 'bagh',
  'opp', 'opposite', 'near', 'behind', 'beside', 'above', 'taluk', 'tehsil',
  'dist', 'district', 'complex', 'arcade', 'centre', 'center', 'chambers',
  'bhavan', 'bhawan', 'sadan', 'niwas', 'kunj', 'industrial', 'estate',
]

const STREET_TOKEN_SET: ReadonlySet<string> = new Set(STREET_TOKENS)

interface WorkLine {
  text: string
  original: string
  consumed: boolean
  /** Font box height in px when available from Tesseract blocks. */
  height: number | null
  y0: number | null
  blockIndex: number | null
}

function normalizeWhitespace(value: string): string {
  return value
    .replace(/[\u2018\u2019\u201b\u2032]/g, "'")
    .replace(/[\u201c\u201d\u201f\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\u00b7\u2022\u25aa\u25cf]/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim()
}

function tokens(value: string): string[] {
  return normalizeWhitespace(value)
    .split(' ')
    .filter((token) => token !== '')
}

function normalizeToken(token: string): string {
  return token.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
}

function containsToken(value: string, dictionary: ReadonlySet<string>): boolean {
  return tokens(value).some((token) => dictionary.has(normalizeToken(token)))
}

function stripTrailingPunctuation(value: string): string {
  return value.replace(/^[\s,;|/:-]+|[\s,;|/:-]+$/g, '')
}

function collapse(value: string): string {
  return stripTrailingPunctuation(normalizeWhitespace(value))
}

function countDigits(value: string): number {
  return value.replace(/\D/g, '').length
}

function setField(
  fields: ContactFields,
  key: ContactTextField,
  value: string,
): boolean {
  const cleaned = collapse(value)

  if (cleaned === '') return false
  if (fields[key] !== '') return false

  fields[key] = cleaned
  return true
}

function appendNote(fields: ContactFields, value: string): void {
  const cleaned = collapse(value)

  if (cleaned === '') return

  const existing = asText(fields.notes).trim()
  fields.notes = existing === '' ? cleaned : `${existing}\n${cleaned}`
}

function normalizeWebsite(value: string): string {
  const cleaned = collapse(value).replace(/[.,;:)\]]+$/, '')

  if (cleaned === '') return ''
  if (/^https?:\/\//i.test(cleaned)) return cleaned
  if (/^linkedin\.com/i.test(cleaned)) return `https://${cleaned}`

  return `https://${cleaned}`
}

function isEmailLike(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.trim())
}

function isPhoneLike(value: string): boolean {
  const digits = countDigits(value)
  return digits >= 7 && digits <= 15 && !DATE_LIKE_PATTERN.test(value.trim())
}

function isUrlLike(value: string): boolean {
  return /^(?:https?:\/\/|www\.|[a-z0-9-]+(?:\.[a-z0-9-]+)+)/i.test(
    value.trim(),
  )
}

function extractPhrase(
  value: string,
  phrases: readonly string[],
): { match: string; index: number; length: number } | null {
  let best: { match: string; index: number; length: number } | null = null

  for (const phrase of phrases) {
    const pattern = new RegExp(
      `(^|[^\\p{L}])(${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?![\\p{L}])`,
      'iu',
    )
    const match = pattern.exec(value)

    if (match === null) continue
    if (best !== null && match[2].length <= best.length) continue

    best = {
      match: match[2],
      index: match.index + match[1].length,
      length: match[2].length,
    }
  }

  return best
}

function extractUppercaseToken(
  value: string,
  codes: Set<string>,
): { match: string; index: number; length: number } | null {
  const pattern = /(^|[^A-Za-z0-9])([A-Za-z]{2,3})(?![A-Za-z0-9])/g
  let match: RegExpExecArray | null
  let best: { match: string; index: number; length: number } | null = null

  while ((match = pattern.exec(value)) !== null) {
    const token = match[2]

    if (!codes.has(token)) continue

    best = {
      match: token,
      index: match.index + match[1].length,
      length: token.length,
    }
    break
  }

  return best
}

function blankOut(value: string, index: number, length: number): string {
  return (
    value.slice(0, index) + ' '.repeat(length) + value.slice(index + length)
  )
}

function removeMatch(line: WorkLine, index: number, length: number): void {
  line.text = blankOut(line.text, index, length)
}

function findPhoneCandidates(line: WorkLine): string[] {
  const found: string[] = []
  const pattern = new RegExp(PHONE_PATTERN.source, 'g')
  let match: RegExpExecArray | null

  while ((match = pattern.exec(line.text)) !== null) {
    const raw = match[0]
    const before = line.text[match.index - 1] ?? ''
    const after = line.text[match.index + raw.length] ?? ''
    const prefixContext = line.text.slice(Math.max(0, match.index - 20), match.index)

    if (/[\p{L}@]/u.test(before) || /[\p{L}@]/u.test(after)) continue
    if (NON_PHONE_ID_PREFIX.test(prefixContext)) continue
    if (!isPhoneLike(raw)) continue

    found.push(collapse(raw))
    removeMatch(line, match.index, raw.length)
  }

  return found
}

function assignPhone(
  fields: ContactFields,
  value: string,
  preferPrimary = false,
): void {
  const cleaned = collapse(value)
  if (cleaned === '') return

  if (fields.phone === '') {
    fields.phone = cleaned
    return
  }

  if (preferPrimary && fields.alternatePhone === '' && fields.phone !== cleaned) {
    fields.alternatePhone = fields.phone
    fields.phone = cleaned
    return
  }

  if (fields.alternatePhone === '' && fields.phone !== cleaned) {
    fields.alternatePhone = cleaned
  }
}

function looksLikeNameShape(
  rawText: string,
  prefixesList: readonly string[],
  credentialsList: readonly string[],
): boolean {
  const extracted = extractTitlesFromLine(rawText, prefixesList, credentialsList)
  const text = extracted.cleanName

  if (text === '') return false
  if (/\d/.test(text)) return false
  if (/[@&]/.test(text)) return false
  if (GSTIN_PATTERN.test(text) || CIN_PATTERN.test(text)) return false

  URL_PATTERN.lastIndex = 0
  if (URL_PATTERN.test(text)) return false
  URL_PATTERN.lastIndex = 0

  const meaningful = tokens(text)

  if (meaningful.length < 2 || meaningful.length > 4) return false

  const remaining = meaningful.join(' ')

  if (containsToken(remaining, ALL_COMPANY_TOKENS)) return false
  if (containsToken(remaining, DEPARTMENT_TOKENS)) return false
  if (containsToken(remaining, STREET_TOKEN_SET)) return false
  if (containsToken(remaining, TAGLINE_TOKENS)) return false

  return meaningful.every(
    (part) =>
      /^[\p{Lu}][\p{L}'’-]*\.?$/u.test(part) ||
      /^[\p{Lo}\p{M}]{2,}$/u.test(part),
  )
}

function splitFullName(
  fullName: string,
  prefixesList: readonly string[] = getAllPrefixes(),
  credentialsList: readonly string[] = getAllCredentials(),
): {
  firstName: string
  lastName: string
} {
  const extracted = extractTitlesFromLine(fullName, prefixesList, credentialsList)
  const parts = tokens(extracted.cleanName)

  if (parts.length < 2) return { firstName: '', lastName: '' }

  return {
    firstName: parts[0].replace(/\.$/, ''),
    lastName: parts[parts.length - 1].replace(/\.$/, ''),
  }
}

const POSTCODE_PATTERN =
  /\b(?:\d{5}(?:-\d{4})?|\d{3}\s?\d{3}|\d{4,5}|[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}|[A-Z]\d[A-Z]\s?\d[A-Z]\d)\b/i

function matchPostcode(value: string): string | null {
  const match = POSTCODE_PATTERN.exec(value)
  return match === null ? null : collapse(match[0])
}

function stripPostcode(value: string): string {
  return collapse(value.replace(POSTCODE_PATTERN, ' '))
}

function looksLikeAllCapsLine(text: string): boolean {
  const letters = text.replace(/[^\p{L}]/gu, '')
  if (letters.length < 3) return false
  return letters === letters.toUpperCase() && /\p{Lu}{3}/u.test(letters)
}

function splitRawLines(rawText: string, layoutLines?: OcrLineInfo[]): WorkLine[] {
  const normalized = (rawText || '')
    .replace(/[\u2018\u2019\u201b\u2032]/g, "'")
    .replace(/[\u201c\u201d\u201f\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, '-')

  const result: WorkLine[] = []

  if (layoutLines && layoutLines.length > 0) {
    for (const info of layoutLines) {
      const cleaned = normalizeWhitespace(info.text)
      if (cleaned === '') continue
      const segments = cleaned
        .split(/\s*(?:\||[\u2022\u25aa\u25cf\u00b7]|(?<!:)\/\/)\s*/)
        .map((s) => s.trim())
        .filter((s) => s !== '')

      for (const seg of segments) {
        result.push({
          text: seg,
          original: seg,
          consumed: false,
          height: info.height,
          y0: info.y0,
          blockIndex: info.blockIndex,
        })
      }
    }
    return result
  }

  for (const rawLine of normalized.split(/\r?\n/)) {
    const cleaned = rawLine.replace(/[ \t]+/g, ' ').trim()
    if (cleaned === '') continue

    const segments = cleaned
      .split(/\s*(?:\||[\u2022\u25aa\u25cf\u00b7]|(?<!:)\/\/)\s*/)
      .map((s) => s.trim())
      .filter((s) => s !== '')

    for (const seg of segments) {
      result.push({
        text: seg,
        original: seg,
        consumed: false,
        height: null,
        y0: null,
        blockIndex: null,
      })
    }
  }

  return result
}

function extractDomainKeywords(email: string, website: string): string[] {
  const candidates: string[] = []
  const pushHost = (host: string) => {
    const cleanHost = host.toLowerCase().replace(/^www\./, '').split('/')[0]
    const root = cleanHost.split('.')[0] ?? ''
    if (root.length >= 3 && !FREE_WEBMAIL_DOMAINS.has(root)) {
      candidates.push(root)
    }
  }

  if (email.includes('@')) pushHost(email.split('@')[1] ?? '')
  if (website !== '') {
    pushHost(website.replace(/^https?:\/\//i, ''))
  }

  return [...new Set(candidates)]
}

function matchesDomainHint(lineText: string, domainRoots: string[]): boolean {
  if (domainRoots.length === 0) return false
  const compactLine = lineText.toLowerCase().replace(/[^a-z0-9]/g, '')
  if (compactLine.length < 3) return false

  const lineWords = tokens(lineText)
    .map(normalizeToken)
    .filter((w) => w.length >= 3 && !ALL_COMPANY_TOKENS.has(w))
  const joinedSignificant = lineWords.join('')

  return domainRoots.some((root) => {
    if (compactLine.includes(root)) return true
    if (joinedSignificant.length >= 4 && root.includes(joinedSignificant)) return true
    return lineWords.some((w) => w.length >= 4 && root.includes(w))
  })
}

function matchesEmailLocalPart(
  lineText: string,
  email: string,
  prefixesList: readonly string[],
  credentialsList: readonly string[],
): boolean {
  if (!email.includes('@')) return false
  const local = email.split('@')[0].toLowerCase().replace(/[^a-z]/g, '')
  if (local.length < 3) return false
  if (['info', 'sales', 'support', 'contact', 'hello', 'admin', 'office', 'hr', 'enquiry'].includes(local)) {
    return false
  }

  const extracted = extractTitlesFromLine(lineText, prefixesList, credentialsList)
  const nameWords = tokens(extracted.cleanName)
    .map(normalizeToken)
    .filter((w) => w.length >= 3)

  return nameWords.some((w) => local.includes(w))
}

function isLikelyAddressOrId(text: string): boolean {
  if (GSTIN_PATTERN.test(text) || CIN_PATTERN.test(text)) return true
  const withoutHonorifics = tokens(text)
    .filter((t) => !HONORIFICS.has(normalizeToken(t)))
    .join(' ')
  if (containsToken(withoutHonorifics, STREET_TOKEN_SET)) return true
  if (/^\s*(?:#|no\.?\s*)?\d+[A-Za-z/-]*[\s,]/i.test(text)) return true
  if (matchPostcode(text) !== null && /,/.test(text)) return true
  if (extractPhrase(text, MAJOR_CITIES) !== null && /,/.test(text)) return true
  if (extractPhrase(text, REGION_NAMES) !== null && /,/.test(text)) return true
  return false
}

function isLikelyTagline(text: string): boolean {
  const words = tokens(text)
  if (words.length >= 6 && !containsToken(text, COMPANY_LEGAL_TOKENS)) return true
  if (containsToken(text, TAGLINE_TOKENS) && !containsToken(text, COMPANY_LEGAL_TOKENS)) {
    return true
  }
  return false
}

function medianHeight(lines: WorkLine[]): number | null {
  const heights = lines
    .map((l) => l.height)
    .filter((h): h is number => h !== null && h > 0)
    .sort((a, b) => a - b)
  if (heights.length === 0) return null
  return heights[Math.floor(heights.length / 2)]
}

/**
 * Jointly resolves Person Name and Company Name across remaining lines using
 * font prominence, email/website domain clues, email local-part clues, business
 * suffixes, and proximity to the detected Designation.
 */
function resolveNameAndCompany(
  lines: WorkLine[],
  fields: ContactFields,
  designationIndex: number,
  credentialsIndex: number,
  designationsList: readonly string[],
  prefixesList: readonly string[],
  credentialsList: readonly string[],
): { nameIndex: number; companyIndex: number } {
  const medHeight = medianHeight(lines)
  const domainRoots = extractDomainKeywords(fields.email, fields.website)

  const candidates: Array<{
    index: number
    personScore: number
    companyScore: number
  }> = []

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (line.consumed) continue

    const text = collapse(line.text)
    if (text === '' || text.length < 2) continue
    if (!/[\p{L}]{2}/u.test(text)) continue
    if (isLikelyAddressOrId(text) || isLikelyTagline(text)) continue

    const words = tokens(text)
    if (words.length > 8) continue

    const titleExtraction = extractTitlesFromLine(text, prefixesList, credentialsList)
    const hasHonorific =
      titleExtraction.prefixes.length > 0 ||
      words.some((w) => HONORIFICS.has(normalizeToken(w)))
    const hasCredentials = titleExtraction.credentials.length > 0
    const hasLegal = containsToken(text, COMPANY_LEGAL_TOKENS)
    const hasIndustry = containsToken(text, COMPANY_INDUSTRY_TOKENS)
    const hasAmpersand = /\s&\s/.test(text)
    const hasDigits = /\d/.test(text)
    const isAllCaps = looksLikeAllCapsLine(text)
    const domainHit = matchesDomainHint(text, domainRoots)
    const emailNameHit = matchesEmailLocalPart(
      text,
      fields.email,
      prefixesList,
      credentialsList,
    )
    const nameShaped = looksLikeNameShape(text, prefixesList, credentialsList)
    const isDesigOnly = matchDesignationInLine(text, designationsList)?.coversLine === true

    if (isDesigOnly) continue

    const isLargeFont =
      medHeight !== null && line.height !== null && line.height >= medHeight * 1.22
    const isLargestGroup =
      medHeight !== null && line.height !== null && line.height >= medHeight * 1.4

    let personScore = -100
    if (!hasLegal && !hasAmpersand && !hasDigits && nameShaped) {
      personScore = 16
      if (hasHonorific) personScore += 32
      if (hasCredentials) personScore += 28
      if (emailNameHit) personScore += 45
      if (words.length === 2 || words.length === 3) personScore += 6
      if (/[a-z]/.test(text)) personScore += 4
      if (isLargeFont) personScore += 12
      if (isLargestGroup) personScore += 6
      if (i < lines.length / 2) personScore += 4
      if (designationIndex !== -1 && Math.abs(i - designationIndex) <= 2) {
        personScore += i < designationIndex ? 22 : 14
      }
      if (credentialsIndex !== -1 && i === credentialsIndex - 1) {
        // Standalone degree line ("MBBS, MD") usually sits right beneath the person's name.
        personScore += 24
      }
    }

    let companyScore = -100
    if (!hasHonorific && !hasCredentials && !emailNameHit) {
      if (hasLegal || domainHit || hasIndustry || hasAmpersand || isAllCaps || isLargeFont || words.length <= 4) {
        companyScore = 4
        if (hasLegal) companyScore += 45
        if (domainHit) companyScore += 48
        if (hasAmpersand) companyScore += 30
        if (hasIndustry) companyScore += 24
        if (isAllCaps) companyScore += 14
        if (hasDigits) companyScore += 10
        if (isLargeFont) companyScore += 12
        if (isLargestGroup) companyScore += 6
        if (nameShaped && !hasLegal && !hasIndustry && !domainHit && !isAllCaps) {
          companyScore -= 2
        }
        if (i === 0 || i >= lines.length - 3) companyScore += 3
      }
    }

    candidates.push({ index: i, personScore, companyScore })
  }

  let bestNameIdx = -1
  let bestCompanyIdx = -1
  let bestJoint = 0

  // Option A: pick both name and company from distinct lines.
  if (fields.fullName === '' && fields.company === '') {
    for (const p of candidates) {
      if (p.personScore <= 0) continue
      for (const c of candidates) {
        if (c.index === p.index || c.companyScore <= 0) continue
        const total = p.personScore + c.companyScore
        if (total > bestJoint) {
          bestJoint = total
          bestNameIdx = p.index
          bestCompanyIdx = c.index
        }
      }
    }
  }

  // Option B: only one of them is missing or only one candidate scored positively.
  if (bestNameIdx === -1 && fields.fullName === '') {
    let bestP = 0
    for (const p of candidates) {
      if (p.index === bestCompanyIdx) continue
      if (p.personScore > bestP) {
        bestP = p.personScore
        bestNameIdx = p.index
      }
    }
  }

  if (bestCompanyIdx === -1 && fields.company === '') {
    let bestC = 1
    for (const c of candidates) {
      if (c.index === bestNameIdx) continue
      if (c.companyScore > bestC) {
        bestC = c.companyScore
        bestCompanyIdx = c.index
      }
    }
  }

  return { nameIndex: bestNameIdx, companyIndex: bestCompanyIdx }
}

/**
 * Parses OCR output (plus optional Tesseract line geometry) into editable contact fields.
 */
export function parseContactText(
  rawText: string,
  layoutLines?: OcrLineInfo[],
): ParsedContact {
  const fields = emptyContactFields()
  const lines: WorkLine[] = splitRawLines(rawText, layoutLines)
  const designationsList = getAllDesignations()
  const prefixesList = getAllPrefixes()
  const credentialsList = getAllCredentials()
  let primaryWasPreferred = false
  let matchedDesignation: string | null = null
  let matchedPrefix: string | null = null
  let matchedCredentials: string | null = null
  let designationLineIndex = -1
  let credentialsLineIndex = -1

  const assign = (
    key: ContactTextField,
    value: string,
    autoConsume = true,
  ): boolean => {
    const didSet = setField(fields, key, value)

    if (didSet && autoConsume) {
      const cleaned = collapse(value)

      if (cleaned.length >= 4) {
        for (const line of lines) {
          if (collapse(line.text).includes(cleaned)) line.consumed = true
        }
      }
    }

    return didSet
  }

  // 1. Explicit "Label: value" lines.
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (line.consumed) continue

    const labelMatch = LABEL_LINE_PATTERN.exec(line.text)
    if (labelMatch === null) continue

    const label = labelMatch[1].toLowerCase().replace(/[.\s]+$/, '').trim()
    const value = labelMatch[2]
    const target = FIELD_LABELS[label]

    if (target === undefined) continue

    if (target === 'linkedin') {
      assign('linkedin', normalizeWebsite(value))
    } else if (target === 'website') {
      assign('website', normalizeWebsite(value))
    } else if (target === 'email') {
      const emailMatch = EMAIL_PATTERN.exec(value)
      EMAIL_PATTERN.lastIndex = 0
      assign('email', emailMatch === null ? value : emailMatch[0])
    } else if (target === 'phone' || target === 'alternatePhone') {
      const isPrimaryLabel = target === 'phone'
      if (isPhoneLike(value)) {
        assignPhone(fields, value, isPrimaryLabel && !primaryWasPreferred)
        if (isPrimaryLabel) primaryWasPreferred = true
      } else {
        appendNote(fields, `${labelMatch[1]}: ${value}`)
      }
    } else if (target === 'designation') {
      const match = matchDesignationInLine(value, designationsList)
      if (match !== null) {
        matchedDesignation = match.canonical
        assign('designation', match.canonical)
      } else {
        assign('designation', value)
      }
      designationLineIndex = i
    } else {
      assign(target, value)
    }

    line.consumed = true
  }

  // 2. "Label value" without a colon, only when the value is unmistakable.
  for (const line of lines) {
    if (line.consumed) continue

    const spacedMatch = SPACED_LABEL_PATTERN.exec(line.text)
    if (spacedMatch === null) continue

    const label = spacedMatch[1].toLowerCase().replace(/[.\s]+$/, '').trim()
    const target = FIELD_LABELS[label]
    if (target === undefined) continue

    const value = spacedMatch[2]

    if (target === 'email' && isEmailLike(value)) {
      assign('email', value)
    } else if (target === 'website' && isUrlLike(value)) {
      assign('website', normalizeWebsite(value))
    } else if (target === 'linkedin' && /linkedin\.com/i.test(value)) {
      assign('linkedin', normalizeWebsite(value))
    } else if (
      (target === 'phone' || target === 'alternatePhone') &&
      isPhoneLike(value)
    ) {
      const isPrimaryLabel = target === 'phone'
      assignPhone(fields, value, isPrimaryLabel && !primaryWasPreferred)
      if (isPrimaryLabel) primaryWasPreferred = true
    } else {
      continue
    }

    line.consumed = true
  }

  // 3. Short phone labels ("M:", "Mob:", "T:", "Ph:", "F:", "WA:").
  for (const line of lines) {
    if (line.consumed) continue

    const shortMatch = SHORT_PHONE_LABEL_PATTERN.exec(line.text)
    if (shortMatch === null) continue

    const shortKey = shortMatch[1].toLowerCase()
    const isPrimary = PRIMARY_PHONE_SHORT_LABELS.has(shortKey)
    const isAlt = ALTERNATE_PHONE_SHORT_LABELS.has(shortKey)
    if (!isPrimary && !isAlt) continue

    const value = shortMatch[2]
    const phoneCandidates = isPhoneLike(value)
      ? [collapse(value)]
      : findPhoneCandidates({
          text: value,
          original: value,
          consumed: false,
          height: null,
          y0: null,
          blockIndex: null,
        })

    if (phoneCandidates.length === 0) continue

    for (const candidate of phoneCandidates) {
      assignPhone(fields, candidate, isPrimary && !primaryWasPreferred)
      if (isPrimary) primaryWasPreferred = true
    }
    line.consumed = true
  }

  // 4. Email addresses, then LinkedIn and websites.
  for (const line of lines) {
    if (fields.email !== '') break

    const emailMatch = EMAIL_PATTERN.exec(line.text)
    if (emailMatch === null) continue

    assign('email', emailMatch[0])
    removeMatch(line, emailMatch.index, emailMatch[0].length)
  }
  EMAIL_PATTERN.lastIndex = 0

  for (const line of lines) {
    const linkedinMatch = LINKEDIN_PATTERN.exec(line.text)
    if (linkedinMatch === null) continue

    assign('linkedin', normalizeWebsite(linkedinMatch[0]))
    removeMatch(line, linkedinMatch.index, linkedinMatch[0].length)
  }

  for (const line of lines) {
    if (fields.website !== '') break

    const urlMatch = URL_PATTERN.exec(line.text)
    if (urlMatch === null) continue
    if (LINKEDIN_PATTERN.test(urlMatch[0])) {
      URL_PATTERN.lastIndex = 0
      LINKEDIN_PATTERN.lastIndex = 0
      continue
    }
    LINKEDIN_PATTERN.lastIndex = 0

    assign('website', normalizeWebsite(urlMatch[0]))
    removeMatch(line, urlMatch.index, urlMatch[0].length)
  }
  URL_PATTERN.lastIndex = 0

  // 5. Remaining phone numbers, in reading order (skip GSTIN/CIN lines).
  for (const line of lines) {
    if (fields.phone !== '' && fields.alternatePhone !== '') break
    if (GSTIN_PATTERN.test(line.text) || CIN_PATTERN.test(line.text)) continue

    for (const candidate of findPhoneCandidates(line)) {
      assignPhone(fields, candidate)
    }
  }

  // 6. Cross-check card against the predefined + custom designations list BEFORE
  // resolving Name/Company, so "Assistant Manager" / "Managing Director" claims
  // its line (or splits "Rajesh Sharma - Assistant Manager") and gives us an
  // anchor for the person's name right next to it.
  if (fields.designation === '') {
    let bestMatch: {
      index: number
      canonical: string
      remainder: string
      coversLine: boolean
      score: number
    } | null = null

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      if (line.consumed) continue

      const text = collapse(line.text)
      if (text === '' || isLikelyAddressOrId(text)) continue
      // Don't mistake a company name like "Sunrise Management Consultants Pvt. Ltd." for a title.
      if (containsToken(text, COMPANY_LEGAL_TOKENS)) continue

      const hit = matchDesignationInLine(text, designationsList)
      if (hit === null) continue

      if (bestMatch === null || hit.score > bestMatch.score) {
        bestMatch = { index: i, ...hit }
      }
    }

    if (bestMatch !== null) {
      const line = lines[bestMatch.index]
      const rawLine = collapse(line.text)
      const deptMatch = /(?:department|dept\.?)\s*[:-]?\s*(.+)$/i.exec(rawLine)

      if (deptMatch !== null) {
        const beforeDept = collapse(rawLine.slice(0, deptMatch.index))
        const hitBeforeDept = matchDesignationInLine(beforeDept, designationsList)
        assign('designation', hitBeforeDept?.canonical ?? beforeDept)
        assign('department', deptMatch[1])
        line.consumed = true
      } else if (bestMatch.coversLine) {
        assign('designation', bestMatch.canonical)
        matchedDesignation = bestMatch.canonical
        line.consumed = true
      } else {
        // Line contains both a designation and something else (e.g. "Rajesh Sharma - Manager"
        // or "Manager, Sales"). Put the remainder back into `line.text` so Name/Dept
        // resolution can still read it!
        assign('designation', bestMatch.canonical, false)
        matchedDesignation = bestMatch.canonical
        line.text = bestMatch.remainder
      }

      designationLineIndex = bestMatch.index
    }
  }

  // 6b. Cross-check standalone qualification/degree lines (e.g. "MBBS, MD", "PhD, MSc").
  if (fields.credentials === '') {
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      if (line.consumed) continue

      const text = collapse(line.text)
      if (text === '' || isLikelyAddressOrId(text)) continue
      if (containsToken(text, COMPANY_LEGAL_TOKENS)) continue

      const creds = matchStandaloneCredentialsLine(text, credentialsList)
      if (creds === null || creds.length === 0) continue

      const joinedCreds = creds.join(', ')
      assign('credentials', joinedCreds)
      matchedCredentials = joinedCreds
      credentialsLineIndex = i
      line.consumed = true
      break
    }
  }

  // 7. Jointly resolve Person Name (with prefix + inline credentials) & Company.
  if (fields.fullName === '' || fields.company === '') {
    const { nameIndex, companyIndex } = resolveNameAndCompany(
      lines,
      fields,
      designationLineIndex,
      credentialsLineIndex,
      designationsList,
      prefixesList,
      credentialsList,
    )

    if (fields.fullName === '' && nameIndex !== -1) {
      const extracted = extractTitlesFromLine(
        collapse(lines[nameIndex].text),
        prefixesList,
        credentialsList,
      )

      if (extracted.prefixes.length > 0 && fields.prefix === '') {
        const prefixJoined = extracted.prefixes.join(' ')
        assign('prefix', prefixJoined, false)
        matchedPrefix = prefixJoined
      }

      if (extracted.credentials.length > 0) {
        const existingCreds = fields.credentials
          ? fields.credentials.split(',').map((s) => s.trim()).filter(Boolean)
          : []
        const mergedCreds = [...new Set([...existingCreds, ...extracted.credentials])].join(', ')
        fields.credentials = mergedCreds
        matchedCredentials = mergedCreds
      }

      const cleanParts = tokens(extracted.cleanName)
      assign('fullName', cleanParts.join(' '))
      lines[nameIndex].consumed = true

      if (cleanParts.length >= 2) {
        fields.firstName = cleanParts[0].replace(/\.$/, '')
        fields.lastName = cleanParts[cleanParts.length - 1].replace(/\.$/, '')
      }
    }

    if (fields.company === '' && companyIndex !== -1) {
      assign('company', lines[companyIndex].text)
      lines[companyIndex].consumed = true
    }
  }

  // Also strip prefixes/credentials if `fullName` was provided via a `Name:` label.
  if (fields.fullName !== '') {
    const labelExtracted = extractTitlesFromLine(
      fields.fullName,
      prefixesList,
      credentialsList,
    )
    if (
      (labelExtracted.prefixes.length > 0 || labelExtracted.credentials.length > 0) &&
      labelExtracted.cleanName !== ''
    ) {
      if (labelExtracted.prefixes.length > 0 && fields.prefix === '') {
        const prefixJoined = labelExtracted.prefixes.join(' ')
        fields.prefix = prefixJoined
        matchedPrefix = prefixJoined
      }
      if (labelExtracted.credentials.length > 0 && fields.credentials === '') {
        const credsJoined = labelExtracted.credentials.join(', ')
        fields.credentials = credsJoined
        matchedCredentials = credsJoined
      }
      fields.fullName = labelExtracted.cleanName
    }
  }

  if (fields.firstName === '' || fields.lastName === '') {
    const derived = splitFullName(fields.fullName, prefixesList, credentialsList)

    if (fields.firstName === '') fields.firstName = derived.firstName
    if (fields.lastName === '') fields.lastName = derived.lastName
  }

  // 8. Standalone Department line.
  if (fields.department === '') {
    const deptIndex = lines.findIndex((line) => {
      if (line.consumed) return false

      const parts = tokens(line.text)
      if (parts.length === 0 || parts.length > 4) return false
      if (/\d/.test(line.text)) return false

      return parts.every((part) => DEPARTMENT_TOKENS.has(normalizeToken(part)))
    })

    if (deptIndex !== -1) {
      assign('department', lines[deptIndex].text)
      lines[deptIndex].consumed = true
    }
  }

  // 9. Location: country, then state, then city, then multi-line street address.
  if (fields.country === '') {
    for (const line of lines) {
      if (line.consumed) continue

      const phrase = extractPhrase(line.text, COUNTRY_NAMES)
      if (phrase !== null) {
        assign('country', phrase.match, false)
        removeMatch(line, phrase.index, phrase.length)
        break
      }

      const code = extractUppercaseToken(line.text, COUNTRY_CODES)
      if (code !== null) {
        assign('country', code.match, false)
        removeMatch(line, code.index, code.length)
        break
      }
    }
  }

  if (fields.state === '') {
    for (const line of lines) {
      if (line.consumed) continue

      const code = extractUppercaseToken(line.text, US_STATE_CODES)
      if (code !== null) {
        assign('state', code.match, false)
        removeMatch(line, code.index, code.length)
        break
      }

      const phrase = extractPhrase(line.text, REGION_NAMES)
      if (phrase !== null) {
        assign('state', phrase.match, false)
        removeMatch(line, phrase.index, phrase.length)
        break
      }
    }
  }

  let postcode = ''

  if (fields.city === '') {
    for (const line of lines) {
      if (line.consumed) continue

      const cityHit = extractPhrase(line.text, MAJOR_CITIES)
      if (cityHit !== null) {
        assign('city', cityHit.match, false)
        postcode = postcode || matchPostcode(line.text) || ''
        removeMatch(line, cityHit.index, cityHit.length)
        if (collapse(stripPostcode(line.text)) === '') {
          line.consumed = true
        }
        break
      }

      if (containsToken(line.original, STREET_TOKEN_SET)) continue

      const segments = line.original
        .split(',')
        .map((segment) => collapse(segment))
        .filter((segment) => segment !== '')

      if (segments.length < 2) continue

      const regionIndex = segments.findIndex(
        (segment) =>
          (fields.state !== '' &&
            normalizeToken(segment).includes(normalizeToken(fields.state))) ||
          (fields.country !== '' &&
            normalizeToken(segment).includes(normalizeToken(fields.country))),
      )

      let cityIndex = -1

      if (regionIndex > 0) {
        cityIndex = regionIndex - 1
      } else if (regionIndex === -1) {
        const last = segments[segments.length - 1]
        if (matchPostcode(last) !== null) cityIndex = segments.length - 2
      }

      if (cityIndex < 0) continue

      const cityCandidate = stripPostcode(segments[cityIndex])
      if (!/[\p{L}]{2}/u.test(cityCandidate)) continue

      assign('city', cityCandidate)

      if (postcode === '') {
        postcode =
          segments
            .slice(cityIndex)
            .map((segment) => matchPostcode(segment))
            .find((value): value is string => value !== null) ?? ''
      }

      if (fields.address === '') {
        assign('address', segments.slice(0, cityIndex).join(', '))
      }

      line.consumed = true
      break
    }
  }

  if (fields.address === '') {
    const addressLines: string[] = []

    for (const line of lines) {
      if (line.consumed) continue

      const cleaned = collapse(line.text)
      if (cleaned === '') continue
      if (GSTIN_PATTERN.test(cleaned) || CIN_PATTERN.test(cleaned)) continue

      const isStreet = containsToken(line.text, STREET_TOKEN_SET)
      const hasNumberedAddr = /^\s*(?:#|no\.?\s*)?\d+[A-Za-z/-]*[\s,]/i.test(cleaned)
      const hasPostcode = matchPostcode(cleaned) !== null

      if (isStreet || hasNumberedAddr || (addressLines.length > 0 && hasPostcode)) {
        const linePostal = matchPostcode(cleaned)
        if (linePostal !== null && postcode === '') {
          postcode = linePostal
        }
        const withoutPost = stripPostcode(cleaned)
        if (withoutPost !== '') addressLines.push(withoutPost)
        line.consumed = true
      }
    }

    if (addressLines.length > 0) {
      assign('address', addressLines.join(', '))
    }
  }

  if (postcode !== '') {
    if (fields.address !== '' && !fields.address.includes(postcode)) {
      fields.address = `${fields.address}, ${postcode}`
    } else if (fields.city !== '' && !fields.city.includes(postcode)) {
      fields.city = `${fields.city}, ${postcode}`
    } else if (fields.address === '' && fields.city === '') {
      appendNote(fields, postcode)
    }
  }

  // 10. Remaining extra text (e.g. GSTIN, tagline) goes into notes.
  const leftover = lines
    .filter((line) => !line.consumed)
    .map((line) => collapse(line.text))
    .filter((line) => /[\p{L}]{2}/u.test(line))

  for (const line of leftover) {
    appendNote(fields, line)
  }

  fields.notes = truncateToCodePoints(fields.notes, MAX_NOTES_LENGTH)

  return {
    fields,
    diagnostics: buildDiagnostics(fields),
    matchedDesignation,
    matchedPrefix,
    matchedCredentials,
  }
}

function buildDiagnostics(fields: ContactFields): string[] {
  const diagnostics: string[] = []

  if (fields.fullName === '') diagnostics.push('No name was detected on the card.')
  if (fields.company === '') diagnostics.push('No company name was detected.')
  if (fields.email === '') diagnostics.push('No email address was detected.')

  if (fields.phone === '') {
    diagnostics.push('No phone number was detected.')
  } else if (fields.alternatePhone === '') {
    diagnostics.push('Only one phone number was detected.')
  }

  return diagnostics
}
