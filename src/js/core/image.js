// Shrinks a photo before it is stored. A phone photo is 3 to 8 MB; a receipt stays readable at 1600
// pixels on the longest side and about 300 kB as JPEG.

import { PHOTO_MAX_SIDE, PHOTO_MAX_SOURCE_BYTES, PHOTO_QUALITY } from '../constants.js';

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
