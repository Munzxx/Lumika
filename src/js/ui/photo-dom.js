// Puts stored photos into <img data-photo="receipt id"> elements after a page is drawn. Views are
// plain HTML strings, and a photo is read asynchronously, so the images are filled in afterwards.

import { store } from '../store/instance.js';
import { getPhoto } from '../store/photos.js';
import { $$ } from './dom.js';

const urls = new Map(); // receipt id -> object URL, or '' when there is no photo

async function urlFor(id) {
  if (urls.has(id)) return urls.get(id);
  const blob = await getPhoto(id);
  const url = blob ? URL.createObjectURL(blob) : '';
  urls.set(id, url);
  return url;
}

export function forgetPhoto(id) {
  const url = urls.get(id);
  if (url) URL.revokeObjectURL(url);
  urls.delete(id);
}

export function forgetAllPhotos() {
  for (const id of [...urls.keys()]) forgetPhoto(id);
}

/**
 * Fills every photo image on the page. Images whose photo is missing are replaced by a short text.
 * In a vault the photos still stay in the browser they were taken in (until version 6.1), so on another
 * device a missing photo usually just lives somewhere else; the text says so.
 */
export async function hydratePhotos() {
  await Promise.all(
    $$('img[data-photo]').map(async (img) => {
      const url = await urlFor(img.dataset.photo);
      if (!img.isConnected) return;
      if (url) img.src = url;
      else {
        const note = document.createElement('span');
        note.className = 'nophoto';
        note.textContent = store.mode === 'vault' ? 'Foto staat op een ander apparaat' : 'Foto ontbreekt';
        img.replaceWith(note);
      }
    }),
  );
}
