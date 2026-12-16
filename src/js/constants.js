// App-wide constants. Keep magic numbers and shared lists here, not scattered through the code.

/** Release version, injected from package.json at build time. */
export const APP_VERSION = typeof __APP_VERSION__ === 'undefined' ? 'dev' : __APP_VERSION__;

/**
 * Shape of the stored data. This is NOT the app version: bump it only when a stored field
 * changes type or meaning, and add a migration in store/schema.js.
 */
export const SCHEMA_VERSION = 10;

export const STORAGE_KEY = 'lumika.data';
export const LEGACY_STORAGE_KEY = 'lumika.v1';
export const CORRUPT_STORAGE_KEY = 'lumika.corrupt';
/** Which way the data is kept on this device: 'browser' (unencrypted, as before 6.0) or 'vault'. Not set = not chosen yet. */
export const MODE_KEY = 'lumika.mode';
/** Where this device's vault is and the highest revision it has seen; never contains secrets. */
export const VAULT_CONFIG_KEY = 'lumika.vault';
/** Minutes of inactivity after which the vault locks itself; 0 = never. */
export const IDLE_LOCK_KEY = 'lumika.idleLock';
export const DEFAULT_IDLE_LOCK_MINUTES = 15;
/**
 * The Google sign-in client for the vault. A client id is a public identifier, not a secret. It only works on
 * the web addresses that are listed for it in the Google Cloud console.
 */
export const GOOGLE_CLIENT_ID = '377140933799-p77pbaca5r58ih5veg0lcr5ma22gk66u.apps.googleusercontent.com';
export const GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
/** Only sending mail: Lumika cannot read, list or delete anything in the mailbox with this permission. */
export const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
export const BACKUP_APP_ID = 'lumika';
export const MAX_BACKUP_CHARS = 150_000_000;
/** Limits for a file the person chooses in the import screen. */
export const MAX_IMPORT_CHARS = 5_000_000;
export const MAX_IMPORT_ROWS = 50_000;

export const VAT_RATES = [21, 9, 0];
export const KOR_LIMIT_CENTS = 2_000_000;

export const RECURRING_STEPS = { month: 1, quarter: 3, year: 12 };
export const RECURRING_LABELS = { month: 'Elke maand', quarter: 'Elk kwartaal', year: 'Elk jaar' };
/** Creating more bookings than this in one go needs an explicit confirmation. */
export const RECURRING_CONFIRM_THRESHOLD = 12;
export const RECURRING_HARD_LIMIT = 240;

export const BACKUP_REMINDER_DAYS = 30;
export const DAY_MS = 86_400_000;
/** From this net amount per item, equipment is usually depreciated instead of deducted at once. */
export const SMALL_ASSET_LIMIT_CENTS = 45_000;

export const CONTACT_TYPES = ['klant', 'leverancier', 'beide'];
export const BASE_CATEGORIES = [
  'Huisvesting en kantoor',
  'Software en abonnementen',
  'Inkoop en materiaal',
  'Reis en vervoer',
  'Marketing',
  'Bankkosten',
  'Verzekeringen',
  'Advies en administratie',
  'Apparatuur',
  'Overig',
];

/** Largest amount (in cents) the app accepts, 10 billion euros. Forms and schema share this limit. */
export const MAX_CENTS = 1_000_000_000_000;
export const MAX_KM100 = 10_000_000;
/** Largest millisecond timestamp a JavaScript Date can hold. Timestamps are not amounts. */
export const MAX_TIMESTAMP = 8_640_000_000_000_000;

/** Limits of an invoice: lines per invoice and the quantity (in hundredths) of one line. */
export const INVOICE_LIMITS = { lines: 60, qty100: 99_999_999 };
/** Limits for mailing an invoice. Gmail accepts about 25 MB; an invoice is a few tens of kB, so this only guards mistakes. */
/** The logo on invoices: a JPEG that is shrunk to fit this box before it is stored (so a PDF stays small). `maxChars` is the length of its data URL. */
export const LOGO_LIMITS = { maxChars: 250_000, maxWidth: 600, maxHeight: 240, quality: 0.85 };
/** Standard texts in the settings (see domain/templates.js). */
export const TEXT_LIMITS = { payText: 600, mailSubject: 200, mailBody: 3000, korText: 300, zeroText: 300, numberFormat: 30 };
export const MAIL_LIMITS = { attachmentBytes: 5_000_000, subject: 200, body: 5000 };

export const MAX_TEXT = { name: 120, party: 120, description: 300, number: 40, note: 300, category: 60, short: 60, source: 120, ref: 60 };

/** Where a private booking or import choice came from. Used in the data schema and the import screen. */
export const PRIVATE_DIRECTIONS = ['in', 'out'];
export const IMPORT_RULE_ACTIONS = ['expense', 'neutral', 'private'];
/**
 * What became of a bank line. open = not linked yet, linked = linked to an expense (money out) or to
 * one or more sales (money in), other = explained without a booking ("overig"), private = a private movement.
 */
export const BANK_LINE_STATUSES = ['open', 'linked', 'other', 'private'];
/** A bank line is matched to an expense when the amounts are equal and the dates at most this many days apart. */
export const BANK_MATCH_DAYS = 7;

/** Receipt photos: the longest side is scaled down to this many pixels and saved as JPEG. */
export const PHOTO_MAX_SIDE = 1600;
export const PHOTO_QUALITY = 0.8;
/** Largest source photo that is read at all, and largest stored result. */
export const PHOTO_MAX_SOURCE_BYTES = 40_000_000;
export const PHOTO_MAX_STORED_BYTES = 5_000_000;
/** Longest data URL of one photo in a backup file (base64 is a third larger than the bytes). */
export const MAX_PHOTO_CHARS = 7_000_000;
/** A receipt is suggested for a bank debit when the amount is equal and the dates are at most this many days apart. */
export const RECEIPT_MATCH_DAYS = 7;
/** The photo store warns when this share of the browser's storage quota is used. */
export const PHOTO_QUOTA_WARNING = 0.8;
