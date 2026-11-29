import { APP_VERSION, BACKUP_APP_ID, MAX_BACKUP_CHARS, MAX_PHOTO_CHARS, SCHEMA_VERSION } from '../constants.js';
import { DataError, isPlainObject } from './readers.js';
import { parseData } from './schema.js';

/**
 * Text of a backup file.
 * @param {object} data
 * @param {Date} [now]
 * @param {Record<string, string>|null} [photos] receipt id to JPEG data URL; left out when null or empty
 */
export function buildBackup(data, now = new Date(), photos = null) {
  const envelope = {
    app: BACKUP_APP_ID,
    format: 1,
    schemaVersion: SCHEMA_VERSION,
    appVersion: APP_VERSION,
    exportedAt: now.toISOString(),
    data,
  };
  if (photos && Object.keys(photos).length > 0) envelope.photos = photos;
  return JSON.stringify(envelope, null, 1);
}

const PHOTO_URL = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;

/** The photos of a backup. Each must be a JPEG data URL of a receipt that is in the data. */
function readPhotos(raw, receipts) {
  if (raw === undefined) return {};
  if (!isPlainObject(raw)) throw new DataError('photos: verwacht een object');
  const known = new Set(receipts.map((r) => r.id));
  const photos = {};
  for (const [id, url] of Object.entries(raw)) {
    if (!known.has(id)) continue; // a photo without its receipt is not restored
    if (typeof url !== 'string' || url.length > MAX_PHOTO_CHARS || !PHOTO_URL.test(url)) throw new DataError(`photos.${id}: dit is geen geldige foto`);
    photos[id] = url;
  }
  return photos;
}

/**
 * Reads and fully validates a backup file. Accepts current backups and version 1 backups
 * (floating point euros), which are converted. Throws a DataError with a readable reason.
 */
export function parseBackup(text) {
  return parseBackupFile(text).data;
}

/** Like parseBackup, and also returns the photos that come with the backup (receipt id to JPEG data URL). */
export function parseBackupFile(text) {
  if (typeof text !== 'string' || text.length > MAX_BACKUP_CHARS) {
    throw new DataError('Het bestand is te groot of niet leesbaar');
  }
  let envelope;
  try {
    envelope = JSON.parse(text);
  } catch {
    throw new DataError('Dit bestand is geen geldig JSON-bestand');
  }
  if (!isPlainObject(envelope) || envelope.app !== BACKUP_APP_ID || !isPlainObject(envelope.data)) {
    throw new DataError('Dit bestand is geen Lumika-back-up');
  }
  const data = parseData(envelope.data);
  return { data, photos: readPhotos(envelope.photos, data.receipts) };
}
