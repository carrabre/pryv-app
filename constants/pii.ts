/**
 * PII Constants
 * Defines supported entity types and default settings for redaction
 */

export type PiiEntity =
  // Financial
  | 'CREDIT_CARD'
  | 'CREDIT_CARD_LAST4'
  | 'CRYPTO'
  | 'EMAIL_ADDRESS'
  | 'IBAN_CODE'
  | 'US_BANK_NUMBER'
  | 'US_EIN'
  // Personal IDs
  | 'PHONE_NUMBER'
  | 'PERSON'
  | 'US_SSN'
  | 'US_ITIN'
  | 'US_PASSPORT'
  | 'US_DRIVER_LICENSE'
  // Medical/Gov
  | 'MEDICAL_LICENSE'
  | 'UK_NHS'
  | 'UK_NINO'
  // Location & Time
  | 'IP_ADDRESS'
  | 'LOCATION'
  | 'ADDRESS'
  | 'DATE_TIME'
  | 'DATE'
  // Other
  | 'NRP'
  | 'URL'
  | 'RECEIPT_NUMBER'
  | 'SECRET'
  | 'USERNAME'
  | 'NATIONAL_ID'
  | 'VEHICLE_PLATE'
  | 'MAC_ADDRESS';

export interface PiiSettings {
  skipAll: boolean;
  entities: PiiEntity[];
}

export const entityLabels: Record<PiiEntity, string> = {
  CREDIT_CARD: 'Credit Cards',
  CREDIT_CARD_LAST4: 'Credit Card Last 4',
  CRYPTO: 'Crypto Wallets',
  EMAIL_ADDRESS: 'Email Addresses',
  IBAN_CODE: 'IBAN Codes',
  US_BANK_NUMBER: 'US Bank Numbers',
  US_EIN: 'Employer ID Numbers',
  PHONE_NUMBER: 'Phone Numbers',
  PERSON: 'Personal Names',
  US_SSN: 'SSN',
  US_ITIN: 'ITIN',
  US_PASSPORT: 'US Passport',
  US_DRIVER_LICENSE: 'Driver License',
  MEDICAL_LICENSE: 'Medical License',
  UK_NHS: 'UK NHS Numbers',
  UK_NINO: 'UK NINO',
  IP_ADDRESS: 'IP Addresses',
  LOCATION: 'Locations',
  ADDRESS: 'Street Addresses',
  DATE_TIME: 'Dates & Times',
  DATE: 'Date Patterns',
  NRP: 'Nationality/Religion/Political',
  URL: 'URLs',
  RECEIPT_NUMBER: 'Receipt/Invoice Numbers',
  SECRET: 'Passwords & Keys',
  USERNAME: 'Usernames',
  NATIONAL_ID: 'National ID Numbers',
  VEHICLE_PLATE: 'License Plates',
  MAC_ADDRESS: 'MAC Addresses',
};

export const entityCategories = {
  financial: [
    'CREDIT_CARD',
    'CREDIT_CARD_LAST4',
    'CRYPTO',
    'EMAIL_ADDRESS',
    'IBAN_CODE',
    'US_BANK_NUMBER',
    'US_EIN',
  ] as PiiEntity[],
  personal: [
    'PHONE_NUMBER',
    'PERSON',
    'US_SSN',
    'US_ITIN',
    'US_PASSPORT',
    'US_DRIVER_LICENSE',
    'NATIONAL_ID',
    'USERNAME',
  ] as PiiEntity[],
  medical: ['MEDICAL_LICENSE', 'UK_NHS', 'UK_NINO'] as PiiEntity[],
  locationTime: ['IP_ADDRESS', 'LOCATION', 'ADDRESS', 'DATE_TIME', 'DATE'] as PiiEntity[],
  other: ['SECRET', 'NRP', 'URL', 'RECEIPT_NUMBER', 'VEHICLE_PLATE', 'MAC_ADDRESS'] as PiiEntity[],
};

/** Types that earlier versions of the app did not know, so settings saved by them do not name them. */
export const PII_ENTITIES_ADDED_IN_V2: PiiEntity[] = ['SECRET', 'USERNAME', 'NATIONAL_ID', 'VEHICLE_PLATE', 'MAC_ADDRESS'];

export const DEFAULT_PII_ENTITIES: PiiEntity[] = [
  'CREDIT_CARD',
  'CREDIT_CARD_LAST4',
  'CRYPTO',
  'EMAIL_ADDRESS',
  'IBAN_CODE',
  'US_BANK_NUMBER',
  'US_EIN',
  'PHONE_NUMBER',
  'PERSON',
  'US_SSN',
  'US_ITIN',
  'US_PASSPORT',
  'US_DRIVER_LICENSE',
  'MEDICAL_LICENSE',
  'UK_NHS',
  'UK_NINO',
  'IP_ADDRESS',
  'LOCATION',
  'ADDRESS',
  'DATE_TIME',
  'DATE',
  'NRP',
  'URL',
  'RECEIPT_NUMBER',
  ...PII_ENTITIES_ADDED_IN_V2,
];

export const DEFAULT_PII_SETTINGS: PiiSettings = {
  skipAll: false,
  entities: DEFAULT_PII_ENTITIES,
};

export const PII_SETTINGS_STORAGE_KEY = '@pii_settings';
