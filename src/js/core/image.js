// Shrinks a photo before it is stored. A phone photo is 3 to 8 MB; a receipt stays readable at 1600
// pixels on the longest side and about 300 kB as JPEG.

import { LOGO_LIMITS, PHOTO_MAX_SIDE, PHOTO_MAX_SOURCE_BYTES, PHOTO_QUALITY } from '../constants.js';

export class PhotoError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PhotoError';
  }
}

/** Size after scaling so that the longest side is at most `max`. Never scales up. */
export function fitSize(width, height, max = PHOTO_MAX_SIDE) {
  const longest = Math.max(width, height);
  if (longest <= max) return { width, height };
  const scale = max / longest;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Size that fits inside a box, keeping the proportions. Never scales up. */
export function fitBox(width, height, maxWidth, maxHeight) {
  const scale = Math.min(1, maxWidth / width, maxHeight / height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

async function decode(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      // fall through to the image element
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * @param {File} file an image chosen or photographed by the person
 * @returns {Promise<Blob>} a JPEG of at most PHOTO_MAX_SIDE pixels
 */
export async function shrinkPhoto(file) {
  if (file.size > PHOTO_MAX_SOURCE_BYTES) throw new PhotoError('Deze foto is te groot');
  let source;
  try {
    source = await decode(file);
  } catch {
    throw new PhotoError('Deze foto kan niet worden gelezen. Probeer een JPEG- of PNG-foto, of maak de foto opnieuw.');
  }
  const { width, height } = fitSize(source.width, source.height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff'; // transparent PNGs would turn black as JPEG
  context.fillRect(0, 0, width, height);
  context.drawImage(source, 0, 0, width, height);
  source.close?.();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', PHOTO_QUALITY));
  if (!blob) throw new PhotoError('De foto kon niet worden verkleind');
  return blob;
}

const readAsDataUrl = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/**
 * The logo for the invoices: the chosen image shrunk to fit LOGO_LIMITS and made a JPEG (white behind transparent
 * parts), as a data URL, so it can live in the data and in a PDF as it is.
 * @param {File} file
 * @returns {Promise<string>}
 */
export async function shrinkLogo(file) {
  if (file.size > PHOTO_MAX_SOURCE_BYTES) throw new PhotoError('Dit bestand is te groot voor een logo');
  let source;
  try {
    source = await decode(file);
  } catch {
    throw new PhotoError('Dit logo kan niet worden gelezen. Kies een JPEG- of PNG-afbeelding.');
  }
  const { width, height } = fitBox(source.width, source.height, LOGO_LIMITS.maxWidth, LOGO_LIMITS.maxHeight);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  context.drawImage(source, 0, 0, width, height);
  source.close?.();
  for (const quality of [LOGO_LIMITS.quality, 0.7, 0.55, 0.4]) {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (!blob) break;
    const dataUrl = await readAsDataUrl(blob);
    if (dataUrl.length <= LOGO_LIMITS.maxChars) return dataUrl;
  }
  throw new PhotoError('Dit logo is te groot, ook na verkleinen. Kies een eenvoudiger afbeelding.');
}
